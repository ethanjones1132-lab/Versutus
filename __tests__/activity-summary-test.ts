import { activitySaid, canTryAgain, elapsedClock, longWait } from '@/lib/activity/summary';
import type { ActivityRun } from '@/lib/gateway/runs';

const run = (patch: Partial<ActivityRun> = {}): ActivityRun => ({
  id: 'r1',
  prompt: 'Tidy the notes',
  status: 'failed',
  startedAt: 1,
  events: [],
  ...patch,
});

test('the large line says what waits, then what works, then who wakes next', () => {
  expect(activitySaid({ waiting: 2, working: 1, wakes: 'x' })).toEqual({ before: '2 ', mark: 'waiting on you', under: '1 working' });
  expect(activitySaid({ waiting: 0, working: 1, wakes: 'x' })).toEqual({ before: '1 ', mark: 'working' });
  expect(activitySaid({ waiting: 0, working: 0, wakes: 'Curator wakes in 15 minutes' })).toEqual({
    before: 'All ',
    mark: 'quiet',
    under: 'Curator wakes in 15 minutes',
  });
  expect(activitySaid({ waiting: 0, working: 0 })).toEqual({ before: 'All ', mark: 'quiet' });
});

test('a wait is said in whole units', () => {
  expect([1_000, 15 * 60_000, 60 * 60_000, 170 * 60_000, 3 * 24 * 3_600_000].map(longWait)).toEqual([
    '1 minute',
    '15 minutes',
    '1 hour',
    '3 hours',
    '3 days',
  ]);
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
