// The forecast follows the last few days where the PC has them on record, and
// the straight line from the start of the period where it does not.
import { limitNote, runsOutAt } from '@/lib/usage/forecast';
import { parseUsageReading, type UsageLimit } from '@/lib/usage/types';

const NOW = new Date(2026, 11, 29, 9, 0, 0, 0);
const DAY = 86_400_000;
const week = (percent: number, days?: UsageLimit['days'], startedAgo = 5): UsageLimit => ({
  id: 'week', name: 'Week', percent, minutes: 10080, out: false,
  startsAt: new Date(NOW.getTime() - startedAgo * DAY).toISOString(),
  resetsAt: new Date(NOW.getTime() + (7 - startedAgo) * DAY).toISOString(),
  ...(days ? { days } : {}),
});
const days = (...rows: [string, number][]) => rows.map(([date, percent]) => ({ date, percent }));

const quiet = days(['2026-12-26', 10], ['2026-12-27', 1], ['2026-12-28', 1]);
const busy = days(['2026-12-26', 5], ['2026-12-27', 20], ['2026-12-28', 20], ['2026-12-29', 5]);

test('a quiet few days outlast what the straight line said', () => {
  expect(runsOutAt(week(80), NOW)).not.toBeNull();
  expect(runsOutAt(week(80, quiet), NOW)).toBeNull();
});

test('a busy few days run out where the straight line lasted', () => {
  expect(runsOutAt(week(70), NOW)).toBeNull();
  // 45 percent in the 57 hours since the 27th began: 30 left lasts 38 hours.
  expect(runsOutAt(week(70, busy), NOW)?.getTime()).toBe(NOW.getTime() + 38 * 3_600_000);
  expect(limitNote(week(70, busy), NOW, 'en-US')).toEqual({ text: 'Out tomorrow', warn: true });
});

test('a day missing from the record leaves the straight line', () => {
  expect(runsOutAt(week(70, busy.filter((day) => day.date !== '2026-12-26')), NOW)).toBeNull();
  expect(runsOutAt(week(80, quiet.filter((day) => day.date !== '2026-12-27')), NOW)).not.toBeNull();
});

test('days from before this period began are not counted', () => {
  expect(runsOutAt(week(30, busy, 1), NOW)).toEqual(runsOutAt(week(30, undefined, 1), NOW));
});

test('the days go to the longest limit, the one the PC counted them on', () => {
  const [plan] = parseUsageReading({
    readAt: NOW.toISOString(),
    plans: [{ id: 'claude', state: 'ok', days: quiet, limits: [
      { id: 'five', name: '5 hours', percent: 10, minutes: 300 },
      { id: 'week', name: 'Week', percent: 80, minutes: 10080 },
    ] }],
  }).plans;
  expect(plan.limits.map((limit) => limit.days)).toEqual([undefined, quiet]);
});
