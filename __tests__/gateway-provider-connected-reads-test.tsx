import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import * as Notifications from 'expo-notifications';
import { AppState, type AppStateStatus } from 'react-native';

import {
  GatewayProvider,
  useChatSurface,
  useGateway,
  type ChatSurfaceContextValue,
  type GatewayContextValue,
} from '@/context/gateway-provider';
import { registerCrestFleet } from '@/lib/bot-avatar';
import { writeCached } from '@/lib/cache/swr-store';
import type { PublicBot } from '@/lib/gateway/bots';
import { gateManifestCacheKey, saveCachedGateManifest } from '@/lib/portal/attach-manifest';
import { APP_SESSION_SOURCE } from '@/lib/gateway/messages';
import { saveWorkflows } from '@/lib/gateway/workflows';
import { keyValueStorage } from '@/lib/storage/key-value';
import { removeGatewayIds } from '@/lib/gateway/storage';
import { syncPushRegistration } from '@/lib/notifications/push-registration';
import type { ConnectionStatus, GatewayProfile, HermesSession } from '@/lib/gateway/types';
import type { PortalClient, PortalClientCallbacks } from '@/lib/portal/adapters';
import type { GatewayManifest } from '@/lib/portal/manifest';

// SPD-1/SPD-4: a cold connect read the same facts more than once, and every
// transition to `connected` fired the whole set together against a
// single-threaded Gate while the transcript the operator is waiting for was
// still in flight. The client is the seam; the provider's own scheduling is the
// observation.

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

const mockState = {
  gateways: [] as GatewayProfile[],
  activeId: null as string | null,
  settings: { autoConnect: true, onboardingComplete: true, voiceEngine: 'auto' },
  manifests: new Map<string, GatewayManifest | null>(),
  /** Every well-known URL the provider asked for, in order. */
  manifestFetches: [] as string[],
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
  HIGH_PRIORITY_WAVE_SIZE: 4,
  probeGatewayCandidates: jest.fn(async () => ({ ok: false, url: '', error: 'no candidate' })),
  probeGatewayUrl: jest.fn(async (url: string) =>
    mockProbeOk ? { ok: true, url } : { ok: false, url, error: 'Network request failed' },
  ),
  probeHighPriorityCandidates: jest.fn(async () => null),
}));

jest.mock('@/lib/portal/manifest', () => {
  const actual = jest.requireActual('@/lib/portal/manifest') as Record<string, unknown>;
  return {
    ...actual,
    fetchGatewayManifestWithLookupRetry: jest.fn(async (url: string) => {
      mockState.manifestFetches.push(url);
      return mockState.manifests.get(url) ?? null;
    }),
  };
});

// The relay's own socket is not under test here; its reports are.
const mockRelay = {
  listeners: new Set<(s: { state: string; sinceMs: number }) => void>(),
  state: 'ready' as string,
  retried: [] as string[],
  replaced: [] as string[],
};

jest.mock('@/lib/relay/registry', () => ({
  ...(jest.requireActual('@/lib/relay/registry') as Record<string, unknown>),
  watchRelay: (_url: string, listener: (s: { state: string; sinceMs: number }) => void) => {
    mockRelay.listeners.add(listener);
    return () => { mockRelay.listeners.delete(listener); };
  },
  relayStateOf: () => mockRelay.state,
  retryRelay: async (url: string) => { mockRelay.retried.push(url); },
  replaceRelaySocket: (url: string) => { mockRelay.replaced.push(url); },
}));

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

// The Gate relays an approval as an Expo push the moment its card goes up. The
// provider listens for that live event; this mock hands the test its listener.
jest.mock('expo-notifications', () => ({
  addNotificationReceivedListener: jest.fn(),
}));

jest.mock('@/lib/notifications/routine-sync', () => ({
  rearmRoutineNotifications: jest.fn(async () => undefined),
  syncRoutineNotification: jest.fn(async () => undefined),
  cancelRoutineNotification: jest.fn(async () => undefined),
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
  createClientForKind: jest.fn((_kind: string, _gateway: GatewayProfile, callbacks: PortalClientCallbacks) => {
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

/** The same Gate, answered from a host it has since moved to. */
const MOVED_GATE_MANIFEST = {
  ...GATE_MANIFEST,
  name: 'Versutus Gate (moved)',
} as unknown as GatewayManifest;

const HISTORY = [
  { id: 'm1', role: 'user', content: 'ping', timestamp: 1 },
  { id: 'm2', role: 'assistant', content: 'pong', timestamp: 2 },
];

const HELLO = { type: 'hello-ok', protocol: 1, server: { version: '0.18.0' } };
const SESSION = { id: 'live-session', title: 'Live', createdAt: 0 } as unknown as HermesSession;
const HEALTHY = { status: 'ok' };

const CRON_JOB = {
  id: 'job-sweep',
  title: 'Minute sweep',
  name: '[bot:scout] Minute sweep',
  schedule: '0 9 * * *',
  nextRunAt: '2999-01-01T09:00:00.000Z',
};

const ROSTER = [{ id: 'scout', displayName: 'Scout' }];

type ConnectScript = (callbacks: PortalClientCallbacks, setStatus: (next: ConnectionStatus) => void) => Promise<void>;

const CONNECT_OK: ConnectScript = async (callbacks, setStatus) => {
  setStatus('connecting');
  callbacks.onStatus?.('connecting', 'Connecting…');
  setStatus('connected');
  callbacks.onStatus?.('connected');
  callbacks.onHello?.(HELLO);
  callbacks.onHealthCheck?.(true, HEALTHY as never);
};

let connectScript: ConnectScript = CONNECT_OK;
const mockClients: FakeClient[] = [];
/** Whether the built client advertises the cron seam at all. */
let cronAvailable = true;
/** Whether the gateway answers a probe. False models a gateway that is not up. */
let mockProbeOk = true;

type FakeClient = PortalClient & {
  rpcMethods: string[];
  questionAnswers: { questionId: string; answer: unknown }[];
  questionDeclines: string[];
  getModelsCalls: number;
  listCronJobsCalls: number;
  listBotsCalls: number;
  listJobsCalls: number;
  /**
   * The signal each scoped catalogue read was handed — or `null` when the
   * caller passed none, so "no walk-away" and "the walk-away never arrived"
   * cannot be confused for one another.
   */
  catalogueCalls: (AbortSignal | null)[];
};

function mockMakeClient(callbacks: PortalClientCallbacks): FakeClient {
  let sessionId: string | undefined;
  const client = {
    connectionStatus: 'disconnected' as ConnectionStatus,
    statusDetail: '',
    authRejected: false,
    botId: undefined,
    canManageSessions: true,
    rpcMethods: [] as string[],
    questionAnswers: [] as { questionId: string; answer: unknown }[],
    questionDeclines: [] as string[],
    getModelsCalls: 0,
    listCronJobsCalls: 0,
    listBotsCalls: 0,
    listJobsCalls: 0,
    catalogueCalls: [] as (AbortSignal | null)[],
    ...(cronAvailable
      ? {
          listCronJobs: async () => {
            client.listCronJobsCalls += 1;
            return [CRON_JOB];
          },
        }
      : {}),
    connect: async () => {
      await connectScript(callbacks, (next) => {
        client.connectionStatus = next;
      });
    },
    disconnect: () => {
      client.connectionStatus = 'disconnected';
    },
    updateProfile: () => undefined,
    get sessionId() {
      return sessionId;
    },
    set sessionId(id: string | undefined) {
      sessionId = id;
    },
    healthCheck: async () => HEALTHY,
    rpcRequest: async (method: string, params?: Record<string, unknown>) => {
      client.rpcMethods.push(method);
      if (method === 'approvals.pending') {
        if (approvalsReadHold) {
          const hold = approvalsReadHold;
          approvalsReadHold = null;
          return hold;
        }
        return { approvals: approvalsAnswer };
      }
      if (method === 'questions.pending') {
        if (questionsReadHold) {
          const hold = questionsReadHold;
          questionsReadHold = null;
          return hold;
        }
        return { questions: questionsAnswer };
      }
      if (method === 'question.answer') {
        throwQuestionDecisionRefusal();
        client.questionAnswers.push({
          questionId: String(params?.questionId ?? ''),
          answer: params?.answer,
        });
        return { questionId: params?.questionId, state: 'answered' };
      }
      if (method === 'question.decline') {
        throwQuestionDecisionRefusal();
        client.questionDeclines.push(String(params?.questionId ?? ''));
        return { questionId: params?.questionId, state: 'declined' };
      }
      return { data: [] };
    },
    streamChat: async () => 'pong',
    getModels: async () => {
      client.getModelsCalls += 1;
      if (modelsAnswer) return modelsAnswer();
      return [{ id: 'm1', object: 'model' }];
    },
    getCapabilities: async () => ({
      chat: true,
      models: true,
      ...(advertisedRpcMethods ? { rpcMethods: advertisedRpcMethods } : {}),
    }),
    getSessions: async () => [SESSION],
    listBotSessionCatalogue: async (
      _botId: string,
      _limit?: number,
      options?: { signal?: AbortSignal },
    ) => {
      client.catalogueCalls.push(options?.signal ?? null);
      return [SESSION];
    },
    createSession: async () => SESSION,
    getSessionMessages: async () => HISTORY,
    stopRun: async () => undefined,
    setBotId: () => undefined,
    setBackendId: () => undefined,
    suspendReconnect: () => undefined,
    resumeReconnect: () => undefined,
    forceReconnect: () => {
      client.connectionStatus = 'reconnecting';
      callbacks.onStatus?.('reconnecting', 'Checking the connection');
    },
    listBots: async () => {
      client.listBotsCalls += 1;
      return ROSTER;
    },
    ...(mockReadBots ? { readBots: () => mockReadBots!() } : {}),
    ...(mockListTurns ? { listTurns: (filter?: { limit?: number }) => mockListTurns!(filter) } : {}),
    listJobs: async () => {
      client.listJobsCalls += 1;
      return [{ id: CRON_JOB.id, name: CRON_JOB.name, schedule: CRON_JOB.schedule }];
    },
  };
  return client as unknown as FakeClient;
}

/** When set, the built client also offers `readBots`, answering from here. */
let mockReadBots: (() => Promise<{ bots: PublicBot[]; gaps: string[] }>) | null = null;

/** When set, the built client keeps a turn journal answering from here. */
let mockListTurns: ((filter?: { limit?: number; status?: string }) => Promise<unknown[]>) | null = null;

/** What `getModels` answers; a promise that never settles stalls the whole point. */
let modelsAnswer: (() => Promise<unknown[]>) | null = null;

/**
 * Parks the next `approvals.pending` read until the test releases it, so the
 * pending list's phase can be observed while that read is genuinely in flight.
 */
let approvalsReadHold: Promise<unknown> | null = null;

/**
 * The rows the Gate holds right now. A test assigns this while the connection
 * stays up to model an approval raised after the phone connected; every inbox
 * read answers with it, so only a read the provider makes on its own can bring
 * the row into `pendingApprovals`.
 */
let approvalsAnswer: unknown[] = [];

/** The questions the Gate holds right now; every read answers with it. */
let questionsAnswer: unknown[] = [];

/** Parks the next `questions.pending` read until the test releases it. */
let questionsReadHold: Promise<unknown> | null = null;

/** The RPC method table the fake Gate advertises in its capabilities read. */
let advertisedRpcMethods: string[] | undefined;

/** The refusal the next `question.answer` / `question.decline` throws. */
let questionDecisionRefusal: { code: string; message: string } | null = null;

function throwQuestionDecisionRefusal(): void {
  if (!questionDecisionRefusal) return;
  const error = new Error(questionDecisionRefusal.message) as Error & { code?: string };
  error.code = questionDecisionRefusal.code;
  throw error;
}

const observed: { gateway: GatewayContextValue | null; chat: ChatSurfaceContextValue | null } = {
  gateway: null,
  chat: null,
};

/** `pendingApprovalsState` on every commit since the last reset. */
const pendingStatesSeen: GatewayContextValue['pendingApprovalsState'][] = [];

type PushedNotification = { request: { content: { data?: Record<string, unknown> } } };

/** Every listener the provider installed through `addNotificationReceivedListener`. */
const pushedNotificationListeners: ((notification: PushedNotification) => void)[] = [];

/** Deliver a relayed push the way the platform would while the app is running. */
function pushNotification(data: Record<string, unknown>): void {
  for (const listener of [...pushedNotificationListeners]) {
    listener({ request: { content: { data } } });
  }
}

function recordContexts(gateway: GatewayContextValue, chat: ChatSurfaceContextValue): null {
  observed.gateway = gateway;
  observed.chat = chat;
  // Every commit's pending-read phase, so a test can tell a read that kept the
  // list on screen from one that swapped it for the inbox's skeleton.
  pendingStatesSeen.push(gateway.pendingApprovalsState);
  return null;
}

function Capture() {
  return recordContexts(useGateway(), useChatSurface());
}

function gatewayApi(): GatewayContextValue {
  if (!observed.gateway) throw new Error('the provider has not mounted');
  return observed.gateway;
}

function approvalsReads(client: FakeClient): number {
  return client.rpcMethods.filter((method) => method === 'approvals.pending').length;
}

function questionsReads(client: FakeClient): number {
  return client.rpcMethods.filter((method) => method === 'questions.pending').length;
}

let renderer: TestRenderer.ReactTestRenderer | null = null;
let appStateListeners: ((state: AppStateStatus) => void)[] = [];

/** Drain promises and let whatever the code under test scheduled come due. */
async function settle(rounds = 12, ms = 1): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

function profile(overrides: Partial<GatewayProfile> & { id: string; url: string }): GatewayProfile {
  return {
    name: overrides.id,
    kind: 'hermes',
    token: 'token-1',
    createdAt: 0,
    ...overrides,
  } as GatewayProfile;
}

async function mount(): Promise<void> {
  await act(async () => {
    renderer = TestRenderer.create(
      <GatewayProvider>
        <Capture />
      </GatewayProvider>,
    );
  });
  // Enough for the connect to land, and nothing more: the connected-time reads
  // this file is about are all further out than this.
  await settle(6, 0);
}

beforeEach(async () => {
  // The gate-manifest cache is this device's real key-value storage, and one
  // of these tests writes to it: a test that means to exercise the LIVE path
  // must not inherit a cached document and quietly take the cached one instead.
  await keyValueStorage.removeItem(gateManifestCacheKey('alpha'));
  jest.useFakeTimers();
  mockState.gateways = [];
  mockState.activeId = null;
  mockState.settings = { autoConnect: true, onboardingComplete: true, voiceEngine: 'auto' };
  mockState.manifests = new Map();
  mockState.manifestFetches = [];
  mockClients.length = 0;
  connectScript = CONNECT_OK;
  cronAvailable = true;
  mockProbeOk = true;
  mockReadBots = null;
  mockListTurns = null;
  modelsAnswer = null;
  approvalsReadHold = null;
  approvalsAnswer = [];
  questionsAnswer = [];
  questionsReadHold = null;
  advertisedRpcMethods = undefined;
  questionDecisionRefusal = null;
  appStateListeners = [];
  observed.gateway = null;
  observed.chat = null;
  pendingStatesSeen.length = 0;
  pushedNotificationListeners.length = 0;
  jest.mocked(Notifications.addNotificationReceivedListener).mockImplementation(((listener: (
    notification: PushedNotification,
  ) => void) => {
    pushedNotificationListeners.push(listener);
    return {
      remove: () => {
        const at = pushedNotificationListeners.indexOf(listener);
        if (at >= 0) pushedNotificationListeners.splice(at, 1);
      },
    };
  }) as unknown as typeof Notifications.addNotificationReceivedListener);
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _type: string,
    listener: (state: AppStateStatus) => void,
  ) => {
    appStateListeners.push(listener);
    return {
      remove: () => {
        const at = appStateListeners.indexOf(listener);
        if (at >= 0) appStateListeners.splice(at, 1);
      },
    };
  }) as unknown as typeof AppState.addEventListener);
});

afterEach(async () => {
  if (renderer) {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
  }
  jest.restoreAllMocks();
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('one manifest read per connect', () => {
  test('a disconnected provider reports approvals as unavailable, not successfully empty', async () => {
    await mount();

    expect(gatewayApi().status).toBe('disconnected');
    expect(gatewayApi().pendingApprovals).toEqual([]);
    expect(gatewayApi().pendingApprovalsState).toBe('unavailable');
  });

  test('a live-served manifest is not fetched again after connect', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);

    await mount();
    await settle(4, 2_000);

    expect(gatewayApi().status).toBe('connected');
    // The document the client was built from, read once.
    expect(mockState.manifestFetches).toEqual([alpha.url]);
    expect(gatewayApi().activeManifest?.name).toBe('Versutus Gate');
  });

  test('a cached manifest refreshes in the background and is published when it lands', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, MOVED_GATE_MANIFEST);
    await saveCachedGateManifest(alpha.id, GATE_MANIFEST);

    await mount();
    await settle(4, 2_000);

    expect(gatewayApi().status).toBe('connected');
    // The refresh inside the attach is the only read: the attach did not queue
    // a second one behind it.
    expect(mockState.manifestFetches).toEqual([alpha.url]);
    expect(gatewayApi().activeManifest?.name).toBe('Versutus Gate (moved)');
  });

  test('the connect does not wait on a model catalogue read for its default pin', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642' });
    modelsAnswer = () => new Promise<unknown[]>(() => undefined);
    await mount();

    let finished = false;
    await act(async () => {
      void gatewayApi().connectGateway(alpha).then(() => {
        finished = true;
      });
      await jest.advanceTimersByTimeAsync(0);
    });

    // `attachClient` used to await this read, so every caller of connectGateway
    // — including the transcript read the operator is watching — sat behind it.
    expect(finished).toBe(true);
    expect(gatewayApi().status).toBe('connected');
  });

  test('a live-served manifest still retires the child profiles it replaces, once', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    // A provider child profile from before providers stayed on the parent Gate.
    const legacyChild = profile({
      id: `${alpha.id}::openai`,
      url: `${alpha.url}/p/openai`,
      kind: 'custom',
      parentId: alpha.id,
    });
    mockState.gateways = [alpha, legacyChild];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    jest.mocked(removeGatewayIds).mockClear();

    await mount();
    await settle(4, 2_000);

    // The manifest is not read again after this connect, so the publish that
    // built the client is the only thing that knows what this Gate serves — and
    // the roster that document implies is retired with it, once.
    expect(mockState.manifestFetches).toEqual([alpha.url]);
    expect(jest.mocked(removeGatewayIds).mock.calls).toEqual([[[legacyChild.id]]]);
    expect(gatewayApi().gateways.map((item) => item.id)).toEqual([alpha.id]);
  });
});

describe('the connected-time reads take their turn', () => {
  async function connectAlpha(): Promise<FakeClient> {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 2_000);
    return mockClients[0];
  }

  test('approvals land before the routine list, and neither lands first', async () => {
    const client = await connectAlpha();
    expect(approvalsReads(client)).toBe(1);
    expect(gatewayApi().pendingApprovals).toEqual([]);
    expect(gatewayApi().pendingApprovalsState).toBe('ready');
    expect(client.listCronJobsCalls).toBe(1);
  });

  test('the fan-out is staggered behind the transcript, not fired with it', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);

    await act(async () => {
      renderer = TestRenderer.create(
        <GatewayProvider>
          <Capture />
        </GatewayProvider>,
      );
    });
    await settle(4, 0);
    const client = mockClients[0];

    // Nothing has read anything yet: the transcript is still in flight.
    expect(approvalsReads(client)).toBe(0);
    expect(client.listCronJobsCalls).toBe(0);
    expect(client.listBotsCalls).toBe(0);

    await advance(300);
    expect(approvalsReads(client)).toBe(0);
    expect(client.listCronJobsCalls).toBe(0);

    await advance(400);
    expect(approvalsReads(client)).toBe(1);
    expect(client.listCronJobsCalls).toBe(0);
    expect(client.listBotsCalls).toBe(0);

    await advance(300);
    expect(client.listCronJobsCalls).toBe(1);

    await advance(400);
    expect(client.listBotsCalls).toBe(1);
  });

  test('the routine re-arm reuses the cron read instead of asking the jobs route again', async () => {
    const client = await connectAlpha();
    expect(client.listCronJobsCalls).toBe(1);
    // The two reads name the same facts through different routes; asking twice
    // on one connect is the duplicate this removes.
    expect(client.listJobsCalls).toBe(0);
  });

  test('the routine re-arm still asks the jobs route when the cron read never landed', async () => {
    // A gateway with no cron seam at all: the widget read cannot run, so the
    // re-arm has to read for itself or notices go unarmed.
    cronAvailable = false;
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 2_000);

    const client = mockClients[0];
    expect(client.listCronJobsCalls).toBe(0);
    expect(client.listJobsCalls).toBe(1);
  });

  test("the monitor's own recovery inside the window repeats no fan-out", async () => {
    const client = await connectAlpha();
    expect(client.listCronJobsCalls).toBe(1);
    expect(client.listBotsCalls).toBe(1);

    // The monitor recovers in place: the SAME client re-verifies and announces
    // `connected` again, so the generation is unchanged and the facts it just
    // read are still the facts.
    await act(async () => {
      mockClients[0].forceReconnect?.();
    });
    await act(async () => {
      await mockClients[0].connect();
    });
    await settle(4, 2_000);

    expect(client.listCronJobsCalls).toBe(1);
    expect(client.listBotsCalls).toBe(1);
    expect(client.listJobsCalls).toBe(0);
    // An approval nobody has answered still has to appear.
    expect(approvalsReads(client)).toBeGreaterThan(1);
  });

  test('a flap inside the stagger window does not earn the self-heal stamp', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);

    // Connected, with the whole fan-out still queued.
    await mount();
    const client = mockClients[0];

    // The connection drops again inside the stagger window, so every pending
    // timer is cancelled with it: this transition ran no fan-out at all.
    await act(async () => {
      client.forceReconnect?.();
    });
    await act(async () => {
      await client.connect();
    });
    await settle(4, 2_000);

    // A fan-out that never ran has read nothing, so it cannot stand in for the
    // one the recovery is owed — the stamp is written when the set completes.
    expect(client.listCronJobsCalls).toBe(1);
    expect(client.listBotsCalls).toBe(1);
  });

  test("the monitor's own recovery registers nothing again", async () => {
    jest.mocked(syncPushRegistration).mockClear();
    const client = await connectAlpha();
    expect(jest.mocked(syncPushRegistration)).toHaveBeenCalledTimes(1);

    // The same self-heal as the case above, 30 s later — inside the window a
    // fan-out is remembered for, and a flapping link repeats it every 30–70 s.
    await advance(30_000);
    await act(async () => {
      mockClients[0].forceReconnect?.();
    });
    await act(async () => {
      await mockClients[0].connect();
    });
    await settle(4, 2_000);

    // Push registration takes the same silent-recovery decision the staggered
    // reads take: the token the Gate already holds is not worth a native token
    // read and an authenticated RPC per flap. (The window inside the module
    // itself is push-registration-once-test.ts.)
    expect(client.listCronJobsCalls).toBe(1);
    expect(jest.mocked(syncPushRegistration)).toHaveBeenCalledTimes(1);
  });

  test('a real reconnect of a new client registers again', async () => {
    jest.mocked(syncPushRegistration).mockClear();
    await connectAlpha();
    expect(jest.mocked(syncPushRegistration)).toHaveBeenCalledTimes(1);

    // A new client, a new generation: this `connected` is a real one, so the
    // registration still happens on the first connect after it.
    await act(async () => {
      await gatewayApi().disconnectGateway();
    });
    await act(async () => {
      await gatewayApi().connectGateway(profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' }));
    });
    await settle(4, 2_000);

    expect(jest.mocked(syncPushRegistration)).toHaveBeenCalledTimes(2);
  });

  test('a profile written while connected does not push the workflow read out', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await saveWorkflows(alpha.id, [
      { id: 'wf-1', name: 'Morning sweep', steps: [{ id: 'step-1', prompt: 'Summarise the runs' }] },
    ]);

    await mount();
    // 1s in, the default-model pin writes a brand new profile object (a model
    // the profile did not carry). That is the kind of write that used to
    // restart this read's timer behind it.
    await advance(1_000);
    expect(gatewayApi().activeGateway?.model).toBe('m1');
    // 1.8s: the back of the connected-time queue.
    await advance(800);

    expect(gatewayApi().relatedWorkflows).toHaveLength(1);
  });

  test('a real reconnect of a new client still fans out', async () => {
    const client = await connectAlpha();
    expect(client.listCronJobsCalls).toBe(1);

    await act(async () => {
      await gatewayApi().disconnectGateway();
    });
    await act(async () => {
      await gatewayApi().connectGateway(profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' }));
    });
    await settle(4, 2_000);

    expect(mockClients).toHaveLength(2);
    expect(mockClients[1].listCronJobsCalls).toBe(1);
    expect(mockClients[1].listBotsCalls).toBe(1);
    expect(client.listCronJobsCalls).toBe(1);
  });

  test('leaving inside the stagger window reads nothing more', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    const client = mockClients[0];
    // Connected, with the whole fan-out still queued.
    const modelsAtLeave = client.getModelsCalls;

    await act(async () => {
      gatewayApi().disconnectGateway();
    });
    await settle(4, 2_000);

    // Every timer the connection armed is cancelled with it. The default-model
    // pin is the one that has to be: its disposer is thrown away, so nothing
    // but the canceller can stop it, and a client already discarded would be
    // the one it read from.
    expect(client.getModelsCalls).toBe(modelsAtLeave);
    expect(client.listCronJobsCalls).toBe(0);
    expect(client.listBotsCalls).toBe(0);
    expect(gatewayApi().status).toBe('disconnected');
  });
});

// The inbox used to be read once per connection transition and never again. A
// run the phone did not start raises its approval at the Gate afterwards, and
// the Gate's policy denies it unanswered after 120 s: a connected phone that
// read the list only at connect never learned the request existed, and the
// badge — the same `pendingApprovals` list, counted — stayed dark with it.
describe('an approval raised after connect reaches the inbox without a pull', () => {
  async function connectAlpha(): Promise<FakeClient> {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 2_000);
    return mockClients[0];
  }

  test('the row is listed while the connection stays up, with no manual refresh', async () => {
    const client = await connectAlpha();
    expect(gatewayApi().pendingApprovalsState).toBe('ready');
    expect(gatewayApi().pendingApprovals).toEqual([]);
    const readsAtConnect = approvalsReads(client);

    // The Gate raises the request after this phone connected. Nothing calls
    // `refreshPendingApprovals` by hand from here on.
    approvalsAnswer = [
      { approvalId: 'late-1', type: 'write', summary: 'Write the minutes to the shared drive' },
    ];
    // The connect read's own loading phase is over; only the repeats from here
    // are this test's business.
    pendingStatesSeen.length = 0;

    // Two reads' worth of connection time, still well inside the Gate's 120 s
    // window. A provider that read only on the `connected` transition sees
    // nothing here.
    await advance(30_000);

    expect(gatewayApi().pendingApprovals.map((row) => row.approvalId)).toEqual(['late-1']);
    // The badge draws `pendingApprovals.length` (side drawer, Runs): one list,
    // so the count moves with the row the moment it lands.
    expect(gatewayApi().pendingApprovals).toHaveLength(1);
    expect(gatewayApi().pendingApprovalsState).toBe('ready');
    // The repeats were the provider's own reads, behind the one the connect made.
    expect(approvalsReads(client)).toBeGreaterThan(readsAtConnect);
    // A repeat keeps the rows on screen: it must not paint the inbox's skeleton
    // over an approval the operator is still deciding.
    expect(pendingStatesSeen).not.toContain('loading');
  });

  test('a disconnect still empties the inbox, and no later read brings the row back', async () => {
    await connectAlpha();
    approvalsAnswer = [{ approvalId: 'late-1', type: 'write' }];
    await advance(30_000);
    expect(gatewayApi().pendingApprovals).toHaveLength(1);

    await act(async () => {
      gatewayApi().disconnectGateway();
    });
    await settle(2);

    expect(gatewayApi().pendingApprovals).toEqual([]);
    expect(gatewayApi().pendingApprovalsState).toBe('unavailable');

    // The Gate still holds the row; there is no live connection to prove it,
    // so no repeat read may put it back.
    await advance(30_000);
    expect(gatewayApi().pendingApprovals).toEqual([]);
    expect(gatewayApi().pendingApprovalsState).toBe('unavailable');
  });
});

// The Gate pushes an approval notice the moment the card goes up, before the
// phone's next poll and without a reconnect. A running app that ignored that
// event made the operator wait out the poll (or a reconnect) inside the Gate's
// 120 s auto-deny window, and the badge stayed dark with the inbox.
describe('an approval push lands in the inbox while the connection stays up', () => {
  async function connectAlpha(): Promise<FakeClient> {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 2_000);
    return mockClients[0];
  }

  test('the pushed row appears and the badge counts it before the next poll', async () => {
    const client = await connectAlpha();
    expect(gatewayApi().status).toBe('connected');
    expect(gatewayApi().pendingApprovals).toEqual([]);
    const readsAtConnect = approvalsReads(client);
    // The connect read's own loading phase is over; this test is about what
    // the push does from here.
    pendingStatesSeen.length = 0;

    // The Gate raises the request and relays its notice at the same moment.
    approvalsAnswer = [
      { approvalId: 'push-1', type: 'workspace_write', summary: 'Write the build output' },
    ];

    // Only the push moves this: no manual refresh, no reconnect, and not
    // enough connection time to reach the next scheduled inbox read.
    await act(async () => {
      pushNotification({ kind: 'approval', runId: 'run-1', gatewayKey: 'alpha' });
      await Promise.resolve();
    });
    await settle(2, 0);

    expect(gatewayApi().pendingApprovals.map((row) => row.approvalId)).toEqual(['push-1']);
    // The badge draws `pendingApprovals.length` (side drawer, Runs): the same
    // list moves the count the instant the pushed row lands.
    expect(gatewayApi().pendingApprovals).toHaveLength(1);
    expect(gatewayApi().pendingApprovalsState).toBe('ready');
    expect(approvalsReads(client)).toBe(readsAtConnect + 1);
    // The connection never dropped and no second client was built.
    expect(mockClients).toHaveLength(1);
    // Reading on a push keeps whatever the operator was already deciding on
    // screen instead of swapping it for the inbox's skeleton.
    expect(pendingStatesSeen).not.toContain('loading');
  });

  test('a push about something other than an approval reads nothing', async () => {
    const client = await connectAlpha();
    const readsAtConnect = approvalsReads(client);
    approvalsAnswer = [{ approvalId: 'push-1', type: 'workspace_write' }];

    await act(async () => {
      pushNotification({ kind: 'run', runId: 'run-1', gatewayKey: 'alpha' });
      await Promise.resolve();
    });
    await settle(2, 0);

    expect(gatewayApi().pendingApprovals).toEqual([]);
    expect(approvalsReads(client)).toBe(readsAtConnect);
  });
});

// Deciding a row re-reads the Gate's inbox. That read used to flip
// `pendingApprovalsState` to `loading`, which the inbox paints as a skeleton
// over every row the operator still has to work through — once per row in a
// batch, and once per tap even for a single row.
describe('a decided row re-reads the inbox without blanking it', () => {
  async function connectAlphaWithRows(): Promise<FakeClient> {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 2_000);
    pendingStatesSeen.length = 0;
    return mockClients[0];
  }

  test('one decision issues one approvals.pending read and no loading flip', async () => {
    const client = await connectAlphaWithRows();
    const before = approvalsReads(client);

    await act(async () => {
      await gatewayApi().decideApproval('a1', 'approve');
    });

    expect(client.rpcMethods).toContain('approval.approve');
    expect(approvalsReads(client) - before).toBe(1);
    expect(gatewayApi().pendingApprovalsState).toBe('ready');
  });

  test('the rows stay on screen while the post-decision read is in flight', async () => {
    const client = await connectAlphaWithRows();
    const before = approvalsReads(client);
    let release = (): void => undefined;
    approvalsReadHold = new Promise<unknown>((resolve) => {
      release = () => resolve({ data: [] });
    });

    let deciding: Promise<void> | null = null;
    await act(async () => {
      deciding = gatewayApi().decideApproval('a1', 'approve');
      await advance(0);
    });

    // The read the decision issues is outstanding: this is the window in which
    // the inbox used to paint its skeleton over every row still to be decided.
    expect(approvalsReads(client) - before).toBe(1);
    expect(pendingStatesSeen).not.toContain('loading');
    expect(gatewayApi().pendingApprovalsState).toBe('ready');

    await act(async () => {
      release();
      await deciding;
    });
    expect(pendingStatesSeen).not.toContain('loading');
  });

  test('refresh: false skips the re-read entirely', async () => {
    const client = await connectAlphaWithRows();
    const before = approvalsReads(client);

    await act(async () => {
      await gatewayApi().decideApproval('a1', 'deny', { refresh: false });
    });

    expect(client.rpcMethods).toContain('approval.deny');
    // A batch decides N rows and re-reads once at the end: this call's own
    // re-read is the one it must not make.
    expect(approvalsReads(client) - before).toBe(0);
    expect(pendingStatesSeen).not.toContain('loading');
  });

  test('the decision is written to the durable audit either way', async () => {
    await connectAlphaWithRows();

    await act(async () => {
      await gatewayApi().decideApproval('audit-row', 'deny', { refresh: false });
    });
    await settle(2);

    const stored = await keyValueStorage.getItem('versutus:approval-audit');
    expect(stored).toContain('audit-row');
  });
});
// The spend fan-out's cancellation is only worth anything if it reaches the
// client's retry ladder, and the provider is the seam in the middle: a signal
// consumed here instead of forwarded stops the pool and leaves every 200-row
// read to retry twice behind a caller that walked away.
describe('the per-Bot read carries the spend fan-out\'s walk-away', () => {
  async function connectedClient(): Promise<FakeClient> {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 2_000);
    return mockClients[0];
  }

  test('the signal a caller cancels on is the one the client is given', async () => {
    const client = await connectedClient();
    expect(gatewayApi().canReadBotSessions).toBe(true);

    const controller = new AbortController();
    await act(async () => {
      await gatewayApi().readBotSessions('scout', 200, controller.signal);
    });

    expect(client.catalogueCalls).toHaveLength(1);
    expect(client.catalogueCalls[0]).toBe(controller.signal);
  });

  test('a caller with no signal is unchanged — the read still goes out', async () => {
    const client = await connectedClient();

    await act(async () => {
      await gatewayApi().readBotSessions('scout', 200);
    });

    expect(client.catalogueCalls).toHaveLength(1);
    expect(client.catalogueCalls[0]).toBeNull();
  });

  test('a client with no scoped read still refuses by name, signal or not', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 2_000);
    const client = mockClients[0];
    delete (client as Partial<FakeClient>).listBotSessionCatalogue;

    await expect(gatewayApi().readBotSessions('scout', 200)).rejects.toThrow(
      /cannot scope a session read by Bot/,
    );
  });
});

const QUESTION = {
  questionId: 'q-1',
  backendId: 'opencode-local',
  environmentId: 'opencode-local',
  botId: 'scout',
  sessionId: 'ses-1',
  title: 'Questions',
  createdAt: '2026-12-22T10:00:00.000Z',
  deadlineAt: '2026-12-22T10:25:00.000Z',
  prompts: [
    {
      key: 'q0',
      header: 'Colour',
      text: 'Which colour do you want?',
      mode: 'single',
      allowCustom: true,
      options: [{ label: 'Blue', description: 'Blue' }],
    },
  ],
};

const CONNECT_WITH_QUESTIONS: ConnectScript = async (callbacks, setStatus) => {
  setStatus('connecting');
  callbacks.onStatus?.('connecting', 'Connecting…');
  setStatus('connected');
  callbacks.onStatus?.('connected');
  callbacks.onHello?.(HELLO);
  callbacks.onCapabilities?.({
    chat: true,
    models: true,
    rpcMethods: ['questions.pending', 'question.answer', 'question.decline'],
  } as never);
  callbacks.onHealthCheck?.(true, HEALTHY as never);
};

describe('agent questions ride the approvals poll and push', () => {
  async function connectAlphaQuestions(): Promise<FakeClient> {
    connectScript = CONNECT_WITH_QUESTIONS;
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 2_000);
    return mockClients[0];
  }

  test('questions are read on the approvals timer without a manual refresh', async () => {
    const client = await connectAlphaQuestions();
    const questionsAtConnect = questionsReads(client);
    const approvalsAtConnect = approvalsReads(client);
    expect(gatewayApi().pendingQuestions).toEqual([]);

    questionsAnswer = [QUESTION];
    await advance(30_000);

    expect(gatewayApi().pendingQuestions.map((question) => question.questionId)).toEqual(['q-1']);
    expect(questionsReads(client)).toBeGreaterThan(questionsAtConnect);
    expect(approvalsReads(client)).toBeGreaterThan(approvalsAtConnect);
  });

  test('an unchanged read keeps the same array identity', async () => {
    await connectAlphaQuestions();
    questionsAnswer = [QUESTION];
    await advance(16_000);
    const first = gatewayApi().pendingQuestions;
    expect(first).toHaveLength(1);

    await act(async () => {
      await gatewayApi().refreshPendingQuestions();
    });

    expect(gatewayApi().pendingQuestions).toBe(first);
  });

  test('a Gate that does not list questions.pending is never asked', async () => {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 2_000);
    const client = mockClients[0];

    await act(async () => {
      await gatewayApi().refreshPendingQuestions();
    });
    await advance(30_000);

    expect(client.rpcMethods).not.toContain('questions.pending');
    expect(gatewayApi().pendingQuestions).toEqual([]);
  });

  test('a disconnect clears questions and stops reading them', async () => {
    const client = await connectAlphaQuestions();
    questionsAnswer = [QUESTION];
    await advance(16_000);
    expect(gatewayApi().pendingQuestions).toHaveLength(1);

    await act(async () => {
      gatewayApi().disconnectGateway();
    });
    await settle(2);

    expect(gatewayApi().pendingQuestions).toEqual([]);
    const reads = questionsReads(client);
    await advance(30_000);
    expect(questionsReads(client)).toBe(reads);
  });

  test('a late questions reply from the previous gateway is not applied', async () => {
    const client = await connectAlphaQuestions();
    let release = (): void => undefined;
    questionsReadHold = new Promise<unknown>((resolve) => {
      release = () => resolve({ questions: [QUESTION] });
    });

    let reading: Promise<void> | null = null;
    await act(async () => {
      reading = gatewayApi().refreshPendingQuestions();
      await Promise.resolve();
    });
    expect(questionsReads(client)).toBeGreaterThan(0);

    await act(async () => {
      gatewayApi().disconnectGateway();
    });
    await settle(2);

    await act(async () => {
      release();
      await reading;
    });
    await settle(2);

    expect(gatewayApi().pendingQuestions).toEqual([]);
  });

  test('answering re-reads the question list', async () => {
    const client = await connectAlphaQuestions();
    questionsAnswer = [QUESTION];
    await advance(16_000);
    questionsAnswer = [];
    const before = questionsReads(client);

    await act(async () => {
      await gatewayApi().answerQuestion('q-1', { q0: 'Blue' });
    });

    expect(client.questionAnswers).toEqual([{ questionId: 'q-1', answer: { q0: 'Blue' } }]);
    expect(questionsReads(client)).toBe(before + 1);
    expect(gatewayApi().pendingQuestions).toEqual([]);
  });

  test('declining re-reads the question list', async () => {
    const client = await connectAlphaQuestions();
    questionsAnswer = [QUESTION];
    await advance(16_000);
    questionsAnswer = [];
    const before = questionsReads(client);

    await act(async () => {
      await gatewayApi().declineQuestion('q-1');
    });

    expect(client.questionDeclines).toEqual(['q-1']);
    expect(questionsReads(client)).toBe(before + 1);
    expect(gatewayApi().pendingQuestions).toEqual([]);
  });

  test('unknown_question re-reads and rethrows', async () => {
    const client = await connectAlphaQuestions();
    questionsAnswer = [QUESTION];
    await advance(16_000);
    questionDecisionRefusal = { code: 'unknown_question', message: 'Unknown question "q-1"' };
    questionsAnswer = [];
    const before = questionsReads(client);

    let failure: unknown;
    await act(async () => {
      try {
        await gatewayApi().answerQuestion('q-1', { q0: 'Blue' });
      } catch (caught) {
        failure = caught;
      }
    });

    expect(failure).toBeInstanceOf(Error);
    expect((failure as { code?: string }).code).toBe('unknown_question');
    expect(questionsReads(client)).toBe(before + 1);
    expect(gatewayApi().pendingQuestions).toEqual([]);
  });

  test('a question push refreshes questions only', async () => {
    const client = await connectAlphaQuestions();
    const questionsAtConnect = questionsReads(client);
    const approvalsAtConnect = approvalsReads(client);
    questionsAnswer = [QUESTION];
    approvalsAnswer = [{ approvalId: 'push-1', type: 'workspace_write' }];

    await act(async () => {
      pushNotification({
        kind: 'question',
        questionId: 'q-1',
        sessionId: 'ses-1',
        botId: 'scout',
        gatewayKey: 'alpha',
      });
      await Promise.resolve();
    });
    await settle(2, 0);

    expect(gatewayApi().pendingQuestions.map((question) => question.questionId)).toEqual(['q-1']);
    expect(questionsReads(client)).toBe(questionsAtConnect + 1);
    expect(approvalsReads(client)).toBe(approvalsAtConnect);

    const questionsBeforeApprovalPush = questionsReads(client);
    await act(async () => {
      pushNotification({ kind: 'approval', runId: 'run-1', gatewayKey: 'alpha' });
      await Promise.resolve();
    });
    await settle(2, 0);

    expect(questionsReads(client)).toBe(questionsBeforeApprovalPush);
  });
});

describe('a backend that did not answer keeps its Bots', () => {
  const bot = (id: string, backendId: string): PublicBot => ({ id, displayName: id, routable: true, backendId });
  const answer = (bots: PublicBot[], gaps: string[] = []) => async () => ({ bots, gaps });
  const lastFleet = () => jest.mocked(registerCrestFleet).mock.calls.at(-1)?.[0];

  async function connectTo(id: string): Promise<GatewayProfile> {
    const gateway = profile({ id, url: `http://${id}.test:8642` });
    mockState.gateways = [gateway];
    mockState.activeId = id;
    await mount();
    await settle(4, 2_000);
    expect(gatewayApi().status).toBe('connected');
    return gateway;
  }

  async function switchTo(id: string): Promise<void> {
    await act(async () => {
      void gatewayApi().connectGateway(profile({ id, url: `http://${id}.test:8642` }));
      await jest.advanceTimersByTimeAsync(0);
    });
    await settle(4, 2_000);
    expect(gatewayApi().activeGateway?.id).toBe(id);
  }

  test('a gap keeps the Bots, marked, and their place in the crest fleet', async () => {
    mockReadBots = answer([bot('scout', 'h'), bot('coder', 'o')]);
    await connectTo('gap-one');
    await act(async () => {
      await gatewayApi().listBots();
    });

    mockReadBots = answer([bot('coder', 'o')], ['h']);
    let bots: PublicBot[] = [];
    await act(async () => {
      bots = await gatewayApi().listBots();
    });

    expect(bots).toEqual([{ ...bot('scout', 'h'), lastSeen: true }, bot('coder', 'o')]);
    expect(lastFleet()).toEqual(['scout', 'coder']);
  });

  test('with nothing read yet, the gap is filled from this gateway\'s remembered roster', async () => {
    await writeCached('roster', 'gap-cold', 'bots', [bot('scout', 'h')]);
    mockReadBots = answer([], ['h']);
    await connectTo('gap-cold');

    let bots: PublicBot[] = [];
    await act(async () => {
      bots = await gatewayApi().listBots();
    });

    expect(bots).toEqual([{ ...bot('scout', 'h'), lastSeen: true }]);
  });

  test('a gateway switch never mixes two gateways, even mid-read', async () => {
    mockReadBots = answer([bot('alpha-bot', 'h')]);
    await connectTo('gap-alpha');
    await act(async () => {
      await gatewayApi().listBots();
    });

    let release: () => void = () => undefined;
    mockReadBots = () =>
      new Promise((resolve) => {
        release = () => resolve({ bots: [], gaps: ['h'] });
      });
    let held: Promise<PublicBot[]> = Promise.resolve([]);
    await act(async () => {
      held = gatewayApi().listBots();
    });
    const releaseAlpha = release;

    mockReadBots = answer([bot('beta-bot', 'o')], ['h']);
    await switchTo('gap-beta');
    let beta: PublicBot[] = [];
    let alpha: PublicBot[] = [];
    await act(async () => {
      releaseAlpha();
      alpha = await held;
      beta = await gatewayApi().listBots();
    });

    expect(alpha.map((entry) => entry.id)).toEqual(['alpha-bot']);
    expect(beta.map((entry) => entry.id)).toEqual(['beta-bot']);
  });
});

describe('the day’s turns for the activity feed', () => {
  async function connected(): Promise<void> {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    await mount();
    await settle(4, 2_000);
  }
  const read = () => gatewayApi().activityFeed.readTurns();
  const refusal = (status: number) => Object.assign(new Error('no'), { status });

  test('asks the journal for its newest 300', async () => {
    const turns = [{ turnId: 't', status: 'done' }];
    const filters: unknown[] = [];
    mockListTurns = async (filter) => {
      filters.push(filter);
      return turns;
    };
    await connected();
    await expect(read()).resolves.toEqual(turns);
    expect(filters).toContainEqual({ limit: 300 });
  });

  test('is null with no journal and throws what else goes wrong', async () => {
    await connected();
    await expect(read()).resolves.toBeNull();

    const client = mockClients[mockClients.length - 1] as unknown as Record<string, unknown>;
    for (const status of [404, 405, 501]) {
      client.listTurns = async () => Promise.reject(refusal(status));
      await expect(read()).resolves.toBeNull();
    }
    client.listTurns = async () => Promise.reject(refusal(500));
    await expect(read()).rejects.toThrow('no');
    // The Gate client answers a missing route with [] and latches this.
    client.listTurns = async () => {
      client.turnsUnsupported = true;
      return [];
    };
    await expect(read()).resolves.toBeNull();
  });
});

describe('a gateway reached through the relay', () => {
  const RELAY_URL = `https://${'a'.repeat(32)}.relay.versutus.invalid`;

  async function relaySays(state: string): Promise<void> {
    mockRelay.state = state;
    await act(async () => {
      for (const listener of [...mockRelay.listeners]) listener({ state, sinceMs: Date.now() });
    });
    await settle(2, 0);
  }

  async function connected() {
    const alpha = profile({ id: 'alpha', url: RELAY_URL });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockRelay.listeners.clear();
    mockRelay.retried.length = 0;
    mockRelay.replaced.length = 0;
    await mount();
    await settle(4, 2_000);
    await relaySays('ready');
    expect(gatewayApi().status).toBe('connected');
    const client = mockClients[mockClients.length - 1];
    client.forceReconnect = jest.fn(() => undefined);
    client.suspendReconnect = jest.fn(() => undefined);
    return client;
  }

  test('a flap under 3 s changes nothing on screen', async () => {
    const client = await connected();
    await relaySays('connecting');
    await advance(2_900);
    expect(gatewayApi().status).toBe('connected');
    await relaySays('ready');
    await advance(5_000);
    expect(gatewayApi().status).toBe('connected');
    expect(client.forceReconnect).not.toHaveBeenCalled();
  });

  test('3 s without the PC is reconnecting, and its return re-verifies once', async () => {
    const client = await connected();
    await relaySays('waiting');
    await advance(3_000);
    expect(gatewayApi().status).toBe('reconnecting');
    await relaySays('handshaking');
    await relaySays('ready');
    expect(client.forceReconnect).toHaveBeenCalledTimes(1);
  });

  test('a PC that refuses this phone stops the retries, until it accepts again', async () => {
    const client = await connected();
    await relaySays('refused');
    expect(gatewayApi().status).toBe('disconnected');
    expect(gatewayApi().authRefused).toBe(true);
    expect(client.suspendReconnect).toHaveBeenCalled();
    await advance(600_000);
    expect(gatewayApi().autoRetry).toBeNull();
    expect(mockClients).toHaveLength(1);

    await relaySays('ready');
    expect(gatewayApi().authRefused).toBe(false);
    expect(client.forceReconnect).toHaveBeenCalledTimes(1);
  });

  test('a refusal stays with the gateway that was refused', async () => {
    await connected();
    await relaySays('refused');
    expect(gatewayApi().authRefused).toBe(true);
    // Same token, so nothing but the gateway itself tells the two apart.
    await act(async () => {
      await gatewayApi().connectGateway(profile({ id: 'beta', url: 'http://beta.test:8642' }));
    });
    await settle(4, 0);
    expect(gatewayApi().activeGateway?.id).toBe('beta');
    expect(gatewayApi().authRefused).toBe(false);
  });

  test('Try again dials the relay now, without rebuilding a live client', async () => {
    await connected();
    await relaySays('waiting');
    await advance(3_000);
    await act(async () => {
      await gatewayApi().retryAutoConnect();
    });
    expect(mockRelay.retried).toEqual([RELAY_URL]);
    expect(mockClients).toHaveLength(1);
  });

  test('coming back to the app dials, and replaces a socket that only claims to be ready', async () => {
    const client = await connected();
    client.healthCheck = async () => null;
    await act(async () => {
      for (const listener of [...appStateListeners]) listener('active');
    });
    await settle(4, 0);
    expect(mockRelay.retried).toEqual([RELAY_URL]);
    expect(mockRelay.replaced).toEqual([RELAY_URL]);
    expect(client.forceReconnect).toHaveBeenCalledTimes(1);
  });

  test('the listener goes with the gateway', async () => {
    await connected();
    expect(mockRelay.listeners.size).toBe(1);
    await act(async () => {
      gatewayApi().disconnectGateway();
    });
    await settle(2, 0);
    expect(mockRelay.listeners.size).toBe(0);
  });
});

describe('a thread read that timed out just after a reconnect', () => {
  const TIMED_OUT = 'Request timed out: GET /v1/sessions/live-session/messages';

  /** Connected, then reconnected to a Gate that has only just started. */
  async function reconnectedTo(read: () => Promise<unknown>) {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    await mount();
    await settle(4, 0);
    const client = mockClients[0];
    const reads = jest.fn(read);
    // Only a thread this app opened is resumed.
    client.getSessions = (async () => [{ ...SESSION, source: APP_SESSION_SOURCE }]) as typeof client.getSessions;
    client.getSessionMessages = reads as unknown as typeof client.getSessionMessages;
    await act(async () => {
      client.forceReconnect?.();
    });
    await act(async () => {
      await client.connect();
    });
    await settle(4, 0);
    return { client, reads };
  }

  test('is read again, and its error goes when the Gate answers', async () => {
    let answers = false;
    const { reads } = await reconnectedTo(async () => {
      if (!answers) throw new Error(TIMED_OUT);
      return HISTORY;
    });
    expect(gatewayApi().status).toBe('connected');
    expect(gatewayApi().lastError).toContain(TIMED_OUT);
    const before = reads.mock.calls.length;

    answers = true;
    await advance(3_000);
    await settle(4, 0);
    expect(reads.mock.calls.length).toBe(before + 1);
    expect(gatewayApi().lastError).toBeNull();
    expect(observed.chat?.messages.map((message) => message.text)).toEqual(['ping', 'pong']);
  });

  test('stops after three more tries, and a dismissed error stays dismissed', async () => {
    const { reads } = await reconnectedTo(async () => {
      throw new Error(TIMED_OUT);
    });
    const before = reads.mock.calls.length;
    await act(async () => {
      gatewayApi().clearLastError();
    });
    for (let index = 0; index < 12; index += 1) await advance(30_000);
    expect(reads.mock.calls.length).toBe(before + 3);
    expect(gatewayApi().lastError).toBeNull();
  });

  test('is left alone when the Gate answered with a refusal', async () => {
    const { reads } = await reconnectedTo(async () => {
      throw new Error('That chat is gone.');
    });
    const before = reads.mock.calls.length;
    await advance(60_000);
    expect(reads.mock.calls.length).toBe(before);
    expect(gatewayApi().lastError).toContain('That chat is gone.');
  });

  test('is not repeated once the gateway is left', async () => {
    const { reads } = await reconnectedTo(async () => {
      throw new Error(TIMED_OUT);
    });
    const before = reads.mock.calls.length;
    await act(async () => {
      gatewayApi().disconnectGateway();
    });
    await advance(60_000);
    expect(reads.mock.calls.length).toBe(before);
  });
});

describe('a card that says the PC did not answer', () => {
  const LATE = 'Request timed out: GET /v1/capabilities';

  /** Connected, then a request from before the reconnect gives up. */
  async function lateFailure(message: string, health: unknown) {
    const alpha = profile({ id: 'alpha', url: 'http://alpha.test:8642', kind: 'custom' });
    mockState.gateways = [alpha];
    mockState.activeId = alpha.id;
    mockState.manifests.set(alpha.url, GATE_MANIFEST);
    let callbacks: PortalClientCallbacks | null = null;
    connectScript = async (given, setStatus) => {
      callbacks = given;
      await CONNECT_OK(given, setStatus);
    };
    await mount();
    await settle(4, 0);
    const answer = { health };
    mockClients[0].healthCheck = (async () => answer.health) as typeof mockClients[0]['healthCheck'];
    await act(async () => {
      callbacks?.onError?.(message);
    });
    expect(gatewayApi().status).toBe('connected');
    expect(gatewayApi().lastError).toBe(message);
    return answer;
  }

  test('goes once the PC has answered a check', async () => {
    await lateFailure(LATE, HEALTHY);
    await advance(15_000);
    expect(gatewayApi().lastError).toBeNull();
  });

  test('stays while the PC is silent, and goes when it answers', async () => {
    const answer = await lateFailure(LATE, null);
    await advance(15_000);
    expect(gatewayApi().lastError).toBe(LATE);
    answer.health = HEALTHY;
    await advance(15_000);
    expect(gatewayApi().lastError).toBeNull();
  });

  test('is the only kind that goes: what the Gate said stays', async () => {
    const refused = 'Gateway rejected the API key';
    await lateFailure(refused, HEALTHY);
    await advance(60_000);
    expect(gatewayApi().lastError).toBe(refused);
  });
});
