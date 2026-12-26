import { keyValueStorage } from '@/lib/storage/key-value';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import {
  GatewayProvider,
  useChatSurface,
  useGateway,
  type ChatSurfaceContextValue,
  type GatewayContextValue,
} from '@/context/gateway-provider';
import type { ConnectionStatus, GatewayProfile, HermesSession, SessionMessage } from '@/lib/gateway/types';
import { keepsChat } from '@/lib/gateway/model-selection';
import type { PortalClient, PortalClientCallbacks } from '@/lib/portal/adapters';
import type { GatewayManifest } from '@/lib/portal/manifest';

// Changing the model keeps the chat (keep-chat task 3): the picker and
// `/model set` stop releasing the session on a Gate, a chat begun on another
// model resumes after a reconnect, and only a direct Hermes with no provider
// known — which would ignore the pick — still starts a new chat and says so.

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

const mockState = {
  gateways: [] as GatewayProfile[],
  activeId: null as string | null,
  settings: { autoConnect: true, onboardingComplete: true, voiceEngine: 'auto' },
  manifests: new Map<string, GatewayManifest | null>(),
  models: [{ id: 'm-old', object: 'model' }] as Record<string, unknown>[],
  /** The model the live session was begun on, when a test sets one. */
  sessionModel: null as string | null,
  /** Delay before the catalogue answers, when a test needs history first. */
  modelsDelayMs: 0,
  /** The PC cannot be reached for the next send, or refuses it. */
  refuseSend: false,
};

jest.mock('@/lib/gateway/storage', () => ({
  loadGateways: jest.fn(async () => mockState.gateways.map((item) => ({ ...item }))),
  saveGateways: jest.fn(async () => undefined),
  removeGatewayIds: jest.fn(async (ids: readonly string[]) => {
    mockState.gateways = mockState.gateways.filter((item) => !ids.includes(item.id));
    return mockState.gateways.map((item) => ({ ...item }));
  }),
  upsertGateway: jest.fn(async (gateway: GatewayProfile) => {
    mockState.gateways = mockState.gateways.some((item) => item.id === gateway.id)
      ? mockState.gateways.map((item) => (item.id === gateway.id ? { ...gateway } : item))
      : [...mockState.gateways, { ...gateway }];
    return mockState.gateways.map((item) => ({ ...item }));
  }),
  removeGateway: jest.fn(async (id: string) => {
    mockState.gateways = mockState.gateways.filter((item) => item.id !== id);
    if (mockState.activeId === id) mockState.activeId = null;
    return mockState.gateways.map((item) => ({ ...item }));
  }),
  addGatewayProfile: jest.fn(async (profile: GatewayProfile) => {
    mockState.gateways = [...mockState.gateways, { ...profile }];
    return { profile, gateways: mockState.gateways.map((item) => ({ ...item })) };
  }),
  repairDuplicateGateways: jest.fn(async () => ({
    gateways: mockState.gateways.map((item) => ({ ...item })),
    activeId: mockState.activeId,
  })),
  loadActiveGatewayId: jest.fn(async () => mockState.activeId),
  saveActiveGatewayId: jest.fn(async (id: string | null) => {
    mockState.activeId = id;
  }),
  createGatewayProfile: jest.fn((input: { name: string; url: string }) => ({
    ...input,
    id: `created-${input.name}`,
    createdAt: 0,
  })),
}));

jest.mock('@/lib/settings/app-settings', () => ({
  loadAppSettings: jest.fn(async () => ({ ...mockState.settings })),
  saveAppSettings: jest.fn(async (patch: Record<string, unknown>) => {
    mockState.settings = { ...mockState.settings, ...patch };
    return { ...mockState.settings };
  }),
}));

jest.mock('@/lib/gateway/probe', () => ({
  categorizeProbeError: () => '',
  GATEWAY_PROBE_PARALLEL_TIMEOUT_MS: 8_000,
  GATEWAY_PROBE_TIMEOUT_MS: 12_000,
  probeGatewayCandidates: jest.fn(async () => ({ ok: false, url: '', error: 'no candidate' })),
  probeGatewayUrl: jest.fn(async (url: string) => ({ ok: true, url })),
  probeHighPriorityCandidates: jest.fn(async () => null),
}));

jest.mock('@/lib/portal/manifest', () => {
  const actual = jest.requireActual('@/lib/portal/manifest') as Record<string, unknown>;
  return {
    ...actual,
    fetchGatewayManifestWithLookupRetry: jest.fn(async (url: string) => mockState.manifests.get(url) ?? null),
  };
});

jest.mock('@/lib/discovery/scanner', () => ({
  isNativeDiscoveryAvailable: () => false,
  GatewayDiscoveryScanner: class {
    subscribe() {
      return () => undefined;
    }
    start() {}
  },
}));

jest.mock('@/lib/notifications/push-registration', () => ({
  deregisterWithGate: jest.fn(async () => undefined),
  syncPushRegistration: jest.fn(async () => undefined),
}));

jest.mock('@/lib/notifications/local', () => ({
  dismissGatewayDown: jest.fn(async () => undefined),
  dismissRunProgress: jest.fn(async () => undefined),
  dismissStaleRunProgress: jest.fn(async () => undefined),
  notifyApprovalRequired: jest.fn(async () => undefined),
  notifyGatewayDown: jest.fn(async () => undefined),
  notifyRunComplete: jest.fn(async () => undefined),
  notifyQuestionRequired: jest.fn(async () => undefined),
  notifyRunProgress: jest.fn(async () => undefined),
}));

jest.mock('@/lib/gateway/device-identity', () => ({
  loadOrCreateDeviceIdentity: jest.fn(async () => ({
    version: 1 as const,
    deviceId: 'device-under-test',
    publicKeyB64Url: 'pub',
    privateKeyB64Url: 'priv',
    createdAtMs: 0,
  })),
}));

jest.mock('@/lib/bot-avatar', () => ({ registerCrestFleet: jest.fn() }));

jest.mock('@/lib/portal/adapters', () => ({
  createClientForKind: jest.fn((kind: string, gateway: GatewayProfile, callbacks: PortalClientCallbacks) => {
    const client = mockMakeClient(callbacks);
    mockClients.push(client);
    return client;
  }),
}));

const GATE_MANIFEST = {
  manifest: 'versutus-gateway/v1',
  kind: 'versutus-gate',
  name: 'Versutus Gate',
  endpoints: {
    health: '/health',
    models: '/v1/models',
    chat: '/v1/chat/completions',
    capabilitiesRpc: '/v1/capabilities/rpc',
  },
  auth: { schemes: ['bearer'] },
} as unknown as GatewayManifest;

declare const __dirname: string;

const HELLO = { type: 'hello-ok', protocol: 1, server: { version: '0.18.0' } };
const sessionWith = (id: string, title: string): HermesSession =>
  ({ id, title, source: 'api_server', createdAt: 0, model: mockState.sessionModel } as unknown as HermesSession);
const HEALTHY = { status: 'ok' };
const HISTORY: SessionMessage[] = [
  { id: 'm1', role: 'user', content: 'ping', timestamp: 1 },
  { id: 'm2', role: 'assistant', content: 'pong', timestamp: 2 },
];

type StreamOptions = NonNullable<Parameters<PortalClient['streamChat']>[2]>;

type FakeClient = PortalClient & {
  streams: { messages: unknown; options: StreamOptions }[];
  createdSessions: { title?: string; model?: string }[];
};

function mockMakeClient(callbacks: PortalClientCallbacks): FakeClient {
  let sessionId: string | undefined;
  let connectionStatus: ConnectionStatus = 'disconnected';
  let backendId: string | undefined;
  let botId: string | undefined;
  const client = {
    streams: [] as { messages: unknown; options: StreamOptions }[],
    createdSessions: [] as { title?: string; model?: string }[],
    canManageSessions: true,
    get connectionStatus() {
      return connectionStatus;
    },
    statusDetail: '',
    authRejected: false,
    connect: async () => {
      connectionStatus = 'connecting';
      callbacks.onStatus?.('connecting', 'Connecting…');
      connectionStatus = 'connected';
      callbacks.onStatus?.('connected');
      callbacks.onHello?.(HELLO);
      callbacks.onHealthCheck?.(true, HEALTHY as never);
    },
    disconnect: () => {
      connectionStatus = 'disconnected';
    },
    updateProfile: () => undefined,
    get sessionId() {
      return sessionId;
    },
    set sessionId(id: string | undefined) {
      sessionId = id;
    },
    setSessionId: (id: string | undefined) => {
      sessionId = id;
    },
    healthCheck: async () => HEALTHY,
    rpcRequest: async () => ({}),
    streamChat: async (messages: unknown, onDelta: (text: string) => void, options?: StreamOptions) => {
      client.streams.push({ messages, options: options ?? {} });
      if (mockState.refuseSend) throw new Error('Pick the model again.');
      options?.onAccepted?.(options.turnId ?? 'turn');
      const latest = Array.isArray(messages) ? (messages.at(-1) as { content?: unknown })?.content : undefined;
      if (typeof latest === 'string') {
        sharedHistory = [...sharedHistory, { role: 'user', content: latest, timestamp: Date.now() }];
      }
      sharedHistory = [...sharedHistory, { role: 'assistant', content: 'pong', timestamp: Date.now() }];
      onDelta('pong');
      return 'pong';
    },
    getModels: async () => {
      if (mockState.modelsDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, mockState.modelsDelayMs));
      }
      return mockState.models;
    },
    getCapabilities: async () => ({ chat: true, models: true }),
    getSessions: async () =>
      botId
        ? [sessionWith('bot-session', 'Bot Chat')]
        : backendId === 'other-backend'
          ? [sessionWith('other-session', 'Other backend')]
          : [sessionWith('live-session', 'Live')],
    createSession: async (title?: string, model?: string) => {
      client.createdSessions.push({ title, model });
      return sessionWith('created-session', title ?? 'Created');
    },
    getSessionMessages: async () => sharedHistory.length ? sharedHistory : HISTORY,
    stopRun: async () => undefined,
    setBotId: (id: string | undefined) => {
      botId = id;
    },
    setBackendId: (id: string | undefined) => {
      backendId = id;
    },
    suspendReconnect: () => undefined,
    resumeReconnect: () => undefined,
  };
  return client as unknown as FakeClient;
}

const mockClients: FakeClient[] = [];
let sharedHistory: SessionMessage[] = [];

const observed: { gateway: GatewayContextValue | null; chat: ChatSurfaceContextValue | null } = {
  gateway: null,
  chat: null,
};

function recordContexts(gateway: GatewayContextValue, chat: ChatSurfaceContextValue): null {
  observed.gateway = gateway;
  observed.chat = chat;
  return null;
}

function Capture() {
  return recordContexts(useGateway(), useChatSurface());
}

function gatewayApi(): GatewayContextValue {
  if (!observed.gateway) throw new Error('the provider has not mounted');
  return observed.gateway;
}

function chatApi(): ChatSurfaceContextValue {
  if (!observed.chat) throw new Error('the provider has not mounted');
  return observed.chat;
}

let renderer: TestRenderer.ReactTestRenderer | null = null;

async function settle(rounds = 12, ms = 0): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }
}

async function settleStream(): Promise<void> {
  await settle(4, 20);
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers();
  mockState.gateways = [];
  mockState.activeId = null;
  mockState.settings = { autoConnect: true, onboardingComplete: true, voiceEngine: 'auto' };
  mockState.manifests = new Map();
  mockState.models = [{ id: 'm-old', object: 'model' }];
  mockState.sessionModel = null;
  mockState.modelsDelayMs = 0;
  mockState.refuseSend = false;
  sharedHistory = [];
  mockClients.length = 0;
  observed.gateway = null;
  observed.chat = null;
});

afterEach(async () => {
  if (renderer) {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
  }
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function gateProfile(): GatewayProfile {
  return {
    id: 'alpha',
    name: 'alpha',
    url: 'http://alpha.test:8760',
    kind: 'custom',
    token: 'token-1',
    createdAt: 0,
    model: 'm-old',
  } as unknown as GatewayProfile;
}

async function mount(): Promise<void> {
  await act(async () => {
    renderer = TestRenderer.create(
      <GatewayProvider>
        <Capture />
      </GatewayProvider>,
    );
  });
  await settle();
  // The Gate connect lands behind the manifest read's own timers.
  await settle(10, 2_000);
}

const client = (): FakeClient => {
  const found = mockClients[mockClients.length - 1];
  if (!found) throw new Error('no fake client was made');
  return found;
};
const texts = (): string[] => chatApi().messages.map((m) => m.text);

async function send(text: string): Promise<void> {
  await act(async () => {
    void gatewayApi().sendChatInput(text).catch(() => undefined);
  });
  await settleStream();
}

describe('keeping the chat when the model changes', () => {
  beforeEach(() => {
    mockState.gateways = [gateProfile()];
    mockState.activeId = 'alpha';
    mockState.manifests.set(gateProfile().url, GATE_MANIFEST);
  });

  test('picking a model keeps the messages and the chat id', async () => {
    await mount();
    expect(gatewayApi().currentSessionId).toBe('live-session');
    expect(texts()).toContain('ping');

    await act(async () => {
      gatewayApi().selectModel('m-new', 'custom:onea');
    });
    await settle();

    expect(gatewayApi().currentSessionId).toBe('live-session');
    expect(texts()).toContain('ping');
    expect(texts()).toContain('pong');
  });

  test('the next message goes to the same chat on the new model', async () => {
    await mount();
    await act(async () => {
      gatewayApi().selectModel('m-new', 'custom:onea');
    });
    await settle();

    await send('again');
    const last = client().streams.at(-1);
    expect(last?.options.sessionId).toBe('live-session');
    expect(last?.options.model).toBe('m-new');
    expect(last?.options.providerId).toBe('custom:onea');
  });

  test('picking a model keeps the messages and the chat id from /model set', async () => {
    await mount();
    await send('/model m-slash');
    await settle();

    expect(gatewayApi().activeGateway?.model).toBe('m-slash');
    expect(gatewayApi().currentSessionId).toBe('live-session');
    expect(texts()).toContain('ping');

    await send('after the slash pick');
    const last = client().streams.at(-1);
    expect(last?.options.sessionId).toBe('live-session');
    expect(last?.options.model).toBe('m-slash');
  });

  test('a chat begun on another model is resumed after a reconnect, and no chat is created', async () => {
    mockState.sessionModel = 'began-on-this';
    await mount();

    expect(gatewayApi().currentSessionId).toBe('live-session');
    expect(client().createdSessions).toHaveLength(0);
    expect(texts()).toContain('ping');
  });

  test('a removed model falls back inside the same chat', async () => {
    // The catalogue lands after the history paint, as a real Gate's slow
    // catalogue read does against its fast session read — so the note the
    // repair appends is not the thing a paint then replaces.
    mockState.modelsDelayMs = 50;
    mockState.models = [
      { id: 'm-old', object: 'model', available: false },
      { id: 'm-fallback', object: 'model', available: true },
    ];
    await mount();
    await settle();

    expect(gatewayApi().activeGateway?.model).toBe('m-fallback');
    expect(gatewayApi().currentSessionId).toBe('live-session');
    expect(texts()).toContain('ping');
    expect(texts().some((t) => /Switched to m-fallback/.test(t))).toBe(true);
  });

  test('another backend still opens its own chat', async () => {
    await mount();
    expect(gatewayApi().currentSessionId).toBe('live-session');

    await act(async () => {
      gatewayApi().selectBackend('other-backend');
    });
    await settle();

    expect(gatewayApi().currentSessionId).toBe('other-session');
  });

  test('another Bot still opens its own chat', async () => {
    await mount();
    expect(gatewayApi().currentSessionId).toBe('live-session');

    let landed = false;
    await act(async () => {
      landed = await gatewayApi().openBot('anvil');
    });
    await settle();

    expect(landed).toBe(true);
    expect(gatewayApi().currentSessionId).toBe('bot-session');
  });

  test('a direct Hermes with no provider known still starts a new chat, and says so', async () => {
    const direct = { ...gateProfile(), kind: 'hermes', providerId: undefined } as GatewayProfile;
    // No manifest at this address: identification must leave it a direct Hermes.
    mockState.manifests.clear();
    mockState.gateways = [direct];
    await mount();
    expect(gatewayApi().currentSessionId).toBe('live-session');

    await act(async () => {
      gatewayApi().selectModel('m-new');
    });

    expect(gatewayApi().currentSessionId).toBeUndefined();
    expect(texts()).toEqual([expect.stringContaining('New chat on m-new')]);

    // And it is true: the message opens a chat, it does not go back to the old one.
    await settle();
    await send('first words');
    expect(client().createdSessions).toEqual([expect.objectContaining({ model: 'm-new' })]);
    expect(client().streams.at(-1)?.options.sessionId).toBe('created-session');
    await send('second words');
    expect(client().createdSessions).toHaveLength(1);
    expect(client().streams.at(-1)?.options.sessionId).toBe('created-session');
  });

  test('a model typed on a direct Hermes is not sent under the last one’s provider', async () => {
    mockState.manifests.clear();
    mockState.gateways = [{ ...gateProfile(), kind: 'hermes', providerId: 'custom:onea' } as GatewayProfile];
    await mount();
    await send('/model m-slash');
    await settle();

    // Nobody said who owns it, so it cannot be promised inside this chat.
    expect(gatewayApi().activeGateway?.model).toBe('m-slash');
    expect(gatewayApi().activeGateway?.providerId).toBeUndefined();
    expect(gatewayApi().currentSessionId).toBeUndefined();
    expect(texts().join('\n')).toMatch(/next message starts a new chat on this model/i);
    await send('first words');
    expect(client().createdSessions).toHaveLength(1);
    expect(client().streams.at(-1)?.options.sessionId).toBe('created-session');
  });

  test('a removed model’s stand-in goes out under its own provider', async () => {
    mockState.manifests.clear();
    mockState.gateways = [{ ...gateProfile(), kind: 'hermes', providerId: 'custom:gone' } as GatewayProfile];
    mockState.models = [
      { id: 'm-old', object: 'model', available: false, providerId: 'custom:gone' } as never,
      { id: 'm-fallback', object: 'model', available: true, providerId: 'custom:here' } as never,
    ];
    await mount();
    await settle();
    expect(gatewayApi().activeGateway?.model).toBe('m-fallback');
    expect(gatewayApi().activeGateway?.providerId).toBe('custom:here');
  });

  test('OpenClaw is unchanged', () => {
    // Pinned off the source, as gateway-openclaw-model-offline-test does: the
    // OpenClaw branch of selectModel records the pick and returns before any
    // release logic, and keepsChat never claims a chat for it.
    const fs = jest.requireActual('fs') as { readFileSync(path: string, encoding: string): string };
    const sep = __dirname.includes('\\') ? '\\' : '/';
    const src = fs
      .readFileSync([__dirname, '..', 'src', 'context', 'gateway-provider.tsx'].join(sep), 'utf8')
      .replace(/\r\n/g, '\n');
    const start = src.indexOf('const selectModel = useCallback');
    const body = src.slice(start, src.indexOf('const keepModel = useCallback', start));
    const openclawAt = body.indexOf("activeGateway?.kind === 'openclaw'");
    const releaseAt = body.indexOf('shouldReleaseSessionForModel');
    expect(openclawAt).toBeGreaterThan(-1);
    expect(releaseAt).toBeGreaterThan(openclawAt);
    expect(keepsChat({ kind: 'openclaw' })).toBe(false);
  });
});

describe('the line where the model changed', () => {
  beforeEach(() => {
    // The Gate still lists this chat under its first model, m-old.
    mockState.sessionModel = 'm-old';
    mockState.gateways = [gateProfile()];
    mockState.activeId = 'alpha';
    mockState.manifests.set(gateProfile().url, GATE_MANIFEST);
  });

  test('the line appears with the next message sent, not with the pick', async () => {
    await mount();
    await act(async () => {
      gatewayApi().selectModel('m-new', 'custom:onea');
    });
    await settle();
    expect(texts()).not.toContain('m-new from here');

    await send('next words');
    const index = texts().indexOf('m-new from here');
    expect(index).toBeGreaterThan(-1);
    expect(chatApi().messages[index + 1].role).toBe('user');
    expect(chatApi().messages[index + 1].text).toBe('next words');
    expect(chatApi().messages[index].role).toBe('system');
    expect(chatApi().messages[index].modelChange).toBe('m-new');
  });

  test('the line is not in what is sent to a model', async () => {
    await mount();
    await act(async () => {
      gatewayApi().selectModel('m-new', 'custom:onea');
    });
    await settle();
    await send('next words');

    const sent = client().streams.at(-1)!.messages as { role: string; content: string }[];
    expect(sent.some((m) => m.role === 'system' || /from here/.test(m.content))).toBe(false);
    expect(sent.at(-1)).toEqual({ role: 'user', content: 'next words' });
  });

  test('a phone whose storage hangs still sends the message', async () => {
    await mount();
    await act(async () => {
      gatewayApi().selectModel('m-new', 'custom:onea');
    });
    await settle();
    const read = keyValueStorage.getItem.bind(keyValueStorage);
    let release: () => void = () => undefined;
    const hang = jest.spyOn(keyValueStorage, 'getItem').mockImplementation((key) =>
      key.startsWith('model-changes')
        ? new Promise((resolve) => { release = () => resolve(null); })
        : read(key));
    await send('next words');
    expect(client().streams.at(-1)?.options.model).toBe('m-new');
    hang.mockRestore();
    release();
    await settle();
  });

  test('of two messages with the same words, the line is above the one just sent', async () => {
    await mount();
    await send('again');
    await act(async () => {
      gatewayApi().selectModel('m-new', 'custom:onea');
    });
    await settle();
    await send('again');
    const shown = texts();
    expect(shown.filter((t) => t === 'm-new from here')).toHaveLength(1);
    expect(shown.indexOf('m-new from here')).toBe(shown.lastIndexOf('again') - 1);
  });

  test('the line is not drawn in a chat moved to meanwhile', async () => {
    await mount();
    await act(async () => {
      gatewayApi().selectModel('m-new', 'custom:onea');
    });
    await settle();
    await act(async () => {
      void gatewayApi().sendChatInput('next words').catch(() => undefined);
      gatewayApi().selectBackend('other-backend');
    });
    await settle(8, 20);
    expect(gatewayApi().currentSessionId).toBe('other-session');
    expect(texts()).not.toContain('m-new from here');
  });

  test('a message the PC never took leaves no line, and its resend is timed when it goes', async () => {
    await mount();
    await act(async () => {
      gatewayApi().selectModel('m-new', 'custom:onea');
    });
    await settle();
    mockState.refuseSend = true;
    await send('next words');
    expect(texts()).not.toContain('m-new from here');

    mockState.refuseSend = false;
    await settle(5, 60_000);
    const before = Date.now();
    await send('next words again');
    const line = chatApi().messages.find((m) => m.modelChange === 'm-new');
    expect(line?.timestamp).toBeGreaterThanOrEqual(before);
  });

  test('the line is back in place after the chat is reopened', async () => {
    await mount();
    await act(async () => {
      gatewayApi().selectModel('m-new', 'custom:onea');
    });
    await settle();
    await send('next words');
    expect(texts()).toContain('m-new from here');

    // Reopen the app on the same phone and PC: the line is re-placed from the
    // device's own record, not from the host's history.
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
    observed.gateway = null;
    observed.chat = null;
    await mount();
    const lineAt = texts().indexOf('m-new from here');
    expect(lineAt).toBeGreaterThan(-1);
    expect(texts()[lineAt + 1]).toBe('next words');
  });
});
