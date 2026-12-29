import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runsOutBeforeRefill } from '../core/usage/alerts.mjs';

const NOW = new Date(2026, 11, 29, 9, 0, 0, 0);
const DAY = 86_400_000;
const week = (percent) => ({
  id: 'week', name: 'Week', percent, minutes: 10080, out: false,
  startsAt: new Date(NOW.getTime() - 5 * DAY).toISOString(),
  resetsAt: new Date(NOW.getTime() + 2 * DAY).toISOString(),
});
const days = (...rows) => rows.map(([date, percent]) => ({ date, percent }));
const quiet = days(['2026-12-26', 10], ['2026-12-27', 1], ['2026-12-28', 1]);
const busy = days(['2026-12-26', 5], ['2026-12-27', 20], ['2026-12-28', 20], ['2026-12-29', 5]);

test('the warning follows the last few days, as the phone does', () => {
  assert.equal(runsOutBeforeRefill(week(80), NOW), true);
  assert.equal(runsOutBeforeRefill(week(80), NOW, quiet), false);
  assert.equal(runsOutBeforeRefill(week(70), NOW), false);
  assert.equal(runsOutBeforeRefill(week(70), NOW, busy), true);
});

test('a day missing from the record leaves the straight line', () => {
  assert.equal(runsOutBeforeRefill(week(70), NOW, busy.slice(1)), false);
});
