import { test } from 'node:test';
import assert from 'node:assert/strict';
import cases from './fixtures/routine-health-cases.json' with { type: 'json' };
import { routineKey, runFailed, stepRoutines, dueBetween } from '../core/alerts/routines.mjs';
import { routineRow } from '../core/routines.mjs';

const minute = 60_000;
const row = { id: 'job', backendId: 'hermes', name: 'Morning note', lastRunAt: minute, nextRunAt: 10 * minute, lastStatus: 'ok' };
const key = 'backend:hermes:job';
function step(saved, rows, now, upSince = { hermes: 0 }, status = 'complete') {
  return stepRoutines(saved, { rows, coverage: [{ id: 'hermes', status }], upSince, now: now * minute });
}
const initial = () => step({}, [row], 2);

test('every shared case gives the same verdict', () => {
  for (const item of cases) {
    const result = step({}, [{ ...row, ...item }], 2)[key];
    assert.equal(result.failedAt !== null, item.failed, item.name);
    if (!item.paused) assert.equal(runFailed(item.lastStatus), item.failed, item.name);
  }
});
test('236 failures in a row are one failure', () => {
  let saved = initial();
  for (let at = 2; at <= 237; at++) {
    saved = step(saved, [{ ...row, lastRunAt: at * minute, lastStatus: 'error' }], at);
    assert.equal(saved[key].failedAt, 2 * minute);
  }
});
test('a good run, then a failure, is a new failure', () => {
  const failed = step(initial(), [{ ...row, lastStatus: 'error' }], 2);
  const good = step(failed, [{ ...row, lastRunAt: 3 * minute }], 3);
  assert.equal(good[key].finishedAt, 3 * minute);
  assert.equal(good[key].failedAt, null);
  assert.equal(step(good, [{ ...row, lastRunAt: 4 * minute, lastStatus: 'failed' }], 4)[key].failedAt, 4 * minute);
});
test('a run Hermes skipped is missed though the next time moved on', () => {
  const saved = step(initial(), [{ ...row, nextRunAt: 100 * minute }], 40);
  assert.equal(saved[key].missedDue, 10 * minute);
  assert.equal(dueBetween(saved, 'hermes', 0, 20 * minute), 1);
});
test('29 minutes is not missed and 30 is', () => {
  assert.equal(step(initial(), [row], 39)[key].missedDue, null);
  assert.equal(step(initial(), [row], 40)[key].missedDue, 10 * minute);
});
test('one still running is not missed', () => {
  const parsed = routineRow({ id: 'hermes' }, { id: 'job', latest_execution: { status: 'running' } });
  assert.equal(parsed.running, true);
  assert.equal(step(initial(), [{ ...row, running: true }], 40)[key].missedDue, null);
});
test('a time that passed while Hermes was down is not missed', () => {
  assert.equal(step(initial(), [row], 40, { hermes: 20 * minute })[key].missedDue, null);
});
test('the same after the PC slept', () => {
  assert.equal(step(initial(), [row], 500, { hermes: 500 * minute })[key].missedDue, null);
});
test('a partial list keeps what it could not read', () => {
  assert.deepEqual(step(initial(), [], 40, {}, 'partial'), initial());
  assert.deepEqual(step(initial(), [], 40, {}, 'failed'), initial());
});
test('a complete list drops what was deleted', () => {
  assert.deepEqual(step(initial(), [], 40), {});
});
test('the same job id in two Bots’ homes stays two routines', () => {
  const rows = [{ ...row, scopeBotId: 'a' }, { ...row, scopeBotId: 'b' }];
  assert.equal(Object.keys(step({}, rows, 2)).length, 2);
  assert.equal(routineKey(rows[0]), 'backend:hermes:a:job');
});
test('a pause does not turn the same failure streak into a new failure', () => {
  const failed = step(initial(), [{ ...row, lastRunAt: 2 * minute, lastStatus: 'error' }], 2);
  const paused = step(failed, [{ ...row, lastRunAt: 3 * minute, lastStatus: 'error', paused: true }], 3);
  assert.equal(paused[key].failedAt, null);
  const resumed = step(paused, [{ ...row, lastRunAt: 3 * minute, lastStatus: 'error' }], 4);
  assert.equal(resumed[key].failedAt, 2 * minute);
});
test('a missed run stays missed when Hermes restarts or the PC sleeps', () => {
  const missed = step(initial(), [row], 40);
  const restarted = step(missed, [{ ...row, nextRunAt: 100 * minute }], 45, { hermes: 42 * minute });
  assert.equal(restarted[key].missedDue, 10 * minute);
  assert.equal(step(restarted, [{ ...row, nextRunAt: 100 * minute, lastRunAt: 50 * minute }], 50)[key].missedDue, null);
  assert.equal(step(restarted, [{ ...row, nextRunAt: 100 * minute, paused: true }], 50)[key].missedDue, null);
});
test('a second missed time replaces the first', () => {
  const missed = step(initial(), [row], 40);
  const restarted = step(missed, [{ ...row, nextRunAt: 100 * minute }], 45, { hermes: 42 * minute });
  const later = step(restarted, [{ ...row, nextRunAt: 200 * minute }], 130, { hermes: 42 * minute });
  assert.equal(later[key].missedDue, 100 * minute);
});
test('moving a routine just before its time is not a missed run', () => {
  const saved = step({}, [{ ...row, schedule: '10 0 * * *' }], 8);
  const moved = [{ ...row, schedule: '10 12 * * *', nextRunAt: 730 * minute }];
  assert.equal(step(step(saved, moved, 13), moved, 45)[key].missedDue, null);
});
test('a run someone stopped did not finish', () => {
  const stopped = step(initial(), [{ ...row, lastRunAt: 3 * minute, lastStatus: 'cancelled' }], 3);
  assert.equal(stopped[key].finishedAt, null);
});
