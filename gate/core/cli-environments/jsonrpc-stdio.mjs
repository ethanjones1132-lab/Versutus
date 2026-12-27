import { StringDecoder } from 'node:string_decoder';

/**
 * Newline-delimited JSON-RPC over a child process's stdio.
 *
 * Codex's app-server speaks this: one JSON object per line, bidirectional —
 * the server issues requests back to the client for approvals, so this is a
 * peer, not a client-only transport.
 */
export function createStdioJsonRpc({ child, onNotification, onServerRequest, onDiagnostic } = {}) {
  const pending = new Map();
  let nextId = 1;
  let buffer = '';
  let closed = false;

  // Pipe reads stop at arbitrary byte offsets, so a multi-byte UTF-8 code point
  // can straddle two chunks. Decoding each Buffer on its own (`String(chunk)`)
  // turns both halves into U+FFFD before the line is ever parsed, corrupting
  // long replies and diagnostics. One decoder per pipe holds the incomplete
  // tail until the bytes that finish it arrive; a chunk that is already a
  // string is left untouched. The two decoders are independent so stdout and
  // stderr can interleave without corrupting each other.
  const stdoutDecoder = new StringDecoder('utf8');
  const stderrDecoder = new StringDecoder('utf8');

  /** Append decoded stdout text and dispatch every newly completed line. */
  function readStdout(text) {
    buffer += text;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let message;
      try {
        message = JSON.parse(trimmed);
      } catch {
        // The server also prints human logs; a non-JSON line is not a protocol error.
        onDiagnostic?.({ message: trimmed });
        continue;
      }
      dispatch(message);
    }
  }

  child.stdout?.on('data', (chunk) => readStdout(stdoutDecoder.write(chunk)));
  // Flush the last partly decoded code point. Framing is newline-delimited, so
  // whatever remains in `buffer` was never terminated and is not a message.
  child.stdout?.on('end', () => readStdout(stdoutDecoder.end()));

  function emitStderr(text) {
    const trimmed = text.trim();
    if (trimmed) onDiagnostic?.({ message: trimmed });
  }

  child.stderr?.on('data', (chunk) => emitStderr(stderrDecoder.write(chunk)));
  child.stderr?.on('end', () => emitStderr(stderrDecoder.end()));

  /**
   * Every way this transport can die ends here. A dying child reports through
   * an asynchronous 'error' on its own stdio — `exit` has not fired yet, and
   * with no listener Node turns that into an uncaught exception that takes the
   * whole Gate down and every stream on it with the Gate.
   */
  function fail(reason) {
    if (closed) return;
    closed = true;
    onDiagnostic?.({ message: reason });
    for (const { reject } of pending.values()) reject(new Error(reason));
    pending.clear();
  }

  child.on('exit', (code) => fail(`app-server exited with code ${code}`));
  // Spawn failure (a missing binary) reports 'error', never 'exit'.
  child.on('error', (error) => fail(`app-server failed to start: ${error.message}`));
  child.stdin?.on?.('error', (error) => fail(`app-server stdin failed: ${error.message}`));

  function dispatch(message) {
    // A response to something we asked.
    if (message.id !== undefined && (message.result !== undefined || message.error !== undefined)) {
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) waiter.reject(Object.assign(new Error(message.error.message ?? 'app-server error'), {
        rpcCode: message.error.code,
      }));
      else waiter.resolve(message.result);
      return;
    }
    // A request from the server — approvals arrive this way and must be answered
    // or the agent blocks forever.
    if (message.id !== undefined && message.method) {
      Promise.resolve(onServerRequest?.(message))
        .then((result) => respond(message.id, { result: result ?? {} }))
        .catch((error) => respond(message.id, { error: { code: -32000, message: error.message } }));
      return;
    }
    if (message.method) onNotification?.(message);
  }

  function write(payload) {
    // `closed` is only set once 'exit' has been delivered, and a child can be
    // gone with its stdin still present: that write fails asynchronously, which
    // is the crash the stdin listener above exists to prevent.
    const stdin = child.stdin;
    if (closed || !stdin || stdin.destroyed || stdin.writable === false) {
      throw new Error('app-server is not running');
    }
    stdin.write(`${JSON.stringify(payload)}\n`);
  }

  function respond(id, body) {
    try {
      write({ jsonrpc: '2.0', id, ...body });
    } catch {
      // the process went away mid-turn; nothing useful to do
    }
  }

  return {
    request(method, params = {}, { timeoutMs = 120_000 } = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();
        pending.set(id, {
          resolve: (value) => { clearTimeout(timer); resolve(value); },
          reject: (error) => { clearTimeout(timer); reject(error); },
        });
        try {
          write({ jsonrpc: '2.0', id, method, params });
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          reject(error);
        }
      });
    },

    notify(method, params = {}) {
      write({ jsonrpc: '2.0', method, params });
    },

    close() {
      if (closed) return;
      closed = true;
      // A caller that closes the peer while a request is in flight (an aborted
      // usage read, say) must not sit until the request's own long deadline.
      for (const { reject } of pending.values()) reject(new Error('app-server is not running'));
      pending.clear();
    },
  };
}
