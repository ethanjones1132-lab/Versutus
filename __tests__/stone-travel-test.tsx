// The stone going up into the header ends when it gets there, however late the
// phone was in starting it.
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { StoneTravel } from '@/components/opening/stone-travel';

type Done = (finished?: boolean) => void;
const mockTimings: (Done | undefined)[] = [];
let mockReduced = false;

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Animated.View' },
  Easing: { inOut: () => 0, cubic: 0 },
  runOnJS: (fn: unknown) => fn,
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => mockReduced,
  useSharedValue: (value: number) => ({ get: () => value, set: () => undefined }),
  withTiming: (_to: number, _config: unknown, done?: Done) => {
    mockTimings.push(done);
    return 0;
  },
}));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));

let renderer: ReactTestRenderer;
const onArrived = jest.fn();

function start() {
  act(() => {
    renderer = create(createElement(StoneTravel, { botId: 'writer', from: { centreY: 200, size: 120 }, onArrived }));
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockTimings.length = 0;
  mockReduced = false;
  onArrived.mockReset();
});

afterEach(() => {
  act(() => renderer.unmount());
  jest.useRealTimers();
});

test('a trip the phone was slow to start is not cut short', () => {
  start();
  act(() => jest.advanceTimersByTime(700));
  expect(onArrived).not.toHaveBeenCalled();
  act(() => mockTimings[0]?.(true));
  expect(onArrived).toHaveBeenCalledTimes(1);
});

test('a trip that never says it ended still gives the header its crest', () => {
  start();
  act(() => mockTimings[0]?.(false));
  expect(onArrived).not.toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(1500));
  expect(onArrived).toHaveBeenCalledTimes(1);
});

test('with reduced motion there is no trip', () => {
  mockReduced = true;
  start();
  act(() => jest.advanceTimersByTime(0));
  expect(onArrived).toHaveBeenCalledTimes(1);
  expect(mockTimings).toHaveLength(0);
});
