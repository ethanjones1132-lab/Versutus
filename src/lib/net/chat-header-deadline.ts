/**
 * A bound on the wait for a chat POST's response HEADERS.
 *
 * The Gate holds the SSE headers back until the provider it proxies has
 * produced the first frame, and it gives that upstream 120 s. Nothing on the
 * phone used to cover the same window: only the caller's abort signal was
 * passed, so a link that died between the request and the headers left the
 * send unsettled for the life of the process — `isSendingRef` and
 * `abortControllerRef` still set, `resumeRunningTurns` returning early because
 * a turn looked live, the composer locked and no error shown.
 *
 * This is the same shape `authorizedFetch` and `HttpTransport.request` use for
 * their own header bounds, with one difference: the race settles the caller
 * even if the platform fetch ignores `init.signal`, because a peer that stops
 * answering must not be able to pin the composer. The abort still goes out, so
 * the socket is released rather than left reading.
 */

/**
 * Just past the Gate's own 120 s upstream header bound, so a Gate that is
 * still waiting on a slow provider is never cut off by the phone first. It is
 * a bound on the WAIT FOR HEADERS only — the body stays unlimited, because
 * that is the turn itself and the SSE reader's own watchdog covers a stall.
 */
export const CHAT_SEND_HEADER_DEADLINE_MS = 130_000;

/**
 * The failure a chat send reports when no headers arrived.
 *
 * It says what happened and what to do, and it reads as a transport failure to
 * `isConnectionError` (as it must: the provider's connection arm marks the
 * bubble interrupted and runs journal recovery, where a generic error would
 * show a red card and leave the Gate's turn unlooked-for).
 */
export function chatHeaderDeadlineError(): Error {
  return new Error(
    'The gateway did not start the reply in time (timed out after ' +
      `${Math.round(CHAT_SEND_HEADER_DEADLINE_MS / 1000)} s waiting for the response). ` +
      'Check that your PC is reachable, then send again.',
  );
}

/**
 * Race `work` — a request that has not yet produced response headers — against
 * a deadline that both aborts `controller` and rejects.
 *
 * The timer is cleared the moment `work` settles, either way, so a normal
 * reply leaves nothing armed: a body streamed after this point is the turn,
 * not the wait for it.
 */
export function withHeaderDeadline<T>(
  work: Promise<T>,
  controller: AbortController,
  onTimeout: () => Error = chatHeaderDeadlineError,
  timeoutMs: number = CHAT_SEND_HEADER_DEADLINE_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(onTimeout());
    }, timeoutMs);
    // Both handlers are attached here, so a request that rejects later — after
    // the deadline already settled this call — is never an unhandled one.
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
