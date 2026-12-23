import { activitySummary, canTryAgain, elapsedClock } from '@/lib/activity/summary';
import type { ActivityRun } from '@/lib/gateway/runs';

const run = (patch: Partial<ActivityRun> = {}): ActivityRun => ({
  id: 'r1',
  prompt: 'Tidy the notes',
  status: 'failed',
  startedAt: 1,
  events: [],
  ...patch,
});

test('the summary says what waits and what works', () => {
  expect(activitySummary(2, 1)).toBe('2 waiting on you, 1 working');
  expect(activitySummary(2, 0)).toBe('2 waiting on you');
  expect(activitySummary(0, 1)).toBe('1 working');
  expect(activitySummary(0, 0)).toBe('All quiet');
});

test('only a failed run with a prompt can be tried again', () => {
  expect(canTryAgain(run())).toBe(true);
  expect(canTryAgain(run({ status: 'complete' }))).toBe(false);
  expect(canTryAgain(run({ prompt: '  ' }))).toBe(false);
});

test('the elapsed clock', () => {
  expect(elapsedClock(245_000)).toBe('4:05');
  expect(elapsedClock(3_845_000)).toBe('1:04:05');
  expect(elapsedClock(-5_000)).toBe('0:00');
});
