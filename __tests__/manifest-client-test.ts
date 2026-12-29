import { ManifestClient } from '@/lib/gateway/manifest-client';
import { isAuthRejection } from '@/lib/gateway/errors';
import { HEALTH_INTERVAL_MS } from '@/lib/gateway/connection-monitor';
import type { GatewayIdentity } from '@/lib/portal/identify';
import type { GatewayProfile } from '@/lib/gateway/types';

const PROFILE: GatewayProfile = {
  id: 'g1',
  name: 'Test gate',
  url: 'http://gate.test:8760',
  kind: 'custom',
  token: 'k',
  createdAt: 0,
};

const IDENTITY: GatewayIdentity = {
  kind: 'custom',
  kindLabel: 'Custom — versutus-gate',
  auth: { schemes: ['bearer'], requiresToken: true, grantPath: '/.well-known/gateway/access' },
  manifest: {
    manifest: 'versutus-gateway/v1',
    kind: 'versutus-gate',
    name: 'Test Gate',
    auth: { schemes: ['bearer'], grantPath: '/.well-known/gateway/access' },
    transport: { primary: 'http' },
    endpoints: { health: '/health', models: '/v1/models', chat: '/v1/chat/completions' },
    capabilities: { chat: true, models: true },
  },
  source: 'manifest',
  identifiedAt: 0,
};

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(body)),
  } as unknown as Response;
}

function clientWithEndpoints(endpoints: Record<string, string>, supportsVoicePolicy = false) {
  const identity: GatewayIdentity = {
    ...IDENTITY,
    manifest: {
      ...IDENTITY.manifest!,
      endpoints,
      ...(supportsVoicePolicy ? { voiceTurnPolicy: 'per-tool-tap-v1' as const } : {}),
    },
  };
  return new ManifestClient(PROFILE, identity, {});
}

describe('ManifestClient', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    jest.useRealTimers();
    (globalThis as { fetch: unknown }).fetch = realFetch;
  });
  beforeEach(() => jest.useFakeTimers());

  test('connects by resolving health and models from manifest endpoints, not hardcoded paths', async () => {
    const calls: string[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/health')) return Promise.resolve(jsonResponse({ status: 'ok' }));
      if (url.endsWith('/v1/models')) return Promise.resolve(jsonResponse({ data: [{ id: 'm1', object: 'model' }] }));
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await client.connect();

    expect(client.connectionStatus).toBe('connected');
    expect(calls.some((u) => u.endsWith('/health'))).toBe(true);
    client.disconnect();
  });

  test('throws a named error when the manifest has no health endpoint', async () => {
    const identityNoHealth: GatewayIdentity = {
      ...IDENTITY,
      manifest: { ...IDENTITY.manifest!, endpoints: { models: '/v1/models' } },
    };
    const client = new ManifestClient(PROFILE, identityNoHealth, {});
    await expect(client.connect()).rejects.toThrow(/health/i);
  });

  test('getModels resolves from the manifest-declared models endpoint', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/health')) return Promise.resolve(jsonResponse({ status: 'ok' }));
      if (url.endsWith('/v1/models')) {
        return Promise.resolve(jsonResponse({ data: [{ id: 'claude-opus-5', object: 'model' }] }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await client.connect();
    const models = await client.getModels();
    expect(models).toEqual([{ id: 'claude-opus-5', object: 'model' }]);
    client.disconnect();
  });

  test('getCapabilities synthesizes a snapshot from the manifest, not a live endpoint', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/health')) return Promise.resolve(jsonResponse({ status: 'ok' }));
      if (url.endsWith('/v1/models')) return Promise.resolve(jsonResponse({ data: [] }));
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await client.connect();
    const caps = await client.getCapabilities();
    expect(caps.features.chat).toBe(true);
    expect(caps.features.models).toBe(true);
    client.disconnect();
  });

  test('a rejected models call surfaces as an auth failure, matching HermesGatewayClient', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/health')) return Promise.resolve(jsonResponse({ status: 'ok' }));
      if (url.endsWith('/v1/models')) {
        return Promise.resolve(jsonResponse({ error: { message: 'Invalid token' } }, 401));
      }
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await expect(client.connect()).rejects.toThrow(/token/i);
    client.disconnect();
  });

  test('connect reports the health transport error instead of a blank no-response', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn(() =>
      Promise.reject(new TypeError('Network request failed')),
    );
    const errors: string[] = [];
    const client = new ManifestClient(PROFILE, IDENTITY, {
      onError: (message) => errors.push(message),
    });
    await client.connect();
    expect(errors.some((message) => /Network request failed/i.test(message))).toBe(true);
    client.disconnect();
  });

  // SPD-1c: the connect-time proof that a token is accepted used to be the whole
  // model catalogue. On a Gate `/v1/models` aggregates every provider and every
  // backend and can start backends to do it — a full read on the critical path
  // of every connect to ask a yes/no.
  test('the auth proof takes the cheapest advertised route, not the catalogue', async () => {
    const calls: string[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      calls.push(url);
      return Promise.resolve(jsonResponse({ data: [] }));
    });

    const client = clientWithEndpoints({
      health: '/health',
      environments: '/v1/environments',
      providers: '/v1/providers',
      models: '/v1/models',
    });
    await client.connect();

    expect(client.connectionStatus).toBe('connected');
    expect(calls.some((url) => url.endsWith('/v1/environments'))).toBe(true);
    expect(calls.some((url) => url.endsWith('/v1/providers'))).toBe(false);
    expect(calls.some((url) => url.endsWith('/v1/models'))).toBe(false);
    client.disconnect();
  });

  test('a manifest without environments falls back to providers, then to models', async () => {
    const providersOnly: string[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      providersOnly.push(String(input));
      return Promise.resolve(jsonResponse({ data: [] }));
    });
    const providersClient = clientWithEndpoints({
      health: '/health',
      providers: '/v1/providers',
      models: '/v1/models',
    });
    await providersClient.connect();
    expect(providersOnly.some((url) => url.endsWith('/v1/providers'))).toBe(true);
    expect(providersOnly.some((url) => url.endsWith('/v1/models'))).toBe(false);
    providersClient.disconnect();

    const modelsOnly: string[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      modelsOnly.push(String(input));
      return Promise.resolve(jsonResponse({ data: [] }));
    });
    const modelsClient = clientWithEndpoints({ health: '/health', models: '/v1/models' });
    await modelsClient.connect();
    expect(modelsOnly.filter((url) => url.endsWith('/v1/models'))).toHaveLength(1);
    modelsClient.disconnect();
  });

  test('a refusal from the cheapest route still surfaces as an auth failure', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/health')) return Promise.resolve(jsonResponse({ status: 'ok' }));
      return Promise.resolve(jsonResponse({ error: { message: 'Invalid token' } }, 401));
    });

    const client = clientWithEndpoints({
      health: '/health',
      environments: '/v1/environments',
      models: '/v1/models',
    });
    await expect(client.connect()).rejects.toThrow(/token/i);
    expect(client.authRejected).toBe(true);
    client.disconnect();
  });

  test('a probe that fails for any other reason does not block connect', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/health')) return Promise.resolve(jsonResponse({ status: 'ok' }));
      if (url.endsWith('/v1/environments')) return Promise.resolve(jsonResponse({}, 503));
      return Promise.resolve(jsonResponse({ data: [] }));
    });

    const client = clientWithEndpoints({
      health: '/health',
      environments: '/v1/environments',
      models: '/v1/models',
    });
    await client.connect();
    expect(client.connectionStatus).toBe('connected');
    expect(client.authRejected).toBe(false);
    client.disconnect();
  });

  test('a busy gate keeps answering root-origin traffic without being declared down', async () => {
    let healthUp = true;
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return healthUp
          ? Promise.resolve(jsonResponse({ status: 'ok' }))
          : Promise.reject(new TypeError('timed out'));
      }
      if (url.endsWith('/v1/models')) {
        return Promise.resolve(jsonResponse({ data: [{ id: 'm1', object: 'model' }] }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    const statuses: string[] = [];
    const client = new ManifestClient(PROFILE, IDENTITY, {
      onStatus: (status) => statuses.push(status),
    });
    await client.connect();
    expect(client.connectionStatus).toBe('connected');
    statuses.length = 0;

    // The gate turns busy: every /health probe times out while real work
    // (models, bots, groups, sessions, runs) keeps being served off the
    // root origin.
    healthUp = false;
    await jest.advanceTimersByTimeAsync(HEALTH_INTERVAL_MS); // tick 1: first silent failure
    await jest.advanceTimersByTimeAsync(20_000);
    await client.getModels(); // the gate answers us 10s before tick 2
    await jest.advanceTimersByTimeAsync(10_000); // tick 2

    // The down-decision must weigh BOTH transports. Before the dual-transport
    // fix the monitor only saw the profile-scoped health transport, whose
    // last contact was the connect-time probe — 60s stale by tick 2 — so
    // this second failure declared the gate down mid-session.
    expect(statuses).not.toContain('reconnecting');

    // And once every transport goes quiet, detection still happens.
    await jest.advanceTimersByTimeAsync(HEALTH_INTERVAL_MS); // fresh streak, failure one
    await jest.advanceTimersByTimeAsync(HEALTH_INTERVAL_MS); // failure two
    expect(statuses).toContain('reconnecting');

    client.disconnect();
  });
});

describe('ManifestClient.streamChat', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    (globalThis as { fetch: unknown }).fetch = realFetch;
  });

  test('posts the voice marker only on the phone-engine send', async () => {
    const bodies: unknown[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((_input: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
    });
    const client = clientWithEndpoints({ chat: '/v1/chat/completions' }, true);
    const messages = [{ role: 'user', content: 'Write draft.txt' }];
    await client.streamChat(messages, () => undefined, { model: 'm', source: 'voice' });
    await client.streamChat(messages, () => undefined, { model: 'm' });
    expect(bodies).toEqual([
      { messages, model: 'm', stream: true, source: 'voice' },
      { messages, model: 'm', stream: true },
    ]);
  });

  test('does not send a transcript or start Gate media on an older Gate', async () => {
    const fetchMock = jest.fn();
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({
      chat: '/v1/chat/completions',
      capabilitiesRpc: '/v1/capabilities/rpc',
    });
    await expect(client.streamChat([{ role: 'user', content: 'Write draft.txt' }], () => undefined, {
      model: 'm',
      source: 'voice',
    })).rejects.toMatchObject({ code: 'voice_approval_policy_unavailable' });
    await expect(client.rpcRequest('voice.session.start', {}))
      .rejects.toMatchObject({ code: 'voice_approval_policy_unavailable' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('delivers additive approval frames to a phone voice turn but not typed chat', async () => {
    const approval = { t: 'approval', turnId: 't1', approvalId: 'approval-1', summary: 'Change files?', state: 'pending', gateDecision: true };
    (globalThis as { fetch: unknown }).fetch = jest.fn(() => {
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(
            `data: ${JSON.stringify({ choices: [], voiceApproval: approval })}\n\ndata: [DONE]\n\n`,
          ));
          controller.close();
        },
      });
      return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
    });
    const client = clientWithEndpoints({ chat: '/v1/chat/completions' }, true);
    const onVoiceApproval = jest.fn();
    await client.streamChat([{ role: 'user', content: 'write' }], () => undefined, { model: 'm', source: 'voice', onVoiceApproval });
    await client.streamChat([{ role: 'user', content: 'write' }], () => undefined, { model: 'm', onVoiceApproval });
    expect(onVoiceApproval).toHaveBeenCalledTimes(1);
    expect(onVoiceApproval).toHaveBeenCalledWith(approval);
  });

  test('streams normalized SSE deltas from the manifest-declared chat endpoint', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        const body = new ReadableStream({
          start(controller) {
            const enc = new TextEncoder();
            controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n'));
            controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"lo"}}]}\n\n'));
            controller.enqueue(enc.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
      }
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const chunks: string[] = [];
    const full = await client.streamChat([{ role: 'user', content: 'hi' }], (t) => chunks.push(t), {
      model: 'test-model',
    });

    expect(chunks).toEqual(['Hel', 'lo']);
    expect(full).toBe('Hello');
  });

  // The Gate reports a failed backend turn as an error frame inside an HTTP
  // 200 stream, so response.ok cannot catch it. Ignoring the frame renders an
  // empty assistant bubble with nothing to explain it — this is the exact
  // payload a credit-exhausted OpenCode provider produced on the real Gate.
  test('surfaces an error frame carried inside a 200 stream', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        const body = new ReadableStream({
          start(controller) {
            const enc = new TextEncoder();
            controller.enqueue(
              enc.encode(
                'data: {"error":{"message":"opencode: Insufficient balance.","code":"backend_error"}}\n\n',
              ),
            );
            controller.enqueue(enc.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
      }
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await expect(
      client.streamChat([{ role: 'user', content: 'hi' }], () => undefined, { model: 'test-model' }),
    ).rejects.toThrow(/Insufficient balance/);
  });

  test('falls back to the error code when a frame carries no message', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        const body = new ReadableStream({
          start(controller) {
            const enc = new TextEncoder();
            controller.enqueue(enc.encode('data: {"error":{"code":"empty_turn"}}\n\n'));
            controller.enqueue(enc.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
      }
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await expect(
      client.streamChat([{ role: 'user', content: 'hi' }], () => undefined, { model: 'test-model' }),
    ).rejects.toThrow(/empty_turn/);
  });

  test('throws a named error when the manifest has no chat endpoint', async () => {
    const identityNoChat: GatewayIdentity = { ...IDENTITY, manifest: { ...IDENTITY.manifest!, endpoints: { health: '/health' } } };
    const client = new ManifestClient(PROFILE, identityNoChat, {});
    await expect(
      client.streamChat([{ role: 'user', content: 'hi' }], () => undefined, { model: 'm' }),
    ).rejects.toThrow(/chat/i);
  });

  test('throws a clear error when no model is selected and none is advertised', async () => {
    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await expect(client.streamChat([{ role: 'user', content: 'hi' }], () => undefined)).rejects.toThrow(
      /no model/i,
    );
  });

  // A model id can be declared by more than one provider (e.g. "minimax-m3"
  // from both nvidia and opencode-zen). The Gate refuses to guess and answers
  // ambiguous_model unless the request also carries providerId — the picker
  // already knows it (getModels() returns it per-model), so the request must
  // carry it too.
  test('a providerId option qualifies the model in the chat request body', async () => {
    let capturedBody: Record<string, unknown> | undefined;
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        capturedBody = JSON.parse(String(init?.body));
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
      }
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await client.streamChat([{ role: 'user', content: 'hi' }], () => undefined, {
      model: 'minimax-m3',
      providerId: 'nvidia',
    });

    expect(capturedBody?.model).toBe('minimax-m3');
    expect(capturedBody?.providerId).toBe('nvidia');
  });

  test('providerId is left off the request body when routed to a backend', async () => {
    let capturedBody: Record<string, unknown> | undefined;
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        capturedBody = JSON.parse(String(init?.body));
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
      }
      return Promise.resolve(jsonResponse({}));
    });

    const identityWithBackend: GatewayIdentity = {
      ...IDENTITY,
      manifest: {
        ...IDENTITY.manifest!,
        backends: [{ id: 'opencode-local', label: 'OpenCode', kind: 'environment' }],
      },
    };
    const client = new ManifestClient(PROFILE, identityWithBackend, {});
    client.setBackendId('opencode-local');
    await client.streamChat([{ role: 'user', content: 'hi' }], () => undefined, {
      model: 'kilo/deepcogito/cogito-v2.1-671b',
      providerId: 'nvidia',
    });

    expect(capturedBody?.backendId).toBe('opencode-local');
    expect(capturedBody?.providerId).toBeUndefined();
  });

  /** A Gate that fronts a tool AND lists a provider's models, as a real one does. */
  async function sentBody(backends: boolean, scope: (client: ManifestClient) => void) {
    let capturedBody: Record<string, unknown> | undefined;
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown, init?: RequestInit) => {
      if (!String(input).endsWith('/v1/chat/completions')) return Promise.resolve(jsonResponse({}));
      capturedBody = JSON.parse(String(init?.body));
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
    });
    const client = new ManifestClient(PROFILE, {
      ...IDENTITY,
      manifest: {
        ...IDENTITY.manifest!,
        providers: [{ id: 'hosted', label: 'Hosted', models: ['vendor/first-model'] }],
        ...(backends ? { backends: [{ id: 'codex-local', label: 'Codex', kind: 'environment' }] } : {}),
      },
    } as unknown as GatewayIdentity, {});
    scope(client);
    await client.streamChat([{ role: 'user', content: 'hi' }], () => undefined);
    return capturedBody;
  }

  test('a tool chat with no model picked is not given a provider’s model', async () => {
    const body = await sentBody(true, (client) => client.setBackendId('codex-local'));
    expect(body?.backendId).toBe('codex-local');
    expect(body?.model).toBeUndefined();
  });

  test('a Bot with no model picked answers on its own', async () => {
    const body = await sentBody(true, (client) => client.setBotId('codex'));
    expect(body?.bot).toBe('codex');
    expect(body?.model).toBeUndefined();
  });

  test('a models-only Gate still gets its first model, having nowhere else to send', async () => {
    const body = await sentBody(false, () => undefined);
    expect(body?.model).toBe('vendor/first-model');
  });

  test('a selected backend with no remembered model leaves the model for its own default', async () => {
    let capturedBody: Record<string, unknown> | undefined;
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        capturedBody = JSON.parse(String(init?.body));
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
      }
      return Promise.resolve(jsonResponse({}));
    });

    const identityWithBackend: GatewayIdentity = {
      ...IDENTITY,
      manifest: {
        ...IDENTITY.manifest!,
        backends: [{ id: 'opencode-local', label: 'OpenCode', kind: 'environment' }],
      },
    };
    const client = new ManifestClient(PROFILE, identityWithBackend, {});
    client.setBackendId('opencode-local');
    await client.streamChat([{ role: 'user', content: 'hi' }], () => undefined);

    expect(capturedBody?.backendId).toBe('opencode-local');
    expect(capturedBody?.model).toBeUndefined();
  });

  test('a chat with no explicit backend leaves the body unpinned so the Gate resolves', async () => {
    let capturedBody: Record<string, unknown> | undefined;
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        capturedBody = JSON.parse(String(init?.body));
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
      }
      return Promise.resolve(jsonResponse({}));
    });

    // Claude Code advertises first — the default pin that made the production
    // Gate answer 501 must not be sent when the operator chose nothing.
    const identityWithBackends: GatewayIdentity = {
      ...IDENTITY,
      manifest: {
        ...IDENTITY.manifest!,
        backends: [
          { id: 'claude-local', label: 'Claude Code', kind: 'environment' },
          { id: 'hermes-local', label: 'Hermes', kind: 'environment' },
        ],
      },
    };
    const client = new ManifestClient(PROFILE, identityWithBackends, {});
    await client.streamChat([{ role: 'user', content: 'hi' }], () => undefined, {
      model: 'some-model',
    });

    expect(capturedBody?.backendId).toBeUndefined();
    expect(JSON.stringify(capturedBody)).not.toContain('claude-local');
  });

  test('assembles live tool-call cards from streamed name then argument fragments', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        const body = new ReadableStream({
          start(controller) {
            const enc = new TextEncoder();
            controller.enqueue(
              enc.encode(
                'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"web_"}}]}}]}\n\n',
              ),
            );
            controller.enqueue(
              enc.encode(
                'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"search","arguments":"{\\"q\\":\\"x\\"}"}}]}}]}\n\n',
              ),
            );
            controller.enqueue(enc.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
      }
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const tools: { name: string; detail?: string }[] = [];
    await client.streamChat([{ role: 'user', content: 'hi' }], () => undefined, {
      model: 'test-model',
      onToolCall: (tool) => tools.push({ name: tool.name, detail: tool.detail }),
    });

    expect(tools[0]?.name).toBe('web_');
    expect(tools[tools.length - 1]?.name).toBe('web_search');
    expect(tools[tools.length - 1]?.detail).toBe('{"q":"x"}');
  });

  test('a non-ok chat answer keeps its HTTP status and Gate error code', async () => {
    // A 403 whose body never says "401"/"unauthorized" used to lose the status
    // and be retried as if the path were merely down.
    (globalThis as { fetch: unknown }).fetch = jest.fn(() =>
      Promise.resolve({
        ok: false,
        status: 403,
        text: () =>
          Promise.resolve(
            JSON.stringify({ error: { message: 'Key lacks the chat scope', code: 'insufficient_scope' } }),
          ),
      } as unknown as Response),
    );
    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const failure = await client
      .streamChat([{ role: 'user', content: 'hi' }], () => undefined, { model: 'm' })
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ status: 403, code: 'insufficient_scope' });
    expect(isAuthRejection(failure)).toBe(true);
  });

  test('a resent turn id does not let the first stream delete the second’s abort handle', async () => {
    // A queued line resent under the same turn id overwrites the registry entry;
    // the first request's cleanup must not remove the still-running second one,
    // or disconnect() can no longer stop it.
    const signals: AbortSignal[] = [];
    let releaseFirst: (() => void) | null = null;
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init?: RequestInit) => {
      signals.push(init?.signal as AbortSignal);
      const index = signals.length;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          if (index === 1) {
            releaseFirst = () => {
              controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
              controller.close();
            };
          } else {
            init?.signal?.addEventListener(
              'abort',
              () => controller.error(new Error('canceled')),
              { once: true },
            );
          }
        },
      });
      return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const first = client.streamChat([{ role: 'user', content: 'a' }], () => undefined, {
      model: 'm',
      turnId: 'resent',
    });
    const second = client.streamChat([{ role: 'user', content: 'b' }], () => undefined, {
      model: 'm',
      turnId: 'resent',
    });
    await Promise.resolve();
    releaseFirst!();
    await first;
    client.disconnect();
    expect(signals[1]?.aborted).toBe(true);
    await expect(second).rejects.toBeTruthy();
  });

  test('a finished turn removes its abort listener from a reused caller signal', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        }),
      } as unknown as Response),
    );

    const caller = new AbortController();
    const added: unknown[] = [];
    const removed: unknown[] = [];
    const realAdd = caller.signal.addEventListener.bind(caller.signal);
    jest
      .spyOn(caller.signal, 'addEventListener')
      .mockImplementation(((type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions) => {
        if (type === 'abort') added.push(listener);
        realAdd(type, listener, options);
      }) as typeof caller.signal.addEventListener);
    jest
      .spyOn(caller.signal, 'removeEventListener')
      .mockImplementation(((type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'abort') removed.push(listener);
      }) as typeof caller.signal.removeEventListener);

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await client.streamChat([{ role: 'user', content: 'hi' }], () => undefined, {
      model: 'm',
      signal: caller.signal,
    });

    expect(added).toHaveLength(1);
    expect(removed).toEqual(added);
  });
});

describe('ManifestClient — capabilities the manifest does not advertise', () => {
  test('getSessions names the missing capability rather than guessing a path', async () => {
    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await expect(client.getSessions()).rejects.toThrow(/sessions/i);
  });

  test('getSessionMessages names the missing capability', async () => {
    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await expect(client.getSessionMessages('s1')).rejects.toThrow(/sessions/i);
  });

  test('rpcRequest names the missing capability with the method that was requested', async () => {
    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await expect(client.rpcRequest('sessions.list')).rejects.toThrow(/sessions\.list/);
  });

  test('stopRun names the missing capability', async () => {
    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await expect(client.stopRun('r1')).rejects.toThrow(/run/i);
  });
});

describe('rpcRequest against a gate advertising capabilitiesRpc', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    (globalThis as { fetch: unknown }).fetch = realFetch;
  });

  test('posts {method, params} and unwraps the result envelope', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ result: { ranInstance: 'standup' } }),
      json: async () => ({ result: { ranInstance: 'standup' } }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', capabilitiesRpc: '/v1/capabilities/rpc' });
    const result = await client.rpcRequest('standup.run', { dryRun: true });

    expect(result).toEqual({ ranInstance: 'standup' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/v1/capabilities/rpc');
    expect(JSON.parse(init.body)).toEqual({ method: 'standup.run', params: { dryRun: true } });
  });

  test('throws the gateway error message when the envelope carries one', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ error: { message: 'instance "nope" not found', code: 'rpc_error' } }),
      json: async () => ({ error: { message: 'instance "nope" not found', code: 'rpc_error' } }),
    }) as any;

    const client = clientWithEndpoints({ health: '/health', capabilitiesRpc: '/v1/capabilities/rpc' });
    await expect(client.rpcRequest('registry.instances.get', { id: 'nope' })).rejects.toThrow(/not found/);
  });

  test('still throws a named error when the manifest advertises no rpc endpoint', async () => {
    const client = clientWithEndpoints({ health: '/health' });
    await expect(client.rpcRequest('anything')).rejects.toThrow(/not supported/);
  });

  test('posts capabilitiesRpc against the parent origin when the profile is a child /p/{id}', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ result: { ok: true } }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const child: GatewayProfile = {
      ...PROFILE,
      url: 'http://gate.test:8760/p/nvidia',
      parentId: 'parent',
    };
    const identity: GatewayIdentity = {
      ...IDENTITY,
      manifest: {
        ...IDENTITY.manifest!,
        endpoints: { health: '/health', capabilitiesRpc: '/v1/capabilities/rpc' },
      },
    };
    const client = new ManifestClient(child, identity, {});
    await client.rpcRequest('standup.run', {});

    expect(String(fetchMock.mock.calls[0][0])).toBe('http://gate.test:8760/v1/capabilities/rpc');
  });

  test('a session read carries the thread\'s environment, so the Gate stops guessing', async () => {
    // Unscoped, `session.restore` reached whichever environment sorted first —
    // Claude Code on a typical Gate — which answered `Session not found` for a
    // Hermes session the operator was looking at in the thread sheet.
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ result: { id: 'api_1' } }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', capabilitiesRpc: '/v1/capabilities/rpc' });
    client.setBackendId('hermes-local');
    await client.rpcRequest('session.restore', { sessionId: 'api_1' });

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      method: 'session.restore',
      params: { sessionId: 'api_1', backendId: 'hermes-local' },
    });
  });

  test('a selected Bot is sent instead of the environment, and never alongside it', async () => {
    // A Bot IS a Hermes profile and names its own environment; sending the
    // thread's environment too is a deliberate pin the Gate honours, and it
    // answers 501 from Claude Code. Same choice as withScope for REST routes.
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ result: { id: 'api_1' } }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', capabilitiesRpc: '/v1/capabilities/rpc' });
    client.setBackendId('claude-local');
    client.setBotId('default');
    await client.rpcRequest('session.restore', { sessionId: 'api_1' });

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).params)
      .toEqual({ sessionId: 'api_1', bot: 'default' });
  });

  test('a gate-global method is posted with no scope at all', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ result: { devices: [] } }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', capabilitiesRpc: '/v1/capabilities/rpc' }, true);
    client.setBackendId('hermes-local');
    await client.rpcRequest('device.list');
    await client.rpcRequest('voice.session.start', { text: 'hi' });

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).params).toEqual({});
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).params).toEqual({ text: 'hi' });
  });

  test('the gate\'s refusal code reaches the caller on the thrown Error', async () => {
    // `unknown_session` is the one refusal a thread tap acts on; the gate
    // answers it in the envelope, and dropping the code made it
    // indistinguishable from a timeout.
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: { message: 'Session not found: api_1', code: 'unknown_session' } }),
    }) as any;

    const client = clientWithEndpoints({ health: '/health', capabilitiesRpc: '/v1/capabilities/rpc' });
    await expect(client.rpcRequest('session.restore', { sessionId: 'api_1' })).rejects.toMatchObject({
      code: 'unknown_session',
    });
  });

  test('a 200 refusal envelope keeps its code too', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ error: { message: 'unknown bot "ghost"', code: 'unknown_bot' } }),
    }) as any;

    const client = clientWithEndpoints({ health: '/health', capabilitiesRpc: '/v1/capabilities/rpc' });
    await expect(client.rpcRequest('sessions.list')).rejects.toMatchObject({ code: 'unknown_bot' });
  });
});

describe('ManifestClient sessions and runs when advertised', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    (globalThis as { fetch: unknown }).fetch = realFetch;
  });

  test('getSessions GETs the advertised sessions path', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [{ id: 's1', source: 'gate' }] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', sessions: '/api/sessions' });
    const sessions = await client.getSessions(10);
    expect(sessions).toEqual([{ id: 's1', source: 'gate' }]);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/sessions?limit=10');
  });

  test('getSessionMessages GETs the advertised sessions path plus id/messages', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [{ role: 'user', content: 'hi' }] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', sessions: '/api/sessions' });
    const messages = await client.getSessionMessages('abc', 20);
    expect(messages).toEqual([{ role: 'user', content: 'hi' }]);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/sessions/abc/messages?limit=20');
  });

  test('getSessionMessages encodes a reserved session id on the fallback path', async () => {
    // Same rule as deleteSession: a fallback-built path is ONE segment, so a
    // session key carrying `/`, `?` or `#` cannot truncate the route to an
    // unrelated one (a `/` splits it; the URL parser drops everything after `#`).
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', sessions: '/api/sessions' });
    await client.getSessionMessages('weird/id?x#y', 7);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/sessions/weird%2Fid%3Fx%23y/messages?limit=7',
    );
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('/api/sessions/weird/id');
  });

  test('a Bot-scoped history request on the fallback path keeps bot= beside the encoded id', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', sessions: '/api/sessions' });
    client.setBotId('researcher');
    await client.getSessionMessages('odd/session', 5);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/sessions/odd%2Fsession/messages?limit=5&bot=researcher',
    );
  });

  test('a backend-scoped history request on the fallback path keeps backendId= beside the encoded id', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', sessions: '/api/sessions' });
    client.setBackendId('hermes-local');
    await client.getSessionMessages('odd/session', 5);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/sessions/odd%2Fsession/messages?limit=5&backendId=hermes-local',
    );
  });

  test('a paging cursor stays encoded while the fallback id is encoded beside it', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', sessions: '/api/sessions' });
    await client.getSessionMessagePage('abc', 20, 'cursor/1');
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/sessions/abc/messages?limit=20&before=cursor%2F1',
    );
  });

  test('session changes are requested for the selected backend and parsed as a real diff', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        supported: true,
        files: [{ path: 'src/main.ts', status: 'modified', additions: 1, deletions: 1, patch: '@@ diff @@' }],
      }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', sessions: '/v1/sessions' });
    client.setBackendId('opencode-local');
    await expect(client.getSessionChanges('odd/session')).resolves.toEqual({
      supported: true,
      files: [{ path: 'src/main.ts', status: 'modified', additions: 1, deletions: 1, patch: '@@ diff @@' }],
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/v1/sessions/odd%2Fsession/changes?backendId=opencode-local',
    );
  });

  test('a folder-wide git review keeps its scope, cut-list flag and binary marks, and drops unknown fields', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        supported: true,
        scope: 'workspace',
        truncated: true,
        extra: 'ignored',
        files: [{ path: 'logo.png', status: 'added', additions: 0, deletions: 0, binary: true }],
      }),
    });
    const client = clientWithEndpoints({ health: '/health', sessions: '/v1/sessions' });
    client.setBackendId('claude-code-local');
    await expect(client.getSessionChanges('s1')).resolves.toEqual({
      supported: true,
      scope: 'workspace',
      truncated: true,
      files: [{ path: 'logo.png', status: 'added', additions: 0, deletions: 0, binary: true }],
    });
  });

  test('an advertised sessionMessages template keeps its own query and interpolation byte-for-byte', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({
      health: '/health',
      sessions: '/v1/sessions',
      sessionMessages: '/v1/sessions/{id}/messages?lang=en',
    });
    await client.getSessionMessages('plain', 9);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/v1/sessions/plain/messages?lang=en&limit=9',
    );
  });

  test('an advertised template URL-encodes the id too, matching the fallback branch', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({
      health: '/health',
      sessions: '/v1/sessions',
      sessionMessages: '/v1/sessions/{sessionId}/messages',
    });
    await client.getSessionMessages('weird/id?x#y', 7);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/v1/sessions/weird%2Fid%3Fx%23y/messages?limit=7',
    );
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('/v1/sessions/weird/id');
  });

  test('a template placeholder the caller did not supply fails instead of becoming //', async () => {
    const client = clientWithEndpoints({
      health: '/health',
      sessions: '/v1/sessions',
      sessionMessages: '/v1/sessions/{sessionKey}/messages',
    });
    await expect(client.getSessionMessages('plain', 9)).rejects.toThrow(/sessionKey/);
  });

  test('a routine job id is encoded once, not twice', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({
      health: '/health',
      jobUpdate: '/v1/cron/jobs/{id}',
    });
    await client.updateJob('job/one', { name: 'n', schedule: '* * * * *', prompt: 'p' }, {
      backendId: 'hermes-local',
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v1/cron/jobs/job%2Fone');
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('job%252Fone');
  });

  test('getSessions appends bot= when a bot is selected', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', sessions: '/v1/sessions' });
    client.setBotId('researcher');
    await client.getSessions(10);
    expect(String(fetchMock.mock.calls[0][0])).toContain('bot=researcher');
  });

  test('createSession posts bot in the body', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 's2' }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', sessions: '/v1/sessions' });
    client.setBotId('default');
    await client.createSession('notes');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.bot).toBe('default');
  });

  test('createSession from a Bot does not clear botId', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 's9', title: 'scratch' }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', sessions: '/v1/sessions' });
    client.setBotId('researcher');
    await client.createSession('scratch');
    expect(client.botId).toBe('researcher');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).bot).toBe('researcher');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).title).toBe('scratch');
  });

  test('createBot POSTs /v1/bots with name and inheritKeys', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 'coder', displayName: 'coder', routable: true }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', bots: '/v1/bots' });
    await client.createBot({ name: 'coder', inheritKeys: true, soul: 'Be brief.' });
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v1/bots');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.name).toBe('coder');
    expect(body.inheritKeys).toBe(true);
    expect(body.soul).toBe('Be brief.');
  });

  test('updateBot PATCHes /v1/bots/:id with only the fields present', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 'coder', displayName: 'coder', routable: true }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', bots: '/v1/bots' });
    const bot = await client.updateBot({ id: 'coder', description: 'Reads code' });
    expect(bot.id).toBe('coder');
    expect(fetchMock.mock.calls[0][1].method).toBe('PATCH');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v1/bots/coder');
    // Absent fields are left out of the body entirely, not sent as nulls —
    // the Gate treats a missing field as "leave untouched".
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ description: 'Reads code' });
  });

  test('updateBot sends null model fields as explicit clear instructions', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse({ id: 'coder', displayName: 'coder', routable: true }));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', bots: '/v1/bots' });
    await client.updateBot({ id: 'coder', modelId: null, providerId: null });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ modelId: null, providerId: null });
  });

  test('updateBot sends a cleared description as the empty string the Gate drops', async () => {
    // The Gate's edit route applies a description only as a string and removes
    // the stored line for the empty one; a literal null would be ignored and
    // the old text kept, so the app's "clear" must travel in its vocabulary.
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse({ id: 'coder', displayName: 'coder', routable: true }));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', bots: '/v1/bots' });
    await client.updateBot({ id: 'coder', description: null });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ description: '' });
  });

  test('updateBot refuses to guess the path when the manifest omits bots', async () => {
    const client = clientWithEndpoints({ health: '/health' });
    await expect(client.updateBot({ id: 'coder' })).rejects.toThrow(/bots/);
  });

  test('bots are Gate-level: the defaulted chat backend never scopes the roster', async () => {
    // A Gate fronting several environments advertises endpoints.bots when ANY
    // of them can inventory Hermes profiles, and picks that one by capability
    // when the caller names none. Pinning backends[0] — usually Claude Code,
    // which has no bots — turned the whole roster into a 501.
    const identity: GatewayIdentity = {
      ...IDENTITY,
      manifest: {
        ...IDENTITY.manifest!,
        endpoints: { health: '/health', bots: '/v1/bots' },
        backends: [
          { id: 'claude-local', label: 'Claude Code', kind: 'environment' },
          { id: 'hermes-local', label: 'Hermes', kind: 'environment' },
        ],
      },
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [{ id: 'default', displayName: 'default', routable: true }] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = new ManifestClient(PROFILE, identity, {});
    const bots = await client.listBots();

    expect(bots[0].id).toBe('default');
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('backendId=');
  });

  test('bots stay Gate-level even after the operator pins a chat backend', async () => {
    // Choosing Claude Code for the *conversation* says nothing about where the
    // Bots live — a Bot is a Hermes profile (CONTEXT.md), not a property of the
    // thread's environment.
    const identity: GatewayIdentity = {
      ...IDENTITY,
      manifest: {
        ...IDENTITY.manifest!,
        endpoints: { health: '/health', bots: '/v1/bots' },
        backends: [
          { id: 'claude-local', label: 'Claude Code', kind: 'environment' },
          { id: 'hermes-local', label: 'Hermes', kind: 'environment' },
        ],
      },
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 'scribe', displayName: 'scribe', routable: true }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = new ManifestClient(PROFILE, identity, {});
    client.setBackendId('claude-local');

    await client.createBot({ name: 'scribe' });
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('backendId=');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).backendId).toBeUndefined();

    await client.updateBot({ id: 'scribe', description: 'writes' });
    expect(String(fetchMock.mock.calls[1][0])).not.toContain('backendId=');

    await client.handoffMention({ fromId: 'a', toId: 'b', text: 'over to you' });
    expect(String(fetchMock.mock.calls[2][0])).not.toContain('backendId=');
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).backendId).toBeUndefined();
  });

  test('a Bot conversation is scoped by the Bot, never by the thread chat backend', async () => {
    // Opening a Bot asks for its sessions, its history and its models. Sending
    // the defaulted chat backend alongside pinned those to an environment with
    // no Bots, and the Gate answered 501 "This backend does not implement
    // bots" — so tapping an agent bounced straight back to the roster.
    const identity: GatewayIdentity = {
      ...IDENTITY,
      manifest: {
        ...IDENTITY.manifest!,
        endpoints: {
          health: '/health',
          models: '/v1/models',
          chat: '/v1/chat/completions',
          sessions: '/v1/sessions',
          sessionMessages: '/v1/sessions/{id}/messages',
        },
        backends: [
          { id: 'claude-local', label: 'Claude Code', kind: 'environment' },
          { id: 'hermes-local', label: 'Hermes', kind: 'environment' },
        ],
      },
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [], id: 's1' }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = new ManifestClient(PROFILE, identity, {});
    client.setBotId('default');

    await client.getSessions(20);
    await client.getSessionMessages('s1', 10);
    await client.createSession('Bot Chat');

    // The two reads carry the Bot in the query; the create carries it in the
    // body. None of the three may carry the thread's chat backend.
    for (const call of fetchMock.mock.calls) {
      expect(String(call[0])).not.toContain('backendId=');
    }
    expect(String(fetchMock.mock.calls[0][0])).toContain('bot=default');
    expect(String(fetchMock.mock.calls[1][0])).toContain('bot=default');
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).backendId).toBeUndefined();
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).bot).toBe('default');
  });

  test('a thread with no Bot still runs in the chosen chat backend', async () => {
    const identity: GatewayIdentity = {
      ...IDENTITY,
      manifest: {
        ...IDENTITY.manifest!,
        endpoints: { health: '/health', sessions: '/v1/sessions' },
        backends: [
          { id: 'claude-local', label: 'Claude Code', kind: 'environment' },
          { id: 'hermes-local', label: 'Hermes', kind: 'environment' },
        ],
      },
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ object: 'list', data: [] }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = new ManifestClient(PROFILE, identity, {});
    client.setBackendId('claude-local');
    await client.getSessions(20);
    expect(String(fetchMock.mock.calls[0][0])).toContain('backendId=claude-local');
  });

  test('listBots GETs endpoints.bots and does not resume a session', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        object: 'list',
        data: [{ id: 'default', displayName: 'Harumesu', routable: true }],
      }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', bots: '/v1/bots' });
    const bots = await client.listBots();
    expect(bots[0].id).toBe('default');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v1/bots');
  });

  test('group rooms: list, create, send, rename, and leave ride botGroups without bot scoping', async () => {
    const room = { id: 'room1', name: 'crew', memberIds: ['a', 'b'] };
    const fetchMock = jest.fn((input: unknown) => {
      const url = String(input);
      const body = url.endsWith('/messages')
        ? { replies: [{ botId: 'b', text: 'all good' }] }
        : url.endsWith('/leave')
          ? { ...room, memberIds: ['a'] }
          : { object: 'list', data: [room] };
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(body),
      });
    }) as unknown as jest.Mock;
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', botGroups: '/v1/bot-groups' });

    const rooms = await client.listGroups();
    expect(rooms[0].name).toBe('crew');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v1/bot-groups');
    // Rooms are Gate-level: no bot= / backendId query may be appended even
    // though the client carries bot/backend state.
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('bot=');

    await client.createGroup({ name: 'bridge', memberIds: ['a', 'b'] });
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ name: 'bridge', memberIds: ['a', 'b'] });

    const sent = await client.sendGroupMessage('room1', { text: 'status?', mentionedIds: ['b'] });
    expect(sent.replies).toEqual([{ botId: 'b', text: 'all good' }]);
    expect(String(fetchMock.mock.calls[2][0])).toContain('/v1/bot-groups/room1/messages');
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ text: 'status?', mentionedIds: ['b'] });

    await client.renameGroup('room1', 'bridge crew');
    expect(fetchMock.mock.calls[3][1].method).toBe('PATCH');
    expect(String(fetchMock.mock.calls[3][0])).toContain('/v1/bot-groups/room1');
    expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toEqual({ name: 'bridge crew' });

    await client.leaveGroup('room1', 'b');
    expect(String(fetchMock.mock.calls[4][0])).toContain('/v1/bot-groups/room1/leave');
    expect(JSON.parse(fetchMock.mock.calls[4][1].body)).toEqual({ memberId: 'b' });
  });

  test('deleteGroup disbands a room with a DELETE, never scoped to a bot', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', botGroups: '/v1/bot-groups' });

    await expect(client.deleteGroup('room1')).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v1/bot-groups/room1');
    // Rooms are Gate-level: no bot= / backendId may be appended even
    // though the client carries bot/backend state.
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('bot=');
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('backendId=');
  });

  test('listGroups degrades to empty on a gate that advertises no rooms', async () => {
    const fetchMock = jest.fn();
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health' });
    await expect(client.listGroups()).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(client.sendGroupMessage('x', { text: 'hi' })).rejects.toThrow(/botGroups/);
  });

  test('groupHistory GETs the room transcript and degrades without rooms', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'e1', role: 'user', text: 'plan the launch', at: 1 },
            { id: 'e2', role: 'bot', botId: 'b', text: 'on it', at: 1 },
          ],
        }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', botGroups: '/v1/bot-groups' });

    const history = await client.groupHistory('room1');
    expect(history.map((entry) => entry.id)).toEqual(['e1', 'e2']);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v1/bot-groups/room1/messages');
    expect(fetchMock.mock.calls[0][1].method).toBe('GET');
    // Gate-level route: no bot/backend scoping may be appended.
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('bot=');

    // A gate that advertises no rooms has no replayable transcript either.
    const bare = clientWithEndpoints({ health: '/health' });
    await expect(bare.groupHistory('room1')).resolves.toEqual([]);
  });

  test('collection readers accept a bare array or a { data } envelope: models', async () => {
    const rows = [{ id: 'm1', object: 'model' }];
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ object: 'list', data: rows }))
      .mockResolvedValueOnce(jsonResponse(rows));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', models: '/v1/models' });
    await expect(client.getModels()).resolves.toEqual(rows);
    await expect(client.getModels()).resolves.toEqual(rows);
  });

  test.each([
    { data: { id: 'm1', object: 'model' } },
    { data: 'models unavailable' },
    { data: 42 },
    { data: false },
    { data: null },
    {},
    null,
    'models unavailable',
    42,
    false,
  ])('getModels returns an empty catalog for a non-list response: %j', async (body) => {
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValue(jsonResponse(body));
    const client = clientWithEndpoints({ health: '/health', models: '/v1/models' });
    await expect(client.getModels()).resolves.toEqual([]);
  });

  test.each(['', '{"data":'])('getModels tolerates an empty or invalid JSON body: %j', async (text) => {
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => text,
    });
    const client = clientWithEndpoints({ health: '/health', models: '/v1/models' });
    await expect(client.getModels()).resolves.toEqual([]);
  });

  test.each([{ body: [] }, { body: { data: [] } }])('getModels preserves an explicitly empty catalog: %j', async ({ body }) => {
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValue(jsonResponse(body));
    const client = clientWithEndpoints({ health: '/health', models: '/v1/models' });
    await expect(client.getModels()).resolves.toEqual([]);
  });

  test('collection readers accept a bare array or a { data } envelope: Bots', async () => {
    const rows = [{ id: 'default', displayName: 'default', routable: true }];
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ object: 'list', data: rows }))
      .mockResolvedValueOnce(jsonResponse(rows));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', bots: '/v1/bots' });
    await expect(client.listBots()).resolves.toEqual(rows);
    await expect(client.listBots()).resolves.toEqual(rows);
  });

  test('collection readers accept a bare array or a { data } envelope: Routines', async () => {
    const rows = [{ id: 'j1', name: 'nightly' }];
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ object: 'list', data: rows }))
      .mockResolvedValueOnce(jsonResponse(rows));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', jobs: '/v1/jobs' });
    await expect(client.listJobs()).resolves.toEqual(rows);
    await expect(client.listJobs()).resolves.toEqual(rows);
  });

  test('Routines list reads every envelope key /cron reads: { jobs }, { crons }, { items }', async () => {
    const rows = [{ id: 'j1', name: 'nightly' }];
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ jobs: rows }))
      .mockResolvedValueOnce(jsonResponse({ crons: rows }))
      .mockResolvedValueOnce(jsonResponse({ items: rows }))
      .mockResolvedValueOnce(jsonResponse({ data: rows }));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', jobs: '/v1/jobs' });
    await expect(client.listJobs()).resolves.toEqual(rows);
    await expect(client.listJobs()).resolves.toEqual(rows);
    await expect(client.listJobs()).resolves.toEqual(rows);
    await expect(client.listJobs()).resolves.toEqual(rows);
  });

  test('collection readers accept a bare array or a { data } envelope: Groups', async () => {
    const rows = [{ id: 'room1', name: 'crew', memberIds: ['a', 'b'] }];
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ object: 'list', data: rows }))
      .mockResolvedValueOnce(jsonResponse(rows));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', botGroups: '/v1/bot-groups' });
    await expect(client.listGroups()).resolves.toEqual(rows);
    await expect(client.listGroups()).resolves.toEqual(rows);
  });

  test('collection readers accept a bare array or a { data } envelope: Group transcript', async () => {
    const rows = [
      { id: 'e1', role: 'user', text: 'plan the launch', at: 1 },
      { id: 'e2', role: 'bot', botId: 'b', text: 'on it', at: 1 },
    ];
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ object: 'list', data: rows }))
      .mockResolvedValueOnce(jsonResponse(rows));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = clientWithEndpoints({ health: '/health', botGroups: '/v1/bot-groups' });
    await expect(client.groupHistory('room1')).resolves.toEqual(rows);
    await expect(client.groupHistory('room1')).resolves.toEqual(rows);
  });

  test('collection readers keep their missing-endpoint behaviour', async () => {
    const fetchMock = jest.fn();
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    // models is required: no manifest path names the missing capability.
    await expect(clientWithEndpoints({ health: '/health' }).getModels()).rejects.toThrow(/models/);
    // Bots, Routines, Groups and the Group transcript degrade to empty.
    await expect(clientWithEndpoints({ health: '/health' }).listBots()).resolves.toEqual([]);
    await expect(clientWithEndpoints({ health: '/health' }).listJobs()).resolves.toEqual([]);
    await expect(clientWithEndpoints({ health: '/health' }).listGroups()).resolves.toEqual([]);
    await expect(clientWithEndpoints({ health: '/health' }).groupHistory('room1')).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('stopRun POSTs the advertised stopRun path with the run id', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({}),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    const client = clientWithEndpoints({ health: '/health', stopRun: '/v1/runs/{id}/stop' });
    await client.stopRun('run-9');
    expect(String(fetchMock.mock.calls[0][0])).toBe('http://gate.test:8760/v1/runs/run-9/stop');
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
  });
});


describe('rpcMethods pass-through', () => {
  function clientWithManifest(extra: Record<string, unknown>) {
    const identity: GatewayIdentity = {
      ...IDENTITY,
      manifest: { ...IDENTITY.manifest!, ...extra },
    };
    return new ManifestClient(PROFILE, identity, {});
  }

  test('a gate that enumerates its dispatch table has it carried onto capabilities', async () => {
    // This is the seam the app's command filtering reads: without it every rpc
    // button falls back to guessing from the gateway's kind.
    const caps = await clientWithManifest({ rpcMethods: ['skills.list', 'cron.list'] }).getCapabilities();
    expect(caps.rpcMethods).toEqual(['skills.list', 'cron.list']);
  });

  test('a gate that reports none leaves it undefined rather than empty', async () => {
    // Undefined means "cannot say"; an empty array would mean "dispatches
    // nothing", which would blank every command button.
    const caps = await clientWithManifest({}).getCapabilities();
    expect(caps.rpcMethods).toBeUndefined();
  });

  test('non-string entries are dropped rather than trusted', async () => {
    const caps = await clientWithManifest({ rpcMethods: ['skills.list', 42, null] }).getCapabilities();
    expect(caps.rpcMethods).toEqual(['skills.list']);
  });
});

describe('ManifestClient connect concurrency', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    (globalThis as { fetch: unknown }).fetch = realFetch;
  });

  const flushMicrotasks = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };

  test('resumeReconnect during an in-flight connect joins it instead of refetching everything', async () => {
    let releaseHealth!: (response: Response) => void;
    const healthHold = new Promise<Response>((resolve) => {
      releaseHealth = resolve;
    });
    const urls: string[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/health')) return healthHold;
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const first = client.connect();
    // Fires while the attempt above is still parked on /health — this used to
    // stack a second full attempt (health + capabilities + models again).
    client.resumeReconnect();

    releaseHealth(jsonResponse({ status: 'ok' }));
    await first;
    await flushMicrotasks();

    expect(client.connectionStatus).toBe('connected');
    expect(urls.filter((u) => u.endsWith('/health'))).toHaveLength(1);
    expect(urls.filter((u) => u.endsWith('/v1/models'))).toHaveLength(1);
    client.disconnect();
  });

  test('two simultaneous connect() calls share one attempt', async () => {
    const urls: string[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/health')) return Promise.resolve(jsonResponse({ status: 'ok' }));
      if (url.endsWith('/v1/models')) return Promise.resolve(jsonResponse({ data: [{ id: 'm1', object: 'model' }] }));
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await Promise.all([client.connect(), client.connect()]);

    expect(client.connectionStatus).toBe('connected');
    expect(urls.filter((u) => u.endsWith('/health'))).toHaveLength(1);
    expect(urls.filter((u) => u.endsWith('/v1/models'))).toHaveLength(1);
    client.disconnect();
  });

  test('after a failed attempt a later connect starts fresh rather than joining the corpse', async () => {
    let failModels = true;
    (globalThis as { fetch: unknown }).fetch = jest.fn((input: unknown) => {
      const url = String(input);
      if (url.endsWith('/health')) return Promise.resolve(jsonResponse({ status: 'ok' }));
      if (url.endsWith('/v1/models')) {
        return failModels
          ? Promise.resolve(jsonResponse({ error: { message: 'Invalid token' } }, 401))
          : Promise.resolve(jsonResponse({ data: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await expect(client.connect()).rejects.toThrow(/token/i);

    failModels = false;
    await client.connect();

    expect(client.connectionStatus).toBe('connected');
    client.disconnect();
  });
});

describe('ManifestClient.authorizedFetch', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    (globalThis as { fetch: unknown }).fetch = realFetch;
    jest.useRealTimers();
  });

  function abortableFetchMock() {
    const signals: AbortSignal[] = [];
    const mock = jest.fn((_url: unknown, init: RequestInit) => {
      signals.push(init.signal!);
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('canceled')));
      });
    });
    (globalThis as { fetch: unknown }).fetch = mock;
    return signals;
  }

  test('aborts when response headers do not arrive within 60s', async () => {
    jest.useFakeTimers();
    const signals = abortableFetchMock();

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const pending = client.authorizedFetch('/v1/runs');
    const assertion = expect(pending).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(60_000);
    await assertion;
    expect(signals[0]?.aborted).toBe(true);
  });

  test('propagates the caller’s own signal', async () => {
    const signals = abortableFetchMock();

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const controller = new AbortController();
    const pending = client.authorizedFetch('/v1/runs', { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toThrow();
    expect(signals[0]?.aborted).toBe(true);
  });

  test('a caller abort after headers still aborts the response body', async () => {
    const signals: AbortSignal[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      signals.push(init.signal!);
      const body = new ReadableStream<Uint8Array>({
        // Hold the stream open: read() stays pending until the fetch's signal
        // aborts, which is what a real stalled body does.
        pull() {
          return new Promise<void>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('canceled')), {
              once: true,
            });
          });
        },
      });
      return Promise.resolve({ ok: true, status: 200, body } as unknown as Response);
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const controller = new AbortController();
    const response = await client.authorizedFetch('/v1/runs', { signal: controller.signal });
    const reader = response.body!.getReader();

    const pending = reader.read();
    const assertion = expect(pending).rejects.toThrow('canceled');
    controller.abort();
    await assertion;
    // The caller's abort reached the fetch the response came from.
    expect(signals[0]?.aborted).toBe(true);
  });

  test('an answer to a request with a stop signal can still be read whole', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"a":1}'));
          controller.close();
        },
      });
      // As the phone's and the browser's own answers do: once someone holds the
      // body, `json()` and `text()` refuse.
      const read = async () => {
        if (body.locked) throw new TypeError('Response body is already used.');
        return '{"a":1}';
      };
      return { ok: true, status: 200, body, text: read, json: async () => JSON.parse(await read()) } as unknown as Response;
    });
    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const caller = new AbortController();
    const removed = jest.spyOn(caller.signal, 'removeEventListener');

    const response = await client.authorizedFetch('/v1/x', { signal: caller.signal });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(await response.json()).toEqual({ a: 1 });
    // Read whole, so the listener on the caller's signal is let go.
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  test('the headers timer does not fire once headers arrive', async () => {
    jest.useFakeTimers();
    const signals: AbortSignal[] = [];
    (globalThis as { fetch: unknown }).fetch = jest.fn((_url: unknown, init: RequestInit) => {
      signals.push(init.signal!);
      return Promise.resolve({ ok: true, status: 200 } as unknown as Response);
    });

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    await client.authorizedFetch('/v1/runs');
    await jest.advanceTimersByTimeAsync(61_000);
    expect(signals[0]?.aborted).toBe(false);
  });

  test('a consumed response body releases the caller abort listener', async () => {
    // The listener must live until the body settles (a cancel after headers
    // still has to reach the reader), but no longer: the provider reuses its
    // signal for the whole session, so one closure per finished turn accumulates.
    (globalThis as { fetch: unknown }).fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('ok'));
            controller.close();
          },
        }),
      } as unknown as Response),
    );

    const caller = new AbortController();
    const added: unknown[] = [];
    const removed: unknown[] = [];
    const realAdd = caller.signal.addEventListener.bind(caller.signal);
    jest
      .spyOn(caller.signal, 'addEventListener')
      .mockImplementation(((type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions) => {
        if (type === 'abort') added.push(listener);
        realAdd(type, listener, options);
      }) as typeof caller.signal.addEventListener);
    jest
      .spyOn(caller.signal, 'removeEventListener')
      .mockImplementation(((type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'abort') removed.push(listener);
      }) as typeof caller.signal.removeEventListener);

    const client = new ManifestClient(PROFILE, IDENTITY, {});
    const response = await client.authorizedFetch('/v1/runs', { signal: caller.signal });
    expect(added).toHaveLength(1);
    expect(removed).toHaveLength(0);
    // Read through `response.body` (the shim the fix installs); the mocked
    // response has no `text()`, and the shim releases the listener as the
    // wrapped stream settles.
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    let settled = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      settled += new TextDecoder().decode(value);
    }
    expect(settled).toBe('ok');
    expect(removed).toEqual(added);
  });
});
