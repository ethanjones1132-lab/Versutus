import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createUsageHistory, percentAddedByDay } from '../core/usage/history.mjs';

const hour = 60 * 60 * 1000;

function plan(limits) {
  return { id: 'chatgpt', state: 'ok', limits };
}

function localIso(hourOfDay) {
  return new Date(2026, 11, 24, hourOfDay, 0, 0).toISOString();
}

test('percent added in a day counts a reset as a fresh start', () => {
  const day = percentAddedByDay([
    { at: localIso(15), percent: 40, resetsAt: '2026-12-24T20:00:00.000Z' },
    { at: localIso(16), percent: 55, resetsAt: '2026-12-24T20:00:00.000Z' },
    { at: localIso(17), percent: 5, resetsAt: '2026-12-25T01:00:00.000Z' },
    { at: localIso(18), percent: 12, resetsAt: '2026-12-25T01:00:00.000Z' },
  ]);
  assert.equal(day.length, 1);
  // First reading is a baseline. Then +15, a reset adds 5, then +7.
  assert.equal(day[0].percent, 27);
});

test('history keeps one reading an hour, drops anything older than 35 days, and writes mode 0600', async () => {
  const root = await mkdtemp(join(tmpdir(), 'usage-history-'));
  const writes = [];
  let clock = Date.parse('2026-12-24T18:00:00.000Z');
  try {
    const history = createUsageHistory({
      gateHome: root,
      now: () => new Date(clock),
      write: async (path, data, options) => {
        writes.push({ path, options, data });
        const { writeFileAtomic } = await import('../core/atomic-file.mjs');
        await writeFileAtomic(path, data, options);
      },
    });
    const limits = [
      { id: 'primary', name: '5 hours', percent: 53, minutes: 300, resetsAt: '2026-12-24T20:00:00.000Z', out: false },
      { id: 'secondary', name: 'Week', percent: 89, minutes: 10080, resetsAt: '2026-12-28T00:00:00.000Z', out: false },
    ];
    await history.record(plan(limits));
    clock += 30 * 60 * 1000;
    await history.record(plan(limits.map((limit) => ({ ...limit, percent: limit.percent + 1 }))));
    clock += 31 * 60 * 1000;
    await history.record(plan(limits.map((limit) => ({ ...limit, percent: limit.percent + 4 }))));

    const file = join(root, 'usage', 'readings.json');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(saved.limits['chatgpt:primary'].length, 2);
    assert.equal(saved.limits['chatgpt:secondary'].length, 2);
    assert.equal(saved.limits['chatgpt:primary'][1].percent, 57);
    assert.equal(JSON.stringify(saved).includes('acct_'), false);
    assert.equal(writes.every((write) => write.options.mode === 0o600), true);
    if (process.platform !== 'win32') {
      const info = await stat(file);
      assert.equal(info.mode & 0o777, 0o600);
    }

    // A reading from 36 days ago is dropped on the next write.
    saved.limits['chatgpt:secondary'].unshift({
      at: new Date(clock - 36 * 24 * hour).toISOString(),
      percent: 1,
      resetsAt: '2026-11-01T00:00:00.000Z',
    });
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, JSON.stringify(saved));
    clock += hour;
    await history.record(plan(limits));
    const pruned = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(pruned.limits['chatgpt:secondary'].some((sample) => sample.percent === 1), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a one second refill wobble is not a new window, and an idle window may slide', () => {
  const base = '2026-12-24T20:00:00.000Z';
  const wobble = percentAddedByDay([
    { at: localIso(15), percent: 40, resetsAt: base, minutes: 300 },
    { at: localIso(16), percent: 45, resetsAt: new Date(Date.parse(base) + 1000).toISOString(), minutes: 300 },
    { at: localIso(17), percent: 51, resetsAt: new Date(Date.parse(base) - 1000).toISOString(), minutes: 300 },
  ]);
  assert.equal(wobble.length, 1);
  assert.equal(wobble[0].percent, 11);

  let reset = Date.parse('2026-12-24T12:00:00.000Z');
  const samples = [];
  for (let hourOfDay = 8; hourOfDay <= 18; hourOfDay += 1) {
    samples.push({
      at: new Date(2026, 11, 24, hourOfDay, 0, 0).toISOString(),
      percent: 40,
      resetsAt: new Date(reset).toISOString(),
      minutes: 300,
    });
    reset += 60 * 60 * 1000;
  }
  const slid = percentAddedByDay(samples);
  assert.equal(slid.length, 1);
  assert.equal(slid[0].percent, 0);
});

test('days follows the longest limit and is absent until a reading is stored', async () => {
  const root = await mkdtemp(join(tmpdir(), 'usage-history-days-'));
  let clock = new Date(2026, 11, 24, 18, 0, 0).getTime();
  try {
    const history = createUsageHistory({ gateHome: root, now: () => new Date(clock) });
    const limits = [
      { id: 'primary', percent: 10, minutes: 300, resetsAt: '2026-12-24T20:00:00.000Z', out: false, name: '5 hours' },
      { id: 'secondary', percent: 40, minutes: 10080, resetsAt: '2026-12-28T00:00:00.000Z', out: false, name: 'Week' },
    ];
    assert.equal(await history.days(plan(limits)), undefined);
    await history.record(plan(limits));
    clock += hour;
    await history.record(plan(limits.map((limit) => (
      limit.id === 'secondary' ? { ...limit, percent: 55 } : { ...limit, percent: 90 }
    ))));
    const days = await history.days(plan(limits));
    assert.equal(days.length, 1);
    // The week is the longest window. 40 then 55 is 15 added. The 5-hour jump is ignored.
    assert.equal(days[0].percent, 15);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
