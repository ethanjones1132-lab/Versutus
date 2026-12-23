/** The light holds still while a list moves, and is never left that way. */
import { createElement, Profiler, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppState } from 'react-native';

import { getStageSignals, resetStageSignals } from '@/lib/stage/signals';
import { useStageHold } from '@/lib/stage/use-stage-hold';

let hold: ReturnType<typeof useStageHold>;
let renderer: ReactTestRenderer;
let appState: (state: string) => void;
const commits = jest.fn();

function Probe({ focused }: { focused: boolean }) {
  const handlers = useStageHold(focused);
  useEffect(() => {
    hold = handlers;
  });
  return null;
}
const moving = () => getStageSignals().moving;
const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
const drag = () => act(() => hold.onScrollBeginDrag());

beforeEach(() => {
  jest.useFakeTimers();
  resetStageSignals();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appState = listener as (state: string) => void;
    return { remove: jest.fn() };
  });
  act(() => {
    renderer = create(createElement(Profiler, { id: 'probe', onRender: commits }, createElement(Probe, { focused: true })));
  });
  commits.mockClear();
});
afterEach(() => {
  act(() => renderer.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('a drag with no momentum lets go 120 ms after it ends', () => {
  drag();
  expect(moving()).toBe(true);
  act(() => hold.onScrollEndDrag());
  wait(119);
  expect(moving()).toBe(true);
  wait(1);
  expect(moving()).toBe(false);
  expect(commits).not.toHaveBeenCalled();
});

test('momentum keeps the hold, and a new drag cancels the release', () => {
  drag();
  act(() => hold.onScrollEndDrag());
  act(() => hold.onMomentumScrollBegin());
  wait(1000);
  expect(moving()).toBe(true);
  act(() => hold.onMomentumScrollEnd());
  wait(60);
  drag();
  wait(500);
  expect(moving()).toBe(true);
});

test('it lets go 4 s after the last scroll event at the latest', () => {
  drag();
  wait(3000);
  act(() => hold.onScroll());
  wait(3999);
  expect(moving()).toBe(true);
  wait(1);
  expect(moving()).toBe(false);
});

test('it lets go when the screen loses focus, unmounts, or the app leaves', () => {
  drag();
  act(() => renderer.update(createElement(Profiler, { id: 'probe', onRender: commits }, createElement(Probe, { focused: false }))));
  expect(moving()).toBe(false);
  act(() => renderer.update(createElement(Profiler, { id: 'probe', onRender: commits }, createElement(Probe, { focused: true }))));
  drag();
  act(() => appState('background'));
  expect(moving()).toBe(false);
  drag();
  act(() => renderer.unmount());
  expect(moving()).toBe(false);
});
