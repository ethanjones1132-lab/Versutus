import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAlerts } from '../core/alerts/service.mjs';
import { routineBackends, routineRow } from '../core/routines.mjs';
import { createRoutineRegistry } from '../core/scheduler/registry.mjs';

const minute = 60_000;
const hermes = { id: 'hermes', label: 'Hermes', adapterId: 'hermes', enabled: true };
async function harness(t) {
  const gateHome = await mkdtemp(join(tmpdir(), 'alerts-'));
  let clock = 0;
  let up = false;
  let starting = false;
  const reads = [];
  const starts = [];
  const timers = [];
  const alerts = createAlerts({
    gateHome, listEnvironments: async () => [hermes],
    manager: {
      isAnswering: async () => up,
      isStarting: () => starting,
      get: async () => assert.fail('get starts Hermes'),
      start: async (id) => { starts.push(id); },
    },
    readRoutines: async ({ only }) => {
      reads.push([...only]);
      return { routines: [], backends: [] };
    },
    phones: { listRegistered: async () => [], get: async () => null },
    now: () => clock,
    setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; },
    clearTimer: (timer) => timers.splice(timers.indexOf(timer), 1),
  });
  t.after(async () => { await alerts.stop(); await rm(gateHome, { recursive: true, force: true }); });
  return { alerts, reads, starts, timers, set: (at, answering) => { clock = at * minute; up = answering; }, starting: () => { starting = true; } };
}
test('a tick while Hermes is down reads no routines and starts nothing', async (t) => {
  const h = await harness(t);
  await h.alerts.tick();
  assert.equal(h.reads.some((ids) => ids.includes('hermes')), false);
  assert.equal(h.starts.length, 0);
});
test('routines are read every fifth minute while it is up', async (t) => {
  const h = await harness(t);
  for (let i = 0; i <= 5; i++) { h.set(i, true); await h.alerts.tick(); }
  assert.equal(h.reads.filter((ids) => ids.includes('hermes')).length, 2);
  h.set(6, false); await h.alerts.tick();
  h.set(7, true); await h.alerts.tick();
  assert.equal(h.reads.filter((ids) => ids.includes('hermes')).length, 3);
});
test('lists of tools that are not running are not read', async () => {
  const backends = await routineBackends({
    entries: [hermes, { id: 'other', adapterId: 'other' }, { id: 'scheduled', adapterId: 'codex' }],
    only: new Set(),
    manager: { get: () => assert.fail('started'), methodsOf: () => assert.fail('probed') },
    routineRegistry: { isScheduled: async (id) => id === 'scheduled', forEnvironment: async () => ({ listJobs: async () => [] }) },
  });
  assert.deepEqual(backends.map((backend) => backend.id), ['scheduled']);
});
test('now answers in under a second while a start is running, and says starting', async (t) => {
  const h = await harness(t);
  h.starting();
  const at = Date.now();
  const result = await h.alerts.now();
  assert.ok(Date.now() - at < 1000);
  assert.equal(result.hermes[0].state, 'starting');
});
test('a healthy Hermes that is being asked for something else is up, not starting', async (t) => {
  const h = await harness(t);
  h.set(1, true);
  h.starting();
  assert.equal((await h.alerts.now()).hermes[0].state, 'up');
});
test('closing the Gate stops the clock', async (t) => {
  const h = await harness(t);
  await h.alerts.start();
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].ms, minute);
  await h.alerts.stop();
  assert.equal(h.timers.length, 0);
});

test('a watcher list does not start a newly discovered scheduler', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'alerts-scheduler-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const record = { id: 'codex', adapterId: 'codex', enabled: true };
  let entries = [record];
  let at = Date.parse('2026-12-26T12:00Z');
  let starts = 0;
  const routineRegistry = createRoutineRegistry({
    directory, listEnvironments: async () => entries, now: () => at,
    getBackend: async () => { starts++; throw new Error('started'); },
    runTurn: async () => ({}),
    setTimer: () => ({ unref() {} }),
  });
  t.after(() => routineRegistry.stopAll());
  const scheduler = await routineRegistry.forEnvironment(record.id);
  await scheduler.createJob({ name: 'Job', prompt: 'Private', schedule: '* * * * *' });
  entries = [];
  await routineRegistry.startAll();
  entries = [record];
  at += minute;
  const [backend] = await routineBackends({ entries, manager: {}, routineRegistry, only: new Set() });
  await backend.listJobs();
  assert.equal(starts, 0);
});

test('the Gate-scheduled row says running only during its run', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'alerts-scheduler-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const record = { id: 'codex', adapterId: 'codex', enabled: true };
  let release;
  const routineRegistry = createRoutineRegistry({
    directory, listEnvironments: async () => [record],
    getBackend: async () => ({ createSession: async () => ({ id: 'session' }) }),
    runTurn: () => new Promise((resolve) => { release = resolve; }),
  });
  t.after(() => routineRegistry.stopAll());
  const scheduler = await routineRegistry.forEnvironment(record.id);
  const job = await scheduler.createJob({ name: 'Job', prompt: 'Private', schedule: '* * * * *' });
  const [backend] = await routineBackends({ entries: [record], manager: {}, routineRegistry, only: new Set() });
  const run = scheduler.runJob(job.id);
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(routineRow(backend, (await backend.listJobs()).jobs[0]).running, true);
  release({});
  await run;
  assert.equal(routineRow(backend, (await backend.listJobs()).jobs[0]).running, undefined);
});
test('the first day is quiet, including a home first read later and a phone added later', async (t) => {
  const gateHome = await mkdtemp(join(tmpdir(), 'alerts-first-day-'));
  let at = 0;
  let ids = ['first'];
  let rows = Array.from({ length: 9 }, (_, i) => ({
    id: String(i), backendId: 'hermes', name: 'Job ' + i, lastRunAt: 1, lastStatus: 'error',
  }));
  const sent = [];
  const alerts = createAlerts({
    gateHome, listEnvironments: async () => [hermes],
    manager: { isAnswering: async () => true, isStarting: () => false, start: () => assert.fail('start') },
    readRoutines: async () => ({ routines: rows, backends: [{ id: 'hermes', status: 'partial' }] }),
    phones: { listRegistered: async () => ids, get: async () => ({ enabled: true }) },
    notify: async (event) => { sent.push(event); return { ok: true, sent: 1 }; },
    now: () => at,
  });
  t.after(async () => { await alerts.stop(); await rm(gateHome, { recursive: true, force: true }); });
  await alerts.put('first', { hermes: true, failed: true, missed: true });
  await alerts.tick();
  rows = [...rows, { id: 'later', backendId: 'hermes', name: 'Later', lastRunAt: 1, lastStatus: 'error' }];
  ids = ['first', 'second'];
  for (let i = 1; i <= 5; i++) { at = i * minute; await alerts.tick(); }
  assert.deepEqual(sent, []);
  rows = rows.map((row) => row.id === 'later' ? { ...row, lastRunAt: at, lastStatus: 'ok' } : row);
  for (let i = 6; i <= 10; i++) { at = i * minute; await alerts.tick(); }
  rows = rows.map((row) => row.id === 'later' ? { ...row, lastRunAt: at, lastStatus: 'error' } : row);
  for (let i = 11; i <= 15; i++) { at = i * minute; await alerts.tick(); }
  assert.deepEqual(sent.map((event) => [event.deviceId, event.title]), [['first', 'Later failed'], ['second', 'Later failed']]);
});

test('restarting the watcher starts the down count again and repeats no delivered notice', async (t) => {
  const gateHome = await mkdtemp(join(tmpdir(), 'alerts-restart-'));
  let clock = 0;
  let up = true;
  const sent = [];
  const make = () => createAlerts({
    gateHome, listEnvironments: async () => [hermes],
    manager: { isAnswering: async () => up, isStarting: () => false, start: () => assert.fail('start') },
    readRoutines: async () => ({ routines: [], backends: [] }),
    phones: { listRegistered: async () => ['phone'], get: async () => ({ enabled: true }) },
    notify: async (event) => { sent.push(event); return { ok: true, sent: 1 }; },
    now: () => clock,
  });
  let alerts = make();
  t.after(async () => { await alerts.stop(); await rm(gateHome, { recursive: true, force: true }); });
  await alerts.tick();
  up = false;
  for (let i = 1; i <= 5; i++) { clock = i * minute; await alerts.tick(); }
  await alerts.stop();
  alerts = make();
  for (let i = 6; i <= 10; i++) { clock = i * minute; await alerts.tick(); }
  assert.equal(sent.length, 0);
  clock = 11 * minute;
  await alerts.tick();
  assert.equal(sent[0]?.title, 'Hermes stopped');
  await alerts.stop();
  alerts = make();
  clock = 12 * minute;
  await alerts.tick();
  assert.equal(sent.length, 1);
});
test('one Hermes returning does not move another Hermes’s five-minute read', async (t) => {
  const gateHome = await mkdtemp(join(tmpdir(), 'alerts-cadence-'));
  let at = 0;
  const reads = [];
  const alerts = createAlerts({
    gateHome, listEnvironments: async () => [hermes, { ...hermes, id: 'second' }],
    manager: { isAnswering: async (id) => id === 'hermes' || at >= minute, isStarting: () => false },
    readRoutines: async ({ only }) => { reads.push([at / minute, ...only]); return { routines: [], backends: [] }; },
    phones: { listRegistered: async () => [] },
    now: () => at,
  });
  t.after(async () => { await alerts.stop(); await rm(gateHome, { recursive: true, force: true }); });
  for (let i = 0; i <= 6; i++) { at = i * minute; await alerts.tick(); }
  assert.deepEqual(reads, [[0, 'hermes'], [1, 'second'], [5, 'hermes'], [6, 'second']]);
});
