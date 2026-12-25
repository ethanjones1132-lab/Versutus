/** Activity's row opens the conversation it names, and Chat ends on it. */
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import ActivityScreen from '@/app/(tabs)/activity';
import { pendingSurface } from '@/lib/gateway/surface-request';
import type { ChatSurface } from '@/lib/gateway/bots';

const mockGateway = {
  status: 'connected',
  requestRunFocus: jest.fn(),
  refreshPendingApprovals: jest.fn(),
  selectSession: jest.fn(),
  requestSurface: jest.fn(),
  loadRunEvents: jest.fn(),
  requestedRunFocus: null as { runId: string } | null,
  clearRequestedRunFocus: jest.fn(),
};
const mockPush = jest.fn();

jest.mock('react-native-reanimated', () => {
  const curve = () => (value: number) => value;
  return { Easing: new Proxy({}, { get: () => curve }) };
});
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock('@/hooks/use-activity-day', () => ({
  useActivityDay: () => ({ refresh: jest.fn(), refreshRoutines: jest.fn() }),
}));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useIsFocused: () => true,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({}) }));
jest.mock('@/lib/motion/ambient-parallax', () => ({
  useAmbientParallaxScroll: () => ({ parallaxY: undefined, onScroll: jest.fn() }),
}));
jest.mock('@/components/activity/activity-page', () => ({ ActivityPage: 'ActivityPage' }));
jest.mock('@/components/activity/agentic-run-sheet', () => ({ AgenticRunSheet: 'AgenticRunSheet' }));
jest.mock('@/components/activity/routines-section', () => ({ RoutinesSection: 'RoutinesSection' }));
jest.mock('@/components/nav/drawer-menu-button', () => ({ DrawerMenuButton: () => null }));
jest.mock('@/components/nav/tab-bar', () => ({ TabBar: () => null }));
jest.mock('@/components/ui', () => ({
  AppHeader: () => null,
  ErrorCard: () => null,
  Icon: () => null,
  PressableScale: 'PressableScale',
  Screen: 'Screen',
}));
jest.mock('@/lib/avatar/figure-motion-context', () => ({
  BotFigureAnimationProvider: ({ children }: { children: unknown }) => children,
}));

type Row = { sessionId: string; backendId: string; botId?: string };

async function tap(row: Row): Promise<ChatSurface | null> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(createElement(ActivityScreen));
  });
  await act(async () => {
    (renderer.root.findByType('ActivityPage' as never).props as { onOpenSession: (row: Row) => void })
      .onOpenSession(row);
  });
  await act(async () => renderer.unmount());
  // What Chat applies: the latest surface asked for.
  return mockGateway.requestSurface.mock.calls.reduce(
    (pending: ChatSurface | null, [next]: [ChatSurface]) => pendingSurface(pending, next),
    null,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGateway.selectSession.mockResolvedValue(true);
});

test('a row with a Bot ends on that Bot’s conversation', async () => {
  expect(await tap({ sessionId: 's', backendId: 'b', botId: 'writer' })).toEqual({
    kind: 'bot',
    botId: 'writer',
  });
  expect(mockPush).toHaveBeenCalledWith('/chat');
});

test('a row with no Bot ends on Direct chat', async () => {
  expect(await tap({ sessionId: 's', backendId: 'b' })).toEqual({ kind: 'configurable' });
  expect(mockGateway.selectSession).toHaveBeenCalledWith('s', { backendId: 'b', botId: undefined });
});

test('a conversation that would not open ends on the opening', async () => {
  mockGateway.selectSession.mockResolvedValue(false);
  expect(await tap({ sessionId: 's', backendId: 'b', botId: 'writer' })).toEqual({ kind: 'opening' });
});

describe('a run', () => {
  const shown = (renderer: ReactTestRenderer) =>
    (renderer.root.findByType('AgenticRunSheet' as never).props as { runId: string | null }).runId;

  test('opens what the agent did, not a routine’s result page', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(createElement(ActivityScreen)); });
    expect(shown(renderer)).toBeNull();
    await act(async () => {
      (renderer.root.findByType('ActivityPage' as never).props as { onOpenRun: (id: string) => void }).onOpenRun('run-7');
    });
    expect(shown(renderer)).toBe('run-7');
    expect(mockPush).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  test('a notice about one opens it once', async () => {
    jest.useFakeTimers();
    mockGateway.requestedRunFocus = { runId: 'run-9' };
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(createElement(ActivityScreen)); });
    await act(async () => { jest.runOnlyPendingTimers(); });
    expect(shown(renderer)).toBe('run-9');
    expect(mockGateway.clearRequestedRunFocus).toHaveBeenCalledTimes(1);
    mockGateway.requestedRunFocus = null;
    await act(async () => renderer.unmount());
    jest.useRealTimers();
  });
});
