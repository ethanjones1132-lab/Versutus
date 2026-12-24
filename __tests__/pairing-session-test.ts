/** One pairing per scanned link: it runs itself, whichever screen is watching. */
import type { GatewayProfile } from '@/lib/gateway/types';
import type { RelaySnapshot } from '@/lib/relay/connection';
import { openPairing, resetPairingSessionsForTests, setPairingApi, type PairingApi } from '@/lib/relay/pairing-session';

type Listener = (snapshot: RelaySnapshot) => void;
const mockClients: {
  listeners: Set<Listener>;
  closed: boolean;
  identity: { host?: string; gateId?: string } | null;
  emit: (state: RelaySnapshot['state'], extra?: Partial<RelaySnapshot>) => void;
}[] = [];
let mockSaved: GatewayProfile[] = [];
const mockForget = jest.fn(async (_url: string) => undefined);
const mockBegin = jest.fn(async (_link: unknown) => {
  const listeners = new Set<Listener>();
  const client = {
    listeners,
    closed: false,
    identity: null as { host?: string; gateId?: string } | null,
    emit(state: RelaySnapshot['state'], extra: Partial<RelaySnapshot> = {}) {
      for (const listener of [...listeners]) listener({ state, code: null, sinceMs: Date.now(), ...extra });
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      listener({ state: 'connecting', code: null, sinceMs: Date.now() });
      return () => listeners.delete(listener);
    },
    close() {
      client.closed = true;
    },
    retryNow() {},
  };
  mockClients.push(client);
  return { baseUrl: 'https://new.relay', client };
});
jest.mock('@/lib/relay/registry', () => ({
  beginRelayPairing: (link: unknown) => mockBegin(link),
  forgetRelayGate: (url: string) => mockForget(url),
  relayRoomUrl: () => 'https://new.relay',
  isRelayUrl: (url: string) => url.endsWith('.relay'),
  relayGateKeyOf: async (url: string) => mockKeys[url] ?? null,
}));
let mockActive: string | null = null;
let mockLastUrl: string | undefined;
let mockKeys: Record<string, string> = {};
jest.mock('@/lib/gateway/storage', () => ({
  loadGateways: async () => mockSaved,
  loadActiveGatewayId: async () => mockActive,
}));
jest.mock('@/lib/settings/app-settings', () => ({
  loadAppSettings: async () => ({ lastSuccessfulUrl: mockLastUrl }),
}));
jest.mock('@/lib/portal/identify', () => ({ identifyGateway: async () => ({ kind: 'custom' }) }));
const mockAccess = jest.fn(async (): Promise<unknown> => ({ status: 'granted', token: 'device-token' }));
jest.mock('@/lib/portal/access', () => ({ requestGatewayAccess: () => mockAccess() }));
jest.mock('@/lib/gateway/connect-token', () => ({ connectToken: (token: string) => token }));

const link = { relayUrl: 'wss://relay.example', gatePublicKey: 'k', pairingId: 'p', pairingCode: 'ABCD' };
const saved = (over: Partial<GatewayProfile>): GatewayProfile => ({
  id: 'old',
  name: 'Desk',
  url: 'https://old.relay',
  createdAt: 0,
  ...over,
});
const api: jest.Mocked<PairingApi> = {
  addGateway: jest.fn(async (input) => ({ ...input, id: 'added', createdAt: 0 }) as GatewayProfile),
  replaceGatewayRoute: jest.fn(async (id, route) => ({ ...saved({ id }), ...route }) as GatewayProfile),
  connectGateway: jest.fn(async (_gateway) => undefined),
};
const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
const open = () => openPairing(link);
const client = () => mockClients[mockClients.length - 1];

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockClients.length = 0;
  mockSaved = [];
  mockActive = null;
  mockLastUrl = undefined;
  mockKeys = {};
  resetPairingSessionsForTests();
  setPairingApi(api);
});
afterEach(() => jest.useRealTimers());

test('the same link opened twice continues the pairing it started', async () => {
  const first = open();
  const second = open();
  await tick();
  expect(second).toBe(first);
  expect(mockBegin).toHaveBeenCalledTimes(1);
});

test('a new PC is added, named from what it told, then connected once', async () => {
  const session = open();
  await tick();
  client().identity = { host: 'ethanspc', gateId: 'g1' };
  client().emit('ready');
  client().emit('ready');
  await tick();
  expect(api.addGateway).toHaveBeenCalledTimes(1);
  expect(api.addGateway).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Ethanspc', url: 'https://new.relay', hostName: 'ethanspc', gateId: 'g1', discoverySource: 'relay' }),
  );
  expect(api.connectGateway).toHaveBeenCalledTimes(1);
  expect(session.getState()).toMatchObject({ step: 'done', error: null });
});

test('an old Gate tells nothing: the PC is "Home PC"', async () => {
  open();
  await tick();
  client().emit('ready');
  await tick();
  expect(api.addGateway).toHaveBeenCalledWith(expect.objectContaining({ name: 'Home PC' }));
});

const pairAs = async (identity: { host?: string; gateId?: string } | null) => {
  open();
  await tick();
  client().identity = identity;
  client().emit('ready');
  await tick();
};
const replaced = () => api.replaceGatewayRoute.mock.calls.map(([id]) => id);

test.each([
  ['a Gate that tells its id', { host: 'ethanspc', gateId: 'g1' }],
  ['an old Gate that tells nothing', null],
])('the same key is the same PC: %s', async (_name, identity) => {
  mockSaved = [saved({ id: 'tail', url: 'http://100.82.1.5:8760', gateId: 'g1' }), saved({})];
  mockKeys = { 'https://old.relay': link.gatePublicKey };
  await pairAs(identity);
  expect(api.addGateway).not.toHaveBeenCalled();
  expect(api.replaceGatewayRoute).toHaveBeenCalledWith(
    'old',
    expect.objectContaining({ url: 'https://new.relay', token: 'device-token' }),
  );
});

test.each([
  ['another key', { 'https://old.relay': 'another' }],
  ['no key that can be read', {}],
])('a claimed gateId with %s is another PC', async (_name, keys) => {
  mockSaved = [saved({ gateId: 'g1' })];
  mockKeys = keys as Record<string, string>;
  await pairAs({ gateId: 'g1' });
  expect(api.replaceGatewayRoute).not.toHaveBeenCalled();
  expect(api.addGateway).toHaveBeenCalledTimes(1);
});

test('of several entries with the key: the active one, else the last used, else the newest', async () => {
  const three = [
    saved({ id: 'a', url: 'https://a.relay', createdAt: 1 }),
    saved({ id: 'b', url: 'https://b.relay', createdAt: 3 }),
    saved({ id: 'c', url: 'https://c.relay', createdAt: 2 }),
  ];
  for (const [active, lastUrl, expected] of [
    ['c', 'https://a.relay', 'c'],
    ['elsewhere', 'https://a.relay', 'a'],
    [null, undefined, 'b'],
  ] as const) {
    jest.clearAllMocks();
    resetPairingSessionsForTests();
    mockSaved = three;
    mockKeys = Object.fromEntries(three.map((item) => [item.url, link.gatePublicKey]));
    mockActive = active;
    mockLastUrl = lastUrl;
    await pairAs(null);
    expect(replaced()).toEqual([expected]);
  }
});

test('a link for a PC this phone already holds pairs nothing again', async () => {
  mockSaved = [saved({ url: 'https://new.relay', token: 'device-token' })];
  const session = open();
  await tick();
  expect(mockBegin).not.toHaveBeenCalled();
  expect(session.getState()).toMatchObject({ step: 'done', gateway: { id: 'old' } });
});

test('cancel forgets the key and nothing is added, even mid-way', async () => {
  let grant!: (value: unknown) => void;
  mockAccess.mockImplementationOnce(() => new Promise((resolve) => (grant = resolve)));
  const session = open();
  await tick();
  client().emit('ready');
  await tick();
  session.cancel();
  session.cancel();
  grant({ status: 'granted', token: 'late' });
  await tick();
  expect(client().closed).toBe(true);
  expect(mockForget).toHaveBeenCalledTimes(1);
  expect(api.addGateway).not.toHaveBeenCalled();
});

test('a second screen on the same pairing is told of a cancel', async () => {
  const session = open();
  const top = jest.fn();
  session.subscribe(jest.fn());
  session.subscribe(top);
  await tick();
  session.cancel();
  expect(session.getState().stopped).toBe(true);
});

test('cancel before the key is made makes none', async () => {
  open().cancel();
  await tick();
  expect(mockBegin).not.toHaveBeenCalled();
});

test('cancel while the key is being made forgets it', async () => {
  let made!: () => void;
  const make = mockBegin.getMockImplementation()!;
  mockBegin.mockImplementationOnce(
    (value) => new Promise((resolve) => (made = () => resolve(make(value)))),
  );
  const session = open();
  await tick();
  session.cancel();
  made();
  await tick();
  expect(client().closed).toBe(true);
  expect(mockForget).toHaveBeenCalledWith('https://new.relay');
});

test('the PC ending it forgets the key, and the link starts afresh', async () => {
  const session = open();
  await tick();
  client().emit('closed', { ended: 'codes' });
  expect(session.getState().snapshot).toMatchObject({ ended: 'codes' });
  expect(mockForget).toHaveBeenCalledTimes(1);
  expect(open()).not.toBe(session);
});

test('an old Gate: five minutes on the code is the end', async () => {
  const session = open();
  await tick();
  client().emit('confirm', { code: '482915' });
  await tick(5 * 60_000 - 1);
  expect(session.getState().stopped).toBe(false);
  await tick(1);
  expect(session.getState().stopped).toBe(true);
  expect(client().closed).toBe(true);
});

test('an old Gate: the PC gone for ten seconds is the end, a shorter drop is nothing', async () => {
  const session = open();
  await tick();
  client().emit('confirm', { code: '482915' });
  client().emit('waiting');
  await tick(2_999);
  // Under three seconds nothing on screen changes.
  expect(session.getState().snapshot).toMatchObject({ state: 'confirm', code: '482915' });
  await tick(1);
  expect(session.getState().snapshot.state).toBe('waiting');
  client().emit('confirm', { code: '111222' });
  await tick(20_000);
  expect(session.getState().stopped).toBe(false);
  client().emit('waiting');
  await tick(10_000);
  expect(session.getState().stopped).toBe(true);
});

test('a PC that has not arrived yet is waited for', async () => {
  const session = open();
  await tick();
  client().emit('waiting');
  await tick(60_000);
  expect(session.getState().stopped).toBe(false);
});

test('a relay socket still shut after five seconds reads as unreachable', async () => {
  const session = open();
  await tick(4_999);
  expect(session.getState().unreachable).toBe(false);
  await tick(1);
  expect(session.getState().unreachable).toBe(true);
  client().emit('waiting');
  expect(session.getState().unreachable).toBe(false);
});

test('a refusal from the access request is told and the key forgotten', async () => {
  mockAccess.mockResolvedValueOnce({ status: 'denied', reason: 'Not this time.' });
  const session = open();
  await tick();
  client().emit('ready');
  await tick();
  expect(session.getState().error).toBe('Not this time.');
  expect(mockForget).toHaveBeenCalledTimes(1);
});

test.each(['while the save is still running', 'once the save is done'])(
  'a refusal %s keeps the key of the PC just saved',
  async (when) => {
    let finishSave = () => {};
    api.addGateway.mockImplementationOnce(
      (input) =>
        new Promise((resolve) => {
          finishSave = () => {
            const gateway = { ...input, id: 'added', createdAt: 0 } as GatewayProfile;
            mockSaved = [gateway];
            resolve(gateway);
          };
        }),
    );
    open();
    await tick();
    client().emit('ready');
    await tick();
    if (when === 'once the save is done') mockSaved = [saved({ id: 'added', url: 'https://new.relay' })];
    client().emit('refused');
    await tick();
    finishSave();
    await tick();
    expect(mockForget).not.toHaveBeenCalled();
  },
);

test('a save that fails still forgets the key', async () => {
  api.addGateway.mockRejectedValueOnce(new Error('disk full'));
  open();
  await tick();
  client().emit('ready');
  await tick();
  expect(mockForget).toHaveBeenCalledWith('https://new.relay');
});
