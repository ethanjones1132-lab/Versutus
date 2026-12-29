/** The pages behind Gateways: rows in groups, one main action, sheets with a fixed foot. */
jest.mock('@/hooks/use-notification-preferences', () => ({
  useNotificationPreferences: () => ({
    prefs: { enabled: true, richBody: false, widgetUpdates: false, botIds: [], quietHours: null, quietHoursAllowApprovals: false },
    loading: false,
    connected: true,
    synced: true,
  }),
}));
jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock(
  '@/components/ui',
  () =>
    new Proxy(
      {},
      { get: (_target, key) => (typeof key === 'string' && key !== '__esModule' ? key : undefined) },
    ),
);
jest.mock('@/hooks/use-now', () => ({ useNow: () => 100 }));
jest.mock('@/constants/tokens', () => ({ Palette: {}, Radius: {}, Spacing: { half: 2, one: 4, two: 8, three: 12, four: 16 } }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({}) }));
jest.mock('@/components/gateway/environment-actions-sheet', () => ({ EnvironmentActionsSheet: 'EnvironmentActionsSheet' }));
jest.mock('@/components/gateway/provider-actions-sheet', () => ({ ProviderActionsSheet: 'ProviderActionsSheet' }));
jest.mock('@/components/gateway/morning-brief-setting', () => ({ MorningBriefSetting: 'MorningBriefSetting' }));

import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EnvironmentCard } from '@/components/gateway/environment-card';
import { EnvironmentRegistrationForm } from '@/components/gateway/environment-registration-form';
import { agentName, agentsLine } from '@/lib/gateway/on-this-pc';
import { GatewayCapabilities } from '@/components/gateway/gateway-capabilities';
import { HealthChecksPane } from '@/components/gateway/health-checks-pane';
import { NotificationsSection } from '@/components/gateway/notifications-section';
import { PairedDevicesPane } from '@/components/gateway/paired-devices-pane';
import { ProviderCard } from '@/components/gateway/provider-card';
import { ProviderRegistrationForm } from '@/components/gateway/provider-registration-form';

const mockGateway: Record<string, unknown> = {};
let renderer: ReactTestRenderer | null = null;

async function mount(element: ReturnType<typeof createElement>) {
  await act(async () => {
    renderer = create(element);
  });
}
const all = (type: string) => renderer!.root.findAllByType(type as ElementType);
const one = (type: string) => all(type)[0];

afterEach(async () => {
  const doomed = renderer;
  renderer = null;
  if (doomed) await act(async () => doomed.unmount());
});

const noop = () => {};
const provider = (auth: string, readiness: string, message?: string) =>
  ({
    id: 'openai',
    label: 'OpenAI',
    providerType: 'openai',
    mode: 'api_key',
    auth: { state: auth },
    readiness: { state: readiness, message },
    catalog: { state: 'ready', source: 'live', models: [{ id: 'a', available: true }] },
  }) as never;
const card = (snapshot: never) =>
  createElement(ProviderCard, {
    snapshot,
    onCheck: noop,
    onRefresh: noop,
    onDisconnect: noop,
    onDisable: noop,
    onDelete: noop,
    onSetKey: noop,
    onAuthorize: noop,
    onEnable: noop,
    onRename: noop,
  });

describe('Models', () => {
  test('a provider is one row with its state in plain words, and opens the actions', async () => {
    await mount(card(provider('missing', 'unavailable', 'Paste an API key.')));
    const row = one('RowGroupRow');
    expect(row.props.title).toBe('OpenAI');
    expect(row.props.subtitle).toBe('Needs a key');
    // Not health: no dot.
    expect(row.props.trailing).toBeFalsy();
    expect(all('Card')).toHaveLength(0);
    expect(all('Badge')).toHaveLength(0);
    expect(one('ProviderActionsSheet').props.visible).toBe(false);
    await act(async () => row.props.onPress());
    expect(one('ProviderActionsSheet').props.visible).toBe(true);
    expect(one('ProviderActionsSheet').props.about).toContain('Paste an API key.');
  });

  test('live health draws a dot, and only a disabled provider offers Enable', async () => {
    await mount(card(provider('ready', 'ready')));
    expect(one('RowGroupRow').props.subtitle).toBe('Ready · 1 model');
    expect(one('RowGroupRow').props.trailing).toBeTruthy();
    expect(one('ProviderActionsSheet').props.onEnable).toBeUndefined();
    await act(async () => renderer!.update(card(provider('ready', 'disabled'))));
    expect(one('ProviderActionsSheet').props.onEnable).toBe(noop);
  });

  test('Add provider is a sheet with one button in a fixed foot, and the refusal above it', async () => {
    const onCancel = jest.fn();
    const profiles = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id.toUpperCase() }));
    await mount(
      createElement(ProviderRegistrationForm, {
        profiles: profiles as never,
        onSubmit: noop,
        onCancel,
        failure: 'That id is taken.',
      }),
    );
    const sheet = one('BaseSheet');
    expect(sheet.props.tone).toBeDefined();
    let foot!: ReactTestRenderer;
    await act(async () => {
      foot = create(sheet.props.footer);
    });
    const buttons = foot.root.findAllByType('Button' as ElementType);
    expect(buttons.map((node) => node.props.label)).toEqual(['Add provider']);
    expect(JSON.stringify(foot.toJSON())).toContain('That id is taken.');
    // More than three kinds: rows with a check, not chips.
    expect(all('Chip')).toHaveLength(0);
    expect(all('RowGroupRow')).toHaveLength(4);
    await act(async () => foot.unmount());
    // Nothing typed: closing just closes.
    await act(async () => sheet.props.onClose());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('a half-filled form asks before it is thrown away', async () => {
    const onCancel = jest.fn();
    await mount(
      createElement(ProviderRegistrationForm, {
        profiles: [{ id: 'a', label: 'A' }] as never,
        onSubmit: noop,
        onCancel,
      }),
    );
    await act(async () => one('Chip').props.onPress());
    await act(async () => one('BaseSheet').props.onClose());
    expect(onCancel).not.toHaveBeenCalled();
    expect(one('ConfirmSheet').props.visible).toBe(true);
  });
});

const environment = (state: string, label = 'Codex', adapterId = 'codex') =>
  ({
    id: 'codex-local',
    label,
    adapterId,
    enabled: true,
    providerRefs: [],
    state,
    executable: { path: 'codex' },
    protocolPreference: ['exec'],
    workspacePolicy: { defaultRoot: 'C:/work', defaultSandbox: 'read_only' },
    lifecycle: { startup: 'on_demand', maxConcurrentRuns: 1 },
  }) as never;

describe('Agents', () => {
  const row = async (state: string, label?: string, adapterId?: string) => {
    await mount(
      createElement(EnvironmentCard, {
        environment: environment(state, label, adapterId),
        onCheck: noop,
        onStart: noop,
        onStop: noop,
        onRun: noop,
        onEdit: noop,
        onRemove: noop,
      }),
    );
    return one('RowGroupRow');
  };

  test('an agent is one row with its state in plain words; the details are in its sheet', async () => {
    const agent = await row('not_installed');
    expect(agent.props.subtitle).toBe('Not installed on this PC');
    expect(agent.props.trailing).toBeFalsy();
    expect(all('Card')).toHaveLength(0);
    expect(all('Button')).toHaveLength(0);
    await act(async () => agent.props.onPress());
    const sheet = one('EnvironmentActionsSheet');
    expect(sheet.props.visible).toBe(true);
    expect(sheet.props.about.join(' ')).toContain('read_only · C:/work');
    expect(sheet.props.about.join(' ')).toContain('Interactive operations require desktop presence.');
  });

  test('a ready agent has a dot', async () => {
    const agent = await row('ready');
    expect(agent.props.subtitle).toBe('Ready');
    expect(agent.props.trailing).toBeTruthy();
  });

  test('a bare "Claude" reads as Claude Code; any other name is left alone', async () => {
    expect(agentName({ label: 'Claude', adapterId: 'claude-code' })).toBe('Claude Code');
    expect(agentName({ label: 'Claude at work', adapterId: 'claude-code' })).toBe('Claude at work');
    expect(agentName({ label: 'Claude', adapterId: 'acp' })).toBe('Claude');
    expect(agentsLine([{ label: 'Claude', adapterId: 'claude-code' }])).toBe('Claude Code');
    expect((await row('ready', 'Claude', 'claude-code')).props.title).toBe('Claude Code');
  });

  test('New agent is a sheet with one button, and many CLIs are rows with a check', async () => {
    const adapters = ['claude-code', 'codex', 'hermes', 'opencode'].map((adapterId) => ({ adapterId }));
    await mount(
      createElement(EnvironmentRegistrationForm, {
        adapters: adapters as never,
        providers: [],
        onSubmit: noop,
        onCancel: noop,
      }),
    );
    const sheet = one('BaseSheet');
    expect(sheet.props.title).toBe('New agent');
    let foot!: ReactTestRenderer;
    await act(async () => {
      foot = create(sheet.props.footer);
    });
    expect(foot.root.findAllByType('Button' as ElementType).map((node) => node.props.label)).toEqual([
      'Create agent',
    ]);
    await act(async () => foot.unmount());
    expect(all('Chip')).toHaveLength(0);
    await act(async () => all('RowGroupRow')[1].props.onPress());
    expect(all('RowGroupRow')[1].props.selected).toBe(true);
  });
});

describe('Phones', () => {
  test('a row per phone, this phone first, with a day in plain words and Remove in red', async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 24, 12) });
    Object.assign(mockGateway, {
      status: 'connected',
      deviceId: 'mine',
      activeGateway: { id: 'gate', kind: 'custom' },
      gatewayRequest: jest.fn(async () => ({
        devices: [
          { deviceId: 'abcdef1234567890', issuedAtMs: new Date(2026, 11, 12).getTime() },
          { deviceId: 'mine', issuedAtMs: Date.now() - 1000 },
          { deviceId: 'gone', revoked: true, issuedAtMs: 0 },
        ],
      })),
    });
    await mount(createElement(PairedDevicesPane));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    const rows = all('RowGroupRow');
    expect(rows.map((row) => row.props.title)).toEqual(['This phone', 'Phone', 'Phone']);
    expect(rows.map((row) => row.props.subtitle)).toEqual([
      'Paired just now',
      'Paired 12 Dec · abcdef12',
      'Removed · gone',
    ]);
    expect(rows.map((row) => row.props.trailing?.props.label)).toEqual(['Remove', 'Remove', undefined]);
    expect(all('Badge')).toHaveLength(0);
    expect(all('Card')).toHaveLength(0);
    expect(one('ConfirmSheet').props.visible).toBe(false);
    await act(async () => rows[1].props.trailing.props.onPress());
    expect(one('ConfirmSheet').props).toMatchObject({ visible: true, confirmLabel: 'Remove', danger: true });
    jest.useRealTimers();
  });
});

describe('Notifications', () => {
  test('headed groups of rows, with no card or glass panel', async () => {
    Object.assign(mockGateway, { activeGateway: { id: 'gate' }, listBots: jest.fn(async () => []) });
    await mount(createElement(NotificationsSection));
    expect(all('Card')).toHaveLength(0);
    expect(all('RowGroup').length).toBeGreaterThan(3);
    const heads = renderer!.root
      .findAll((node) => (node.type as unknown) === 'Text' && node.props.variant === 'title')
      .map((node) => node.props.children);
    expect(heads).toEqual(['What arrives', 'Quiet hours', 'Bot filter', 'Test']);
  });
});

const heads = () =>
  renderer!.root
    .findAll((node) => (node.type as unknown) === 'Text' && node.props.variant === 'title')
    .map((node) => node.props.children);

describe('Checks and features', () => {
  test('Health is a group of rows, each with a dot and a plain word', async () => {
    jest.useFakeTimers();
    Object.assign(mockGateway, {
      status: 'connected',
      activeGateway: { id: 'gate', kind: 'custom' },
      gatewayRequest: jest.fn(async (method: string) =>
        method === 'diagnostics.full'
          ? { status: 'ok', checks: [{ name: 'config', status: 'ok' }, { name: 'disk', status: 'error', detail: 'full' }] }
          : {},
      ),
    });
    await mount(createElement(HealthChecksPane));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(heads()).toEqual(['Health']);
    const rows = all('ListRow').filter((row) => row.props.title !== 'Memory');
    expect(rows.map((row) => row.props.subtitle)).toEqual(['Working', 'Not working · full']);
    expect(rows.every((row) => row.props.trailing)).toBe(true);
    expect(all('Card')).toHaveLength(0);
    expect(all('Badge')).toHaveLength(0);
    jest.useRealTimers();
  });

  test('capabilities are rows, and Refresh features closes their group', async () => {
    const onRefresh = jest.fn();
    await mount(
      createElement(GatewayCapabilities, {
        snapshot: {
          status: 'ready',
          checkedAt: 100,
          groups: [{ id: 'chat', label: 'Chat', status: 'ready', availableCount: 1, totalCount: 1 }],
        } as never,
        onRefresh,
      }),
    );
    expect(heads()).toEqual(['What this Gate can do']);
    expect(all('Card')).toHaveLength(0);
    expect(one('ListRow').props).toMatchObject({ title: 'Chat', subtitle: 'Ready · 1/1' });
    expect(one('RowGroupRow').props.title).toBe('Refresh features');
    await act(async () => one('RowGroupRow').props.onPress());
    expect(onRefresh).toHaveBeenCalled();
  });
});
