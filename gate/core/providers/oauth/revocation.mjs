// A revocation is a courtesy call: telling the vendor is worth a few seconds,
// never the local delete that is the disconnect itself.
const DEFAULT_REVOCATION_TIMEOUT_MS = 5_000;

export async function revokeToken({
  revocationEndpoint,
  token,
  fetchImpl = fetch,
  signal,
  timeoutMs = DEFAULT_REVOCATION_TIMEOUT_MS,
}) {
  if (!revocationEndpoint || !token) return { remote: false };
  const deadline = AbortSignal.timeout(timeoutMs);
  const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const response = await fetchImpl(revocationEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
      signal: bounded,
    });
    return { remote: response.ok };
  } catch {
    // Whatever the vendor did -- refused, hung past the deadline, or answered
    // with something that is not a response -- `remote: false` says it was not
    // told. The local grant is still the caller's to delete; that delete is the
    // disconnect and must not wait on this call to succeed.
    return { remote: false };
  }
}
