// What the old Today section promised, now kept by use-activity-day and the page.
import { createElement } from 'react';
import { AppState, BackHandler, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import ActivityScreen from '@/app/(tabs)/activity';
import type { ActivityFeed, ActivityItem, RoutineEntry, RoutineFeed } from '@/lib/gateway/activity-feed';
import type { ActivityRun } from '@/lib/gateway/runs';

jest.mock('@/components/avatar/live-gem', () => ({ LiveGem: 'LiveGem' }));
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
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => true,
    Easing: new Proxy({}, { get: () => () => (value: number) => value }),
  };
  return new Proxy(known, { get: (target, key) => (key in target ? target[key as string] : chain()) });
});
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: () => Promise.resolve() } }));
jest.mock('@/components/ui', () => {
  const { createElement: make } = require('react');
  const known: Record<string, unknown> = {
    AppHeader: ({ title, leading }: { title: string; leading: unknown }) => make('AppHeader', { title }, leading),
  };
  return new Proxy(known, {
    get: (target, key) => (key in target ? target[key as string] : typeof key === 'string' && key !== '__esModule' ? key : undefined),
  });
});
const mockTabs: { onReselect?: () => void } = {};
jest.mock('@/components/nav/tab-bar', () => ({
  TabBar: ({ onReselect }: { onReselect?: () => void }) => {
    mockTabs.onReselect = onReselect;
    return null;
  },
}));
jest.mock('@/components/nav/drawer-menu-button', () => ({ DrawerMenuButton: 'DrawerMenuButton' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/chat/question-card', () => ({ QuestionCard: 'QuestionCard' }));
jest.mock('@/components/bots/bot-card', () => ({
  CardLight: 'CardLight',
  WorkingLine: 'WorkingLine',
  CARD_GROUND: '#131317',
  CARD_RADIUS: 26,
  glow: () => ({}),
}));
jest.mock('@/components/activity/routines-section', () => ({ RoutinesSection: 'RoutinesSection' }));
jest.mock('@/components/activity/approval-decision-card', () => ({ ApprovalDecisionCard: 'ApprovalDecisionCard' }));
jest.mock('@/lib/motion/ambient-parallax', () => ({
  useAmbientParallaxScroll: () => ({ parallaxY: 0, onScroll: () => undefined }),
}));
jest.mock('@/lib/motion/screen-edges', () => ({ screenEdgesFor: () => [] }));
jest.mock('@/lib/motion/tab-insets', () => ({ tabContentPaddingBottom: () => 0 }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#8b7cff', to: '#4a3fb0' } }) }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }), useIsFocused: () => true }));

const MIN = 60_000;
const HOUR = 60 * MIN;
const now = new Date(2026, 11, 23, 15, 0, 0).getTime();
const at = (hour: number, minute = 0) => new Date(2026, 11, 23, hour, minute).getTime();
const iso = (time: number) => new Date(time).toISOString();

const mockBots = [
  { id: 'writer', displayName: 'Writer', routable: true },
  { id: 'coder', displayName: 'Coder', routable: true },
];
jest.mock('@/context/bot-roster-provider', () => ({
  useBotRoster: () => ({ bots: mockBots }),
  useBotRosterIfAny: () => ({ bots: mockBots }),
}));
jest.mock('@/lib/gateway/bot-home-store', () => ({ useBotHome: () => ({ defaultId: 'writer' }) }));

const mockGateway: Record<string, any> = {};
jest.mock('@/context/routines-provider', () => ({ useRoutines: () => ({ routines: [], pause: jest.fn(), resume: jest.fn() }) }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));

const coverage = [{ id: 'h', label: 'Hermes', status: 'complete' as const }];
const activity = (items: ActivityItem[] = [], patch: Partial<ActivityFeed> = {}): ActivityFeed => ({
  since: iso(at(0)),
  generatedAt: iso(now),
  backends: coverage,
  items,
  ...patch,
});
const routines = (list: RoutineEntry[] = [], backends = coverage): RoutineFeed => ({
  generatedAt: iso(now),
  backends,
  routines: list,
});
const session = (id: string, patch: Partial<ActivityItem> = {}): ActivityItem => ({
  id: `h:session:${id}`,
  backendId: 'h',
  botId: 'writer',
  kind: 'session',
  sessionId: id,
  startedAt: iso(at(9)),
  lastActiveAt: iso(at(13)),
  status: 'active',
  title: `Thread ${id}`,
  metrics: {},
  ...patch,
});
const run = (patch: Partial<ActivityRun> = {}): ActivityRun => ({
  id: 'r1',
  prompt: 'Draft the reply',
  status: 'complete',
  startedAt: at(14, 10),
  finishedAt: at(14, 14),
  events: [],
  botId: 'writer',
  ...patch,
});
let renderer: ReactTestRenderer | undefined;
const element = () => createElement(ActivityScreen);
const flush = (ms = 1) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
async function draw() {
  await act(async () => {
    renderer = create(element());
  });
  await flush();
}
const redraw = async () => {
  await act(async () => renderer!.update(element()));
  await flush();
};
const root = () => renderer!.root;
const textOf = (node: ReactTestInstance) =>
  [node.props.children].flat().filter((part) => typeof part === 'string' || typeof part === 'number').join('');
const texts = () => root().findAllByType('Text' as never).map(textOf).filter(Boolean);
const labelled = (label: string | RegExp) =>
  root().findAll(
    (node) =>
      typeof node.props?.onPress === 'function' &&
      (typeof label === 'string' ? node.props.accessibilityLabel === label : label.test(String(node.props.accessibilityLabel))),
  )[0];
const press = async (label: string | RegExp) => {
  const node = labelled(label);
  if (!node) throw new Error(`nothing to press called "${label}"`);
  await act(async () => {
    await node.props.onPress({ nativeEvent: {} });
  });
  await flush();
};
const rows = (testID: string) => root().findAll((node) => node.props?.testID === testID && typeof node.type === 'string');
const titles = (testID: string) => rows(testID).map((row) => textOf(row.findAllByType('Text' as never)[0]));

let backHandlers: ((...args: any[]) => unknown)[] = [];

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(now);
  jest.clearAllMocks();
  backHandlers = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
    backHandlers.push(handler);
    return { remove: () => (backHandlers = backHandlers.filter((one) => one !== handler)) };
  });
  Object.assign(mockGateway, {
    activeGateway: { id: 'gw-a', name: 'Alpha' },
    status: 'connected',
    activityRunsForActiveGateway: [],
    pendingApprovals: [],
    pendingApprovalsState: 'ready',
    pendingApprovalsError: null,
    approvalBusy: null,
    pendingQuestions: [],
    pendingRunApproval: null,
    selectedBotId: undefined,
    resolveRunApproval: jest.fn(),
    refreshPendingApprovals: jest.fn(async () => undefined),
    decideApproval: jest.fn(async () => undefined),
    requestRunFocus: jest.fn(),
    selectSession: jest.fn(),
    stopActivityRun: jest.fn(),
    openBot: jest.fn(async () => true),
    sendChatInput: jest.fn(async () => 'complete'),
    botJobs: { pause: jest.fn(async () => undefined) },
    activityFeed: {
      readActivity: jest.fn(async () => activity()),
      readRoutines: jest.fn(async () => routines()),
      readTurns: jest.fn(async () => []),
    },
  });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  jest.restoreAllMocks();
  jest.clearAllTimers();
  jest.useRealTimers();
});

const read = () => mockGateway.activityFeed.readActivity as jest.Mock;
const sinceOf = (call: number) => read().mock.calls[call][0].since;
const appState = () => {
  const listeners: ((state: AppStateStatus) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: (state: AppStateStatus) => void) => {
    listeners.push(listener);
    return { remove: () => undefined };
  }) as unknown as typeof AppState.addEventListener);
  return () => listeners.forEach((listener) => listener('active'));
};

describe("the day's read belongs to the Gate on screen", () => {
  test('a switch does not show the previous Gate feed and starts its own read', async () => {
    let answerA: (feed: ActivityFeed) => void = () => {};
    read()
      .mockReturnValueOnce(new Promise((resolve) => (answerA = resolve)))
      .mockResolvedValueOnce(activity([session('b', { title: 'B thread' })]));
    await draw();
    expect(read()).toHaveBeenCalledTimes(1);

    mockGateway.activeGateway = { id: 'gw-b', name: 'Beta' };
    await redraw();
    // The B read must be a new request, not the A one still open.
    expect(read()).toHaveBeenCalledTimes(2);
    expect(titles('earlier-row')).toEqual(['B thread']);

    await act(async () => answerA(activity([session('a', { title: 'A thread' })])));
    await flush();
    expect(titles('earlier-row')).toEqual(['B thread']);
  });
});

describe('the day re-reads when the day or the foreground changes', () => {
  test('crossing local midnight reads again with the new boundary', async () => {
    jest.setSystemTime(new Date(2026, 10, 10, 23, 59, 50));
    await draw();
    expect(sinceOf(0)).toBe(new Date(2026, 10, 10).toISOString());

    await flush(20_000);
    await flush();
    expect(read()).toHaveBeenCalledTimes(2);
    // Eight hours back still reaches into yesterday afternoon.
    expect(sinceOf(1)).toBe(new Date(2026, 10, 10, 16).toISOString());
  });

  test('returning to the foreground reads again with the new day boundary', async () => {
    const resume = appState();
    jest.setSystemTime(new Date(2026, 10, 10, 12));
    await draw();
    expect(sinceOf(0)).toBe(new Date(2026, 10, 10).toISOString());

    jest.setSystemTime(new Date(2026, 10, 11, 9));
    await act(async () => resume());
    await flush();
    expect(read()).toHaveBeenCalledTimes(2);
    expect(sinceOf(1)).toBe(new Date(2026, 10, 11).toISOString());
  });

  test('a same-day foreground return refreshes without inventing a new boundary', async () => {
    const resume = appState();
    jest.setSystemTime(new Date(2026, 10, 10, 12));
    await draw();
    await act(async () => resume());
    await flush();
    expect(read()).toHaveBeenCalledTimes(2);
    expect(sinceOf(1)).toBe(new Date(2026, 10, 10).toISOString());
  });
});

describe('the page keeps its empty and stale copy honest', () => {
  test('does not call a failed backend an empty day', async () => {
    read().mockResolvedValue(activity([], { backends: [{ id: 'hermes', label: 'Hermes', status: 'failed' }] }));
    await draw();
    expect(texts()).not.toContain('Nothing in the last 8 hours.');
    expect(texts()).toContain('Hermes work could not be read.');
  });

  test('a failed re-read keeps the rows, says so, and dates them when offline', async () => {
    jest.setSystemTime(new Date(2026, 10, 14, 12));
    const resume = appState();
    read()
      .mockResolvedValueOnce(activity([session('a')], { generatedAt: '2026-11-13T12:00:00.000Z' }))
      .mockRejectedValueOnce(new Error('gateway read timed out'));
    await draw();
    await act(async () => resume());
    await flush();
    expect(titles('earlier-row')).toEqual(['Thread a']);
    expect(texts()).toContain('Could not refresh — showing the last read.');

    mockGateway.status = 'disconnected';
    await redraw();
    expect(texts().some((line) => line.startsWith('Last updated ') && line.endsWith(' · Older than today'))).toBe(true);
  });
});

describe('a backend chip narrows only what it sits above', () => {
  test('work in progress and what waits stay whole', async () => {
    const items = Array.from({ length: 8 }, (_, index) => session(`s${index}`, { backendId: index < 4 ? 'h' : 'o' }));
    read().mockResolvedValue(activity(items, { backends: [...coverage, { id: 'o', label: 'OpenCode', status: 'complete' }] }));
    mockGateway.activityRunsForActiveGateway = [run({ status: 'running', finishedAt: undefined })];
    mockGateway.pendingApprovals = [
      { approvalId: 'ap-1', cls: 'read' },
      { approvalId: 'ap-2', cls: 'workspace_write' },
    ];
    await draw();
    await press('Show more');
    const chip = root().findAllByType('Chip' as never).find((node) => node.props.label === 'OpenCode')!;
    await act(async () => chip.props.onPress());

    expect(titles('earlier-row')).toHaveLength(4);
    expect(texts()).toEqual(expect.arrayContaining(['2 ', 'waiting on you', '1 working']));
    expect(texts()).toContain('Working now');
  });
});
