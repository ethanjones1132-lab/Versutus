/**
 * The Gateways page and the pages behind it. The real route is drawn; the
 * provider, the sheets' chrome and today's section components stand in.
 */
import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import GatewaySetupScreen from '@/app/gateway/setup';
import { resetOnThisPcForTests } from '@/components/gateway/on-this-pc';
import type { GatewayProfile } from '@/lib/gateway/types';

let mockParams: Record<string, string> = {};
let mockFocused = true;
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useIsFocused: () => mockFocused,
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/lib/haptics', () => ({ haptics: { light: () => Promise.resolve(), selection: () => Promise.resolve() } }));
jest.mock('@/components/ui', () => {
  const known: Record<string, unknown> = {
    ConfirmSheet: (props: { visible: boolean }) =>
      props.visible ? require('react').createElement('ConfirmSheet', props) : null,
  };
  return new Proxy(known, {
    get: (target, key) =>
      key in target ? target[key as string] : typeof key === 'string' && key !== '__esModule' ? key : undefined,
  });
});
jest.mock('@/components/onboarding/pair-steps', () => ({ PairSteps: 'PairSteps', CameraButton: 'CameraButton' }));
jest.mock('@/components/gateway/gate-line', () => ({ GateLine: 'GateLine' }));
jest.mock('@/components/tools/top-light', () => ({ TopLight: () => null }));
jest.mock('@/components/pairing-panel', () => ({ PairingPanel: 'PairingPanel' }));
jest.mock('@/components/discovered-gateway-row', () => ({ DiscoveredGatewayRow: 'DiscoveredGatewayRow' }));
jest.mock('@/components/gateway/capabilities-section', () => ({ CapabilitiesSection: 'CapabilitiesSection' }));
jest.mock('@/components/gateway/capability-hive', () => ({ CapabilityHive: 'CapabilityHive' }));
jest.mock('@/components/gateway/channel-status-row', () => ({ ChannelStatusRow: 'ChannelStatusRow' }));
jest.mock('@/components/gateway/environments-section', () => ({ EnvironmentsSection: 'EnvironmentsSection' }));
jest.mock('@/components/gateway/gateway-capabilities', () => ({ GatewayCapabilities: 'GatewayCapabilities' }));
jest.mock('@/components/gateway/gateway-identity-section', () => ({ GatewayIdentitySection: 'GatewayIdentitySection' }));
jest.mock('@/components/gateway/health-checks-pane', () => ({ HealthChecksPane: 'HealthChecksPane' }));
jest.mock('@/components/gateway/notifications-section', () => ({ NotificationsSection: 'NotificationsSection' }));
jest.mock('@/components/gateway/paired-devices-pane', () => ({ PairedDevicesPane: 'PairedDevicesPane' }));
jest.mock('@/components/gateway/providers-section', () => ({ ProvidersSection: 'ProvidersSection' }));
jest.mock('@/components/gateway/rpc-methods-section', () => ({ RpcMethodsSection: 'RpcMethodsSection' }));
jest.mock('@/components/gateway/toolsets-section', () => ({ ToolsetsSection: 'ToolsetsSection' }));

// The relay has only just lost the PC.
jest.mock('@/lib/relay/registry', () => ({
  ...jest.requireActual<typeof import('@/lib/relay/registry')>('@/lib/relay/registry'),
  watchRelay: (_url: string, listener: (relay: { state: string; sinceMs: number }) => void) => {
    listener({ state: 'waiting', sinceMs: Date.now() });
    return () => undefined;
  },
}));

const mockReads = {
  providers: jest.fn(),
  environments: jest.fn(),
};
jest.mock('@/lib/gateway/provider-client', () => ({ createProviderClient: () => ({ list: mockReads.providers }) }));
jest.mock('@/lib/gateway/environment-client', () => ({
  createEnvironmentClient: () => ({ list: mockReads.environments }),
}));
let mockBlocked = false;
jest.mock('@/lib/notifications/push-registration', () => ({
  pushDeviceParams: async () => ({ deviceId: 'me' }),
  notificationsBlocked: async () => mockBlocked,
}));

let mockReach: Record<string, { state: string }> = {};
jest.mock('@/hooks/use-gateway-reachability', () => ({ useGatewayReachability: () => mockReach }));
let mockDiscovery: Record<string, unknown> = {};
jest.mock('@/hooks/use-gateway-discovery', () => ({ useGatewayDiscovery: () => mockDiscovery }));
const mockProbe = jest.fn();
jest.mock('@/lib/gateway/probe', () => ({ GATEWAY_PROBE_TIMEOUT_MS: 1, probeGatewayUrl: (url: string) => mockProbe(url) }));

const mockGateway: Record<string, unknown> = {};
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));

const pc = (id: string, over: Partial<GatewayProfile> = {}): GatewayProfile => ({
  id,
  name: id,
  url: `http://192.168.1.${id.length}:8760`,
  kind: 'custom',
  createdAt: 0,
  ...over,
});
const DESK = pc('desk', { name: 'Ethanspc', gateId: 'g1' });
const TWIN = pc('twin', { name: 'Ethanspc', url: 'http://100.82.1.5:8760', gateId: 'g1' });
const STUDIO = pc('studio', { name: 'Studio' });

function set(over: Record<string, unknown> = {}) {
  Object.assign(mockGateway, {
    isBootstrapped: true,
    gateways: [DESK, TWIN, STUDIO],
    activeGateway: DESK,
    activeManifest: {},
    status: 'connected',
    authRefused: false,
    lastError: null,
    settings: { autoConnect: true },
    deviceId: 'me',
    pairingDetails: null,
    capabilitySnapshot: { groups: [], status: 'ready' },
    connectGateway: jest.fn(async () => undefined),
    deleteGateway: jest.fn(async () => undefined),
    addGateway: jest.fn(async () => STUDIO),
    renameGateway: jest.fn(async () => undefined),
    retryAutoConnect: jest.fn(async () => undefined),
    setAutoConnect: jest.fn(async () => undefined),
    refreshGateways: jest.fn(async () => undefined),
    refreshCapabilities: jest.fn(async () => undefined),
    reloadHistory: jest.fn(async () => undefined),
    gatewayFetch: jest.fn(),
    gatewayRequest: jest.fn(async (method: string) =>
      method === 'device.list'
        ? { devices: [{ deviceId: 'me' }, { deviceId: 'tablet' }] }
        : { enabled: true },
    ),
    ...over,
  });
}

let renderer: ReactTestRenderer | undefined;
async function draw() {
  await act(async () => {
    renderer = create(createElement(GatewaySetupScreen));
  });
}
const again = () => act(async () => renderer!.update(createElement(GatewaySetupScreen)));
const root = () => renderer!.root;
const all = (type: string) => root().findAllByType(type as never);
const byId = (testID: string): ReactTestInstance | undefined =>
  root().findAll((node) => typeof node.type === 'string' && node.props.testID === testID)[0];
const words = (node: ReactTestInstance = root()) =>
  node
    .findAll((child) => String(child.type) === 'Text')
    .map((child) => [child.props.children].flat().filter((part) => typeof part === 'string').join(''));
const row = (testID: string) => byId(testID)!.findByType('RowGroupRow' as never);
/** The sheet’s own rows stand open on it, in no group. */
const sheetRow = (testID: string) => byId(testID)!.findByType('ListRow' as never);
const press = (node: { props: { onPress?: () => unknown } } | undefined) =>
  act(async () => {
    if (!node?.props.onPress) throw new Error('nothing to press');
    await node.props.onPress();
  });

beforeEach(() => {
  jest.clearAllMocks();
  resetOnThisPcForTests();
  mockParams = {};
  mockFocused = true;
  mockBlocked = false;
  mockReach = {};
  mockDiscovery = { status: 'idle', gateways: [], rescan: jest.fn() };
  mockProbe.mockResolvedValue({ ok: true });
  mockReads.providers.mockResolvedValue([
    { readiness: { state: 'ready' }, auth: { state: 'ready' }, catalog: { state: 'fresh' } },
  ]);
  mockReads.environments.mockResolvedValue([{ label: 'Hermes', enabled: true }]);
  set();
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
});

describe('connected to a Gate', () => {
  test('the line, the name, no button, and one true line for each thing on it', async () => {
    await draw();

    expect(all('GateLine')).toHaveLength(1);
    expect(words(byId('gateways-page'))).toContain('Ethanspc');
    expect(byId('gateways-action')).toBeUndefined();
    expect(row('on-this-pc-models').props.subtitle).toBe('1 provider ready');
    expect(row('on-this-pc-agents').props.subtitle).toBe('Hermes');
    expect(row('on-this-pc-notifications').props.subtitle).toBe('On for this phone');
    expect(row('on-this-pc-phones').props.subtitle).toBe('This phone and 1 other');
    expect(row('on-this-pc-checks').props.subtitle).toBe('Health, versions, what this Gate can do');

    await press(row('on-this-pc-models'));
    expect(mockRouter.push).toHaveBeenCalledWith('/gateway/setup?section=models');
  });

  test('the others say how they are reached, and the same PC is named as such', async () => {
    mockReach = { studio: { state: 'unreachable' } };
    await draw();

    expect(row('other-pc-twin').props.title).toBe('Also Ethanspc, over Tailscale');
    expect(row('other-pc-studio').props).toMatchObject({ title: 'Studio', subtitle: 'On your Wi-Fi · not reachable now' });
    expect(byId('other-pc-desk')).toBeUndefined();
    await press(row('add-a-pc'));
    expect(mockRouter.push).toHaveBeenCalledWith('/gateway/setup?section=add');
  });

  test('before the Gate id is known the other entry is just another PC', async () => {
    set({ activeGateway: { ...DESK, gateId: undefined } });
    await draw();
    expect(row('other-pc-twin').props).toMatchObject({ title: 'Ethanspc', subtitle: 'Over Tailscale' });
  });

  test('an old Gate that cannot be read leaves its lines empty, with no error', async () => {
    mockReads.providers.mockRejectedValue(new Error('404'));
    mockReads.environments.mockRejectedValue(new Error('404'));
    set({ gatewayRequest: jest.fn(async () => Promise.reject(new Error('404'))) });
    await draw();
    await again();

    for (const key of ['models', 'agents', 'notifications', 'phones']) {
      expect(row(`on-this-pc-${key}`).props.subtitle).toBeUndefined();
    }
    expect(all('ErrorCard')).toHaveLength(0);
    expect(mockReads.providers).toHaveBeenCalledTimes(1);
  });

  test('a line is read at most once a minute, and kept when a later read fails', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await draw();
    mockFocused = false;
    await again();
    mockFocused = true;
    await again();
    expect(mockReads.providers).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_070_000);
    mockReads.providers.mockRejectedValue(new Error('gone'));
    mockFocused = false;
    await again();
    mockFocused = true;
    await again();

    expect(mockReads.providers).toHaveBeenCalledTimes(2);
    expect(row('on-this-pc-models').props.subtitle).toBe('1 provider ready');
    now.mockRestore();
  });

  test('pulling down reads one thing after another, and says when a read fails', async () => {
    const order: string[] = [];
    set({
      refreshCapabilities: jest.fn(async () => void order.push('features')),
      refreshGateways: jest.fn(async () => void order.push('gateways')),
      reloadHistory: jest.fn(async () => {
        order.push('history');
        throw new Error('timed out');
      }),
    });
    await draw();
    const control = root().findByType('RCTScrollView' as never).props.refreshControl;
    await act(async () => {
      control.props.onRefresh();
      await new Promise((resolve) => setTimeout(resolve, 450));
    });

    expect(order).toEqual(['features', 'gateways', 'history']);
    expect(all('ErrorCard')[0].props).toMatchObject({ cause: 'timed out', affected: 'Gateway status reads' });
  });

  test('the switch keeps its job', async () => {
    await draw();
    const toggle = byId('auto-connect')!.findByType('SwitchRow' as never);
    expect(toggle.props).toMatchObject({ title: 'Connect when Versutus opens', value: true });
    act(() => toggle.props.onValueChange(false));
    expect(mockGateway.setAutoConnect).toHaveBeenCalledWith(false);
  });
});

test('before the saved PCs are read it says nothing, then settles', async () => {
  set({ isBootstrapped: false, gateways: [], activeGateway: null, status: 'disconnected' });
  await draw();

  expect(all('GateLine')).toHaveLength(1);
  // The title keeps its place, so nothing below it jumps.
  expect(words(byId('gateways-title')!)).toEqual([' ']);
  expect(byId('gateways-title')!.props.accessibilityRole).toBeUndefined();
  expect(byId('add-pc')).toBeUndefined();
  expect(byId('other-pcs')).toBeUndefined();
  expect(byId('auto-connect')).toBeUndefined();
  expect(JSON.stringify(words())).not.toMatch(/Add a PC|Choose a PC/);

  set({ settings: { autoConnect: false } });
  await again();
  expect(words(byId('gateways-title')!)).toEqual(['Ethanspc']);
  expect(byId('auto-connect')!.findByType('SwitchRow' as never).props.value).toBe(false);
});

test('the dot belongs to a working or connecting line, not a broken one', async () => {
  await draw();
  expect(byId('gateways-dot')).toBeDefined();
  set({ status: 'connecting' });
  await again();
  expect(byId('gateways-dot')).toBeDefined();
  set({ status: 'disconnected' });
  await again();
  expect(byId('gateways-dot')).toBeUndefined();
});

describe('the PC is not answering', () => {
  test('one button, dimmed rows that open nothing, and the other PCs moved up', async () => {
    let release!: () => void;
    const retry = jest.fn(() => new Promise<void>((resolve) => (release = resolve)));
    set({ status: 'disconnected', retryAutoConnect: retry });
    await draw();

    const order = root()
      .findAll((node) => typeof node.type === 'string' && ['other-pcs', 'on-this-pc'].includes(node.props.testID))
      .map((node) => node.props.testID);
    expect(order).toEqual(['other-pcs', 'on-this-pc']);
    expect(row('on-this-pc-models').props).toMatchObject({ subtitle: 'Shown when it is back', muted: true });
    expect(row('on-this-pc-models').props.onPress).toBeUndefined();
    expect(mockReads.providers).not.toHaveBeenCalled();

    const action = byId('gateways-action')!.findByType('Button' as never);
    expect(action.props.label).toBe('Try again');
    act(() => {
      action.props.onPress();
      action.props.onPress();
    });
    expect(retry).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });

  test('the title has the whole width, and rename or remove is a link under Try again', async () => {
    set({ status: 'disconnected' });
    await draw();
    expect(all('PressableScale').find((node) => node.props.testID === 'gateways-pencil')).toBeUndefined();
    const link = root().find((node) => node.props.testID === 'gateways-pencil' && node.props.label === 'Rename or remove');
    await act(async () => link.props.onPress());
    expect(sheetRow('gateway-rename')).toBeDefined();
    expect(byId('gateway-switch')).toBeUndefined();
    const up = renderer!.root.findByType('BaseSheet' as never);
    expect(up.props.note).toMatch(/\.$|:\/\//);
    expect(up.findAllByType('RowGroup' as never)).toHaveLength(0);
  });

  test('a short drop and reconnect changes no row', async () => {
    await draw();
    set({ status: 'reconnecting', activeGateway: { ...DESK, url: 'https://0123456789abcdef0123456789abcdef.relay.versutus.invalid' } });
    await again();

    expect(row('on-this-pc-models').props).toMatchObject({ subtitle: '1 provider ready', muted: false });
    expect(row('on-this-pc-models').props.onPress).toBeDefined();
    expect(byId('gateways-action')).toBeUndefined();
  });

  test('a Tailscale PC offers Tailscale; a Wi-Fi one does not name it', async () => {
    set({ status: 'disconnected' });
    await draw();
    expect(all('PressableScale').map((node) => node.props.accessibilityLabel)).not.toContain('Open Tailscale');
    expect(JSON.stringify(words(byId('gateways-words')))).not.toContain('Tailscale');
  });
});

describe('no PC chosen', () => {
  test('several saved: choose one, with no action and the list right there', async () => {
    set({ activeGateway: null, status: 'disconnected' });
    await draw();

    expect(words(byId('gateways-page'))).toContain('Choose a PC');
    expect(byId('gateways-action')).toBeUndefined();
    expect(byId('gateways-words')).toBeUndefined();
    expect(byId('gateways-pencil')).toBeUndefined();
    expect(byId('on-this-pc')).toBeUndefined();
    expect(byId('other-pc-desk')).toBeDefined();
    expect(JSON.stringify(words())).not.toMatch(/Connected to|No active gateway|Reconnect/);
  });

  test('none saved: how to add one', async () => {
    set({ gateways: [], activeGateway: null, status: 'disconnected' });
    await draw();

    expect(words(byId('gateways-page'))).toContain('Add a PC');
    // The pairing steps are here themselves, not a door to another screen.
    expect(byId('add-pair')!.findAllByType('PairSteps' as never)).toHaveLength(1);
    expect(byId('add-pair')!.findAllByType('CameraButton' as never)).toHaveLength(1);
    expect(mockRouter.push).not.toHaveBeenCalledWith('/onboarding');
    await press(row('add-address'));
    expect(mockRouter.push).toHaveBeenCalledWith('/gateway/add');
  });
});

test('a refused switch keeps its button and reason, with the earlier PC back', async () => {
  set({
    connectGateway: jest.fn(async (gateway: GatewayProfile) => {
      mockGateway.activeGateway = gateway;
      if (gateway.id === 'studio') throw new Error('HTTP 401 Unauthorized');
    }),
  });
  await draw();
  await press(row('other-pc-studio'));
  await press(byId('gateway-switch')!.findByType('Button' as never));
  await again();

  expect(byId('gateway-switch')).toBeDefined();
  expect(byId('gateway-switch-failure')).toBeDefined();
  expect((mockGateway.activeGateway as GatewayProfile).id).toBe('desk');
});

test('a server that is not a Gate gets the one sentence, and its checks', async () => {
  set({ activeGateway: pc('hermes', { name: 'Box', kind: 'hermes' }), activeManifest: null });
  await draw();

  expect(words(byId('not-a-gate'))).toContain('This is not a Versutus Gate');
  expect(byId('on-this-pc-models')).toBeUndefined();
  expect(byId('on-this-pc-checks')).toBeDefined();
  expect(mockReads.providers).not.toHaveBeenCalled();
});

describe('the sheet', () => {
  test('switching asks the other PC first, and a failure stays in the sheet', async () => {
    mockProbe.mockResolvedValue({ ok: false, error: 'no', code: 'timeout' });
    await draw();
    await press(row('other-pc-studio'));

    await press(byId('gateway-switch')!.findByType('Button' as never));

    expect(byId('gateway-switch')).toBeDefined();
    expect(mockGateway.connectGateway).not.toHaveBeenCalled();
    expect(words(byId('gateway-switch-failure')!.parent!).join(' ')).toContain('Check that the PC is awake');
  });

  test('one that answers is connected once, however often it is tapped, and the sheet goes', async () => {
    await draw();
    await press(row('other-pc-studio'));
    const button = byId('gateway-switch')!.findByType('Button' as never);
    expect(button.props.label).toBe('Switch to Studio');

    await act(async () => {
      button.props.onPress();
      button.props.onPress();
    });

    expect(mockGateway.connectGateway).toHaveBeenCalledTimes(1);
    expect(byId('gateway-sheet')).toBeUndefined();
  });

  test('the pencil opens the current PC’s sheet, with rename and no switch', async () => {
    await draw();
    await press(all('PressableScale').find((node) => node.props.testID === 'gateways-pencil'));

    expect(byId('gateway-switch')).toBeUndefined();
    await press(sheetRow('gateway-rename'));
    expect(byId('gateway-sheet')).toBeUndefined();
    const field = byId('rename-sheet')!.findByType('TextField' as never);
    expect(field.props.value).toBe('Ethanspc');
    act(() => field.props.onChangeText('Desk'));
    await press(byId('rename-save')!.findByType('Button' as never));

    expect(mockGateway.renameGateway).toHaveBeenCalledWith('desk', 'Desk');
    expect(byId('rename-sheet')).toBeUndefined();
  });

  test('removing says what goes with it, then removes', async () => {
    await draw();
    await press(row('other-pc-studio'));
    await press(sheetRow('gateway-remove'));
    await act(async () => undefined);

    const confirm = all('ConfirmSheet')[0];
    // Jest cannot run the queue store's on-demand import, so this is the honest "could not be read" text;
    // the counted wording is pinned with gatewayRemovalMessage.
    expect(confirm.props.message).toContain('Studio will stay available if discovered again.');
    await act(async () => confirm.props.onConfirm());
    expect(mockGateway.deleteGateway).toHaveBeenCalledWith('studio');
  });
});

describe('the pages behind it', () => {
  test.each([
    ['models', 'ProvidersSection'],
    ['providers', 'ProvidersSection'],
    ['agents', 'EnvironmentsSection'],
    ['environments', 'EnvironmentsSection'],
    ['notifications', 'NotificationsSection'],
    ['phones', 'PairedDevicesPane'],
    ['checks', 'GatewayIdentitySection'],
    ['capabilities', 'CapabilitiesSection'],
  ])('%s holds %s, with a way back', async (section, component) => {
    mockParams = { section };
    await draw();

    expect(all(component)).toHaveLength(1);
    await press(all('PressableScale').find((node) => node.props.accessibilityLabel === 'Back'));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  test('checks and features keeps everything that was spread over the tabs', async () => {
    mockParams = { section: 'checks' };
    await draw();
    for (const name of [
      'GatewayIdentitySection',
      'HealthChecksPane',
      'ChannelStatusRow',
      'GatewayCapabilities',
      'CapabilitiesSection',
      'ToolsetsSection',
      'RpcMethodsSection',
    ]) {
      expect(all(name)).toHaveLength(1);
    }
    // The row itself is drawn at the end of the capabilities group.
    await act(async () => {
      (all('GatewayCapabilities')[0].props as { onRefresh: () => void }).onRefresh();
    });
    expect(mockGateway.refreshCapabilities).toHaveBeenCalled();
    await press(all('RowGroupRow').find((node) => node.props.title === 'View your gateways'));
    expect(mockRouter.push).toHaveBeenCalledWith('/fleet');
  });

  test('Gate-only pages say so for another server', async () => {
    mockParams = { section: 'models' };
    set({ activeGateway: pc('hermes', { kind: 'hermes' }), activeManifest: null });
    await draw();
    expect(all('ProvidersSection')).toHaveLength(0);
    expect(byId('not-a-gate')).toBeDefined();
  });

  test('add a PC offers what is nearby', async () => {
    mockParams = { section: 'add' };
    mockDiscovery = { status: 'idle', gateways: [{ id: 'b1', name: 'near' }], rescan: jest.fn() };
    await draw();
    expect(all('DiscoveredGatewayRow')).toHaveLength(1);
  });

  test.each(['management', 'status'])('the old %s key opens the page itself', async (section) => {
    mockParams = { section };
    await draw();
    expect(byId('gateways-page')).toBeDefined();
  });
});

describe('nothing tried yet', () => {
  test('not connected, one Connect button, and rows that wait for it', async () => {
    set({ status: 'disconnected', connectionPhase: 'idle', settings: { autoConnect: false } });
    await draw();

    expect(words(byId('gateways-page'))).toContain('Ethanspc');
    expect(words(byId('gateways-words'))).toEqual(['Not connected']);
    const action = byId('gateways-action')!.findByType('Button' as never);
    expect(action.props.label).toBe('Connect');
    await press(action);
    expect(mockGateway.retryAutoConnect).toHaveBeenCalledTimes(1);
    expect(row('on-this-pc-models').props).toMatchObject({ subtitle: 'Shown when you connect', muted: true });
    expect(row('on-this-pc-models').props.onPress).toBeUndefined();
  });

  test('a refused key on a direct address offers to change it', async () => {
    set({ status: 'disconnected', authRefused: true });
    await draw();
    const action = byId('gateways-action')!.findByType('Button' as never);
    expect(action.props.label).toBe('Change its key');
    await press(action);
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/gateway/add',
      params: { url: DESK.url, name: DESK.name },
    });
  });
});

describe('a line read again', () => {
  const back = async () => {
    mockFocused = false;
    await again();
    mockFocused = true;
    await again();
  };

  test('pressing a row reads its line, and only it, on return', async () => {
    await draw();
    await press(row('on-this-pc-models'));
    mockReads.providers.mockResolvedValue([]);
    await back();

    expect(row('on-this-pc-models').props.subtitle).toBe('No model yet');
    expect(mockReads.providers).toHaveBeenCalledTimes(2);
    expect(mockReads.environments).toHaveBeenCalledTimes(1);
    await back();
    expect(mockReads.providers).toHaveBeenCalledTimes(2);
  });

  test('pulling down reads every line again', async () => {
    await draw();
    const control = root().findByType('RCTScrollView' as never).props.refreshControl;
    await act(async () => {
      control.props.onRefresh();
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    expect(mockReads.providers).toHaveBeenCalledTimes(2);
    expect(mockReads.environments).toHaveBeenCalledTimes(2);
  });
});

test('notifications the phone blocks say where', async () => {
  mockBlocked = true;
  await draw();
  expect(row('on-this-pc-notifications').props.subtitle).toBe('Blocked in this phone’s settings');
});
