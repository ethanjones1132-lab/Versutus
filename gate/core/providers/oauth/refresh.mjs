import { discoverIssuer } from './discovery.mjs';
import { AttemptStore } from './attempt-store.mjs';
import { consumePkceAttempt, createPkceAttempt } from './pkce-callback.mjs';
import { revokeToken } from './revocation.mjs';

export class OAuthManager {
  constructor({ vault, profiles = new Map(), fetchImpl = fetch, disconnectTimeoutMs = 5_000 } = {}) {
    this.vault = vault;
    this.profiles = profiles;
    this.fetchImpl = fetchImpl;
    // The whole remote half of a disconnect -- discovery and the revocation
    // POST -- shares this budget. A disconnect is a local decision: a vendor
    // that never answers may delay being told, not the removal itself.
    this.disconnectTimeoutMs = disconnectTimeoutMs;
    this.attempts = new AttemptStore();
    this.inflight = new Map();
  }

  async begin(providerId, { oauthProfileId } = {}) {
    const profileId = oauthProfileId || providerId;
    const profile = this.profiles.get(profileId);
    // Refused here rather than answered with an attempt that has nowhere to go:
    // every caller of `begin` reads `authorizationUrl`, and an attempt without
    // one left the phone holding a URL-less sheet until the attempt's own TTL
    // ended it. The profile map is keyed by `oauthProfileId`; the instance id
    // is only the vault key for the stored grant.
    if (!profile) {
      throw new Error(`this Gate ships no OAuth profile for provider "${profileId}"`);
    }
    const metadata = await discoverIssuer(profile.issuer, { fetchImpl: this.fetchImpl });
    // An issuer that advertises no authorization endpoint cannot start a
    // sign-in: `createPkceAttempt` would answer with an attempt whose
    // `authorizationUrl` is null, and the phone polled it until its TTL ran out.
    // Refused by name here, before a listener or an attempt exists.
    if (!metadata.authorization_endpoint) {
      const error = new Error(`issuer ${profile.issuer} advertised no authorization_endpoint`);
      error.code = 'missing_authorization_endpoint';
      throw error;
    }
    const attempt = await createPkceAttempt(this.attempts, {
      providerId,
      authorizationEndpoint: metadata.authorization_endpoint,
      clientId: profile.clientId,
    });
    // The browser answers on the attempt's own loopback listener, so the code
    // arrives as `attempt.callback` -- and nothing was listening for it. The
    // attempt could only die on its TTL, `consumePkceAttempt` had no caller in
    // the Gate at all, and `providers.auth.attempt.get` never stopped saying the
    // authorization was still pending. Exchanging the code here is what puts a
    // token in the vault, and consuming the attempt is the signal the phone's
    // poll watches for ("Authorization finished").
    void this.exchangeCallback(attempt, { profile, metadata }).catch((error) => {
      console.error(`gate: the OAuth authorization for "${providerId}" did not complete (${error.message})`);
    });
    return attempt;
  }

  async exchangeCallback(attempt, { profile, metadata }) {
    try {
      const received = await attempt.callback;
      if (received.error) throw new Error(received.error);
      // The one-use, state-bound and expiry checks live here, and they need the
      // attempt to still be in the store -- which is why its own teardown leaves
      // a delivered one alone.
      const consumed = consumePkceAttempt(this.attempts, attempt.id, received.state);
      const response = await this.fetchImpl(metadata.token_endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: received.code,
          redirect_uri: consumed.redirectUri,
          code_verifier: consumed.codeVerifier,
          client_id: profile.clientId,
        }),
      });
      // Status first, as everywhere else in this module: a token endpoint that
      // answers with an HTML error page must not become a SyntaxError.
      if (!response.ok) {
        throw new Error(`token exchange failed: ${response.status}`);
      }
      const payload = await response.json();
      await this.storeTokens(attempt.providerId, this.tokenRecord(payload));
      return payload;
    } finally {
      // Consumed, refused or expired, the attempt is over -- and "over" is what
      // the phone's poll is watching for.
      this.attempts.delete(attempt.id);
    }
  }

  getAttempt(attemptId) {
    return this.attempts.get(attemptId);
  }

  async cancel(attemptId) {
    const attempt = this.attempts.get(attemptId);
    if (attempt?.close) await attempt.close();
    this.attempts.delete(attemptId);
    return { cancelled: true };
  }

  async getAccess(providerId, { oauthProfileId, signal } = {}) {
    signal?.throwIfAborted();
    let flight = this.inflight.get(providerId);
    if (!flight) {
      flight = { controller: new AbortController(), waiters: 0, settled: false };
      this.inflight.set(providerId, flight);
      flight.promise = this.refreshIfNeeded(providerId, {
        oauthProfileId,
        signal: flight.controller.signal,
      }).finally(() => {
        flight.settled = true;
        if (this.inflight.get(providerId) === flight) this.inflight.delete(providerId);
      });
    }
    flight.waiters += 1;
    try {
      return await raceWithSignal(flight.promise, signal);
    } finally {
      flight.waiters -= 1;
      // A caller only owns its wait, not the shared refresh. Cancel the shared
      // I/O only after every waiter has left, using the flight's own signal.
      if (signal?.aborted && flight.waiters === 0 && !flight.settled) {
        // Unlist the cancelled flight at once: a caller arriving before its
        // promise settles must start a fresh refresh, not inherit this abort.
        if (this.inflight.get(providerId) === flight) this.inflight.delete(providerId);
        flight.controller.abort(signal.reason);
      }
    }
  }

  async disconnect(providerId, { oauthProfileId } = {}) {
    const profile = this.profiles.get(oauthProfileId || providerId);
    // A stored value that is not the JSON this module wrote is still a grant
    // the owner asked us to remove. `readTokens` parses unguarded, so a corrupt
    // entry used to reject here and the delete below never ran -- leaving the
    // bad value in the vault forever. There is no token to revoke in that case,
    // but the delete is the whole point of a disconnect.
    let stored;
    try {
      stored = await this.readTokens(providerId);
    } catch {
      stored = undefined;
    }
    let remote = false;
    try {
      if (profile && stored?.refreshToken) {
        const metadata = await discoverIssuer(profile.issuer, {
          fetchImpl: this.fetchImpl,
          timeoutMs: this.disconnectTimeoutMs,
        }).catch(() => null);
        const result = await revokeToken({
          revocationEndpoint: metadata?.revocation_endpoint,
          token: stored.refreshToken,
          fetchImpl: this.fetchImpl,
          timeoutMs: this.disconnectTimeoutMs,
        });
        remote = result.remote;
      }
    } finally {
      // The local delete is the disconnect. A hung vendor -- during discovery or
      // during the revocation POST -- used to hold this delete for the life of
      // the process, so the grant stayed in the vault after the operator asked
      // for it to go. The remote call is bounded now, and this runs whatever
      // happened to it.
      await this.vault.delete(`oauth/${providerId}`);
    }
    return { disconnected: true, remote };
  }

  async refreshIfNeeded(providerId, { oauthProfileId, signal } = {}) {
    signal?.throwIfAborted();
    const stored = await this.readTokens(providerId);
    signal?.throwIfAborted();
    if (!stored) {
      const error = new Error('needs_reauth');
      error.code = 'needs_reauth';
      throw error;
    }
    if (stored.expiresAt && Date.parse(stored.expiresAt) > Date.now() + 30_000) {
      return stored;
    }
    // A grant with no refresh token cannot be exchanged. `refresh_token:
    // undefined` used to reach the vendor as the literal string "undefined",
    // which some endpoints answer with their own `invalid_grant` and others
    // accept as a failed lookup -- and either way the operator was not told the
    // one thing that helps: sign in again. Nothing is sent at all now.
    if (typeof stored.refreshToken !== 'string' || stored.refreshToken.length === 0) {
      const error = new Error('needs_reauth');
      error.code = 'needs_reauth';
      throw error;
    }

    const profileId = oauthProfileId || providerId;
    const profile = this.profiles.get(profileId);
    if (!profile) {
      throw new Error(`this Gate ships no OAuth profile for provider "${profileId}"`);
    }
    const metadata = await discoverIssuer(profile.issuer, {
      fetchImpl: this.fetchImpl,
      ...(signal ? { signal } : {}),
    });
    const response = await this.fetchImpl(metadata.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      ...(signal ? { signal } : {}),
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: stored.refreshToken,
        client_id: profile.clientId,
      }),
    });
    signal?.throwIfAborted();
    // The status first, the way `discovery.mjs` reads it. A vendor, a proxy or a
    // captive portal answers a refusal with an HTML error page, an empty body or
    // plain text, and `response.json()` on those rejects with `SyntaxError:
    // Unexpected token '<'` before the branch below ever ran -- so an
    // `invalid_grant` did not delete the refresh token it had just invalidated.
    if (!response.ok) {
      // No abort check from here on: the endpoint has answered, so an
      // invalidated grant is deleted whatever the caller does next.
      const payload = await response.json().catch(() => ({}));
      if (payload.error === 'invalid_grant') {
        await this.vault.delete(`oauth/${providerId}`);
      }
      const error = new Error(payload.error || `refresh failed: ${response.status}`);
      error.code = payload.error === 'invalid_grant' ? 'needs_reauth' : payload.error;
      throw error;
    }
    // The endpoint has issued tokens. Store them even if every waiter has
    // stopped: a provider that rotates refresh tokens has already invalidated
    // the stored one, and dropping this answer would force a fresh sign-in.
    const payload = await response.json();
    const next = this.tokenRecord(payload, stored);
    await this.storeTokens(providerId, next);
    return next;
  }

  /**
   * A token endpoint answer in the shape the rest of the Gate reads. `previous`
   * is the grant being exchanged, so a rotation that returns no new refresh
   * token keeps the one it already has.
   */
  tokenRecord(payload, previous) {
    if (typeof payload?.access_token !== 'string' || payload.access_token.length === 0) {
      const error = new Error('token response is missing access_token');
      error.code = 'missing_access_token';
      throw error;
    }
    return {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token || previous?.refreshToken,
      expiresAt: new Date(Date.now() + (payload.expires_in ?? 3600) * 1000).toISOString(),
      tokenType: payload.token_type,
    };
  }

  // `oauth/<providerId>` is the one key both halves must agree on: this is what
  // a sign-in writes and what `disconnect` revokes, and it is what
  // `ProviderService.credentialPresent` has to ask about or a stored token is
  // invisible to the card that has to offer "Authorize".
  async storeTokens(providerId, tokens) {
    await this.vault.set(`oauth/${providerId}`, JSON.stringify(tokens));
    return tokens;
  }

  async readTokens(providerId) {
    const raw = await this.vault.get(`oauth/${providerId}`);
    return raw ? JSON.parse(raw) : undefined;
  }
}

function raceWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      cleanup();
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { cleanup(); resolve(value); },
      (error) => { cleanup(); reject(error); },
    );
  });
}
