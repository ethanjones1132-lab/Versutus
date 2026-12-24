import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { GatewayProvider, useGateway, type GatewayContextValue } from '@/context/gateway-provider';
import type { ConnectionStatus, GatewayProfile } from '@/lib/gateway/types';
import type { PortalClientCallbacks } from '@/lib/portal/adapters';

// Rule 2 of the gateways design: with a chosen gateway Versutus only ever
// reconnects to that one, by its own address or a saved address of the same
// Gate. These drive the real provider with a probe that answers per address.

declare const __dirname: string;

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

const mockState = {
  gateways: [] as GatewayProfile[],
  activeId: null as string | null,
  settings: {} as Record<string, unknown>,
  /** Addresses that answer a probe. */
  reachable: new Set<string>(),
  /** Addresses that answer with this HTTP status instead. */
  refusing: new Map<string, number>(),
  beacons: [] as Record<string, unknown>[],
  /** Holds probes of this address open. */
  held: null as { url: string; wait: Promise<void> } | null,
  probed: [] as string[],
  connected: [] as string[],
  /** What `GET /v1/gate` answers; null for a client with no authed fetch (not a Gate). */
  who: null as { status: number; body: unknown } | null,
  asked: [] as string[],
  relayListeners: new Set<(relay: { state: string; sinceMs: number }) => void>(),
};

const mockForgetRelayGate = jest.fn(async (_url: string) => undefined);

jest.mock('@/lib/relay/registry', () => ({
  ...jest.requireActual<typeof import('@/lib/relay/registry')>('@/lib/relay/registry'),
  forgetRelayGate: (url: string) => mockForgetRelayGate(url),
  watchRelay: (_url: string, listener: (relay: { state: string; sinceMs: number }) => void) => {
    mockState.relayListeners.add(listener);
    return () => mockState.relayListeners.delete(listener);
  },
  retryRelay: jest.fn(async () => undefined),
}));

jest.mock('@/lib/gateway/storage', () => {
  const copy = () => mockState.gateways.map((item) => ({ ...item }));
  return {
    loadGateways: jest.fn(async () => copy()),
    saveGateways: jest.fn(async () => undefined),
    removeGatewayIds: jest.fn(async () => copy()),
    upsertGateway: jest.fn(async (gateway: GatewayProfile) => {
      mockState.gateways = mockState.gateways.map((item) => (item.id === gateway.id ? { ...gateway } : item));
      return copy();
    }),
    saveGateWho: jest.fn(async (id: string, who: object) => {
      mockState.gateways = mockState.gateways.map((item) => (item.id === id ? { ...item, ...who } : item));
      return copy();
    }),
    removeGateway: jest.fn(async (id: string) => {
      mockState.gateways = mockState.gateways.filter((item) => item.id !== id && item.parentId !== id);
      if (mockState.activeId === id) mockState.activeId = null;
      return copy();
    }),
    addGatewayProfile: jest.fn(async (profile: GatewayProfile) => {
      mockState.gateways = [...mockState.gateways, { ...profile }];
      return { profile, gateways: copy() };
    }),
    repairDuplicateGateways: jest.fn(async () => ({ gateways: copy(), activeId: mockState.activeId })),
    loadActiveGatewayId: jest.fn(async () => mockState.activeId),
    saveActiveGatewayId: jest.fn(async (id: string | null) => {
      mockState.activeId = id;
    }),
    createGatewayProfile: jest.fn((input: { name: string; url: string }) => ({
      ...input,
      id: `created-${input.url}`,
      createdAt: 0,
    })),
  };
});

jest.mock('@/lib/settings/app-settings', () => ({
  loadAppSettings: jest.fn(async () => ({ ...mockState.settings })),
  saveAppSettings: jest.fn(async (patch: Record<string, unknown>) => {
    mockState.settings = { ...mockState.settings, ...patch };
    return { ...mockState.settings };
  }),
}));

jest.mock('@/lib/gateway/probe', () => {
  const probe = async (url: string) => {
    mockState.probed.push(url);
    if (mockState.held?.url === url) await mockState.held.wait;
    const status = mockState.refusing.get(url);
    if (status) return { ok: false, url, error: `Gateway returned HTTP ${status}`, status, code: 'http-error' };
    return mockState.reachable.has(url)
      ? { ok: true, url, latencyMs: 0, hasManifest: true }
      : { ok: false, url, error: 'Network request failed', code: 'unreachable' };
  };
  const wave = async (urls: string[]) => {
    for (const url of urls) {
      const result = await probe(url);
      if (result.ok) return result;
    }
    return null;
  };
  return {
    categorizeProbeError: () => '',
    GATEWAY_PROBE_PARALLEL_TIMEOUT_MS: 8_000,
    GATEWAY_PROBE_TIMEOUT_MS: 12_000,
    HIGH_PRIORITY_WAVE_SIZE: 4,
    probeGatewayUrl: jest.fn(probe),
    probeGatewayCandidates: jest.fn(wave),
    probeHighPriorityCandidates: jest.fn(wave),
  };
});

jest.mock('@/lib/portal/manifest', () => ({
  ...jest.requireActual<typeof import('@/lib/portal/manifest')>('@/lib/portal/manifest'),
  fetchGatewayManifestWithLookupRetry: jest.fn(async () => null),
}));

jest.mock('@/lib/discovery/scanner', () => ({
  isNativeDiscoveryAvailable: () => true,
  GatewayDiscoveryScanner: class {
    subscribe(listener: (state: { gateways: unknown[] }) => void) {
      listener({ gateways: mockState.beacons });
      return () => undefined;
    }
    start() {}
    stop() {}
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
  createClientForKind: jest.fn((_kind: string, gateway: GatewayProfile, callbacks: PortalClientCallbacks) => {
    let status: ConnectionStatus = 'disconnected';
    return {
      get connectionStatus() {
        return status;
      },
      statusDetail: '',
      connect: async () => {
        mockState.connected.push(gateway.id);
        status = 'connected';
        callbacks.onStatus?.('connected');
      },
      disconnect: () => {
        status = 'disconnected';
      },
      suspendReconnect: () => undefined,
      updateProfile: () => undefined,
      setSessionId: () => undefined,
      healthCheck: async () => ({ status: 'ok' }),
      rpcRequest: async () => ({}),
      ...(mockState.who
        ? {
            authorizedFetch: async (path: string) => {
              mockState.asked.push(path);
              const { status: code, body } = mockState.who!;
              return { ok: code === 200, status: code, json: async () => body };
            },
          }
        : {}),
      getModels: async () => [],
      getCapabilities: async () => ({}),
      listSessions: async () => [],
      getSessionMessages: async () => [],
    };
  }),
}));

let api: GatewayContextValue | null = null;
function Capture() {
  const value = useGateway();
  React.useEffect(() => {
    api = value;
  });
  return null;
}
const gatewayApi = () => api as GatewayContextValue;

let renderer: TestRenderer.ReactTestRenderer | null = null;

async function settle(rounds = 10, ms = 1_000): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }
}

async function mount(): Promise<void> {
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(GatewayProvider, null, React.createElement(Capture)));
  });
  await settle();
}

function pc(id: string, extra: Partial<GatewayProfile> = {}): GatewayProfile {
  return { id, name: id, url: `http://${id}:8760`, kind: 'hermes', createdAt: 0, ...extra } as GatewayProfile;
}

const DESK = pc('desk');
const LAPTOP = pc('laptop');
const BEACON = { name: 'claw', url: 'ws://claw:18789', kind: 'openclaw', txt: { transport: 'ws' }, source: 'local' };

beforeEach(() => {
  jest.useFakeTimers();
  api = null;
  mockState.gateways = [DESK, LAPTOP];
  mockState.activeId = DESK.id;
  mockState.settings = { autoConnect: true, onboardingComplete: true, voiceEngine: 'auto' };
  mockState.reachable = new Set([LAPTOP.url]);
  mockState.refusing = new Map();
  mockState.beacons = [];
  mockState.held = null;
  mockState.probed = [];
  mockState.connected = [];
  mockState.who = null;
  mockState.asked = [];
  mockState.relayListeners.clear();
  mockForgetRelayGate.mockReset();
  mockForgetRelayGate.mockImplementation(async () => undefined);
});

afterEach(async () => {
  if (renderer) {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
  }
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('a chosen PC that is down', () => {
  test('a reachable second PC and an OpenClaw beacon are both ignored, launch and retry', async () => {
    mockState.beacons = [BEACON];
    mockState.settings = { ...mockState.settings, lastSuccessfulUrl: LAPTOP.url, tailscaleHost: 'laptop:8760' };

    await mount();

    expect(mockState.connected).toEqual([]);
    expect(gatewayApi().activeGateway?.id).toBe('desk');
    expect(mockState.activeId).toBe('desk');
    expect(gatewayApi().gateways.map((item) => item.id)).toEqual(['desk', 'laptop']);
    expect(gatewayApi().connectionPhase).toBe('failed');
    expect(gatewayApi().autoRetry).not.toBeNull();

    await act(async () => {
      await gatewayApi().retryAutoConnect();
    });
    await settle(60, 2_000);

    expect(mockState.probed.length).toBeGreaterThan(1);
    expect(new Set(mockState.probed)).toEqual(new Set([DESK.url]));
    expect(mockState.connected).toEqual([]);
    expect(mockState.activeId).toBe('desk');
  });

  test('another saved address of the same Gate is used, and becomes the chosen one', async () => {
    mockState.gateways = [{ ...DESK, gateId: 'g1' }, { ...LAPTOP, gateId: 'g1' }];

    await mount();

    expect(mockState.connected).toEqual(['laptop']);
    expect(mockState.activeId).toBe('laptop');
    expect(mockState.probed[0]).toBe(DESK.url);
  });

  test('a refused key never moves to the other address', async () => {
    mockState.gateways = [{ ...DESK, gateId: 'g1' }, { ...LAPTOP, gateId: 'g1' }];
    mockState.refusing.set(DESK.url, 401);

    await mount();

    expect(mockState.connected).toEqual([]);
    expect(mockState.activeId).toBe('desk');
    expect(mockState.probed).not.toContain(LAPTOP.url);
  });

  test('its own last known IPv4 still reaches it', async () => {
    mockState.gateways = [{ ...DESK, alternateIpv4: ['192.168.1.5'] }, LAPTOP];
    mockState.reachable.add('http://192.168.1.5:8760');

    await mount();

    expect(mockState.connected).toEqual(['desk']);
    expect(mockState.activeId).toBe('desk');
  });

  test('a retry still out does not pull the person back after they switch', async () => {
    let release!: () => void;
    mockState.reachable.add(DESK.url);
    mockState.held = { url: DESK.url, wait: new Promise<void>((resolve) => (release = resolve)) };
    await mount();

    await act(async () => {
      await gatewayApi().connectGateway(LAPTOP);
    });
    await act(async () => release());
    await settle();

    expect(mockState.connected).toEqual(['laptop']);
    expect(mockState.activeId).toBe('laptop');
  });
});

describe('nothing chosen', () => {
  test.each([null, 'gone'])('several saved and active id %s: nothing is probed or connected', async (activeId) => {
    mockState.activeId = activeId;
    mockState.beacons = [BEACON];
    mockState.settings = { ...mockState.settings, onboardingComplete: false, lastSuccessfulUrl: LAPTOP.url };

    await mount();
    await settle(60, 2_000);

    expect(mockState.probed).toEqual([]);
    expect(mockState.connected).toEqual([]);
    expect(gatewayApi().activeGateway).toBeNull();
    expect(gatewayApi().connectionPhase).toBe('idle');
    expect(gatewayApi().needsOnboarding).toBe(false);
  });

  test('exactly one saved connects to it', async () => {
    mockState.gateways = [LAPTOP];
    mockState.activeId = null;

    await mount();

    expect(mockState.connected).toEqual(['laptop']);
    expect(mockState.activeId).toBe('laptop');
  });
});

describe('removing a gateway', () => {
  const PHONE_PC = pc('third');

  async function remove(id: string): Promise<void> {
    await act(async () => {
      await gatewayApi().deleteGateway(id);
    });
    await settle();
  }

  test('the chosen one, with two left: none chosen and nothing searched for', async () => {
    mockState.gateways = [DESK, LAPTOP, PHONE_PC];
    mockState.reachable = new Set([DESK.url, LAPTOP.url, PHONE_PC.url]);
    await mount();
    mockState.probed = [];
    mockState.connected = [];

    await remove('desk');

    expect(mockState.probed).toEqual([]);
    expect(mockState.connected).toEqual([]);
    expect(gatewayApi().activeGateway).toBeNull();
    expect(mockState.activeId).toBeNull();
    expect(gatewayApi().connectionPhase).toBe('idle');
  });

  test('the chosen one, with one left: connects to it, even over a retry still out', async () => {
    let release!: () => void;
    mockState.held = { url: DESK.url, wait: new Promise<void>((resolve) => (release = resolve)) };
    mockState.reachable.add(DESK.url);
    await mount();

    await remove('desk');
    await act(async () => release());
    await settle();

    expect(mockState.connected).toEqual(['laptop']);
    expect(mockState.activeId).toBe('laptop');
  });

  const RELAY_URL = 'https://0123456789abcdef0123456789abcdef.relay.versutus.invalid';

  test('a relay gateway takes its pairing with it', async () => {
    mockState.gateways = [DESK, pc('relay', { url: RELAY_URL })];
    await mount();

    await remove('relay');

    expect(mockForgetRelayGate).toHaveBeenCalledTimes(1);
    expect(mockForgetRelayGate).toHaveBeenCalledWith(RELAY_URL);
  });

  test('a failure to forget the pairing does not fail the delete', async () => {
    mockState.gateways = [DESK, pc('relay', { url: RELAY_URL })];
    mockForgetRelayGate.mockImplementation(async () => {
      throw new Error('store refused');
    });
    await mount();

    await remove('relay');

    expect(gatewayApi().gateways.map((item) => item.id)).toEqual(['desk']);
  });

  test('a pairing another saved gateway uses, a child, and a direct address are kept', async () => {
    mockState.gateways = [
      DESK,
      pc('relay', { url: RELAY_URL }),
      pc('relay-again', { url: RELAY_URL }),
      pc('relay::p', { url: `${RELAY_URL}/p`, parentId: 'relay' }),
    ];
    await mount();

    await remove('relay::p');
    await remove('relay-again');
    await remove('desk');

    expect(mockForgetRelayGate).not.toHaveBeenCalled();
  });
});

describe('who the Gate says it is', () => {
  const ID = 'ab'.repeat(16);

  beforeEach(() => mockState.reachable.add(DESK.url));

  test('its name and id are saved on the chosen profile, asked once', async () => {
    mockState.who = { status: 200, body: { host: 'ethanspc', gateId: ID } };
    await mount();
    await settle(60, 2_000);

    expect(mockState.asked).toEqual(['/v1/gate']);
    expect(gatewayApi().activeGateway).toMatchObject({ id: 'desk', hostName: 'ethanspc', gateId: ID });
    expect(gatewayApi().gateways.find((item) => item.id === 'desk')).toMatchObject({ gateId: ID });
  });

  test('an old Gate is asked once and left as it is', async () => {
    mockState.who = { status: 404, body: {} };
    await mount();
    await settle(60, 2_000);

    expect(mockState.asked).toEqual(['/v1/gate']);
    expect(gatewayApi().activeGateway?.gateId).toBeUndefined();
    expect(gatewayApi().lastError).toBeNull();
  });
});

describe('the address that was last used goes with its PC', () => {
  async function remove(id: string) {
    await act(async () => {
      await gatewayApi().deleteGateway(id);
    });
    await settle();
  }

  test('removing the PC it belongs to clears it, and that PC does not come back', async () => {
    mockState.gateways = [DESK];
    mockState.reachable = new Set([DESK.url]);
    await mount();
    expect(mockState.settings.lastSuccessfulUrl).toBe(DESK.url);
    mockState.probed = [];

    await remove('desk');

    expect(mockState.settings.lastSuccessfulUrl).toBeUndefined();
    expect(gatewayApi().settings.lastSuccessfulUrl).toBeUndefined();
    expect(mockState.probed).toEqual([]);
  });

  test('removing another PC keeps it', async () => {
    mockState.settings = { ...mockState.settings, lastSuccessfulUrl: DESK.url };
    await mount();

    await remove('laptop');

    expect(mockState.settings.lastSuccessfulUrl).toBe(DESK.url);
  });
});

test('the empty chat sends an unchosen person to Gateways instead of dialling', () => {
  const nodeFs = jest.requireActual('fs') as { readFileSync(path: string, encoding: string): string };
  const screen = nodeFs.readFileSync(`${__dirname}/../src/components/chat/chat-screen.tsx`, 'utf8');
  expect(screen).toContain("reconnectChoice({ gateways: gateways ?? [], activeId: null }).kind === 'choose'");
  expect(screen).toContain("onChoose={choosing ? () => router.push('/gateway/setup' as Href) : undefined}");
});

describe('the same PC paired again through the relay', () => {
  const OLD = `https://${'a'.repeat(32)}.relay.versutus.invalid`;
  const NEW = `https://${'b'.repeat(32)}.relay.versutus.invalid`;

  test('keeps its id and name, takes the new route and key, and forgets the old one', async () => {
    mockState.gateways = [pc('desk', { url: OLD, token: 'old', gateId: 'g1', kind: 'custom' }), LAPTOP];
    mockState.reachable = new Set([OLD, NEW]);
    await mount();
    mockState.connected = [];

    await act(async () => {
      void gatewayApi()
        .replaceGatewayRoute('desk', { url: NEW, token: 'new', hostName: 'ethanspc', gateId: 'g1' })
        .then((next) => gatewayApi().connectGateway(next));
    });
    await settle(30);

    expect(mockState.gateways.find((item) => item.id === 'desk')).toMatchObject({
      name: 'desk',
      url: NEW,
      token: 'new',
      hostName: 'ethanspc',
      discoverySource: 'relay',
    });
    expect(mockState.gateways).toHaveLength(2);
    // The chosen PC is attached again, not left on the old route.
    expect(mockState.connected).toEqual(['desk']);
    expect(gatewayApi().activeGateway?.url).toBe(NEW);
    expect(mockForgetRelayGate).toHaveBeenCalledWith(OLD);
  });

  test('an add keeps what the PC told about itself', async () => {
    mockState.gateways = [];
    mockState.activeId = null;
    await mount();

    await act(async () => {
      await gatewayApi().addGateway({ name: 'Ethanspc', url: NEW, token: 't', hostName: 'ethanspc', gateId: 'g1' });
    });

    expect(mockState.gateways[0]).toMatchObject({ hostName: 'ethanspc', gateId: 'g1' });
  });
});

describe('removing the PC in use, and a relay coming back', () => {
  const RELAY = `https://${'c'.repeat(32)}.relay.versutus.invalid`;
  const relayPc = pc('relay', { url: RELAY, kind: 'custom', token: 't' });
  const deregister = () =>
    (jest.requireMock('@/lib/notifications/push-registration') as { deregisterWithGate: jest.Mock }).deregisterWithGate;

  const relaySays = async (state: string) => {
    await act(async () => {
      for (const listener of [...mockState.relayListeners]) listener({ state, sinceMs: Date.now() });
    });
    await settle(5);
  };

  async function mountOnRelay() {
    mockState.gateways = [relayPc];
    mockState.activeId = relayPc.id;
    mockState.reachable = new Set([RELAY]);
    await mount();
  }

  test.each(['the Gate answers', 'the Gate never answers'])(
    'the relay key stays until the push deregister had its chance: %s',
    async (when) => {
      let answer = () => {};
      deregister().mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)));
      await mountOnRelay();

      await act(async () => {
        void gatewayApi().deleteGateway('relay');
      });
      await settle(2, 100);
      expect(gatewayApi().activeGateway).toBeNull();
      expect(mockForgetRelayGate).not.toHaveBeenCalled();

      if (when === 'the Gate answers') await act(async () => answer());
      await settle(when === 'the Gate answers' ? 2 : 4, when === 'the Gate answers' ? 100 : 1_000);
      expect(mockForgetRelayGate).toHaveBeenCalledWith(RELAY);
    },
  );

  test('a reconnect still out cannot bring back the PC being removed', async () => {
    let release!: () => void;
    let removed!: () => void;
    mockState.reachable.add(DESK.url);
    mockState.held = { url: DESK.url, wait: new Promise<void>((resolve) => (release = resolve)) };
    await mount();
    const storage = jest.requireMock('@/lib/gateway/storage') as { removeGateway: jest.Mock };
    storage.removeGateway.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (removed = resolve));
      mockState.gateways = mockState.gateways.filter((item) => item.id !== 'desk');
      return mockState.gateways;
    });

    await act(async () => {
      void gatewayApi().deleteGateway('desk');
    });
    await act(async () => release());
    await settle();

    expect(mockState.connected).not.toContain('desk');
    await act(async () => removed());
    await settle();
  });

  test('with "Connect when Versutus opens" off, the relay coming back connects nothing', async () => {
    mockState.settings = { ...mockState.settings, autoConnect: false };
    await mountOnRelay();

    await relaySays('waiting');
    await settle(5);
    await relaySays('ready');

    expect(mockState.probed).toEqual([]);
    expect(mockState.connected).toEqual([]);
  });

  test('unless the person pressed Connect', async () => {
    mockState.settings = { ...mockState.settings, autoConnect: false };
    await mountOnRelay();
    mockState.reachable.clear();
    await act(async () => {
      await gatewayApi().retryAutoConnect();
    });
    await settle();
    expect(mockState.connected).toEqual([]);

    mockState.reachable.add(RELAY);
    await relaySays('waiting');
    await settle(5);
    await relaySays('ready');

    expect(mockState.connected).toEqual(['relay']);
  });
});
