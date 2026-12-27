/**
 * Task 7: the Routines results section and the every-result page.
 * Page tests live here, never under src/app. Invented fixture content only.
 */
import { useEffect as mockUseEffect, type ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import ResultsPage from '@/app/routines/results';
import RoutinesHome from '@/app/routines/index';
import type { AutomationRun } from '@/lib/routines/automation-types';
import type { ResultRow } from '@/lib/routines/results';

let mockFocused = true;
let mockReducedMotion = false;
const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  canGoBack: () => true,
};
const mockMoreResults = jest.fn(async () => true);
const mockRefresh = jest.fn(async () => undefined);
let mockRoutinesValue: Record<string, unknown> = {};

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useIsFocused: () => mockFocused,
  useLocalSearchParams: () => ({}),
  useFocusEffect: (effect: () => void | (() => void)) => mockUseEffect(() => effect(), [effect]),
}));

jest.mock('react-native-reanimated', () => ({
  useReducedMotion: () => mockReducedMotion,
  useSharedValue: (value: unknown) => ({ value }),
  useDerivedValue: (fn: () => unknown) => ({ get: fn }),
  useFrameCallback: () => ({ setActive: () => undefined }),
  Easing: {
    out: () => (t: number) => t,
    inOut: () => (t: number) => t,
    cubic: (t: number) => t,
    bezier: () => (t: number) => t,
    elastic: () => (t: number) => t,
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/lib/motion/hooks', () => ({
  usePressScale: () => ({ animatedStyle: {}, onPressIn: () => undefined, onPressOut: () => undefined }),
}));

jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({
    background: '#0A0A0B',
    backgroundElevated: '#18181C',
    textPrimary: '#F5F7FA',
    textSecondary: '#9CA3AF',
    textTertiary: '#8A8F98',
    textInverse: '#0A0A0B',
    border: 'rgba(245, 247, 250, 0.08)',
  }),
}));

jest.mock('@/context/routines-provider', () => ({
  useRoutines: () => mockRoutinesValue,
}));
jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => ({ activeGateway: { id: 'pc-a', name: 'Alpha' } }),
}));
jest.mock('@/context/bot-roster-provider', () => ({ useBotRosterIfAny: () => null }));
jest.mock('@/context/pc-health-provider', () => ({ usePcHealth: () => ({ now: null }) }));
jest.mock('@/lib/avatar/figure-motion-context', () => ({ BotFigureAnimationProvider: 'BotFigureAnimationProvider' }));
jest.mock('@/components/ui', () => ({
  AppHeader: 'AppHeader',
  Icon: 'Icon',
  PressableScale: 'PressableScale',
  Screen: 'Screen',
  Text: 'Text',
}));
jest.mock('@/components/material/wash', () => ({ Wash: 'Wash' }));
jest.mock('@/components/routines/ask-headlines', () => ({ AskHeadlinesCard: 'AskHeadlinesCard' }));
jest.mock('@/components/material/liquid', () => ({ LiquidLine: 'LiquidLine' }));
jest.mock('@/components/nav/drawer-menu-button', () => ({ DrawerMenuButton: 'DrawerMenuButton' }));
jest.mock('@/components/nav/header-icon', () => ({ HeaderIcon: 'HeaderIcon', BACK: { ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' } }));
jest.mock('@/components/routines/day-hero', () => ({ DayHero: 'DayHero' }));
jest.mock('@/components/routines/input-sheet', () => ({ InputSheet: 'InputSheet' }));
jest.mock('@/components/routines/result-row', () => ({ ResultRow: 'ResultRow' }));
jest.mock('@/components/routines/routine-card', () => ({ RoutineCard: 'RoutineCard' }));
jest.mock('@/components/routines/running-card', () => ({ RunningCard: 'RunningCard' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/material/live', () => ({ liveLiquid: () => null }));

function todayAt(hour: number, minute = 0): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute).getTime();
}

function yesterdayAt(hour: number, minute = 0): number {
  return todayAt(hour, minute) - 86_400_000;
}

function resultRow(id: string, at: number, overrides: Partial<ResultRow> = {}): ResultRow {
  return {
    id,
    routine: 'backend:hermes:job',
    name: 'Harbor inventory check',
    backendId: 'hermes',
    botId: 'shield',
    startedAt: at,
    endedAt: at + 60_000,
    end: 'finished',
    headline: `Headline ${id}.`,
    open: { page: 'own', id: `session-${id}` },
    ...overrides,
  };
}

function legacyRun(id: string, at: number): AutomationRun {
  return {
    id,
    routineId: 'gate:abc',
    name: 'Lantern market pass',
    status: 'done',
    answer: 'Three crates moved to the north bay.',
    startedAt: new Date(at).toISOString(),
    at: 0,
    steps: [],
  };
}

function board(extra: Record<string, unknown> = {}) {
  mockRoutinesValue = {
    state: 'ready',
    routines: [],
    running: [],
    results: [],
    everyResult: [],
    resultsRead: 'ready',
    unreadable: 0,
    moreResults: mockMoreResults,
    refresh: mockRefresh,
    ...extra,
  };
}

const mounted: ReactTestRenderer[] = [];

function mount(node: ReactElement): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(node);
  });
  mounted.push(tree);
  return tree;
}

function measure(tree: ReactTestRenderer) {
  tree.root
    .findAll((node) => typeof node.props.onLayout === 'function')
    .forEach((node) => act(() => node.props.onLayout({
      nativeEvent: { layout: { x: 0, y: 0, width: 353, height: 300 } },
    })));
}

function resultButtons(tree: ReactTestRenderer) {
  return tree.root.findAll((node) => node.props.testID === 'result-line');
}

function dayLines(tree: ReactTestRenderer) {
  return tree.root.findAllByType('LiquidLine' as never);
}

afterEach(() => {
  while (mounted.length > 0) {
    const tree = mounted.pop()!;
    act(() => tree.unmount());
  }
});

beforeEach(() => {
  mockFocused = true;
  mockReducedMotion = false;
  mockRouter.push.mockClear();
  mockRouter.back.mockClear();
  mockMoreResults.mockClear();
  mockRefresh.mockClear();
  board();
});

describe('Task 7 — results pages', () => {
  test('Routines shows today’s rows, at most 5, else the newest day', () => {
    const rows = [
      resultRow('t1', todayAt(16, 15)),
      resultRow('t2', todayAt(12, 15)),
      resultRow('t3', todayAt(8, 15)),
      resultRow('t4', todayAt(3, 30)),
      resultRow('t5', todayAt(2, 0)),
      resultRow('t6', todayAt(1, 0)),
      resultRow('y1', yesterdayAt(16, 15)),
    ];
    board({ everyResult: rows });
    const tree = mount(<RoutinesHome />);
    expect(resultButtons(tree)).toHaveLength(5);
    expect(String(resultButtons(tree)[0]!.props.accessibilityLabel)).toContain('Headline t1.');
    expect(String(resultButtons(tree)[4]!.props.accessibilityLabel)).toContain('Headline t5.');
    expect(String(resultButtons(tree)[0]!.props.accessibilityLabel)).not.toContain('Headline t6.');

    expect(tree.root.findAllByType('Text' as never).some((node) => / today\. All worked\.$/.test(String(node.props.children)))).toBe(true);

    board({ everyResult: [resultRow('y2', yesterdayAt(9, 0))] });
    const older = mount(<RoutinesHome />);
    expect(resultButtons(older)).toHaveLength(1);
    expect(older.root.findAllByType('Text' as never).some((node) => String(node.props.children).startsWith('Yesterday: 1 result.'))).toBe(true);
  });

  test('See all on Routines opens the results page', () => {
    board({ everyResult: [0, 1, 2, 3, 4, 5].map((i) => resultRow(`t${i}`, todayAt(16 - i, 15))) });
    const tree = mount(<RoutinesHome />);
    const seeAll = tree.root.findAll((node) => node.props.accessibilityLabel === 'See all');
    expect(seeAll).toHaveLength(1);
    act(() => seeAll[0]!.props.onPress());
    expect(mockRouter.push).toHaveBeenCalledWith('/routines/results');
  });

  test('the headline card is reachable before any routine has run', () => {
    const home = mount(<RoutinesHome />);
    const seeAll = home.root.find((node) => node.props.accessibilityLabel === 'See all');
    act(() => seeAll.props.onPress());
    expect(mockRouter.push).toHaveBeenCalledWith('/routines/results');

    const page = mount(<ResultsPage />);
    expect(page.root.findAllByType('AskHeadlinesCard' as never)).toHaveLength(1);
  });

  test('an old Gate draws the present ResultRow list', () => {
    board({ everyResult: null, results: [legacyRun('old-1', todayAt(15, 0)), legacyRun('old-2', todayAt(11, 0))] });
    const tree = mount(<RoutinesHome />);
    const legacy = tree.root.findAllByType('ResultRow' as never);
    expect(legacy.map((node) => node.props.runId)).toEqual(['old-1', 'old-2']);
    expect(resultButtons(tree)).toHaveLength(0);
    expect(dayLines(tree)).toHaveLength(0);
  });

  test('the results page groups by day and moves only the first focused day', () => {
    board({
      everyResult: [
        resultRow('t1', todayAt(16, 15)),
        resultRow('y1', yesterdayAt(9, 0), { open: { page: 'run', id: 'gate-run-4' } }),
      ],
    });
    const tree = mount(<ResultsPage />);
    measure(tree);
    expect(resultButtons(tree)).toHaveLength(2);
    const lines = dayLines(tree);
    expect(lines).toHaveLength(2);
    expect(lines[0]!.props.active).toBe(true);
    expect(lines[1]!.props.active).toBe(false);

    act(() => resultButtons(tree)[0]!.props.onPress());
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/routines/own/[runId]',
      params: { runId: 'session-t1', id: 'backend:hermes:job' },
    });
    act(() => resultButtons(tree)[1]!.props.onPress());
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/routines/run/[runId]',
      params: { runId: 'gate-run-4' },
    });

    mockFocused = false;
    act(() => tree.update(<ResultsPage />));
    expect(dayLines(tree).every((line) => line.props.active === false)).toBe(true);
  });

  test('the results page loads more near its end', () => {
    board({ everyResult: [resultRow('t1', todayAt(16, 15))] });
    const tree = mount(<ResultsPage />);
    const scroll = tree.root.findAll((node) => typeof node.props.onScroll === 'function')[0]!;
    act(() => scroll.props.onScroll({
      nativeEvent: {
        contentOffset: { y: 10 },
        layoutMeasurement: { height: 700 },
        contentSize: { height: 2000 },
      },
    }));
    expect(mockMoreResults).not.toHaveBeenCalled();
    act(() => scroll.props.onScroll({
      nativeEvent: {
        contentOffset: { y: 1100 },
        layoutMeasurement: { height: 700 },
        contentSize: { height: 2000 },
      },
    }));
    expect(mockMoreResults).toHaveBeenCalledTimes(1);
  });

  test('it says "No results yet" only once the PC has said so', () => {
    const words = (tree: ReactTestRenderer) => tree.root.findAllByType('Text' as never)
      .map((node) => [node.props.children].flat().join('')).join('|');
    board({ resultsRead: 'loading' });
    expect(words(mount(<ResultsPage />))).toBe('Loading results');
    board({ resultsRead: 'failed' });
    expect(words(mount(<ResultsPage />))).toBe('The results on this PC could not be read.');
    board({ resultsRead: 'loading', state: 'offline', error: 'Not connected to Alpha.' });
    expect(words(mount(<ResultsPage />))).toBe('Not connected to Alpha.');
    board({ unreadable: 1 });
    expect(words(mount(<ResultsPage />))).toBe('1 result on this PC could not be read.');
    board();
    expect(words(mount(<ResultsPage />))).toBe('No results yet.');
  });

  test('an empty new Gate has no rows and an old Gate results page keeps the present list', () => {
    board({ everyResult: [] });
    const empty = mount(<ResultsPage />);
    expect(resultButtons(empty)).toHaveLength(0);
    expect(empty.root.findAllByType('ResultRow' as never)).toHaveLength(0);

    board({ everyResult: null, results: [legacyRun('old-1', todayAt(15, 0))] });
    const legacy = mount(<ResultsPage />);
    expect(legacy.root.findAllByType('ResultRow' as never).map((node) => node.props.runId)).toEqual(['old-1']);
  });
});
