// Settings opens with the connection: the line, the PC's name and its state, all
// one button to Gateways.
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-router', () => ({
  Link: 'Link',
  useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn() }),
}));
jest.mock('@/hooks/use-header-scrolled', () => ({ useHeaderScrolled: () => ({ scrolled: false, onScroll: jest.fn() }) }));
jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({ accent: '#a', statusConnected: 'green', statusConnecting: 'amber', statusDisconnected: 'red', textTertiary: 'grey' }),
}));
jest.mock('@/constants/tokens', () => ({ Radius: { sm: 1, md: 2, lg: 3 }, Spacing: { one: 4, two: 8, three: 16, four: 24, five: 32, six: 48 } }));
jest.mock('@/components/device-id-row', () => ({ DeviceIdRow: 'DeviceIdRow' }));
jest.mock('@/components/gateway/gate-line', () => ({ GateLine: 'GateLine' }));
jest.mock('@/components/gateway/notifications-section', () => ({ NotificationsSection: 'NotificationsSection' }));
jest.mock('@/components/gateway/spend-entry-row', () => ({ SpendEntryRow: 'SpendEntryRow' }));
jest.mock('@/components/gateway/transport-security-card', () => ({ TransportSecurityCard: 'TransportSecurityCard' }));
jest.mock('@/components/ui', () => ({
  Badge: 'Badge', Card: 'Card', ErrorCard: 'ErrorCard', Icon: 'Icon', AppHeader: 'AppHeader',
  PressableScale: 'PressableScale', RowGroup: 'RowGroup', RowGroupRow: 'RowGroupRow', Screen: 'Screen',
  SectionHeader: 'SectionHeader', Skeleton: 'Skeleton', Text: 'Text',
}));
jest.mock('@/lib/gateway/approval-policy', () => ({
  approvalAuditCopy: () => '', approvalAuditSummaryCopy: () => '', loadApprovalAuditStrict: async () => [],
}));
jest.mock('@/lib/haptics', () => ({ haptics: { light: jest.fn() } }));
jest.mock('@/lib/notifications/push-registration', () => ({ pushDeviceParams: async () => ({ deviceId: 'd' }) }));
jest.mock('@/lib/settings/app-lock', () => ({ APP_LOCK_LABEL: 'App lock', APP_LOCK_SUMMARY: '', appLockUnavailableCopy: () => '', saveAppLock: jest.fn() }));
jest.mock('@/lib/settings/app-lock-device', () => ({ deviceAppLockState: async () => ({ enabled: false, reason: null }) }));
jest.mock('@/lib/settings/widget-privacy', () => ({
  WIDGET_PRIVACY_LABEL: 'w', WIDGET_PRIVACY_SUMMARY: '', loadWidgetResultHidden: async () => false, saveWidgetResultHidden: jest.fn(),
}));
jest.mock('@/lib/settings/app-settings', () => ({ loadAppSettings: async () => ({ voiceEngine: 'auto' }), saveAppSettings: jest.fn() }));

let mockView: unknown = null;
jest.mock('@/hooks/use-gateway-line', () => ({ useGatewayLine: () => mockView }));
const mockGateway: Record<string, unknown> = {};
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import GatewaySettingsScreen from '@/app/gateway/settings';

let renderer: ReactTestRenderer | null = null;

beforeEach(() => {
  mockView = null;
  Object.assign(mockGateway, {
    activeGateway: null,
    gateways: [],
    isBootstrapped: true,
    status: 'disconnected',
    settings: { voiceEngine: 'auto', pcName: 'Old name', tailscaleHost: 'home.test' },
    deviceId: 'd',
    deviceIdState: 'ready',
    deviceIdError: null,
    reloadDeviceId: jest.fn(),
    gatewayRequest: jest.fn(async () => ({ enabled: false })),
  });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

async function mount() {
  await act(async () => {
    renderer = create(<GatewaySettingsScreen />);
  });
}

const all = (type: string): ReactTestInstance[] => renderer!.root.findAll((node) => String(node.type) === type);
const byId = (id: string) => renderer!.root.findAll((node) => node.props.testID === id && typeof node.type === 'string');
const card = () => byId('settings-gateway')[0];
const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

const connected = { route: 'relay', phoneCable: 'lit', pcCable: 'lit', pcLit: true, tone: 'ok', title: 'Studio', body: 'Connected through your relay', action: null };

function choose(view: unknown) {
  const active = { id: 'a', kind: 'custom', name: 'Studio', url: 'http://gate.test' };
  Object.assign(mockGateway, { activeGateway: active, gateways: [active] });
  mockView = view;
}

test('the first card is one button to Gateways that says the PC, its state and where it goes', async () => {
  choose(connected);
  await mount();
  const link = all('Link').find((node) => node.props.href === '/gateway/setup')!;
  expect(link.props.asChild).toBe(true);
  expect(card().props.accessibilityRole).toBe('button');
  expect(card().props.accessibilityLabel).toBe('Studio, Connected through your relay. Opens Gateways.');
  const line = all('GateLine')[0];
  expect(line.props).toMatchObject({ size: 'card', moving: false, pcName: 'Studio', view: connected });
  const art = byId('settings-gateway-art')[0];
  expect(art.props.importantForAccessibility).toBe('no-hide-descendants');
  expect(art.props['aria-hidden']).toBe(true);
  expect(textOf(card())).toContain('Studio');
  expect(textOf(card())).toContain('Connected through your relay');
  expect(byId('settings-gateway-dot')[0].props.style).toEqual(expect.arrayContaining([{ backgroundColor: 'green' }]));
});

test('a broken connection says what is wrong in the headline words, once', async () => {
  choose({ ...connected, tone: 'broken', pcCable: 'cut', title: 'Studio isn’t answering', body: 'long help' });
  await mount();
  expect(card().props.accessibilityLabel).toBe('Studio isn’t answering. Opens Gateways.');
  expect(textOf(card())).not.toContain('long help');
  expect(byId('settings-gateway-dot')[0].props.style).toEqual(expect.arrayContaining([{ backgroundColor: 'red' }]));
});

test('nothing tried says so, with a grey dot', async () => {
  choose({ ...connected, tone: 'idle', pcCable: 'off', phoneCable: 'off', title: 'Studio', body: 'Not connected', action: 'connect' });
  await mount();
  expect(card().props.accessibilityLabel).toBe('Studio, Not connected. Opens Gateways.');
  expect(byId('settings-gateway-dot')[0].props.style).toEqual(expect.arrayContaining([{ backgroundColor: 'grey' }]));
});

test('the PC address row and the header status line are gone', async () => {
  choose(connected);
  await mount();
  expect(all('AppHeader')[0].props.status).toBeUndefined();
  expect(all('RowGroupRow').map((node) => node.props.title)).not.toContain('PC address');
  expect(all('Text').map(textOf).join(' ')).not.toContain('home.test');
});

test('with no PC chosen the line is dark and it offers to choose one', async () => {
  Object.assign(mockGateway, { gateways: [{ id: 'b', name: 'Other', url: 'http://b.test' }] });
  await mount();
  expect(card().props.accessibilityLabel).toBe('Choose a PC. Opens Gateways.');
  expect(all('GateLine')[0].props.view).toEqual({ phoneCable: 'off', pcCable: 'off', pcLit: false });
  expect(byId('settings-gateway-dot')).toHaveLength(0);
});

test('with none saved it offers to add one', async () => {
  await mount();
  expect(card().props.accessibilityLabel).toBe('Add a PC. Opens Gateways.');
});

test('before the saved PCs are read it claims neither', async () => {
  Object.assign(mockGateway, { isBootstrapped: false });
  await mount();
  expect(card().props.accessibilityLabel).toBe('Opens Gateways.');
  expect(textOf(card())).not.toMatch(/Choose a PC|Add a PC/);
});
