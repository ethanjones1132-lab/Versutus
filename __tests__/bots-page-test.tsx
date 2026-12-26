/**
 * The Bots page: the default Bot on a wide card, everyone else on a lit card
 * with what they are really doing, and the rooms, Direct chat and unfinished
 * Bots below. The real screen is drawn; only the providers stand in.
 */
import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { FlatList } from 'react-native';
import { getStageSignals } from '@/lib/stage/signals';

import BotsScreen from '@/app/(tabs)/bots';
import { hermesForBot as mockHermesForBot, type PcNow } from '@/lib/alerts/alerts';
import { botStateLine } from '@/lib/activity/bot-state';
import type { PublicBot } from '@/lib/gateway/bots';

const mockNavigate = jest.fn();
let mockFocused = true;
let mockOnFocus: (effect: () => void) => void = () => undefined;
let mockCanCall = true;
let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 780, scale: 3, fontScale: mockFontScale }),
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ navigate: mockNavigate, push: jest.fn() }),
  useIsFocused: () => mockFocused,
  useFocusEffect: (effect: () => void) => mockOnFocus(effect),
}));
jest.mock('react-native-reanimated', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_target, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  const box = (value: unknown) => ({ value, get: () => value, set: () => undefined });
  const known: Record<string, unknown> = {
    default: { View: 'Animated.View', createAnimatedComponent: (component: unknown) => component },
    useSharedValue: box,
    useDerivedValue: (make: () => unknown) => box(make()),
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => false,
    Easing: new Proxy({}, { get: () => () => (value: number) => value }),
  };
  return new Proxy(known, { get: (target, key) => (key in target ? target[key as string] : chain()) });
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/lib/haptics', () => ({ haptics: { selection: () => Promise.resolve() } }));
jest.mock('@/components/ui', () => {
  const known: Record<string, unknown> = {
    BaseSheet: ({ visible, children }: { visible: boolean; children: unknown }) => (visible ? children : null),
  };
  return new Proxy(known, {
    get: (target, key) => (key in target ? target[key as string] : typeof key === 'string' && key !== '__esModule' ? key : undefined),
  });
});
jest.mock('@/components/nav/tab-bar', () => ({ TabBar: () => null }));
jest.mock('@/components/nav/drawer-menu-button', () => ({ DrawerMenuButton: () => null }));
jest.mock('@/components/connection-badge', () => ({ PulsingDot: () => null, statusColor: () => '#000' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: () => null, GroupAvatar: () => null }));
jest.mock('@/components/avatar/face-layer', () => ({ FaceLayer: () => null }));
jest.mock('@/components/avatar/use-face-tracks', () => ({ useFaceTracks: () => ({ joy: { get: () => 0 } }) }));
jest.mock('@/components/avatar/stone-stage', () => ({ StoneStage: 'StoneStage', STONE_FPS: 24 }));
const mockSheets = { detail: jest.fn(), newBot: jest.fn(), newGroup: jest.fn(), groupDetail: jest.fn() };
jest.mock('@/components/bots/bot-sheets', () => ({
  BotSheets: ({ ref }: { ref: { current: unknown } }) => {
    jest.requireActual<typeof import('react')>('react').useImperativeHandle(ref, () => mockSheets, []);
    return null;
  },
}));
jest.mock('@/context/handsfree-voice-provider', () => ({ useHandsfreeVoice: () => ({ canStart: mockCanCall }) }));
jest.mock('@/lib/voice/voice-engine-choice', () => ({ supportsHandsfreeCalls: () => true }));

const now = Date.now();
const bot = (id: string, patch: Partial<PublicBot> = {}): PublicBot => ({
  id,
  displayName: id[0].toUpperCase() + id.slice(1),
  routable: true,
  ...patch,
});
const TEAM = [bot('writer'), bot('coder'), bot('scout'), bot('smith', { routable: false }), bot('mason', { routable: false })];
const ROOM = { id: 'r1', name: 'Council of three', memberIds: ['writer', 'coder', 'scout'] };

const mockRoster: Record<string, unknown> = {};
jest.mock('@/context/bot-roster-provider', () => ({ useBotRoster: () => mockRoster }));
let mockPcNow: PcNow | null = null;
jest.mock('@/context/pc-health-provider', () => ({
  usePcHealth: () => ({ hermesFor: (bot: PublicBot) => mockHermesForBot(mockPcNow, bot) }),
}));
const mockGateway: Record<string, unknown> = {};
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));

function team(bots: PublicBot[]) {
  Object.assign(mockRoster, { bots, rows: [{ kind: 'configurable' }, ...bots.map((one) => ({ kind: 'bot', bot: one }))] });
}

let renderer: ReactTestRenderer | undefined;
async function draw() {
  if (renderer) act(() => renderer?.unmount());
  await act(async () => {
    renderer = create(createElement(BotsScreen));
  });
}
const root = () => renderer!.root;
const texts = () =>
  root()
    .findAllByType('Text' as never)
    .map((node) => [node.props.children].flat().filter((part) => typeof part === 'string' || typeof part === 'number').join(''))
    .filter(Boolean);
const labelled = (label: string): ReactTestInstance | undefined =>
  root().findAll((node) => node.props?.accessibilityLabel === label && typeof node.props?.onPress === 'function')[0];
const press = (label: string) =>
  act(async () => {
    const node = labelled(label);
    if (!node) throw new Error(`nothing to press called "${label}"`);
    await node.props.onPress();
  });
const cardNames = () => [
  ...new Set(root().findAll((node) => node.props?.testID === 'bot-card').map((node) => String(node.props.accessibilityLabel).split(',')[0])),
];
const type = (text: string) => act(async () => root().findByType('TextField' as never).props.onChangeText(text));
const add = () => root().findByType('AppHeader' as never).props.onTrailingPress as (() => void) | undefined;

beforeEach(async () => {
  jest.clearAllMocks();
  mockPcNow = null;
  mockFontScale = 1;
  mockFocused = true;
  mockOnFocus = () => undefined;
  mockCanCall = true;
  team(TEAM);
  Object.assign(mockRoster, {
    loading: false,
    error: undefined,
    groups: { rooms: [ROOM], loaded: true, failed: false },
    refresh: jest.fn(async () => true),
    revalidate: jest.fn(),
  });
  Object.assign(mockGateway, {
    activeGateway: { id: 'g1', name: 'Studio' },
    settings: {},
    status: 'connected',
    hasBotManagement: true,
    hasGroupRooms: true,
    activityRunsForActiveGateway: [],
    pendingQuestions: [],
    pendingApprovals: [],
    clearBot: jest.fn(),
    requestSurface: jest.fn(),
    selectSession: jest.fn(),
    openBot: jest.fn(async () => true),
  });
  await draw();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  jest.restoreAllMocks();
});

test('states read as plain words', () => {
  expect(botStateLine({ kind: 'waiting' }, now)).toBe('Waiting on you');
  expect(botStateLine({ kind: 'working', label: 'Tidy the\n  release notes', since: now }, now)).toBe('Tidy the release notes');
  expect(botStateLine({ kind: 'working', label: ' ', since: now }, now)).toBe('Working');
  expect(botStateLine({ kind: 'finished', at: now - 12 * 60_000 }, now)).toBe('Finished 12 min ago');
  expect(botStateLine({ kind: 'finished', at: now - 20_000 }, now)).toBe('Finished just now');
  expect(botStateLine({ kind: 'finished', at: now - 3 * 3_600_000 }, now)).toBe('Finished 3 h ago');
  expect(botStateLine({ kind: 'finished', at: now - 26 * 3_600_000 }, now)).toBe('Finished yesterday');
  expect(botStateLine({ kind: 'finished', at: now - 75 * 3_600_000 }, now)).toBe('Finished 3 days ago');
  // The PC's clock can run ahead of the phone's.
  expect(botStateLine({ kind: 'finished', at: now + 5 * 60_000 }, now)).toBe('Finished just now');
  expect(botStateLine({ kind: 'ready' }, now)).toBe('Ready');
  expect(botStateLine({ kind: 'setup' }, now)).toBe('Not set up yet');
  expect(botStateLine({ kind: 'offline' }, now)).toBe('Offline');
});

test('the default Bot has the wide card and is not repeated below', () => {
  expect(texts().filter((text) => text === 'Writer')).toHaveLength(1);
  expect(texts()).toContain('Opens first');
  expect(cardNames()).toEqual(['Writer', 'Coder', 'Scout']);
});

test('searching shows matches only, the default included', async () => {
  await type('cod');
  expect(cardNames()).toEqual(['Coder']);
  expect(texts()).not.toContain('Direct chat');
  expect(texts()).not.toContain('Opens first');
  await type('writ');
  expect(cardNames()).toEqual(['Writer']);
});

test('a Gate that cannot manage Bots offers no New Bot', async () => {
  expect(labelled('New Bot')).toBeUndefined();
  act(() => add()?.());
  expect(labelled('New Bot')).toBeDefined();
  Object.assign(mockGateway, { hasBotManagement: false });
  await draw();
  act(() => add()?.());
  expect(texts()).not.toContain('New Bot');
  expect(texts()).toContain('New group');
  Object.assign(mockGateway, { hasGroupRooms: false });
  await draw();
  expect(add()).toBeUndefined();
});

test('what is picked under + closes the menu and opens its sheet', async () => {
  act(() => add()?.());
  await press('New group');
  expect(mockSheets.newGroup).toHaveBeenCalled();
  expect(texts()).not.toContain('New group');
});

test('Direct chat, groups and Bots that need setup are all reachable', async () => {
  for (const label of ['Direct chat', 'Council of three', '2 not set up yet']) expect(texts()).toContain(label);
  await press('2 not set up yet. Show them.');
  await press('Smith, Not set up yet');
  expect(mockSheets.detail).toHaveBeenCalledWith(TEAM[3]);
});

test('offline keeps the last list and says so', async () => {
  Object.assign(mockGateway, { status: 'disconnected' });
  await draw();
  expect(cardNames()).toHaveLength(3);
  expect(texts().join('\n')).toMatch(/Studio is offline/);
});

test('offline, nobody is said to be ready or working', async () => {
  Object.assign(mockGateway, {
    status: 'disconnected',
    activityRunsForActiveGateway: [
      { id: 'r1', botId: 'coder', prompt: 'Fix the login test', status: 'running', startedAt: now - 60_000 },
      { id: 'r2', botId: 'scout', prompt: 'x', status: 'complete', startedAt: now - 9e5, finishedAt: now - 12.5 * 60_000 },
      { id: 'r3', botId: 'scout', prompt: 'y', status: 'running', startedAt: now - 60_000 },
    ],
  });
  await draw();
  for (const label of ['Writer, Offline', 'Coder, Offline', 'Scout, Finished 12 min ago']) {
    expect(labelled(label)).toBeDefined();
  }
  await press('2 not set up yet. Show them.');
  expect(labelled('Smith, Not set up yet')).toBeDefined();
});

test('a first failed read offers Retry', async () => {
  team([]);
  Object.assign(mockRoster, { error: 'hermes: no answer', groups: { rooms: [], loaded: true, failed: false } });
  await draw();
  const failed = root().findByType('EmptyState' as never);
  expect(failed.props).toMatchObject({ title: "Couldn't load your Bots", actionLabel: 'Retry' });
  await act(async () => failed.props.onAction());
  expect(mockRoster.refresh).toHaveBeenCalled();
});

test('each card says what its Bot is doing', async () => {
  Object.assign(mockGateway, {
    pendingApprovals: [{ approvalId: 'a1', botId: 'writer' }],
    activityRunsForActiveGateway: [
      { id: 'r1', botId: 'coder', prompt: 'Fix the login test', status: 'running', startedAt: now - 60_000 },
      { id: 'r2', botId: 'scout', prompt: 'x', status: 'complete', startedAt: now - 9e5, finishedAt: now - 12.5 * 60_000 },
    ],
  });
  await draw();
  for (const label of ['Writer, Waiting on you', 'Coder, Fix the login test', 'Scout, Finished 12 min ago']) {
    expect(labelled(label)).toBeDefined();
  }
});

test('a card opens its Bot, and holding it or its dots opens the details', async () => {
  await press('Coder, Ready');
  expect(mockGateway.openBot).toHaveBeenCalledWith('coder');
  await act(async () => labelled('Scout, Ready')?.props.onLongPress());
  await press('More about Coder');
  expect(mockSheets.detail.mock.calls.map(([one]) => one.id)).toEqual(['scout', 'coder']);
});

test('the default card messages, calls and opens its details', async () => {
  await press('Message Writer');
  expect(mockGateway.openBot).toHaveBeenLastCalledWith('writer');
  mockNavigate.mockClear();
  await press('Call Writer');
  expect(mockNavigate).toHaveBeenLastCalledWith({
    pathname: '/chat',
    params: expect.objectContaining({ call: '1', callBot: 'writer' }),
  });
  await press('More about Writer');
  expect(mockSheets.detail).toHaveBeenCalledWith(TEAM[0]);
});

test('a Bot that will not open is never called', async () => {
  Object.assign(mockGateway, { openBot: jest.fn(async () => false) });
  await draw();
  await press('Call Writer');
  expect(mockGateway.requestSurface).toHaveBeenLastCalledWith({ kind: 'opening' });
  expect(mockNavigate.mock.calls).toEqual([['/chat']]);
});

test('no Call where a call cannot start', async () => {
  mockCanCall = false;
  await draw();
  expect(labelled('Call Writer')).toBeUndefined();
  expect(labelled('Message Writer')).toBeDefined();
});

test('an empty place beside the last card offers a New Bot', async () => {
  expect(labelled('New Bot')).toBeUndefined();
  team(TEAM.slice(0, 2));
  await draw();
  await press('New Bot');
  expect(mockSheets.newBot).toHaveBeenCalled();
  await type('cod');
  expect(labelled('New Bot')).toBeUndefined();
});

test('the default card says what its Bot is for', async () => {
  team([bot('writer', { description: 'Drafts the release notes. Slowly.' }), ...TEAM.slice(1)]);
  await draw();
  expect(texts()).toContain('Drafts the release notes');
});

test('only the default card is live, and only while the page is in front', async () => {
  const stones = () => root().findAllByType('StoneStage' as never);
  expect(stones()).toHaveLength(1);
  expect(stones()[0].props.active).toBe(true);
  mockFocused = false;
  await draw();
  expect(stones()[0].props.active).toBe(false);
});

test('at the largest text sizes the cards stand in one column', async () => {
  const rows = () => root().findAll((node) => node.props?.testID === 'bot-row' && typeof node.type === 'string');
  expect(rows()).toHaveLength(1);
  mockFontScale = 2;
  await draw();
  expect(rows()).toHaveLength(2);
});

test('Bots shown from before are explained in one line, unless the page already says why it is old', async () => {
  const line = 'Hermes did not answer, so its Bots are shown as last seen.';
  expect(texts()).not.toContain(line);
  team([bot('writer', { backendId: 'h', lastSeen: true }), bot('coder')]);
  await draw();
  expect(texts()).toContain(line);

  Object.assign(mockRoster, { error: 'The Gate did not answer' });
  await draw();
  expect(texts()).not.toContain(line);

  Object.assign(mockRoster, { error: undefined });
  Object.assign(mockGateway, { status: 'reconnecting' });
  await draw();
  expect(texts()).not.toContain(line);
});

test('cards say what the Gate journal shows each Bot doing, read on focus and on pull', async () => {
  const running = { turnId: 't', botId: 'coder', status: 'running', startedAt: now - 60_000 };
  const readTurns = jest.fn().mockResolvedValueOnce([running]).mockResolvedValue(null);
  // Focus runs the screen's effects, as expo-router does on arrival.
  mockOnFocus = (effect) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]);
  Object.assign(mockGateway, { activityFeed: { readTurns } });
  await draw();
  expect(texts()).toContain('Replying to you');
  expect(readTurns).toHaveBeenCalledTimes(1);

  const list = root().findAll((node) => node.props?.refreshControl != null)[0];
  await act(async () => list.props.refreshControl.props.onRefresh());
  expect(readTurns).toHaveBeenCalledTimes(2);
  expect(texts()).not.toContain('Replying to you');
});

const RAW = 'fetch failed: java.net.ConnectException: Failed to connect to /127.0.0.1:8799';
const said = () => texts().filter((text) => /could not|did not answer|fetch failed|showing the last/i.test(text));

test.each([
  [RAW, 'Your PC did not answer. Showing the last list.'],
  ['hermes: no answer', 'Could not refresh. Showing the last list.'],
])('a failed re-read is one line: %s', async (error, line) => {
  Object.assign(mockRoster, { error, groups: { rooms: [], loaded: true, failed: true } });
  await draw();
  expect(said()).toEqual([line]);
  expect(root().findAllByType('Button' as never).map((node) => node.props.label)).toContain('Retry');
});

test('rooms alone failing to re-read says the same', async () => {
  Object.assign(mockRoster, { error: undefined, groups: { rooms: [], loaded: true, failed: true } });
  await draw();
  expect(said()).toEqual(['Could not refresh. Showing the last list.']);
});

test('with no list held, the cause in words', async () => {
  team([]);
  Object.assign(mockRoster, { error: RAW, groups: { rooms: [], loaded: false, failed: true } });
  await draw();
  const failed = root().findByType('EmptyState' as never);
  expect(failed.props.description).toBe('Your PC did not answer.');
  expect(said()).toEqual([]);
});

test('dragging the list holds the stage light still', async () => {
  const list = () => root().findByType(FlatList);
  await act(async () => list().props.onScrollBeginDrag());
  expect(getStageSignals().moving).toBe(true);
  mockFocused = false;
  await act(async () => renderer!.update(createElement(BotsScreen)));
  expect(getStageSignals().moving).toBe(false);
});

test('a list left shorter than where it was scrolled moves to its new end', async () => {
  const list = () => root().findByType(FlatList);
  const scrollToOffset = jest.fn();
  list().instance.scrollToOffset = scrollToOffset;
  await act(async () => list().props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
  await act(async () => list().props.onContentSizeChange(360, 1600));
  await act(async () => list().props.onScroll({ nativeEvent: { contentOffset: { y: 800 } } }));
  await act(async () => list().props.onContentSizeChange(360, 400));
  expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
});


test('no Hermes Bot reads Ready, Finished or Working while it is down', async () => {
  mockPcNow = { hermes: [{ id: 'h', label: 'Hermes', state: 'down', due: 0, wontStart: false }], missed: new Map() };
  team([bot('writer'), bot('coder', { runtime: 'codex' }), bot('scout')]);
  await draw();
  expect(labelled('Writer, Hermes is down')).toBeTruthy();
  expect(labelled('Scout, Hermes is down')).toBeTruthy();
  expect(labelled('Coder, Ready')).toBeTruthy();
  expect(texts()).toContain('Hermes is down');
});
