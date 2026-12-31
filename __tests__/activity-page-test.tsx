import { createElement } from 'react';
import { BackHandler, Switch, ScrollView, StyleSheet } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import ActivityScreen from '@/app/(tabs)/activity';
import type { ActivityFeed, ActivityItem, RoutineEntry, RoutineFeed } from '@/lib/gateway/activity-feed';
import type { ActivityRun } from '@/lib/gateway/runs';
import type { TurnMeta } from '@/lib/gateway/turns';
import { getStageSignals } from '@/lib/stage/signals';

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
    AppHeader: ({ title, leading }: { title: string; leading: unknown }) =>
      make('AppHeader', { title }, leading),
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
jest.mock('@/components/activity/agentic-run-sheet', () => ({ AgenticRunSheet: 'AgenticRunSheet' }));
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
jest.mock('@/components/material/standing-gem', () => ({
  StandingGem: ({ botId, children }: { botId: string; children?: unknown }) =>
    require('react').createElement('StandingGem', { botId }, children),
}));
jest.mock('@/components/avatar/live-gem', () => ({ LiveGem: 'LiveGem' }));
jest.mock('@/components/material/wash', () => ({ Wash: 'Wash' }));
jest.mock('@/components/material/keys', () => ({
  PALE: {},
  WideKey: ({ label, ...rest }: { label: string }) => require('react').createElement('WideKey', { ...rest, accessibilityLabel: label }),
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
const mockRoutines: Record<string, any> = { routines: [], pause: jest.fn(async () => {}), resume: jest.fn(async () => {}) };
jest.mock('@/context/routines-provider', () => ({ useRoutines: () => mockRoutines }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));

const coverage = [{ id: 'h', label: 'Hermes', status: 'complete' as const }];
const activity = (items: ActivityItem[] = [], patch: Partial<ActivityFeed> = {}): ActivityFeed => ({
  since: iso(at(0)),
  generatedAt: iso(now),
  backends: coverage,
  items,
  ...patch,
});
const routines = (list: RoutineEntry[] = [], backends: RoutineFeed['backends'] = coverage): RoutineFeed => ({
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
const turn = (patch: Partial<TurnMeta> = {}): TurnMeta => ({
  turnId: 't1',
  botId: 'coder',
  sessionId: 's-t',
  backendId: 'h',
  status: 'running',
  startedAt: now - 4 * MIN,
  ...patch,
});
const routine = (id: string, patch: Partial<RoutineEntry> = {}): RoutineEntry => ({
  id,
  backendId: 'h',
  botId: 'writer',
  name: `Routine ${id}`,
  paused: false,
  nextRunAt: iso(at(18)),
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
const openRun = () => (root().findByType('AgenticRunSheet' as never).props as { runId: string | null }).runId;
// Times carry a no-break space before AM and PM.
const plain = (text: string) => text.replace(/\u00a0/g, ' ');
const textOf = (node: ReactTestInstance) =>
  plain([node.props.children].flat().filter((part) => typeof part === 'string' || typeof part === 'number').join(''));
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
// The first words of a row, past any monogram standing in for a face.
const titles = (testID: string) =>
  rows(testID).map((row) => textOf(row.findAllByType('Text' as never).find((node) => node.props.allowFontScaling !== false)!));
/** The page's large line, read whole. */
const headline = () => {
  const said = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(said).join(''));
  return plain(said(root().findAll((node) => node.props?.accessibilityLiveRegion === 'polite' && typeof node.type === 'string')[0].findAllByType('Text' as never)[0]));
};
const front = () => root().findByType('LiveGem' as never).props.botId as string;
const step = async () => {
  const day = root().find((node) => node.props?.accessibilityRole === 'adjustable' && typeof node.props.onPress === 'function');
  await act(async () => day.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
};
const header = () => root().findByType('AppHeader' as never).props.title as string;
const switchFor = (name: string) => root().findAllByType(Switch).find((node) => node.props.accessibilityLabel === name)!;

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
    requestSurface: jest.fn(),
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

describe('the summary and what waits', () => {
  test('counts what waits on you and what is working', async () => {
    mockGateway.pendingApprovals = [{ approvalId: 'a', cls: 'read', botId: 'writer', summary: 'Read it?' }];
    mockGateway.pendingQuestions = [{ questionId: 'q', sessionId: 's', title: 'Which one?', prompts: [] }];
    mockGateway.activityRunsForActiveGateway = [run({ status: 'running', finishedAt: undefined })];
    await draw();

    expect(headline()).toBe('2 waiting on you');
    expect(texts()).toContain('1 working');
    // Whoever waits stands in front.
    expect(front()).toBe('writer');
    expect(texts()).toContain('Waiting on you');
    expect(texts()).toContain('Writer is waiting on you');
    expect(texts()).toContain('An agent is waiting on you');
    expect(texts()).toContain('Working now');
  });

  test('a quiet page has no empty blocks', async () => {
    await draw();
    expect(headline()).toBe('All quiet');
    for (const heading of ['Waiting on you', 'Working now', 'Today', 'Earlier']) expect(texts()).not.toContain(heading);
  });

  test('a run approval sits under the same heading and resolves with its feedback', async () => {
    mockGateway.pendingRunApproval = { runId: 'r9', prompt: 'Delete it' };
    await draw();
    expect(texts()).toContain('Waiting on you');
    expect(headline()).toBe('1 waiting on you');
    root().findByType('ApprovalDecisionCard' as never).props.onResolve(false, 'not now');
    expect(mockGateway.resolveRunApproval).toHaveBeenCalledWith(false, 'not now');
  });

  test('offline says whether there is anything from before', async () => {
    mockGateway.status = 'disconnected';
    mockGateway.pendingApprovalsState = 'unavailable';
    await draw();
    expect(headline()).toBe('Alpha is offline');
    expect(texts()).not.toContain('Showing what this phone last saw.');

    mockGateway.activityRunsForActiveGateway = [run()];
    await redraw();
    expect(texts()).toContain('Showing what this phone last saw.');
  });
});

describe('not connected', () => {
  beforeEach(() => {
    mockGateway.status = 'disconnected';
    mockGateway.pendingApprovalsState = 'unavailable';
    mockGateway.activeGateway = { id: 'gw-a', name: 'Studio' };
    mockGateway.gateways = [mockGateway.activeGateway];
    // Left over from another PC's address: a connected Gate never reads it.
    mockGateway.settings = { pcName: 'Ethanspc' };
    mockGateway.retryAutoConnect = jest.fn(async () => undefined);
  });

  test('with nothing read: the panel, the faces and a way to reconnect', async () => {
    await draw();
    expect(headline()).toBe('Studio is offline');
    expect(texts()).not.toContain('Ethanspc');
    expect(texts()).toContain("Your Bots' day shows here once Studio answers.");
    expect(root().findAllByType('StandingGem' as never).map((gem) => gem.props.botId).sort()).toEqual(['coder', 'writer']);
    await press('Reconnect');
    expect(mockGateway.retryAutoConnect).toHaveBeenCalled();
  });

  test('says when it is reaching, and Reconnect waits', async () => {
    mockGateway.status = 'connecting';
    await draw();
    expect(headline()).toBe('Reaching Studio…');
    expect(labelled('Reconnect').props.disabled).toBe(true);
    mockGateway.status = 'pairing';
    await redraw();
    expect(headline()).toBe('Studio is waiting for this phone to be approved');
  });

  test('with no gateway saved, adds one', async () => {
    Object.assign(mockGateway, { activeGateway: null, gateways: [], settings: {} });
    await draw();
    expect(headline()).toBe('No gateway yet');
    expect(texts()).toContain("Your Bots' day shows here once a gateway is connected.");
    await press('Add a gateway');
    expect(mockPush).toHaveBeenCalledWith('/gateway/add');
  });

  test('what was going is drawn to when it was last seen, and nothing is working', async () => {
    mockGateway.status = 'connected';
    mockGateway.pendingApprovalsState = 'ready';
    mockGateway.activityFeed.readTurns.mockResolvedValue([turn({ startedAt: now - 10 * MIN })]);
    mockGateway.activityRunsForActiveGateway = [
      run({ status: 'running', startedAt: now - 30 * MIN, finishedAt: undefined }),
    ];
    await draw();
    await flush(2 * MIN);
    mockGateway.status = 'disconnected';
    await redraw();
    await flush(5 * MIN);
    expect(headline()).toBe('Studio is offline');
    expect(texts()).toContain('Showing what this phone last saw.');
    expect(texts()).not.toContain('Working now');
    expect(texts()).not.toContain('Replying to you');
    await step();
    expect(texts()).toContain('Writer, 2:30 PM, last seen 3:02 PM');
    await step();
    expect(texts()).toContain('Coder, 2:50 PM, last seen 3:02 PM');
  });

  test('no error card: the summary already says why', async () => {
    mockGateway.activityRunsForActiveGateway = [run()];
    mockGateway.pendingApprovalsState = 'failed';
    mockGateway.pendingApprovalsError = 'fetch failed';
    await draw();
    expect(root().findAllByType('ErrorCard' as never)).toHaveLength(0);
    expect(texts()).not.toContain('Waiting on you');
  });

  test('connected, a transport error is not printed raw', async () => {
    const raw = 'fetch failed: java.net.ConnectException: Failed to connect to /127.0.0.1:8799';
    mockGateway.status = 'connected';
    mockGateway.pendingApprovalsState = 'failed';
    mockGateway.pendingApprovalsError = raw;
    mockGateway.activityFeed.readActivity.mockRejectedValue(new Error(raw));
    await draw();
    expect(root().findAllByType('ErrorCard' as never).map((card) => card.props.cause)).toEqual([
      'Your PC did not answer.',
      'Your PC did not answer.',
    ]);
  });
});

describe('the day', () => {
  test('every Bot is on the floor, and what one did is on the line', async () => {
    mockGateway.activityRunsForActiveGateway = [run()];
    await draw();
    expect(labelled('Last 8 hours, 1 mark')).toBeDefined();
    expect(root().findAllByType('StandingGem' as never)).toHaveLength(2);
  });

  test('a quiet page says who wakes next, and stands them in front', async () => {
    mockGateway.activityFeed.readRoutines.mockResolvedValue(
      routines([routine('late', { botId: 'writer', nextRunAt: iso(now + 3 * HOUR) }), routine('soon', { botId: 'coder', nextRunAt: iso(now + 15 * MIN) })]),
    );
    await draw();
    expect(headline()).toBe('All quiet');
    expect(texts()).toContain('Coder wakes in 15 minutes');
    expect(front()).toBe('coder');
  });

  test('a run mark shows its caption, and Open shows what it did', async () => {
    mockGateway.activityRunsForActiveGateway = [run()];
    await draw();
    await step();
    expect(root().findAll((node) => plain(String(node.props?.accessibilityLabel)) === 'Writer, 2:10 PM to 2:14 PM: Draft the reply')).not.toHaveLength(0);

    await press('Open');
    expect(mockGateway.requestRunFocus).not.toHaveBeenCalled();
    expect(openRun()).toBe('r1');
    expect(mockPush).not.toHaveBeenCalled();
  });

  test('a Gate with no journal says so', async () => {
    mockGateway.activityFeed.readTurns.mockResolvedValue(null);
    await draw();
    expect(texts()).toContain('This Gate does not record when Bots worked, so chats show as dots.');
  });

  test('a failed feed never blanks the turns that answered', async () => {
    mockGateway.activityFeed.readActivity.mockRejectedValue(new Error('gateway read timed out'));
    mockGateway.activityFeed.readTurns.mockResolvedValue([turn()]);
    await draw();
    expect(root().findByType('ErrorCard' as never).props.cause).toBe('Your PC did not answer.');
    expect(labelled('Last 8 hours, 1 mark')).toBeDefined();
    expect(headline()).toBe('1 working');
    expect(front()).toBe('coder');
    expect(texts()).toContain('Replying to you');
  });

  test('while the PC is still reading, it asks again and calls nothing quiet until it has', async () => {
    const reading = activity([], { backends: [{ id: 'h', label: 'Hermes', status: 'complete', reading: true }] });
    mockGateway.activityFeed.readActivity.mockResolvedValueOnce(reading).mockResolvedValue(activity());
    await draw();
    expect(headline()).toBe('Reading the day…');
    expect(texts()).not.toContain('Nothing in the last 8 hours.');
    await flush(4_100);
    expect(mockGateway.activityFeed.readActivity).toHaveBeenCalledTimes(2);
    expect(texts()).toContain('Nothing in the last 8 hours.');
    await flush(20_000);
    expect(mockGateway.activityFeed.readActivity).toHaveBeenCalledTimes(2);
  });

  test('a read that never finishes stops being asked for, and is named', async () => {
    mockGateway.activityFeed.readActivity.mockResolvedValue(
      activity([], { backends: [{ id: 'h', label: 'Hermes', status: 'complete', reading: true }] }),
    );
    await draw();
    for (let i = 0; i < 14; i += 1) await flush(4_100);
    expect(mockGateway.activityFeed.readActivity).toHaveBeenCalledTimes(11);
    expect(headline()).toBe('Part of the day is missing');
    expect(texts()).toContain('Newer Hermes work is still being read.');
    expect(texts()).not.toContain('Nothing in the last 8 hours.');
  });

  test('a failed backend is not called a quiet day', async () => {
    mockGateway.activityFeed.readActivity.mockResolvedValue(
      activity([], { backends: [{ id: 'h', label: 'Hermes', status: 'failed' }] }),
    );
    await draw();
    expect(texts()).not.toContain('Nothing in the last 8 hours.');
    expect(texts()).toContain('Hermes work could not be read.');
  });
});

describe('working now', () => {
  test('a running run can be stopped, and opens on a tap', async () => {
    mockGateway.activityRunsForActiveGateway = [run({ status: 'running', startedAt: now - 245_000, finishedAt: undefined })];
    await draw();
    expect(texts()).toContain('4:05');
    await press('Stop Writer');
    expect(mockGateway.stopActivityRun).toHaveBeenCalledWith('r1');
    await press('Draft the reply. Working');
    expect(openRun()).toBe('r1');
    expect(mockPush).not.toHaveBeenCalled();
  });

  test('an unknown outcome has no clock and no Stop, and is not counted as working', async () => {
    mockGateway.activityRunsForActiveGateway = [run({ status: 'unresolved', finishedAt: undefined })];
    await draw();
    expect(texts()).toContain('Outcome unknown');
    expect(labelled('Stop Writer')).toBeUndefined();
    expect(headline()).toBe('All quiet');
  });

  test('a live chat turn takes its conversation title and opens it', async () => {
    mockGateway.activityFeed.readActivity.mockResolvedValue(activity([session('s-t', { botId: 'coder', title: 'Fix the build' })]));
    mockGateway.activityFeed.readTurns.mockResolvedValue([turn()]);
    await draw();
    await press('Fix the build. Replying to you');
    expect(mockGateway.selectSession).toHaveBeenCalledWith('s-t', { backendId: 'h', botId: 'coder' });
    // Being replied to, it is not also listed as earlier.
    expect(titles('earlier-row')).toEqual([]);
  });

  test('a live chat with no Bot on record takes the one the feed names', async () => {
    mockGateway.activityFeed.readActivity.mockResolvedValue(activity([session('s-t', { botId: 'coder', title: 'Fix the build' })]));
    mockGateway.activityFeed.readTurns.mockResolvedValue([turn({ botId: null })]);
    await draw();
    expect(front()).toBe('coder');
    await press('Fix the build. Replying to you');
    expect(mockGateway.selectSession).toHaveBeenCalledWith('s-t', { backendId: 'h', botId: 'coder' });
  });

  test('work nobody can name says so', async () => {
    mockGateway.activityFeed.readTurns.mockResolvedValue([
      turn({ botId: null, backendId: null, status: 'done', finishedAt: now - MIN }),
    ]);
    await draw();
    await step();
    expect(texts().join('|')).toContain('Not recorded, ');
  });
});

describe('up next', () => {
  const listed = [
    routine('paused', { paused: true }),
    routine('later', { nextRunAt: iso(at(20)) }),
    routine('soon'),
    routine('unknown', { nextRunAt: undefined, schedule: 'every hour' }),
    routine('fifth', { nextRunAt: iso(at(21)) }),
  ];

  test('four routines: by next run, then unknown, then paused', async () => {
    mockGateway.activityFeed.readRoutines.mockResolvedValue(routines(listed));
    await draw();
    expect(titles('routine-row')).toEqual(['Routine soon', 'Routine later', 'Routine fifth', 'Routine unknown']);
    expect(texts()).toContain('Today, 6:00 PM');
    expect(texts()).toContain('every hour');
    expect(texts()).toContain('All routines');
  });

  test('a routine the PC keeps is listed, counted and paused where it lives', async () => {
    const own = (id: string, name: string, when: unknown, nextRunAt?: string) => ({
      key: `gate:${id}`, source: 'gate', id, name, paused: false, can: {}, when, steps: [{ id: 's', botId: 'writer', prompt: 'x' }], ...(nextRunAt ? { nextRunAt } : {}),
    });
    const mail = own('mail', 'Morning mail', { kind: 'cron', cron: '0 19 * * *' }, iso(at(19)));
    mockRoutines.routines = [mail, own('tap', 'Look up a company', { kind: 'tap' })];
    try {
      mockGateway.activityFeed.readRoutines.mockResolvedValue(routines([routine('soon')]));
      await draw();
      expect(titles('routine-row')).toEqual(['Routine soon', 'Morning mail']);
      expect(labelled('All routines, 3')).toBeDefined();
      await act(async () => switchFor('Morning mail').props.onValueChange(false));
      await flush();
      expect(mockRoutines.pause).toHaveBeenCalledWith(mail);
      expect(mockGateway.botJobs.pause).not.toHaveBeenCalled();
    } finally {
      mockRoutines.routines = [];
    }
  });

  test('a flipped row stays put and pauses its exact job', async () => {
    mockGateway.activityFeed.readRoutines.mockResolvedValue(routines(listed));
    await draw();
    await act(async () => switchFor('Routine soon').props.onValueChange(false));
    await flush();
    expect(mockGateway.botJobs.pause).toHaveBeenCalledWith('soon', true, { backendId: 'h', botId: null });
    expect(switchFor('Routine soon').props.value).toBe(false);
    expect(titles('routine-row')[0]).toBe('Routine soon');
    expect(texts()).toContain('Paused');
  });

  test('a refused switch goes back and says why', async () => {
    mockGateway.activityFeed.readRoutines.mockResolvedValue(routines([routine('soon')]));
    mockGateway.botJobs.pause.mockRejectedValue(new Error('This gateway does not pause jobs.'));
    await draw();
    await act(async () => switchFor('Routine soon').props.onValueChange(false));
    await flush();
    expect(switchFor('Routine soon').props.value).toBe(true);
    expect(texts()).toContain('This gateway does not pause jobs.');
    const sentence = root().find(
      (node) => String(node.type) === 'Text' && node.props.children === 'This gateway does not pause jobs.',
    );
    // Under the name: past the 44 face and the gap beside it.
    expect(StyleSheet.flatten(sentence.props.style)).toMatchObject({ paddingLeft: 58 });
  });

  test('none set up, not reported, and not readable', async () => {
    await draw();
    expect(texts()).toContain('Set up a routine');
    await press('Set up a routine');
    expect(mockPush).toHaveBeenCalledWith('/routines/edit');

    act(() => renderer!.unmount());
    mockGateway.activityFeed.readRoutines.mockRejectedValue(new Error('boom'));
    await draw();
    expect(texts()).toContain('Routines could not be read.');
    expect(texts()).toContain('All routines');

    act(() => renderer!.unmount());
    const { GatewayHttpError } = require('@/lib/gateway/errors');
    mockGateway.activityFeed.readRoutines.mockRejectedValue(Object.assign(Object.create(GatewayHttpError.prototype), { status: 404 }));
    await draw();
    expect(texts()).not.toContain('Up next');
  });

  test('All routines opens the list and the header stays Activity', async () => {
    mockGateway.activityFeed.readRoutines.mockResolvedValue(routines([routine('soon')]));
    await draw();
    expect(backHandlers).toHaveLength(0);

    await press(/^All routines/);
    expect(mockPush).toHaveBeenCalledWith('/routines');
    expect(header()).toBe('Activity');
    expect(root().findAllByType('RoutinesSection' as never)).toHaveLength(0);
    expect(titles('routine-row')).toEqual(['Routine soon']);
    expect(backHandlers).toHaveLength(0);
  });
});

describe('reselecting Activity scrolls to the top', () => {
  test('does not jump the page to zero just to open the list', async () => {
    mockGateway.activityFeed.readRoutines.mockResolvedValue(routines([routine('soon')]));
    await draw();
    const scroll = () => root().findByType(ScrollView);
    const scrollTo = jest.fn();
    scroll().instance.scrollTo = scrollTo;
    await act(async () => scroll().props.onScroll({ nativeEvent: { contentOffset: { y: 420 } } }));
    await press(/^All routines/);
    expect(mockPush).toHaveBeenCalledWith('/routines');
    expect(scrollTo).not.toHaveBeenCalled();
    expect(header()).toBe('Activity');
    await act(async () => mockTabs.onReselect?.());
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
  });
});

describe('the Gate’s class', () => {
  test('an unknown one is not printed', async () => {
    mockGateway.pendingApprovals = [
      { approvalId: 'a', cls: 'unknown', botId: 'writer', summary: 'One?', operation: 'shell' },
      { approvalId: 'b', cls: 'unknown', botId: 'writer', summary: 'Two?' },
    ];
    await draw();
    expect(texts()).toContain('shell');
    expect(texts().join('|')).not.toContain('unknown');
  });
});

describe('earlier', () => {
  const failed = (patch: Partial<ActivityRun> = {}) =>
    run({ status: 'failed', finishedAt: now - 12 * MIN, ...patch });

  test('a failed run says so, with what was reported', async () => {
    mockGateway.activityRunsForActiveGateway = [failed()];
    mockGateway.activityFeed.readActivity.mockResolvedValue(
      activity([session('s1', { metrics: { turns: 14, costUsd: 0.02 } })]),
    );
    await draw();
    expect(texts()).toContain('Today');
    expect(texts()).toContain('Failed');
    expect(texts()).toContain('2:48 PM');
    expect(texts()).toContain('Writer, 14 turns, $0.02');
    expect(labelled(/^Draft the reply\. Failed, Writer, after \d+ minutes, 2:48\sPM$/)).toBeDefined();
    expect(labelled(/^Thread s1\. Writer, 14 turns, \$0\.02, 1:00\sPM$/)).toBeDefined();
  });

  test('each day has its own heading', async () => {
    mockGateway.activityFeed.readActivity.mockResolvedValue(
      activity([session('a'), session('b', { lastActiveAt: iso(now - 24 * HOUR) }), session('c', { lastActiveAt: iso(now - 72 * HOUR) })]),
    );
    await draw();
    expect(texts().filter((text) => ['Today', 'Yesterday', 'Earlier'].includes(text))).toEqual(['Today', 'Yesterday', 'Earlier']);
    expect(texts()).toContain('Sun');
  });

  test('five rows, then twenty more, then a backend filter', async () => {
    const items = Array.from({ length: 30 }, (_, index) =>
      session(`s${index}`, { backendId: index % 2 ? 'h' : 'o', lastActiveAt: iso(at(13) - index * MIN) }),
    );
    mockGateway.activityFeed.readActivity.mockResolvedValue(
      activity(items, { backends: [...coverage, { id: 'o', label: 'OpenCode', status: 'complete' }] }),
    );
    await draw();
    expect(titles('earlier-row')).toHaveLength(5);
    // A routine’s name has two lines before it is cut.
    expect(root().findAll((node) => node.props.testID === 'earlier-row')[0]
      .findAll((node) => node.props.numberOfLines === 2).length).toBeGreaterThan(0);
    expect(root().findAllByType('Chip' as never)).toHaveLength(0);

    await press('Show more');
    expect(titles('earlier-row')).toHaveLength(25);

    const chip = root().findAllByType('Chip' as never).find((node) => node.props.label === 'OpenCode')!;
    await act(async () => chip.props.onPress());
    expect(titles('earlier-row')).toHaveLength(15);
  });

  test('Try again opens the run’s own Bot first', async () => {
    mockGateway.selectedBotId = 'coder';
    mockGateway.activityRunsForActiveGateway = [failed()];
    await draw();
    await press('Try again');
    expect(mockGateway.openBot).toHaveBeenCalledWith('writer');
    expect(mockGateway.sendChatInput).toHaveBeenCalledWith('/run Draft the reply');
  });

  test('a refused openBot starts nothing', async () => {
    mockGateway.selectedBotId = 'coder';
    mockGateway.openBot = jest.fn(async () => false);
    mockGateway.activityRunsForActiveGateway = [failed()];
    await draw();
    await press('Try again');
    expect(mockGateway.sendChatInput).not.toHaveBeenCalled();
    expect(texts()).toContain('Writer could not be opened, so nothing started.');
  });

  test('a run with no Bot is offered only while no Bot is open', async () => {
    mockGateway.selectedBotId = 'coder';
    mockGateway.activityRunsForActiveGateway = [failed({ botId: undefined })];
    mockGateway.sendChatInput.mockResolvedValue('queued');
    await draw();
    expect(labelled('Try again')).toBeUndefined();

    mockGateway.selectedBotId = undefined;
    await redraw();
    await press('Try again');
    expect(mockGateway.openBot).not.toHaveBeenCalled();
    expect(texts()).toContain("Not sent — you're offline. It will run when the connection returns.");
  });

  test('a Gate archive run is not pressable, and an app run is listed once', async () => {
    const archived: ActivityItem = {
      id: 'h:run:old',
      backendId: 'h',
      kind: 'run',
      startedAt: iso(at(12)),
      finishedAt: iso(at(12, 5)),
      status: 'completed',
      title: 'Archived run',
      metrics: {},
    };
    mockGateway.activityRunsForActiveGateway = [run()];
    mockGateway.activityFeed.readActivity.mockResolvedValue(activity([archived, { ...archived, id: 'h:run:r1', title: 'Twin' }]));
    await draw();
    expect(titles('earlier-row')).toEqual(['Draft the reply', 'Archived run']);
    expect(labelled(/^Archived run/)).toBeUndefined();
  });

  test('a late answer from a Gate that was left is dropped', async () => {
    let answer: (feed: ActivityFeed) => void = () => {};
    mockGateway.activityFeed.readActivity.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await draw();
    mockGateway.activeGateway = { id: 'gw-b', name: 'Beta' };
    mockGateway.activityFeed = {
      ...mockGateway.activityFeed,
      readActivity: jest.fn(async () => activity([session('b', { title: 'B thread' })])),
    };
    await redraw();
    await act(async () => answer(activity([session('a', { title: 'A thread' })])));
    await flush();
    expect(titles('earlier-row')).toEqual(['B thread']);
  });
});

const backends = [
  { id: 'opencode-local', label: 'Opencode-local', status: 'complete' as const },
  { id: 'claude-code', label: 'Claude-code', status: 'complete' as const },
];
const unnamed = (id: string, backendId: string) =>
  session(id, { backendId, botId: undefined, title: 'Session', lastActiveAt: iso(now - 20_000) });
const monograms = () =>
  root()
    .findAll((node) => node.props?.allowFontScaling === false && typeof node.type === 'string')
    .map(textOf);

describe('backends told apart', () => {
  test('each backend wears its monogram, on a card, a routine and a row', async () => {
    mockGateway.activityFeed.readActivity.mockResolvedValue(
      activity([unnamed('a', 'opencode-local'), unnamed('b', 'claude-code')], { backends }),
    );
    mockGateway.activityFeed.readRoutines.mockResolvedValue(
      routines([routine('soon', { backendId: 'claude-code', botId: undefined })], backends),
    );
    mockGateway.activityFeed.readTurns.mockResolvedValue([turn({ botId: null, backendId: 'opencode-local', sessionId: 'x' })]);
    await draw();
    // The card, the routine and the two rows.
    expect(monograms().sort()).toEqual(['CC', 'CC', 'OC', 'OC']);
    const name = root().find((node) => String(node.type) === 'Text' && node.props.children === 'Routine soon');
    expect(name.props.numberOfLines).toBe(2);
  });

  test('work no Bot claims is its tool’s own Bot’s, never a monogram', async () => {
    mockBots.push(
      { id: 'opencode', displayName: 'OpenCode', routable: true, backendId: 'opencode-local', runtime: 'opencode' } as never,
      { id: 'claude-code', displayName: 'Claude Code', routable: true, backendId: 'claude-code', runtime: 'claude-code' } as never,
      { id: 'claude-code:scout', displayName: 'scout', routable: true, backendId: 'claude-code', runtime: 'claude-code' } as never,
    );
    mockGateway.activityFeed.readActivity.mockResolvedValue(
      activity([unnamed('a', 'opencode-local'), unnamed('b', 'claude-code')], { backends }),
    );
    mockGateway.activityFeed.readTurns.mockResolvedValue([turn({ botId: null, backendId: 'opencode-local', sessionId: 'x' })]);
    await draw();
    expect(monograms()).toEqual([]);
    mockBots.splice(mockBots.length - 3, 3);
  });

  test('a Hermes routine with no Bot named wears the first Bot’s face, as Routines shows it', async () => {
    (mockGateway as { backends?: unknown }).backends = [{ id: 'hermes', adapterId: 'hermes', label: 'Hermes' }];
    mockGateway.activityFeed.readRoutines.mockResolvedValue(
      routines([routine('soon', { backendId: 'hermes', botId: undefined })]),
    );
    await draw();
    expect(monograms()).toEqual([]);
    delete (mockGateway as { backends?: unknown }).backends;
  });

  test('a Hermes chat with no Bot named wears the first Bot’s face, and still opens where it lives', async () => {
    (mockGateway as { backends?: unknown }).backends = [{ id: 'h', adapterId: 'hermes', label: 'Hermes' }];
    mockBots.push({ id: 'default', displayName: 'Atlas', routable: true });
    try {
      mockGateway.activityFeed.readActivity.mockResolvedValue(
        activity([session('a', { botId: undefined, title: 'Tea table', metrics: { turns: 38 } })]),
      );
      await draw();
      expect(monograms()).toEqual([]);
      expect(labelled(/^Tea table\. Atlas, 38 turns/)).toBeDefined();
    } finally {
      mockBots.pop();
      delete (mockGateway as { backends?: unknown }).backends;
    }
  });

  test('an untitled chat is called after who ran it, once', async () => {
    mockGateway.activityFeed.readActivity.mockResolvedValue(activity([unnamed('b', 'claude-code')], { backends }));
    await draw();
    expect(titles('earlier-row')).toEqual(['Claude Code chat']);
    expect(labelled(/^Claude Code chat\. 2:59\sPM$/)).toBeDefined();
    await step();
    expect(texts()).toContain('Last active 2:59 PM');
    expect(texts().filter((text) => text === 'Claude Code chat')).toHaveLength(2);
  });

  test('a live untitled chat, and one with no name at all', async () => {
    mockGateway.activityFeed.readActivity.mockResolvedValue(
      activity([session('s-t', { botId: 'coder', title: 'Session' }), unnamed('n', '')], { backends }),
    );
    mockGateway.activityFeed.readTurns.mockResolvedValue([turn()]);
    await draw();
    expect(labelled('Coder chat. Replying to you')).toBeDefined();
    expect(titles('earlier-row')).toEqual(['Untitled chat']);
  });
});

describe('what is known first', () => {
  const never = () => new Promise<never>(() => undefined);

  test('marks are drawn while the feed is still being read', async () => {
    mockGateway.activityRunsForActiveGateway = [run()];
    mockGateway.activityFeed.readActivity.mockImplementation(never);
    await draw();
    expect(labelled('Last 8 hours, 1 mark')).toBeDefined();
    expect(headline()).toBe('Reading the day…');
  });

  test('never All quiet before the turns and the feed have answered or failed', async () => {
    let answer: (turns: TurnMeta[]) => void = () => undefined;
    mockGateway.activityFeed.readTurns.mockImplementation(() => new Promise<TurnMeta[]>((resolve) => (answer = resolve)));
    mockGateway.activityFeed.readActivity.mockRejectedValue(new Error('boom'));
    await draw();
    expect(headline()).toBe('Reading the day…');
    await act(async () => answer([]));
    await flush();
    expect(headline()).toBe('All quiet');
  });
});

test('a switch that never reached the PC says so plainly', async () => {
  mockGateway.activityFeed.readRoutines.mockResolvedValue(routines([routine('soon')]));
  mockGateway.botJobs.pause.mockRejectedValue(new TypeError('Network request failed'));
  await draw();
  await act(async () => switchFor('Routine soon').props.onValueChange(false));
  await flush();
  expect(texts()).toContain('Your PC did not answer.');
  expect(texts().join(' ')).not.toContain('Network request failed');
});

test('a chat nothing was ever said in is not listed under Earlier', async () => {
  const opened = iso(now - 2 * HOUR);
  mockGateway.activityFeed.readActivity.mockResolvedValue(
    activity([session('empty', { title: 'Session', startedAt: opened, lastActiveAt: opened, metrics: {} })]),
  );
  await draw();
  for (const heading of ['Today', 'Earlier']) expect(texts()).not.toContain(heading);
});

test('dragging the page holds the stage light still, and keeps its own handlers', async () => {
  await draw();
  const scroll = () => root().findByType(ScrollView);
  await act(async () => scroll().props.onScrollBeginDrag());
  expect(getStageSignals().moving).toBe(true);
  await act(async () => scroll().props.onScroll({ nativeEvent: { contentOffset: { y: 40 } } }));
  await act(async () => scroll().props.onScrollEndDrag());
  await flush(120);
  expect(getStageSignals().moving).toBe(false);
});

describe('a half-read day', () => {
  const half = [{ id: 'h', label: 'Hermes', status: 'partial' as const }];
  const mine = [
    { id: 'writer', displayName: 'Writer', routable: true, backendId: 'h' },
    { id: 'coder', displayName: 'Coder', routable: true, backendId: 'other' },
  ];
  let kept: typeof mockBots;
  beforeEach(() => {
    kept = mockBots.splice(0, mockBots.length, ...mine);
  });
  afterEach(() => {
    mockBots.splice(0, mockBots.length, ...kept);
  });
  const said = (text: string) => texts().filter((line) => line === text).length;

  test('offers no set-up, and says the gap once in place of All quiet', async () => {
    mockGateway.activityFeed.readActivity.mockResolvedValue(activity([], { backends: half }));
    mockGateway.activityFeed.readRoutines.mockResolvedValue(routines([], half));
    await draw();
    expect(texts()).not.toContain('Set up a routine');
    expect(texts()).toContain('All routines');
    expect(said('Some Hermes routines could not be read.')).toBe(1);
    expect(said('Some Hermes work could not be read.')).toBe(1);
    expect(headline()).toBe('Part of the day is missing');
  });
});

describe('a page that gets shorter', () => {
  const scroll = () => root().findByType(ScrollView);
  const scrollTo = jest.fn();
  const sized = (height: number) => act(async () => scroll().props.onContentSizeChange(360, height));
  const scrolledTo = async (y: number) => {
    await act(async () => scroll().props.onScroll({ nativeEvent: { contentOffset: { y } } }));
  };
  beforeEach(async () => {
    scrollTo.mockClear();
    mockGateway.activityFeed.readRoutines.mockResolvedValue(routines([routine('soon')]));
    await draw();
    scroll().instance.scrollTo = scrollTo;
    await act(async () => scroll().props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
    await sized(2000);
    await scrolledTo(900);
  });

  test('moves to the new end with no scroll event', async () => {
    expect(scrollTo).not.toHaveBeenCalled();
    await sized(800);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 200, animated: false });
    await sized(600);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
  });

  test('goes to the top for another Gate', async () => {
    await press(/^All routines/);
    expect(mockPush).toHaveBeenCalledWith('/routines');
    scrollTo.mockClear();
    mockGateway.activeGateway = { id: 'gw-b', name: 'Beta' };
    await redraw();
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
    await scrolledTo(900);
    mockGateway.activeGateway = { id: 'gw-a', name: 'Alpha' };
    await redraw();
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
  });

  test('opening Routines does not save a place to restore', async () => {
    await press(/^All routines/);
    expect(mockPush).toHaveBeenCalledWith('/routines');
    expect(scrollTo).not.toHaveBeenCalled();
    await sized(1800);
    expect(scrollTo).not.toHaveBeenCalledWith({ y: 900, animated: false });
  });
});
