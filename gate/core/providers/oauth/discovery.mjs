const DEFAULT_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
// A metadata document is one small JSON GET. A vendor that accepts the socket
// and says nothing used to hold `begin()` -- and every refresh discovered
// through here -- until the process ended, because the only signal this fetch
// carried was the caller's, and several callers have none. The caller's own
// signal still wins; this is the deadline underneath it.
const DEFAULT_DISCOVERY_TIMEOUT_MS = 10_000;

function discoveryTimeout(timeoutMs) {
  const error = new Error(`issuer discovery timed out after ${timeoutMs}ms`);
  error.code = 'issuer_discovery_timeout';
  return error;
}

export async function discoverIssuer(issuerUrl, {
  allowedHosts,
  fetchImpl = fetch,
  signal,
  timeoutMs = DEFAULT_DISCOVERY_TIMEOUT_MS,
} = {}) {
  const issuer = new URL(issuerUrl);
  const allowed = new Set(allowedHosts ?? DEFAULT_HOSTS);
  if (!allowed.has(issuer.hostname)) {
    throw new Error(`issuer host ${issuer.hostname} is not pinned`);
  }

  const wellKnown = new URL('/.well-known/oauth-authorization-server', issuer);
  const deadline = AbortSignal.timeout(timeoutMs);
  // `AbortSignal.any` keeps the caller's cancellation and adds the deadline
  // beside it: whoever ends the wait first, the request ends.
  const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
  signal?.throwIfAborted();
  let response;
  try {
    response = await fetchImpl(wellKnown, { signal: bounded });
  } catch (error) {
    // A caller's own cancellation is theirs to see; the deadline is this
    // module's, and it is named so "the issuer never answered" cannot be
    // mistaken for "the phone stopped waiting".
    if (signal?.aborted) throw signal.reason ?? error;
    if (deadline.aborted || error?.name === 'TimeoutError') {
      throw discoveryTimeout(timeoutMs);
    }
    throw error;
  }
  signal?.throwIfAborted();
  if (!response.ok) throw new Error(`issuer discovery failed: ${response.status}`);
  let metadata;
  try {
    metadata = await response.json();
  } catch (error) {
    // The body is part of the request: a vendor that sends headers and then
    // stops mid-document is the same hung issuer as one that never answered.
    if (signal?.aborted) throw signal.reason ?? error;
    if (deadline.aborted) {
      throw discoveryTimeout(timeoutMs);
    }
    throw error;
  }

  for (const key of ['token_endpoint', 'authorization_endpoint', 'device_authorization_endpoint', 'revocation_endpoint']) {
    if (!metadata[key]) continue;
    const endpoint = new URL(metadata[key]);
    if (endpoint.hostname !== issuer.hostname) {
      throw new Error(`${key} left the pinned issuer host`);
    }
  }
  return metadata;
}
