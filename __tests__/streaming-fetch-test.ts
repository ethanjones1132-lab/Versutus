import { HermesGatewayClient } from '@/lib/gateway/client';
import { isConnectionError, isUserAbort } from '@/lib/gateway/errors';
import { ManifestClient } from '@/lib/gateway/manifest-client';
import { createEnvironmentClient } from '@/lib/gateway/environment-client';
import { resetHostLookupMemoryForTests } from '@/lib/gateway/host-lookup';
import { CHAT_SEND_HEADER_DEADLINE_MS } from '@/lib/net/chat-header-deadline';
import {
  installStreamingFetch,
  installStreamingFetchHostFallback,
  resetStreamingFetchForTests,
  streamingFetch,
} from '@/lib/net/streaming-fetch';
import type { GatewayIdentity } from '@/lib/portal/identify';
import type { GatewayProfile } from '@/lib/gateway/types';

/**
 * React Native's global fetch is whatwg-fetch over XMLHttpRequest, whose
 * Response has no `body` at all — so `response.body?.getReader()` is undefined
 * and every SSE reader threw "No response body to stream" on device. Streaming
 * chat and the Shell tab could not work, however correctly the Gate streamed.
 *
 * The device half of that cannot be reproduced here: Node's fetch does expose a
 * readable body, which is exactly why the bug survived a green test suite. What
 * these lock down instead is the seam — that streaming call sites go through
 * the installed implementation rather than the global one.
 */

const PROFILE: GatewayProfile = {
  id: 'g1', name: 'Gate', url: 'http://gate.test:8760', kind: 'custom', token: 'k', createdAt: 0,
};

const IDENTITY: GatewayIdentity = {
  kind: 'custom',
  kindLabel: 'Custom — versutus-gate',
  auth: { schemes: ['bearer'], requiresToken: true, grantPath: '/.well-known/gateway/access' },
  manifest: {
    manifest: 'versutus-gateway/v1', kind: 'versutus-gate', name: 'Gate',
    auth: { schemes: ['bearer'], grantPath: '/.well-known/gateway/access' },
    transport: { primary: 'http' },
    endpoints: { chat: '/v1/chat/completions' },
    capabilities: { chat: true },
  },
  source: 'manifest',
  identifiedAt: 0,
};

function sseResponse(frames: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const f of frames) controller.enqueue(encoder.encode(f));
      controller.close();
    },
  }), { status: 200 });
}

beforeEach(() => {
  // The host-lookup failure memory is module-level; without this a marked
  // hostname from one test would reorder the next test's IPv4-first retry.
  resetHostLookupMemoryForTests();
});

afterEach(() => {
  // Back to the pristine state so tests cannot leak into each other. A bare
  // reinstall of globalThis.fetch would mask the uninstalled paths below.
  resetStreamingFetchForTests();
});

describe('streamingFetch', () => {
  test('delegates to the implementation the app installs', async () => {
    const calls: string[] = [];
    installStreamingFetch((async (url: string) => {
      calls.push(String(url));
      return new Response('ok', { status: 200 });
    }) as unknown as typeof globalThis.fetch);

    const res = await streamingFetch('http://example.test/stream');
    expect(await res.text()).toBe('ok');
    expect(calls).toEqual(['http://example.test/stream']);
  });

  test('resolves the implementation per call, not at import', async () => {
    // Capturing at module load is what broke mocking, and would silently pin
    // whichever fetch existed first at startup.
    installStreamingFetch((async () => new Response('first')) as unknown as typeof globalThis.fetch);
    installStreamingFetch((async () => new Response('second')) as unknown as typeof globalThis.fetch);
    expect(await (await streamingFetch('http://x.test')).text()).toBe('second');
  });

  test('a MagicDNS miss retries the advertised IPv4 on http', async () => {
    const calls: string[] = [];
    installStreamingFetch((async (url: string) => {
      calls.push(String(url));
      if (String(url).includes('my-pc.example.ts.net')) {
        throw new Error(
          'fetch failed: java.net.UnknownHostException: Unable to resolve host "my-pc.example.ts.net"',
        );
      }
      return new Response('ok', { status: 200 });
    }) as unknown as typeof globalThis.fetch);
    installStreamingFetchHostFallback('my-pc.example.ts.net', ['100.101.102.103']);

    const res = await streamingFetch('http://my-pc.example.ts.net:8760/v1/runs/r1/events');
    expect(await res.text()).toBe('ok');
    expect(calls).toEqual([
      'http://my-pc.example.ts.net:8760/v1/runs/r1/events',
      'http://100.101.102.103:8760/v1/runs/r1/events',
    ]);
  });

  // With two gateways, the fallback addresses belong to one PC. A lookup miss on
  // the other gateway must fail honestly, not retry against the first PC (and
  // hand it the other gateway's token).
  test("a lookup miss on another gateway never borrows this gateway's address", async () => {
    const calls: string[] = [];
    installStreamingFetch((async (url: string) => {
      calls.push(String(url));
      throw new Error('fetch failed: java.net.UnknownHostException: Unable to resolve host "otherpc.example.ts.net"');
    }) as unknown as typeof globalThis.fetch);
    installStreamingFetchHostFallback('my-pc.example.ts.net', ['100.101.102.103']);

    await expect(streamingFetch('http://otherpc.example.ts.net:8760/v1/runs/r1/events')).rejects.toThrow();
    expect(calls).toEqual(['http://otherpc.example.ts.net:8760/v1/runs/r1/events']);
  });

  test('does not rewrite an https URL onto an IP', async () => {
    const calls: string[] = [];
    installStreamingFetch((async (url: string) => {
      calls.push(String(url));
      throw new Error(
        'fetch failed: java.net.UnknownHostException: Unable to resolve host "my-pc.example.ts.net"',
      );
    }) as unknown as typeof globalThis.fetch);
    installStreamingFetchHostFallback('my-pc.example.ts.net', ['100.101.102.103']);

    await expect(
      streamingFetch('https://my-pc.example.ts.net:8760/v1/runs/r1/events'),
    ).rejects.toMatchObject({
      name: 'HostLookupError',
    });
    expect(calls).toEqual(['https://my-pc.example.ts.net:8760/v1/runs/r1/events']);
  });

  test('a lookup failure without an IPv4 fallback is a HostLookupError, not the Java exception', async () => {
    installStreamingFetch((async () => {
      throw new Error(
        'fetch failed: java.net.UnknownHostException: Unable to resolve host "my-pc.example.ts.net"',
      );
    }) as unknown as typeof globalThis.fetch);

    await expect(
      streamingFetch('http://my-pc.example.ts.net:8760/v1/runs/r1/events'),
    ).rejects.toMatchObject({
      name: 'HostLookupError',
      message: expect.stringMatching(/could not look up your PC's address/i),
    });
  });

  test('a refused token is not retried as a DNS miss', async () => {
    const fetchMock = jest.fn(async () => new Response('{"error":{"message":"Invalid API key"}}', { status: 401 }));
    installStreamingFetch(fetchMock as unknown as typeof globalThis.fetch);
    installStreamingFetchHostFallback('my-pc.example.ts.net', ['100.101.102.103']);

    const res = await streamingFetch('http://my-pc.example.ts.net:8760/v1/runs/r1/events');
    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('streaming call sites', () => {
  test('streamChat reads through the installed fetch, not the global one', async () => {
    let usedInstalled = false;
    installStreamingFetch((async () => {
      usedInstalled = true;
      return sseResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'to' } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'ken' } }] })}\n\n`,
        'data: [DONE]\n\n',
      ]);
    }) as unknown as typeof globalThis.fetch);

    const globalFetch = jest.spyOn(globalThis, 'fetch');
    const deltas: string[] = [];
    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const full = await client.streamChat([{ role: 'user', content: 'hi' }], (d) => deltas.push(d), {
      model: 'test/model',
    });

    expect(usedInstalled).toBe(true);
    expect(globalFetch).not.toHaveBeenCalled();
    // Arriving as separate deltas is the whole point — one block means no live feed.
    expect(deltas).toEqual(['to', 'ken']);
    expect(full).toBe('token');
    globalFetch.mockRestore();
  });

  test('the CLI run event stream reads through the installed fetch, not the global one', async () => {
    let usedInstalled = false;
    installStreamingFetch((async () => {
      usedInstalled = true;
      return sseResponse([
        `data: ${JSON.stringify({ type: 'run.started' })}\n\n`,
        `data: ${JSON.stringify({ type: 'run.output', payload: { text: 'pong', stream: 'stdout' } })}\n\n`,
        `data: ${JSON.stringify({ type: 'run.completed', payload: { exitCode: 0 } })}\n\n`,
      ]);
    }) as unknown as typeof globalThis.fetch);

    const globalFetch = jest.spyOn(globalThis, 'fetch');
    const client = new ManifestClient(PROFILE, IDENTITY, {});
    // Same wiring as production: gateway-provider.gatewayFetch hands the
    // environments section client.authorizedFetch, and streamRun reads the SSE
    // body off the response. On device a plain-fetch response has no body at
    // all, so this seam is what makes the streamed reply arrive — or not.
    const environments = createEnvironmentClient(
      async <T,>() => undefined as T,
      (path, init) => client.authorizedFetch(path, init),
    );
    const types: string[] = [];
    await environments.streamRun('env-1', 'r-1', (event) => types.push(event.type));

    expect(usedInstalled).toBe(true);
    expect(globalFetch).not.toHaveBeenCalled();
    expect(types).toEqual(['run.started', 'run.output', 'run.completed']);
    globalFetch.mockRestore();
  });

  test('the CLI run event stream retries advertised IPv4 after a MagicDNS miss', async () => {
    const calls: string[] = [];
    installStreamingFetch((async (url: string) => {
      calls.push(String(url));
      if (String(url).includes('my-pc.example.ts.net')) {
        throw new Error(
          'fetch failed: java.net.UnknownHostException: Unable to resolve host "my-pc.example.ts.net"',
        );
      }
      return sseResponse([
        `data: ${JSON.stringify({ type: 'run.started' })}\n\n`,
        `data: ${JSON.stringify({ type: 'run.completed', payload: { exitCode: 0 } })}\n\n`,
      ]);
    }) as unknown as typeof globalThis.fetch);

    const fixtureManifest = IDENTITY.manifest;
    if (!fixtureManifest) throw new Error('test fixture is missing a manifest');
    const identity: GatewayIdentity = {
      ...IDENTITY,
      manifest: {
        ...fixtureManifest,
        transport: { primary: 'http', ipv4: ['100.101.102.103'] },
      },
    };
    const client = new ManifestClient(
      { ...PROFILE, url: 'http://my-pc.example.ts.net:8760' },
      identity,
      {},
    );
    const environments = createEnvironmentClient(
      async <T,>() => undefined as T,
      (path, init) => client.authorizedFetch(path, init),
    );
    const types: string[] = [];
    await environments.streamRun('env-1', 'r-1', (event) => types.push(event.type));

    expect(types).toEqual(['run.started', 'run.completed']);
    expect(calls.some((url) => url.includes('my-pc.example.ts.net'))).toBe(true);
    expect(calls.some((url) => url.includes('100.101.102.103'))).toBe(true);
  });
});

describe('before any installation', () => {
  /**
   * Stands in for whatwg-fetch's Response under React Native — its prototype
   * has no `body` (the exact shape recorded in streaming-fetch.ts). This is
   * the half of the fb46406 bug that Node cannot reproduce by default: there
   * the global CAN stream, so a blind fallback was indistinguishable from a
   * correct one and every test stayed green while device streams came empty.
   */
  function bodylessResponseCtor(): { new (): Response } {
    const ctor = function (this: { bodyUsed: boolean }) {
      this.bodyUsed = false;
    } as unknown as { new (): Response };
    Object.defineProperty(ctor, 'prototype', { value: { bodyUsed: false } });
    return ctor;
  }

  function useDeviceClassGlobals(): () => void {
    const original = globalThis.Response;
    Object.defineProperty(globalThis, 'Response', {
      value: bodylessResponseCtor(),
      configurable: true,
      writable: true,
    });
    return () => {
      Object.defineProperty(globalThis, 'Response', {
        value: original,
        configurable: true,
        writable: true,
      });
    };
  }

  test('a device-class global fails named instead of returning a body-less response', async () => {
    const restoreGlobals = useDeviceClassGlobals();
    try {
      await expect(streamingFetch('http://x.test')).rejects.toThrow(/installStreamingFetch/);
    } finally {
      restoreGlobals();
    }
  });

  test('the misconfiguration is a rejected promise, never a synchronous throw', async () => {
    // The function is typed as `fetch`, so a caller may chain `.catch` on its
    // answer without a try/catch; a synchronous throw escapes that handler.
    const restoreGlobals = useDeviceClassGlobals();
    try {
      let answered: Promise<Response> | undefined;
      expect(() => {
        answered = streamingFetch('http://x.test');
      }).not.toThrow();
      await expect(answered).rejects.toThrow(/installStreamingFetch/);
    } finally {
      restoreGlobals();
    }
  });

  test('an uninstalled call still rides the global fetch where the global can stream', async () => {
    // Node/web: undici's Response exposes `body`, so delegation stays correct.
    const globalFetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'));
    try {
      const res = await streamingFetch('http://x.test');
      expect(await res.text()).toBe('ok');
      expect(globalFetch).toHaveBeenCalledTimes(1);
    } finally {
      globalFetch.mockRestore();
    }
  });

  test('resetting returns to the pristine delegate-to-global state', async () => {
    installStreamingFetch((async () => new Response('installed')) as unknown as typeof globalThis.fetch);
    expect(await (await streamingFetch('http://x.test')).text()).toBe('installed');

    resetStreamingFetchForTests();
    const globalFetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('global'));
    try {
      expect(await (await streamingFetch('http://x.test')).text()).toBe('global');
      expect(globalFetch).toHaveBeenCalledTimes(1);
    } finally {
      globalFetch.mockRestore();
    }
  });

  test('streamChat refuses to run uninstalled on a device-class fetch instead of bubbling silence', async () => {
    const restoreGlobals = useDeviceClassGlobals();
    try {
      const client = new ManifestClient(PROFILE, IDENTITY, {});
      await expect(
        client.streamChat([{ role: 'user', content: 'hi' }], () => undefined, {
          model: 'test/model',
        }),
      ).rejects.toThrow(/installStreamingFetch/);
    } finally {
      restoreGlobals();
    }
  });
});

/**
 * VS-224: the chat POST had no deadline before the response HEADERS.
 *
 * The Gate holds SSE headers while it waits for its provider, so on a link that
 * died inside that window the send never settled at all: `isSendingRef` and
 * `abortControllerRef` stayed set, `resumeRunningTurns` returned early because a
 * turn looked live, the composer stayed locked and no error was ever shown. The
 * send now gets a header deadline just past the Gate's own 120 s upstream
 * bound, and an abort of the request it owns, so the provider's existing arms
 * (connection error → interrupted bubble, journal recovery, `finally` clearing
 * the busy flags) can run.
 */
describe('a chat send whose response headers never arrive', () => {
  const clients: [string, () => HermesGatewayClient | ManifestClient][] = [
    ['Hermes', () => new HermesGatewayClient({ ...PROFILE, kind: 'hermes' }, {})],
    ['manifest', () => new ManifestClient(PROFILE, IDENTITY, {})],
  ];

  /** Let every microtask of a send start or unwind before timers are stepped. */
  async function flush(): Promise<void> {
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
  }

  /**
   * The in-flight registry is private to both clients. Read through the field
   * rather than adding a test-only accessor: a rename makes this throw here
   * instead of quietly reporting zero for a map that is no longer the one the
   * send writes to.
   */
  function pendingTurnCount(client: HermesGatewayClient | ManifestClient): number {
    return (client as unknown as { pendingRuns: Map<string, unknown> }).pendingRuns.size;
  }

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test.each(clients)(
    '%s rejects inside the bound and leaves no busy turn behind',
    async (_name, makeClient) => {
      let sent: AbortSignal | null | undefined;
      installStreamingFetch((async (_input: unknown, init: { signal?: AbortSignal }) => {
        sent = init?.signal;
        // The half-open path this is about: the request left, and nothing ever
        // comes back — not even headers.
        return new Promise<Response>(() => undefined);
      }) as unknown as typeof globalThis.fetch);

      const client = makeClient();
      const timersBefore = jest.getTimerCount();
      let failure: Error | undefined;
      // Watched from the moment it is handed over, so a send that never settles
      // is the test timing out rather than an unhandled rejection taking the
      // worker with it.
      const turn = client
        .streamChat([{ role: 'user', content: 'hi' }], () => undefined, { model: 'm' })
        .catch((error: Error) => {
          failure = error;
          return '';
        });
      await flush();

      expect(sent?.aborted).toBe(false);
      // Still waiting for headers, and its controller is what a cancel and a
      // disconnect would hold: this is the state that used to last forever.
      jest.advanceTimersByTime(CHAT_SEND_HEADER_DEADLINE_MS - 1);
      await flush();
      expect(failure).toBeUndefined();
      expect(pendingTurnCount(client)).toBe(1);

      // One millisecond past the phone's own bound (which is already past the
      // Gate's 120 s upstream one): the send must settle by itself.
      jest.advanceTimersByTime(1);
      await turn;

      expect(failure).toBeInstanceOf(Error);
      // The provider's connection arm is what shows an interrupted bubble, runs
      // journal recovery and clears the busy flags; a generic error would not.
      expect(isConnectionError(failure)).toBe(true);
      // And it is not a stop: an abort-shaped failure would have the provider
      // remove the bubble instead of keeping it for recovery.
      expect(isUserAbort(failure)).toBe(false);
      expect(failure?.message).toMatch(/timed out/i);
      // The request itself was cancelled rather than merely abandoned.
      expect(sent?.aborted).toBe(true);
      // Nothing is left for a later disconnect to abort, and no timer outlives
      // the send it was watching.
      expect(pendingTurnCount(client)).toBe(0);
      expect(jest.getTimerCount()).toBe(timersBefore);
    },
  );

  test.each(clients)('%s still lets the caller abort first', async (_name, makeClient) => {
    let sent: AbortSignal | null | undefined;
    installStreamingFetch((async (_input: unknown, init: { signal?: AbortSignal }) => {
      sent = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        sent?.addEventListener(
          'abort',
          () => {
            const error = new Error('The operation was aborted.');
            error.name = 'AbortError';
            reject(error);
          },
          { once: true },
        );
      });
    }) as unknown as typeof globalThis.fetch);

    const client = makeClient();
    const caller = new AbortController();
    const timersBefore = jest.getTimerCount();
    let failure: Error | undefined;
    const turn = client
      .streamChat([{ role: 'user', content: 'hi' }], () => undefined, {
        model: 'm',
        signal: caller.signal,
      })
      .catch((error: Error) => {
        failure = error;
        return '';
      });
    await flush();
    expect(sent?.aborted).toBe(false);

    caller.abort();
    await turn;

    // A stop, not a timeout. The deadline never calls the caller's abort a
    // timeout of its own, and the caller's signal has to reach the request
    // unchanged so Stop keeps working while the Gate holds the headers.
    expect(isUserAbort(failure)).toBe(true);
    expect(sent?.aborted).toBe(true);
    expect(pendingTurnCount(client)).toBe(0);
    // The bound never fired — the abort settled the send now, not 130 s later.
    expect(jest.getTimerCount()).toBe(timersBefore);
  });

  test.each(clients)(
    '%s clears the deadline once headers arrive and still streams the turn',
    async (_name, makeClient) => {
      installStreamingFetch((async () =>
        sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\n`,
          'data: [DONE]\n\n',
        ])) as unknown as typeof globalThis.fetch);

      const client = makeClient();
      const timersBefore = jest.getTimerCount();
      const deltas: string[] = [];
      await expect(
        client.streamChat([{ role: 'user', content: 'hi' }], (delta) => deltas.push(delta), {
          model: 'm',
        }),
      ).resolves.toBe('ok');

      expect(deltas).toEqual(['ok']);
      // No header bound is left armed to cut a body streamed after the headers:
      // that body is the turn, and its own watchdog is what watches it.
      expect(jest.getTimerCount()).toBe(timersBefore);
      jest.advanceTimersByTime(CHAT_SEND_HEADER_DEADLINE_MS * 2);
      await flush();
      expect(deltas).toEqual(['ok']);
    },
  );
});
