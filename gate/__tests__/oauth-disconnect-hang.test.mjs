import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OAuthManager } from '../core/providers/oauth/refresh.mjs';

// `disconnect` awaited the revocation POST before deleting the grant. A vendor
// that accepts the socket and never answers therefore left the operator with a
// grant still in the vault: the remote courtesy blocked the local decision it
// was a courtesy to. The remote half is bounded now, and the delete runs even
// when it never answers.

const ISSUER = 'http://127.0.0.1:8080';
const KEY = 'oauth/fake-oauth';

function vaultWith(value) {
  const entries = new Map([[KEY, value]]);
  return {
    entries,
    get: async (key) => entries.get(key),
    set: async (key, next) => { entries.set(key, next); },
    delete: async (key) => { entries.delete(key); },
  };
}

function hungRevocation(fetchImpl) {
  const seen = { discoverySignal: undefined, revocationSignal: undefined };
  return {
    seen,
    fetchImpl: async (url, init = {}) => {
      if (String(url).includes('.well-known')) {
        seen.discoverySignal = init.signal;
        return {
          ok: true,
          json: async () => ({
            revocation_endpoint: `${ISSUER}/revoke`,
            token_endpoint: `${ISSUER}/token`,
          }),
        };
      }
      seen.revocationSignal = init.signal;
      return fetchImpl(init);
    },
  };
}

test('a hung revocation endpoint does not hold the local disconnect', async () => {
  const vault = vaultWith(JSON.stringify({
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  }));
  const hung = hungRevocation((init) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  }));
  const oauth = new OAuthManager({
    vault,
    profiles: new Map([['fake-oauth', { issuer: ISSUER, clientId: 'public' }]]),
    fetchImpl: hung.fetchImpl,
    disconnectTimeoutMs: 25,
  });

  const answer = await oauth.disconnect('fake-oauth');

  assert.deepEqual(answer, { disconnected: true, remote: false });
  assert.equal(vault.entries.has(KEY), false, 'the grant stayed in the vault because the vendor hung');
  assert.ok(hung.seen.revocationSignal, 'the revocation POST was never sent');
  assert.equal(hung.seen.revocationSignal.aborted, true, 'the revocation deadline never reached the POST');
});

test('a hang during discovery does not hold the local disconnect either', async () => {
  const vault = vaultWith(JSON.stringify({ accessToken: 'access-1', refreshToken: 'refresh-1' }));
  const oauth = new OAuthManager({
    vault,
    profiles: new Map([['fake-oauth', { issuer: ISSUER, clientId: 'public' }]]),
    fetchImpl: (_url, init = {}) => new Promise((_resolve, reject) => {
      // The metadata GET itself accepts the socket and says nothing.
      init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    }),
    disconnectTimeoutMs: 25,
  });

  const answer = await oauth.disconnect('fake-oauth');

  assert.deepEqual(answer, { disconnected: true, remote: false });
  assert.equal(vault.entries.has(KEY), false, 'a hung discovery kept the grant in the vault');
});
