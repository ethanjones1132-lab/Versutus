import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAutomationSchedule } from '../core/automations/schedule.mjs';
import { createAutomationStore } from '../core/automations/store.mjs';
import { nextCronRun } from '../core/scheduler/cron.mjs';

test.before(() => {
  process.env.TZ = 'UTC';
});

function wait(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

async function until(check) {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) return;
    await wait(20);
  }
}

async function harness(t, startRun) {
  const directory = await mkdtemp(join(tmpdir(), 'gate-automations-schedule-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let clock = Date.parse('2026-06-15T12:00:00.000Z');
  const timers = [];
  const store = createAutomationStore({ directory, now: () => clock });
  const schedule = createAutomationSchedule({
    store,
    now: () => clock,
    startRun,
    setTimer(fn, ms) {
      const handle = { fn, ms, cleared: false };
      timers.push(handle);
      return handle;
    },
    clearTimer(handle) { handle.cleared = true; },
  });
  return {
    directory,
    store,
    schedule,
    timers,
    clock: () => clock,
    setClock(value) { clock = value; },
  };
}

async function minutely(store, name) {
  return store.create({
    name,
    steps: [{ prompt: `Do ${name}` }],
    when: { kind: 'cron', cron: '* * * * *' },
  });
}

test('a due routine starts, and a tap or a paused one does not', async (t) => {
  const calls = [];
  const { store, schedule, setClock } = await harness(t, async (routine, context) => {
    calls.push({ id: routine.id, late: context.late, name: routine.name });
  });
  const due = await store.create({
    name: 'Hourly',
    steps: [{ prompt: 'Check the queue' }],
    when: { kind: 'cron', cron: '0 * * * *' },
  });
  await store.create({ name: 'Tap', steps: [{ prompt: 'Wait' }], when: { kind: 'tap' } });
  const paused = await minutely(store, 'Paused');
  await store.update(paused.id, { paused: true });
  setClock(Date.parse('2026-06-15T13:00:00.000Z'));
  await schedule.tick();
  assert.deepEqual(calls, [{ id: due.id, late: false, name: 'Hourly' }]);
});

test('three missed times become one catch-up run', async (t) => {
  const calls = [];
  const { store, schedule, setClock, clock } = await harness(t, async (routine, context) => {
    calls.push({ id: routine.id, late: context.late });
  });
  const routine = await minutely(store, 'Minutely');
  assert.equal(routine.nextRunAt, '2026-06-15T12:01:00.000Z');
  setClock(Date.parse('2026-06-15T12:04:00.000Z'));
  await schedule.tick();
  await schedule.tick();
  assert.deepEqual(calls, [{ id: routine.id, late: true }]);
  const next = nextCronRun('* * * * *', new Date(clock())).toISOString();
  assert.equal((await store.get(routine.id)).nextRunAt, next);
  assert.ok(Date.parse(next) > clock());
});

test('a routine that is already going is skipped and the schedule moves on', async (t) => {
  const calls = [];
  const { store, schedule, setClock, clock } = await harness(t, async () => {
    calls.push('started');
  });
  const routine = await minutely(store, 'Minutely');
  await store.saveRun({
    id: 'open-run',
    routineId: routine.id,
    name: 'Minutely',
    status: 'paused',
    startedAt: '2026-06-15T12:00:00.000Z',
    steps: [],
  });
  setClock(Date.parse('2026-06-15T12:05:00.000Z'));
  await schedule.tick();
  assert.deepEqual(calls, []);
  const next = Date.parse((await store.get(routine.id)).nextRunAt);
  assert.ok(next > clock());
});

test('at most three run at once, in order, and a slow one does not hold the others', async (t) => {
  const calls = [];
  const pending = [];
  let clock = Date.parse('2026-06-15T12:00:00.000Z');
  const directory = await mkdtemp(join(tmpdir(), 'gate-automations-schedule-cap-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAutomationStore({ directory, now: () => clock });
  const schedule = createAutomationSchedule({
    store,
    now: () => clock,
    async startRun(routine) {
      calls.push(routine.id);
      return new Promise((resolve) => { pending.push(resolve); });
    },
    setTimer() { return {}; },
    clearTimer() {},
  });
  const ids = [];
  for (let index = 0; index < 5; index += 1) {
    clock = Date.parse('2026-06-15T12:00:00.000Z') + index * 90_000;
    ids.push((await minutely(store, `R${index}`)).id);
  }
  clock = Date.parse('2026-06-15T12:10:00.000Z');
  await schedule.tick();
  assert.deepEqual(calls, ids.slice(0, 3));
  assert.equal(pending.length, 3);
  pending[0]();
  await until(() => calls.length >= 4);
  assert.deepEqual(calls, ids.slice(0, 4));
  pending[1]();
  await until(() => calls.length >= 5);
  assert.deepEqual(calls, ids);
});

test('runs already going count toward the limit of three', async (t) => {
  const calls = [];
  const { store, schedule, setClock } = await harness(t, async (routine) => {
    calls.push(routine.id);
    return new Promise(() => {});
  });
  const ids = [];
  for (let index = 0; index < 5; index += 1) {
    setClock(Date.parse('2026-06-15T12:00:00.000Z') + index * 90_000);
    ids.push((await minutely(store, `R${index}`)).id);
  }
  for (const id of ids.slice(0, 2)) {
    await store.saveRun({
      id: `open-${id}`,
      routineId: id,
      name: 'Busy',
      status: 'running',
      startedAt: '2026-06-15T12:00:00.000Z',
      steps: [],
    });
  }
  setClock(Date.parse('2026-06-15T12:10:00.000Z'));
  await schedule.tick();
  assert.deepEqual(calls, [ids[2]]);
});

test('two overlapping ticks start a routine once', async (t) => {
  const calls = [];
  const { store, schedule, setClock } = await harness(t, async (routine) => {
    calls.push(routine.id);
  });
  await minutely(store, 'Minutely');
  setClock(Date.parse('2026-06-15T12:02:00.000Z'));
  await Promise.all([schedule.tick(), schedule.tick()]);
  assert.equal(calls.length, 1);
});

test('resume counts from now, so time missed while paused does not pile up', async (t) => {
  const calls = [];
  const { store, schedule, setClock, clock } = await harness(t, async (routine, context) => {
    calls.push(context.late);
  });
  const routine = await minutely(store, 'Minutely');
  await store.update(routine.id, { paused: true });
  setClock(Date.parse('2026-06-15T12:10:00.000Z'));
  await schedule.tick();
  assert.equal((await store.get(routine.id)).nextRunAt, null);
  const resumed = await store.update(routine.id, { paused: false });
  assert.equal(resumed.nextRunAt, nextCronRun('* * * * *', new Date(clock())).toISOString());
  await schedule.tick();
  assert.deepEqual(calls, []);
  setClock(Date.parse(resumed.nextRunAt));
  await schedule.tick();
  assert.deepEqual(calls, [false]);
});

test('the schedule checks every 15 seconds until it is stopped', async (t) => {
  const { schedule, timers } = await harness(t, async () => {});
  await schedule.start();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 15_000);
  schedule.stop();
  assert.equal(timers[0].cleared, true);
  timers[0].fn();
  await wait(50);
  assert.equal(timers.length, 1);
});

test('a damaged result does not stop the schedule', async (t) => {
  const calls = [];
  const { directory, store, schedule, setClock } = await harness(t, async (routine) => {
    calls.push(routine.id);
  });
  await mkdir(join(directory, 'runs'), { recursive: true });
  await writeFile(join(directory, 'runs', 'broken.json'), '{ not json', 'utf8');
  const due = await store.create({
    name: 'Hourly',
    steps: [{ prompt: 'Check the queue' }],
    when: { kind: 'cron', cron: '0 * * * *' },
  });
  setClock(Date.parse('2026-06-15T13:00:00.000Z'));
  await schedule.tick();
  assert.deepEqual(calls, [due.id]);
});

/** Three routines hold every place, and a fourth is waiting for one. */
async function fourthWaiting(t) {
  const calls = [];
  const pending = [];
  const made = await harness(t, async (routine) => {
    calls.push(routine);
    return new Promise((resolve) => { pending.push(resolve); });
  });
  const ids = [];
  for (let index = 0; index < 4; index += 1) {
    made.setClock(Date.parse('2026-06-15T12:00:00.000Z') + index * 90_000);
    ids.push((await minutely(made.store, `R${index}`)).id);
  }
  made.setClock(Date.parse('2026-06-15T12:10:00.000Z'));
  await made.schedule.tick();
  assert.equal(calls.length, 3);
  return { ...made, calls, pending, ids };
}

test('a waiting routine that was deleted or paused does not start', async (t) => {
  for (const change of [(store, id) => store.remove(id), (store, id) => store.update(id, { paused: true })]) {
    const { store, calls, pending, ids } = await fourthWaiting(t);
    await change(store, ids[3]);
    pending[0]();
    await wait(80);
    assert.equal(calls.length, 3);
  }
});

test('a waiting routine that was edited starts as it is now', async (t) => {
  const { store, calls, pending, ids } = await fourthWaiting(t);
  await store.update(ids[3], { steps: [{ prompt: 'The new words' }] });
  pending[0]();
  await until(() => calls.length >= 4);
  assert.equal(calls[3].steps[0].prompt, 'The new words');
});

test('paused results do not use up the places', async (t) => {
  const calls = [];
  const { store, schedule, setClock } = await harness(t, async (routine) => { calls.push(routine.id); });
  for (let index = 0; index < 3; index += 1) {
    await store.saveRun({
      id: `paused-${index}`, routineId: null, name: 'Held', status: 'paused', startedAt: '2026-06-15T12:00:00.000Z', steps: [],
    });
  }
  const routine = await minutely(store, 'Next');
  setClock(Date.parse('2026-06-15T12:10:00.000Z'));
  await schedule.tick();
  assert.deepEqual(calls, [routine.id]);
});
