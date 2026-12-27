/**
 * Task 8: one result page and one routine page.
 * Fixtures are invented names, headlines and host errors only.
 */
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import RoutinePage from '@/app/routines/[id]';
import OwnRunPage from '@/app/routines/own/[runId]';
import RoutineRunPage from '@/app/routines/run/[runId]';
import type { CronRun, CronTurn } from '@/lib/gateway/cron';
import type { RoutineItem } from '@/lib/routines/routine-list';
import type { ResultRow } from '@/lib/routines/results';

let mockParams: Record<string, string> = {};
const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  navigate: jest.fn(),
  canGoBack: () => true,
};
let mockRoutinesValue: Record<string, unknown> = {};
let mockGateway: Record<string, unknown> = {};
let mockBackendRoutine: { phase: string; prompt?: string; runs: CronRun[] } = { phase: 'ready', prompt: 'Check the north bay.', runs: [] };
let mockTurns: CronTurn[] = [];
const mockTranscript = jest.fn((_runId: string, _scope: unknown, _active: boolean, _going: boolean) => ({
  turns: mockTurns,
  error: null,
}));

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useIsFocused: () => true,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (effect: () => void | (() => void)) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('react').useEffect(() => effect(), [effect]);
  },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('react-native-reanimated', () => ({
  useReducedMotion: () => false,
  useSharedValue: (value: unknown) => ({ value }),
  useAnimatedStyle: () => ({}),
  withTiming: () => undefined,
  Easing: { out: () => (t: number) => t, inOut: () => (t: number) => t, cubic: (t: number) => t },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/lib/avatar/figure-motion-context', () => ({ BotFigureAnimationProvider: 'BotFigureAnimationProvider' }));
jest.mock('@/lib/motion/scroll-fade', () => ({ SCROLL_FADE: {} }));
jest.mock('@/lib/motion/screen-edges', () => ({ screenEdgesFor: () => ({}) }));
jest.mock('@/constants/tokens', () => ({
  FontFamily: { serif: 'serif', serifItalic: 'serif-italic', sans: 'sans', sansSemiBold: 'sans-bold', mono: 'mono' },
  Palette: { statusDisconnected: '#FF6B6B', statusConnecting: '#ECD08F', border: '#333333' },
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
    accent: '#8B7CFF',
    accentDeep: '#5A4BD1',
  }),
}));
jest.mock('@/hooks/use-crest-fleet', () => ({
  useBotCrest: () => ({ tone: { from: '#E278B3', to: '#68234E' } }),
}));
jest.mock('@/hooks/use-backend-routine', () => ({
  useBackendRoutine: () => ({ detail: mockBackendRoutine, read: jest.fn(async () => undefined), watch: jest.fn() }),
}));
jest.mock('@/hooks/use-run-transcript', () => ({
  useRunTranscript: (runId: string, scope: unknown, active: boolean, going: boolean) => {
    mockTranscript(runId, scope, active, going);
    return { turns: mockTurns, error: null };
  },
}));
jest.mock('@/context/routines-provider', () => ({ useRoutines: () => mockRoutinesValue }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock('@/context/bot-roster-provider', () => ({ useBotRosterIfAny: () => null }));
jest.mock('@/context/pc-health-provider', () => ({
  usePcHealth: () => ({ now: null, settings: null, saving: false, error: undefined, setFinished: jest.fn() }),
}));
jest.mock('@/components/routines/finish-switch', () => ({
  FinishSwitch: ({ above }: { above?: unknown }) => above ?? null,
  RoutineFailure: 'RoutineFailure',
  isLastFailure: () => false,
}));
jest.mock('@/components/routines/bot-strand', () => ({ BotStrand: 'BotStrand' }));
jest.mock('@/components/routines/input-sheet', () => ({ InputSheet: 'InputSheet' }));
jest.mock('@/components/routines/run-bars', () => ({ RunBars: 'RunBars' }));
jest.mock('@/components/routines/step-chain', () => ({ StepChain: 'StepChain' }));
jest.mock('@/components/routines/day-line', () => ({ DayLine: 'DayLine' }));
jest.mock('@/components/avatar/live-gem', () => ({ LiveGem: 'LiveGem' }));
jest.mock('@/components/material/standing-gem', () => ({ StandingGem: 'StandingGem' }));
jest.mock('@/components/material/wash', () => ({ Wash: 'Wash' }));
jest.mock('@/components/material/ground', () => ({ litGround: () => ({}) }));
jest.mock('@/components/material/keys', () => ({ DockShade: 'DockShade', RoundKey: 'RoundKey', WideKey: 'WideKey' }));
jest.mock('@/components/nav/header-icon', () => ({
  HeaderIcon: 'HeaderIcon',
  BACK: { ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' },
}));
jest.mock('@/components/chat/markdown/markdown-text', () => ({ MarkdownText: 'MarkdownText' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/lib/storage/key-value', () => ({ keyValueStorage: {} }));
jest.mock('@/components/ui', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  return {
    AppHeader: (props: { status?: unknown }) => React.createElement('AppHeader', null, props.status),
    Button: 'Button',
    ConfirmSheet: 'ConfirmSheet',
    GlassSurface: 'GlassSurface',
    Icon: 'Icon',
    PressableScale: 'PressableScale',
    Screen: 'Screen',
    Skeleton: 'Skeleton',
    SwitchRow: 'SwitchRow',
    Text: 'Text',
  };
});

const TONE = { from: '#E278B3', to: '#68234E' };
const ROUTINE_KEY = 'backend:hermes:job-7';

function baseRoutines(extra: Record<string, unknown> = {}) {
  return {
    state: 'ready',
    error: undefined,
    routines: [],
    results: [],
    running: [],
    everyResult: [] as ResultRow[] | null | undefined,
    unreadable: 0,
    refresh: jest.fn(async () => undefined),
    askHeadlines: jest.fn(async (keys: string[]) => ({ changed: keys, failed: [] })),
    readRun: jest.fn(),
    setRunningPage: jest.fn(),
    runRoutine: jest.fn(),
    remove: jest.fn(),
    duplicate: jest.fn(),
    pause: jest.fn(),
    resume: jest.fn(),
    readOwn: jest.fn(),
    ...extra,
  };
}

function backendItem(overrides: Partial<RoutineItem> = {}): RoutineItem {
  return {
    key: ROUTINE_KEY,
    source: 'backend',
    id: 'job-7',
    name: 'Harbor inventory check',
    paused: false,
    can: { run: true, pause: true, edit: true, addSteps: true, remove: true },
    when: { kind: 'cron', cron: '* * * * *' },
    backendId: 'hermes',
    botId: 'display-bot',
    scopeBotId: 'home-b',
    asks: false,
    ...overrides,
  };
}

function gateItem(overrides: Partial<RoutineItem> = {}): RoutineItem {
  return {
    key: 'gate:r1',
    source: 'gate',
    id: 'r1',
    name: 'Lantern market pass',
    paused: false,
    can: { run: true, pause: true, edit: true, addSteps: true, remove: true },
    when: { kind: 'cron', cron: '* * * * *' },
    headline: true,
    ...overrides,
  };
}

const NOW = Date.now();
const HOUR = 3_600_000;

function resultRow(id: string, overrides: Partial<ResultRow> = {}): ResultRow {
  return {
    id,
    routine: ROUTINE_KEY,
    name: 'Harbor inventory check',
    backendId: 'hermes',
    botId: 'display-bot',
    scopeBotId: 'home-b',
    startedAt: NOW - HOUR,
    endedAt: NOW - HOUR + 60_000,
    end: 'finished',
    headline: 'Three crates moved to the north bay.',
    open: { page: 'own', id: `session-${id}` },
    ...overrides,
  };
}

function cronRun(id: string, startedAt: number, finishedAt: number): CronRun {
  return { id, jobId: 'job-7', startedAt, finishedAt, status: 'completed', turnCount: 2 };
}

function mount(node: React.ReactElement): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(node);
  });
  return tree;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function allText(tree: ReactTestRenderer): string {
  const walk = (node: unknown): string => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(walk).join('');
    if (node && typeof node === 'object' && 'children' in node) {
      return walk((node as { children?: unknown }).children);
    }
    return '';
  };
  return tree.root.findAllByType('Text' as never)
    .map((node) => walk(node.children))
    .join('\n');
}

function hasText(tree: ReactTestRenderer, text: string): boolean {
  return allText(tree).includes(text);
}

function textStyle(tree: ReactTestRenderer, text: string): Record<string, unknown> | undefined {
  const node = tree.root.findAllByType('Text' as never).find((one) => walkOne(one) === text);
  if (!node) return undefined;
  const style = node.props.style as unknown;
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map((part) => StyleSheet.flatten(part as never) as Record<string, unknown>));
  }
  return StyleSheet.flatten(style as never) as Record<string, unknown> | undefined;
}

function walkOne(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(walkOne).join('');
  if (node && typeof node === 'object' && 'children' in node) {
    return walkOne((node as { children?: unknown }).children);
  }
  return '';
}

beforeEach(() => {
  mockParams = {};
  mockRouter.push.mockClear();
  mockRouter.replace.mockClear();
  mockRouter.back.mockClear();
  mockRouter.navigate.mockClear();
  mockTranscript.mockClear();
  mockTurns = [];
  mockBackendRoutine = { phase: 'ready', prompt: 'Check the north bay.', runs: [] };
  mockGateway = {
    activeGateway: { id: 'pc-a', name: 'Alpha' },
    activeManifest: {
      endpoints: { results: '/v1/results' },
      backends: [{ id: 'hermes', label: 'Hermes' }],
    },
    backends: [{ id: 'hermes', label: 'Hermes' }],
    selectedBackendId: 'hermes',
    selectSession: jest.fn(async () => true),
    requestSurface: jest.fn(),
  };
  mockRoutinesValue = baseRoutines();
});

describe('Task 8 — one result', () => {
  test('own result uses the stored headline as title and leaves it out of the body', () => {
    const row = resultRow('own-1', {
      headline: 'Three crates moved to the north bay.',
      open: { page: 'own', id: 'session-9' },
    });
    mockParams = { runId: 'session-9', id: ROUTINE_KEY };
    mockRoutinesValue = baseRoutines({ routines: [backendItem()], everyResult: [row] });
    mockBackendRoutine = { phase: 'ready', prompt: 'Check.', runs: [cronRun('session-9', NOW - 2 * HOUR, NOW - 2 * HOUR + 60_000)] };
    mockTurns = [
      { id: 't1', role: 'user', text: 'Check the north bay.' },
      { id: 't2', role: 'assistant', text: 'Headline: Three crates moved to the north bay.\n\nMore detail about the loading door.' },
    ];
    const tree = mount(<OwnRunPage />);
    expect(hasText(tree, 'Three crates moved to the north bay.')).toBe(true);
    const bodies = tree.root.findAllByType('MarkdownText' as never).map((node) => String(node.props.text));
    expect(bodies.join('\n')).toContain('More detail about the loading door.');
    expect(bodies.join('\n')).not.toContain('Headline:');
    expect(bodies.join('\n')).not.toContain('Three crates moved to the north bay.');
    act(() => tree.unmount());
  });

  test('could-not adds its amber note, and nothing is quiet', () => {
    const row = resultRow('own-2', {
      headline: 'The gate was locked.',
      says: 'could-not',
      open: { page: 'own', id: 'session-2' },
    });
    mockParams = { runId: 'session-2', id: ROUTINE_KEY };
    mockRoutinesValue = baseRoutines({ routines: [backendItem()], everyResult: [row] });
    mockTurns = [
      { id: 't1', role: 'assistant', text: 'Could not do it: The gate was locked.\n\nNothing else was tried.' },
    ];
    const tree = mount(<OwnRunPage />);
    expect(hasText(tree, 'The gate was locked.')).toBe(true);
    expect(hasText(tree, 'It says it couldn’t do this.')).toBe(true);
    const bodies = tree.root.findAllByType('MarkdownText' as never).map((node) => String(node.props.text));
    expect(bodies.join('\n')).toContain('Nothing else was tried.');
    expect(bodies.join('\n')).not.toContain('Could not do it:');
    expect(textStyle(tree, 'It says it couldn’t do this.')?.color).toBe('#ECD08F');
    act(() => tree.unmount());

    mockParams = { runId: 'session-3', id: ROUTINE_KEY };
    mockRoutinesValue = baseRoutines({
      routines: [backendItem()],
      everyResult: [resultRow('own-3', {
        headline: 'Nothing to report',
        says: 'nothing',
        open: { page: 'own', id: 'session-3' },
      })],
    });
    mockTurns = [{ id: 't1', role: 'assistant', text: '[SILENT]' }];
    const quiet = mount(<OwnRunPage />);
    expect(hasText(quiet, 'Nothing to report')).toBe(true);
    expect(textStyle(quiet, 'Nothing to report')?.color).toBe('#9CA3AF');
    expect(hasText(quiet, 'It says it couldn’t do this.')).toBe(false);
    act(() => quiet.unmount());
  });

  test('a failed record-only run shows what Hermes said with raw, last worked and next try, and offers no Reply', async () => {
    const recordId = `${ROUTINE_KEY}:record:${NOW - HOUR}`;
    const failed = resultRow(recordId, {
      id: recordId,
      headline: undefined,
      startedAt: NOW - HOUR,
      endedAt: NOW - HOUR + 10_000,
      end: 'failed',
      why: {
        text: 'The delivery channel isn’t signed in, so it couldn’t start.',
        raw: 'RuntimeError: delivery platform \'chat\' has no gateway credentials (token=…)',
      },
      open: { page: 'own', id: recordId },
    });
    const earlierGood = resultRow('earlier-good', {
      routine: ROUTINE_KEY,
      startedAt: NOW - 2 * HOUR,
      endedAt: NOW - 2 * HOUR + 30_000,
      headline: 'The north bay was counted.',
      open: { page: 'own', id: 'session-earlier' },
    });
    mockParams = { runId: recordId, id: ROUTINE_KEY };
    mockRoutinesValue = baseRoutines({
      routines: [backendItem()],
      everyResult: [failed, earlierGood],
    });
    mockBackendRoutine = { phase: 'ready', prompt: 'Check.', runs: [] };
    mockTurns = [];
    const tree = mount(<OwnRunPage />);
    await flush();
    expect(hasText(tree, 'The delivery channel isn’t signed in, so it couldn’t start.')).toBe(true);
    expect(hasText(tree, 'What Hermes said')).toBe(true);
    expect(hasText(tree, failed.why!.raw!)).toBe(true);
    expect(hasText(tree, 'Last worked')).toBe(true);
    expect(hasText(tree, 'Next try')).toBe(true);
    expect(mockTranscript.mock.calls.every(([called]) => called !== recordId)).toBe(true);
    const wide = tree.root.findAllByType('WideKey' as never).map((node) => String(node.props.label));
    expect(wide).toEqual(['Run it again']);
    // The reason is the title, in amber, and is said once.
    expect(hasText(tree, 'It did not finish.')).toBe(false);
    expect(textStyle(tree, 'The delivery channel isn’t signed in, so it couldn’t start.')).toMatchObject({ fontFamily: 'serif', color: '#ECD08F' });
    const edit = tree.root.findAllByType('RoundKey' as never).find((node) => node.props.label === 'Edit');
    act(() => edit!.props.onPress());
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/routines/edit', params: { id: ROUTINE_KEY } });
    act(() => tree.unmount());
  });

  test('last worked and next try appear only when known, and the backend name labels the raw reason', async () => {
    const recordId = `${ROUTINE_KEY}:record:${NOW - HOUR}`;
    const failed = resultRow(recordId, {
      id: recordId,
      headline: undefined,
      startedAt: NOW - HOUR,
      end: 'failed',
      why: { text: 'It ran out of usage.', raw: 'Error: usage limit reached' },
      open: { page: 'own', id: recordId },
    });
    mockParams = { runId: recordId, id: ROUTINE_KEY };
    mockGateway = {
      ...mockGateway,
      activeManifest: {
        endpoints: { results: '/v1/results' },
        backends: [{ id: 'assistant', label: 'Atlas' }],
      },
    };
    mockRoutinesValue = baseRoutines({
      routines: [backendItem({ backendId: 'assistant', paused: true, when: { kind: 'tap' } })],
      everyResult: [{ ...failed, backendId: 'assistant' }],
    });
    const tree = mount(<OwnRunPage />);
    await flush();
    expect(hasText(tree, 'What Atlas said')).toBe(true);
    expect(hasText(tree, 'Error: usage limit reached')).toBe(true);
    expect(hasText(tree, 'Last worked')).toBe(false);
    expect(hasText(tree, 'Next try')).toBe(false);
    act(() => tree.unmount());
  });

  test('a real chat link uses the routine’s scope, not its display Bot', async () => {
    const row = resultRow('own-chat', { open: { page: 'own', id: 'session-chat' } });
    mockParams = { runId: 'session-chat', id: ROUTINE_KEY };
    mockRoutinesValue = baseRoutines({ routines: [backendItem()], everyResult: [row] });
    mockBackendRoutine = { phase: 'ready', prompt: 'Check.', runs: [cronRun('session-chat', NOW - HOUR, NOW - HOUR / 2)] };
    mockTurns = [{ id: 't1', role: 'assistant', text: 'Headline: Three crates moved.\n\nDone.' }];
    const tree = mount(<OwnRunPage />);
    const reply = tree.root.findAllByType('WideKey' as never).find((node) => /Reply/.test(String(node.props.label)));
    expect(reply).toBeDefined();
    await act(async () => {
      reply!.props.onPress();
      await Promise.resolve();
    });
    expect(mockGateway.selectSession).toHaveBeenCalledWith('session-chat', { backendId: 'hermes', botId: 'home-b' });
    act(() => tree.unmount());
  });

  test('a cold record-only link never tries to read a chat and opens after its routine has been deleted', () => {
    const recordId = `${ROUTINE_KEY}:record:${NOW - HOUR}`;
    mockParams = { runId: recordId, id: ROUTINE_KEY };
    mockRoutinesValue = baseRoutines({ routines: [backendItem()], state: 'loading' });
    const tree = mount(<OwnRunPage />);
    expect(mockTranscript.mock.calls.every(([called]) => called !== recordId)).toBe(true);
    expect(tree.root.findAllByType('WideKey' as never)).toHaveLength(0);

    const stored = resultRow(recordId, {
      headline: undefined,
      end: 'failed',
      why: { text: 'It stopped responding.' },
      open: { page: 'own', id: recordId },
    });
    mockRoutinesValue = baseRoutines({ everyResult: [stored] });
    act(() => tree.update(<OwnRunPage />));
    expect(hasText(tree, 'It stopped responding.')).toBe(true);
    expect(tree.root.findAllByType('WideKey' as never)).toHaveLength(0);
    act(() => tree.unmount());
  });

  test('run page uses the stored headline and real earlier headlines', async () => {
    const current = resultRow('gate:r1:run:run-7', {
      routine: 'gate:r1',
      name: 'Lantern market pass',
      backendId: 'gate',
      headline: 'Three crates moved to the north bay.',
      open: { page: 'run', id: 'run-7' },
    });
    const earlier = resultRow('gate:r1:run:run-6', {
      routine: 'gate:r1',
      name: 'Lantern market pass',
      backendId: 'gate',
      headline: 'All crates stayed dry overnight.',
      startedAt: NOW - 2 * HOUR,
      endedAt: NOW - 2 * HOUR + 60_000,
      open: { page: 'run', id: 'run-6' },
    });
    const run = {
      id: 'run-7',
      routineId: 'r1',
      name: 'Lantern market pass',
      status: 'done' as const,
      startedAt: new Date(current.startedAt).toISOString(),
      endedAt: new Date(current.endedAt!).toISOString(),
      at: 0,
      answer: 'Headline: Three crates moved to the north bay.\n\nMore detail about the loading door.',
      steps: [],
    };
    mockParams = { runId: 'run-7' };
    mockRoutinesValue = baseRoutines({
      routines: [gateItem()],
      everyResult: [current, earlier],
      readRun: jest.fn(async () => run),
    });
    const tree = mount(<RoutineRunPage />);
    await flush();
    expect(hasText(tree, 'Three crates moved to the north bay.')).toBe(true);
    const bodies = tree.root.findAllByType('MarkdownText' as never).map((node) => String(node.props.text));
    expect(bodies.join('\n')).toContain('More detail about the loading door.');
    expect(bodies.join('\n')).not.toContain('Headline:');
    expect(hasText(tree, 'All crates stayed dry overnight.')).toBe(true);
    expect(hasText(tree, 'Finished in')).toBe(false);
    act(() => tree.unmount());
  });

  test('a failed run page shows what the backend said with raw, last worked and next try when known', async () => {
    const current = resultRow('gate:r1:run:run-8', {
      routine: 'gate:r1',
      name: 'Lantern market pass',
      backendId: 'gate',
      headline: undefined,
      startedAt: NOW - HOUR,
      endedAt: NOW - HOUR + 20_000,
      end: 'failed',
      why: { text: 'Its plan ran out of usage.', raw: 'Error: usage limit reached for model x' },
      open: { page: 'run', id: 'run-8' },
    });
    const earlier = resultRow('gate:r1:run:run-5', {
      routine: 'gate:r1',
      name: 'Lantern market pass',
      backendId: 'gate',
      startedAt: NOW - 3 * HOUR,
      endedAt: NOW - 3 * HOUR + 40_000,
      headline: 'The market pass finished cleanly.',
      open: { page: 'run', id: 'run-5' },
    });
    const run = {
      id: 'run-8',
      routineId: 'r1',
      name: 'Lantern market pass',
      status: 'failed' as const,
      startedAt: new Date(current.startedAt).toISOString(),
      endedAt: new Date(current.endedAt!).toISOString(),
      at: 0,
      error: 'Error: usage limit reached for model x',
      steps: [],
    };
    mockParams = { runId: 'run-8' };
    mockRoutinesValue = baseRoutines({
      routines: [gateItem()],
      everyResult: [current, earlier],
      readRun: jest.fn(async () => run),
    });
    const tree = mount(<RoutineRunPage />);
    await flush();
    expect(hasText(tree, 'Its plan ran out of usage.')).toBe(true);
    expect(hasText(tree, 'What Hermes said')).toBe(true);
    expect(hasText(tree, 'Error: usage limit reached for model x')).toBe(true);
    expect(hasText(tree, 'Last worked')).toBe(true);
    expect(hasText(tree, 'Next try')).toBe(true);
    act(() => tree.unmount());
  });
});

describe('Task 8 — one routine', () => {
  test('the routine’s results are on the line in the Bot’s colour', () => {
    const item = gateItem({ steps: [{ id: 's1', prompt: 'Check.', botId: 'shield' }] });
    const row = resultRow('gate:r1:run:run-1', {
      routine: 'gate:r1',
      name: 'Lantern market pass',
      backendId: 'gate',
      headline: 'Three crates moved.',
      open: { page: 'run', id: 'run-1' },
    });
    const other = resultRow('other-1', { routine: 'backend:hermes:other', headline: 'Someone else’s result.' });
    mockParams = { id: 'gate:r1' };
    mockRoutinesValue = baseRoutines({ routines: [item], everyResult: [row, other] });
    const tree = mount(<RoutinePage />);
    const lines = tree.root.findAllByType('DayLine' as never);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.props.tone).toEqual(TONE);
    expect(lines[0]!.props.active).toBe(true);
    expect(lines[0]!.props.rows.map((one: { headline?: string }) => one.headline)).toEqual(['Three crates moved.']);
    expect(hasText(tree, 'Someone else’s result.')).toBe(false);
    act(() => tree.unmount());
  });

  test('Start with a headline shows for a Gate workflow, saves, and goes back when refused', async () => {
    const item = gateItem({ headline: true });
    const askHeadlines = jest.fn()
      .mockResolvedValueOnce({ changed: ['gate:r1'], failed: [] })
      .mockResolvedValueOnce({ changed: [], failed: [{ routine: 'gate:r1', message: 'That routine could not be changed.' }] });
    mockParams = { id: 'gate:r1' };
    mockRoutinesValue = baseRoutines({ routines: [item], everyResult: [], askHeadlines });
    const tree = mount(<RoutinePage />);
    let row = tree.root.findAllByType('SwitchRow' as never).find((node) => node.props.title === 'Start with a headline');
    expect(row).toBeDefined();
    expect(row!.props.value).toBe(true);

    await act(async () => {
      row!.props.onValueChange(false);
      await Promise.resolve();
    });
    await flush();
    expect(askHeadlines).toHaveBeenCalledWith(['gate:r1'], false);
    row = tree.root.findAllByType('SwitchRow' as never).find((node) => node.props.title === 'Start with a headline');
    expect(row!.props.value).toBe(false);

    await act(async () => {
      row!.props.onValueChange(true);
      await Promise.resolve();
    });
    await flush();
    expect(askHeadlines).toHaveBeenLastCalledWith(['gate:r1'], true);
    row = tree.root.findAllByType('SwitchRow' as never).find((node) => node.props.title === 'Start with a headline');
    expect(row!.props.value).toBe(false);
    expect(hasText(tree, 'That routine could not be changed.')).toBe(true);
    act(() => tree.unmount());
  });

  test('Hermes asks only when the backend declares a boolean, and an old Gate keeps its old results', () => {
    mockParams = { id: ROUTINE_KEY };
    mockRoutinesValue = baseRoutines({ routines: [backendItem({ asks: undefined })], everyResult: [] });
    const hidden = mount(<RoutinePage />);
    expect(hidden.root.findAllByType('SwitchRow' as never).some((node) => node.props.title === 'Start with a headline')).toBe(false);
    act(() => hidden.unmount());

    mockRoutinesValue = baseRoutines({ routines: [backendItem({ asks: false })], everyResult: [] });
    const shown = mount(<RoutinePage />);
    const row = shown.root.findAllByType('SwitchRow' as never).find((node) => node.props.title === 'Start with a headline');
    expect(row).toBeDefined();
    expect(row!.props.value).toBe(false);
    act(() => shown.unmount());

    mockGateway = { ...mockGateway, activeManifest: { backends: [{ id: 'hermes', label: 'Hermes' }] } };
    mockParams = { id: 'gate:r1' };
    mockRoutinesValue = baseRoutines({
      routines: [gateItem()],
      everyResult: undefined,
      results: [{
        id: 'legacy-1',
        routineId: 'r1',
        name: 'Lantern market pass',
        status: 'done',
        answer: 'An older answer.',
        startedAt: new Date(NOW - HOUR).toISOString(),
        at: 0,
        steps: [],
      }],
    });
    const legacy = mount(<RoutinePage />);
    expect(legacy.root.findAllByType('DayLine' as never)).toHaveLength(0);
    expect(legacy.root.findAllByType('SwitchRow' as never).some((node) => node.props.title === 'Start with a headline')).toBe(false);
    expect(hasText(legacy, 'An older answer.')).toBe(true);
    act(() => legacy.unmount());
  });
});
