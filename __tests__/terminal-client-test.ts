import { bytesToBase64, utf8Encode } from '@/lib/encoding';
import { installStreamingFetch, resetStreamingFetchForTests } from '@/lib/net/streaming-fetch';
import { isRelayUrl } from '@/lib/relay/registry';
import { fetchTerminalHistory, openTerminalSession, resizeTerminal, sendTerminalInput } from '@/lib/terminal/client';
import { parseTerminalSseEvent } from '@/lib/terminal/sse';

function b64(text: string): string {
  return bytesToBase64(utf8Encode(text));
}

function terminalSseResponse(frames: string[], close = true) {
  const body = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      for (const frame of frames) controller.enqueue(enc.encode(frame));
      if (close) controller.close();
    },
  });
  return { ok: true, status: 200, body } as unknown as Response;
}

async function flushPump() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

test('a truncated JSON session frame is skipped, not a shell error', () => {
  expect(parseTerminalSseEvent({ event: 'session', data: '{' })).toEqual({ kind: 'skip' });
  expect(parseTerminalSseEvent({ event: 'session', data: '{"sid":' })).toEqual({ kind: 'skip' });
});

test('a truncated JSON error frame is skipped, not a shell error', () => {
  expect(parseTerminalSseEvent({ event: 'error', data: '{' })).toEqual({ kind: 'skip' });
  expect(parseTerminalSseEvent({ event: 'error', data: '{"error":' })).toEqual({ kind: 'skip' });
});

test('a truncated JSON exit frame is skipped, not an exit', () => {
  expect(parseTerminalSseEvent({ event: 'exit', data: '{' })).toEqual({ kind: 'skip' });
  expect(parseTerminalSseEvent({ event: 'exit', data: '{"code":' })).toEqual({ kind: 'skip' });
});

test('a non-object JSON payload on a named event is skipped', () => {
  expect(parseTerminalSseEvent({ event: 'session', data: 'null' })).toEqual({ kind: 'skip' });
  expect(parseTerminalSseEvent({ event: 'error', data: '[]' })).toEqual({ kind: 'skip' });
  expect(parseTerminalSseEvent({ event: 'exit', data: '42' })).toEqual({ kind: 'skip' });
});

test('a well-formed session frame still yields the sid', () => {
  expect(parseTerminalSseEvent({ event: 'session', data: '{"sid":"sid-1"}' })).toEqual({
    kind: 'sid',
    sid: 'sid-1',
    // An older Gate names no mode: that is line mode.
    mode: 'line',
  });
});

test('a refused open still reports the error', () => {
  expect(
    parseTerminalSseEvent({
      event: 'session',
      data: '{"error":"too many terminal sessions open (limit 8)"}',
    }),
  ).toEqual({
    kind: 'error',
    message: 'too many terminal sessions open (limit 8)',
  });
});

test('a well-formed error frame still reports the error', () => {
  expect(parseTerminalSseEvent({ event: 'error', data: '{"error":"ENOENT: no shell"}' })).toEqual({
    kind: 'error',
    message: 'ENOENT: no shell',
  });
});

test('a well-formed error frame with no message still names a terminal error', () => {
  expect(parseTerminalSseEvent({ event: 'error', data: '{}' })).toEqual({
    kind: 'error',
    message: 'Terminal error',
  });
});

test('a well-formed exit frame still reports the code', () => {
  expect(parseTerminalSseEvent({ event: 'exit', data: '{"code":3}' })).toEqual({
    kind: 'exit',
    code: 3,
  });
});

test('an exit frame with no code is a zero exit', () => {
  expect(parseTerminalSseEvent({ event: 'exit', data: '{}' })).toEqual({ kind: 'exit', code: 0 });
});

test('an unnamed frame is decoded as output', () => {
  expect(parseTerminalSseEvent({ data: b64('hello\n') })).toEqual({
    kind: 'output',
    chunk: 'hello\n',
  });
});

test('a skip does not prevent the next well-formed frame from applying', () => {
  expect(parseTerminalSseEvent({ event: 'error', data: '{' })).toEqual({ kind: 'skip' });
  expect(parseTerminalSseEvent({ data: b64('still here\n') })).toEqual({
    kind: 'output',
    chunk: 'still here\n',
  });
  expect(parseTerminalSseEvent({ event: 'session', data: '{"sid":"sid-2"}' })).toEqual({
    kind: 'sid',
    sid: 'sid-2',
    // An older Gate names no mode: that is line mode.
    mode: 'line',
  });
});

describe('terminal stream close', () => {
  afterEach(() => resetStreamingFetchForTests());

  test('a clean end-of-stream with no exit frame fires onClose', async () => {
    const onClose = jest.fn();
    installStreamingFetch((async () =>
      terminalSseResponse(['event: session\ndata: {"sid":"sid-1"}\n\n'])) as unknown as typeof globalThis.fetch);

    const session = await openTerminalSession('ws://127.0.0.1:8760', {
      onOutput: jest.fn(),
      onError: jest.fn(),
      onExit: jest.fn(),
      onClose,
    });
    await flushPump();

    expect(session.sid).toBe('sid-1');
    expect(onClose).toHaveBeenCalledTimes(1);
    session.close();
  });

  test('an exit frame suppresses the close notification', async () => {
    const onClose = jest.fn();
    const onExit = jest.fn();
    installStreamingFetch((async () =>
      terminalSseResponse([
        'event: session\ndata: {"sid":"sid-1"}\n\n',
        'event: exit\ndata: {"code":0}\n\n',
      ])) as unknown as typeof globalThis.fetch);

    const session = await openTerminalSession('ws://127.0.0.1:8760', {
      onOutput: jest.fn(),
      onError: jest.fn(),
      onExit,
      onClose,
    });
    await flushPump();

    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    session.close();
  });

  test('an intentional close does not fire onClose', async () => {
    const onClose = jest.fn();
    installStreamingFetch((async () =>
      terminalSseResponse(['event: session\ndata: {"sid":"sid-1"}\n\n'], false)) as unknown as typeof globalThis.fetch);

    const session = await openTerminalSession('ws://127.0.0.1:8760', {
      onOutput: jest.fn(),
      onError: jest.fn(),
      onExit: jest.fn(),
      onClose,
    });
    session.close();
    await flushPump();

    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('sendTerminalInput', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    (globalThis as { fetch: unknown }).fetch = realFetch;
    jest.useRealTimers();
    resetStreamingFetchForTests();
  });

  test('three sends back to back are dispatched in order', async () => {
    const calls: string[] = [];
    let releaseFirst!: (response: Response) => void;
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { data: string };
      calls.push(body.data);
      if (body.data === 'one') {
        // The first send stays in flight until released: a bare-fetch
        // implementation would already have dispatched the later two.
        return new Promise<Response>((resolve) => {
          releaseFirst = resolve;
        });
      }
      return Promise.resolve({ ok: true, status: 200 } as unknown as Response);
    });

    // Issue all three without awaiting: the per-session queue must preserve order.
    const first = sendTerminalInput('ws://127.0.0.1:8760', 'sid-order', 'one');
    const second = sendTerminalInput('ws://127.0.0.1:8760', 'sid-order', 'two');
    const third = sendTerminalInput('ws://127.0.0.1:8760', 'sid-order', 'three');
    await flushPump();

    // The later sends queue behind the first instead of dispatching at once.
    expect(calls).toEqual(['one']);

    releaseFirst({ ok: true, status: 200 } as unknown as Response);
    await Promise.all([first, second, third]);

    expect(calls).toEqual(['one', 'twothree']);
  });

  test('a failed send drops the payloads queued behind it', async () => {
    const calls: string[] = [];
    let rejectFirst!: (reason: unknown) => void;
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { data: string };
      calls.push(body.data);
      if (body.data === 'first') {
        // The first send stays in flight until rejected.
        return new Promise<Response>((_resolve, reject) => {
          rejectFirst = reject;
        });
      }
      return Promise.resolve({ ok: true, status: 200 } as unknown as Response);
    });

    const first = sendTerminalInput('ws://127.0.0.1:8760', 'sid-reject', 'first');
    const second = sendTerminalInput('ws://127.0.0.1:8760', 'sid-reject', 'second');
    await flushPump();

    // The second send queues behind the first and waits, rejected or not.
    expect(calls).toEqual(['first']);

    rejectFirst(new TypeError('fetch failed: Network request failed'));
    await expect(first).rejects.toThrow('Network request failed');
    // The queued payload could be minutes stale by the time it dispatched: it
    // is refused instead, and never reaches the transport.
    await expect(second).rejects.toThrow(/Terminal input dropped: an earlier send for this session failed/);
    await flushPump();
    expect(calls).toEqual(['first']);
  });

  test('a send issued after a failure starts a fresh queue and dispatches', async () => {
    const calls: string[] = [];
    let rejectFirst!: (reason: unknown) => void;
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { data: string };
      calls.push(body.data);
      if (body.data === 'first') {
        return new Promise<Response>((_resolve, reject) => {
          rejectFirst = reject;
        });
      }
      return Promise.resolve({ ok: true, status: 200 } as unknown as Response);
    });

    const first = sendTerminalInput('ws://127.0.0.1:8760', 'sid-retry', 'first');
    const second = sendTerminalInput('ws://127.0.0.1:8760', 'sid-retry', 'second');
    rejectFirst(new TypeError('fetch failed: Network request failed'));
    await Promise.all([first.catch(() => undefined), second.catch(() => undefined)]);
    await flushPump();
    expect(calls).toEqual(['first']);

    // An explicit new send after the failure settles heals the session: its
    // queue is fresh, and the next send behind it still runs in order.
    const fresh = sendTerminalInput('ws://127.0.0.1:8760', 'sid-retry', 'fresh');
    const after = sendTerminalInput('ws://127.0.0.1:8760', 'sid-retry', 'after');
    await Promise.all([fresh, after]);
    expect(calls).toEqual(['first', 'fresh', 'after']);
  });

  test('a stalled send times out and drops the payloads queued behind it', async () => {
    jest.useFakeTimers();
    const calls: string[] = [];
    const signals: AbortSignal[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { data: string };
      calls.push(body.data);
      signals.push(init.signal!);
      // Never settles: the transport is hung, and the abort timer is the only
      // way out.
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('canceled')));
      });
    });

    const first = sendTerminalInput('ws://127.0.0.1:8760', 'sid-stall', 'first');
    const second = sendTerminalInput('ws://127.0.0.1:8760', 'sid-stall', 'second');
    const assertion = expect(first).rejects.toThrow('Terminal input timed out');
    // Attach the dropped-payload assertion before the timers advance: the drop
    // settles the same tick the timeout fires, and an unhooked rejection would
    // be reported as unhandled and fail this test instead of asserting.
    const dropped = expect(second).rejects.toThrow(/Terminal input dropped/);
    await jest.advanceTimersByTimeAsync(15_000);
    await assertion;
    // The hung transport holds the queue: the payload queued behind it is
    // stale by now and must not reach the shell.
    await dropped;
    expect(signals[0]?.aborted).toBe(true);
    expect(calls).toEqual(['first']);
  });

  /** A transport that answers when told to, recording what each request carried. */
  function slowTransport() {
    const calls: string[] = [];
    const held: { resolve: (response: Response) => void; reject: (reason: unknown) => void }[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      calls.push((JSON.parse(String(init.body)) as { data: string }).data);
      return new Promise<Response>((resolve, reject) => held.push({ resolve, reject }));
    });
    return { calls, held, ok: () => held.shift()!.resolve({ ok: true, status: 200 } as unknown as Response) };
  }

  test('200 keys typed at once all arrive, in order, in a handful of requests', async () => {
    const { calls, held, ok } = slowTransport();
    const keys = Array.from({ length: 200 }, (_, i) => String.fromCharCode(97 + (i % 26)));
    const sent = keys.map((key) => sendTerminalInput('ws://127.0.0.1:8760', 'sid-fast', key));
    const all = Promise.all(sent);
    for (let i = 0; i < 10; i++) {
      await flushPump();
      if (held.length) ok();
    }
    await all;
    expect(calls.join('')).toBe(keys.join(''));
    expect(calls.length).toBeLessThanOrEqual(3);
  });

  test('a failed request sends nothing that was waiting behind it, not the Enter either', async () => {
    const { calls, held, ok } = slowTransport();
    const first = sendTerminalInput('ws://127.0.0.1:8760', 'sid-mid', 'g');
    const joined = ['i', 't'].map((key) => sendTerminalInput('ws://127.0.0.1:8760', 'sid-mid', key));
    await flushPump();
    ok();
    await first;
    await flushPump();
    expect(calls).toEqual(['g', 'it']);
    const behind = [' ', '\r'].map((key) => sendTerminalInput('ws://127.0.0.1:8760', 'sid-mid', key));
    const settled = Promise.allSettled([...joined, ...behind]);
    held.shift()!.reject(new TypeError('Network request failed'));
    expect((await settled).map((result) => result.status)).toEqual(['rejected', 'rejected', 'rejected', 'rejected']);
    await flushPump();
    expect(calls).toEqual(['g', 'it']);
  });

  test('waiting text is bounded by size, each request stays small, and nothing follows an overflow', async () => {
    const { calls, held, ok } = slowTransport();
    const first = sendTerminalInput('ws://127.0.0.1:8760', 'sid-big', 'a');
    const paste = 'x'.repeat(40_000);
    const waiting = [sendTerminalInput('ws://127.0.0.1:8760', 'sid-big', paste)];
    const settled = Promise.allSettled(waiting);
    const excess = sendTerminalInput('ws://127.0.0.1:8760', 'sid-big', paste);
    await expect(excess).rejects.toThrow(/too much typed text is waiting/i);
    expect((await settled)[0].status).toBe('rejected');
    await flushPump();
    ok();
    await first;
    await flushPump();
    expect(calls).toEqual(['a']);
    // A long paste on a quiet line goes whole, in pieces the Gate takes.
    const long = sendTerminalInput('ws://127.0.0.1:8760', 'sid-big', paste);
    for (let i = 0; i < 5; i++) {
      await flushPump();
      if (held.length) ok();
    }
    await long;
    expect(calls.slice(1).join('')).toBe(paste);
  });

  test('closing the session retires queued input but not the in-flight send', async () => {
    installStreamingFetch((async () =>
      terminalSseResponse([
        'event: session\ndata: {"sid":"sid-close-queue"}\n\n',
      ])) as unknown as typeof globalThis.fetch);
    const calls: string[] = [];
    let releaseFirst!: (response: Response) => void;
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { data: string };
      calls.push(body.data);
      if (body.data === 'one') {
        return new Promise<Response>((resolve) => {
          releaseFirst = resolve;
        });
      }
      return Promise.resolve({ ok: true, status: 200 } as unknown as Response);
    });

    const session = await openTerminalSession('ws://127.0.0.1:8760', {
      onOutput: jest.fn(),
      onError: jest.fn(),
      onExit: jest.fn(),
      onClose: jest.fn(),
    });
    const first = sendTerminalInput('ws://127.0.0.1:8760', session.sid, 'one');
    const second = sendTerminalInput('ws://127.0.0.1:8760', session.sid, 'two');
    await flushPump();
    expect(calls).toEqual(['one']);

    session.close();
    // Unsent work for a closed session is retired, not replayed into a shell
    // that no longer exists.
    await expect(second).rejects.toThrow(/Terminal input dropped: the terminal session was closed/);

    // The send already in flight is untouched by close and still completes.
    releaseFirst({ ok: true, status: 200 } as unknown as Response);
    await first;
    await flushPump();
    expect(calls).toEqual(['one']);
  });

  test('queues for different sessions and gateways stay independent', async () => {
    const calls: string[] = [];
    let releaseA!: (response: Response) => void;
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { data: string };
      calls.push(body.data);
      if (body.data === 'a-one') {
        return new Promise<Response>((resolve) => {
          releaseA = resolve;
        });
      }
      return Promise.resolve({ ok: true, status: 200 } as unknown as Response);
    });

    // One session stalls; another session on the same gateway, and the same
    // session id on another gateway, must not wait behind it.
    sendTerminalInput('ws://127.0.0.1:8760', 'sid-share', 'a-one');
    const otherSession = sendTerminalInput('ws://127.0.0.1:8760', 'sid-other', 'b-one');
    const otherGateway = sendTerminalInput('ws://127.0.0.2:8760', 'sid-share', 'c-one');
    await flushPump();
    expect(calls).toEqual(['a-one', 'b-one', 'c-one']);

    releaseA({ ok: true, status: 200 } as unknown as Response);
    await otherSession;
    await otherGateway;
    expect(calls).toEqual(['a-one', 'b-one', 'c-one']);
  });

  test('a send times out and aborts', async () => {
    jest.useFakeTimers();
    const signals: AbortSignal[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      signals.push(init.signal!);
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('canceled')));
      });
    });

    const pending = sendTerminalInput('ws://127.0.0.1:8760', 'sid-timeout', 'data');
    const assertion = expect(pending).rejects.toThrow('Terminal input timed out');
    await jest.advanceTimersByTimeAsync(15_000);
    await assertion;
    expect(signals[0]?.aborted).toBe(true);
  });

  test('an accepted send releases the response body', async () => {
    let cancelled = false;
    (globalThis as { fetch: unknown }).fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        body: {
          cancel: () => {
            cancelled = true;
            return Promise.resolve();
          },
        },
      } as unknown as Response),
    );

    await sendTerminalInput('ws://127.0.0.1:8760', 'sid-body', 'data');
    // Only the status was needed: the native connection must not stay open
    // until GC, and the 15s abort timer has already been cleared by then.
    expect(cancelled).toBe(true);
  });

  test('a refused send releases the response body too', async () => {
    let cancelled = false;
    (globalThis as { fetch: unknown }).fetch = jest.fn(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        body: {
          cancel: () => {
            cancelled = true;
            return Promise.resolve();
          },
        },
      } as unknown as Response),
    );

    await expect(
      sendTerminalInput('ws://127.0.0.1:8760', 'sid-refused-body', 'data'),
    ).rejects.toThrow('Terminal input failed (500)');
    expect(cancelled).toBe(true);
  });
});

// `"wss://host".replace(/^wss:/, "https://")` made `https:////host`. fetch
// forgives that; the relay matcher does not, so the terminal left the relay and
// the phone tried to look up a `.invalid` name.
describe('terminal addresses for a Gate behind the relay', () => {
  const base = `https://${'a1'.repeat(16)}.relay.versutus.invalid`;
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    resetStreamingFetchForTests();
  });

  it('keeps every terminal request on an address the relay recognises', async () => {
    const urls: string[] = [];
    const record = jest.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return String(input).includes('/stream')
        ? terminalSseResponse(['event: session\ndata: {"sid":"s1"}\n\n'], false)
        : ({ ok: true, status: 200, json: async () => ({}), text: async () => '' } as unknown as Response);
    });
    installStreamingFetch(record as unknown as typeof globalThis.fetch);
    globalThis.fetch = record as unknown as typeof globalThis.fetch;

    const session = await openTerminalSession(base, { onOutput() {}, onError() {}, onExit() {}, onClose() {} });
    await sendTerminalInput(base, session.sid, 'ls\n');
    await resizeTerminal(base, session.sid, 80, 24);
    await fetchTerminalHistory(base, session.sid);
    session.close();

    expect(urls).toHaveLength(4);
    for (const url of urls) {
      expect(url.startsWith(`${base}/v1/terminal/`)).toBe(true);
      expect(isRelayUrl(url)).toBe(true);
    }
  });
});
