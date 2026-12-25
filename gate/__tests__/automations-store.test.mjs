import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { nextCronRun } from '../core/scheduler/cron.mjs';
import { createAutomationStore } from '../core/automations/store.mjs';

test.before(() => {
  process.env.TZ = 'UTC';
});

async function tempStore(t, now = () => Date.parse('2026-06-15T12:00:30.000Z')) {
  const directory = await mkdtemp(join(tmpdir(), 'gate-automations-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAutomationStore({ directory, now });
  return { directory, store };
}

function tap(name, extra = {}) {
  return {
    name,
    steps: [{ prompt: 'Sort the invoices' }],
    when: { kind: 'tap' },
    ...extra,
  };
}

test('create persists a routine and a new store reads it back', async (t) => {
  let clock = Date.parse('2026-06-15T12:00:30.000Z');
  const { directory, store } = await tempStore(t, () => clock);
  const created = await store.create({
    name: '  Sort the invoices  ',
    steps: [{ prompt: '  File what arrived overnight.  ', botId: 'ada', backendId: 'hermes-1' }],
    when: { kind: 'cron', cron: '30 8 * * 1-5' },
    notify: false,
    clientId: 'phone-workflow-1',
  });
  assert.equal(created.name, 'Sort the invoices');
  assert.equal(created.steps[0].prompt, 'File what arrived overnight.');
  assert.equal(created.steps[0].botId, 'ada');
  assert.equal(created.steps[0].backendId, 'hermes-1');
  assert.equal(typeof created.steps[0].id, 'string');
  assert.deepEqual(created.when, { kind: 'cron', cron: '30 8 * * 1-5' });
  assert.equal(created.notify, false);
  assert.equal(created.paused, false);
  assert.equal(created.clientId, 'phone-workflow-1');
  assert.equal(created.lastRunId, null);
  assert.equal(created.createdAt, '2026-06-15T12:00:30.000Z');
  assert.equal(created.updatedAt, created.createdAt);
  assert.equal(created.nextRunAt, nextCronRun('30 8 * * 1-5', new Date(clock)).toISOString());

  const listed = await store.list();
  listed[0].name = 'changed in memory';
  assert.equal((await store.get(created.id)).name, 'Sort the invoices');

  const file = join(directory, 'routines.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.routines[0].id, created.id);
  if (process.platform !== 'win32') {
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }

  clock += 1000;
  const again = createAutomationStore({ directory, now: () => clock });
  assert.equal((await again.get(created.id)).name, 'Sort the invoices');
  assert.equal(await again.get('missing'), null);
});

test('create and update refuse an empty name, too many steps, a blank prompt, and a bad schedule', async (t) => {
  const { store } = await tempStore(t);
  const cases = [
    [tap('   '), 'Give the routine a name.'],
    [tap('x'.repeat(81)), 'Keep the name to 80 characters.'],
    [{ name: 'Morning', steps: [], when: { kind: 'tap' } }, 'Add at least one step.'],
    [{ name: 'Morning', steps: Array.from({ length: 9 }, () => ({ prompt: 'Go' })), when: { kind: 'tap' } }, 'A routine can have up to 8 steps.'],
    [{ name: 'Morning', steps: [{ prompt: '   ' }], when: { kind: 'tap' } }, 'Write what this step should do.'],
    [{ name: 'Morning', steps: [{ prompt: 'a'.repeat(20_001) }], when: { kind: 'tap' } }, 'Keep a step to 20,000 characters.'],
    [{ name: 'Morning', steps: [{ prompt: 'Go' }], when: { kind: 'whenever' } }, 'Choose when this routine runs.'],
    [{ name: 'Morning', steps: [{ prompt: 'Go' }], when: { kind: 'cron', cron: 'nope' } }, 'That schedule is not a valid time.'],
  ];
  for (const [input, message] of cases) {
    await assert.rejects(() => store.create(input), (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.message, message);
      return true;
    });
  }
  assert.equal((await store.list()).length, 0);

  const eight = await store.create({
    name: 'x'.repeat(80),
    steps: Array.from({ length: 8 }, () => ({ prompt: 'a'.repeat(20_000) })),
    when: { kind: 'tap' },
  });
  assert.equal(eight.steps.length, 8);

  await assert.rejects(() => store.update(eight.id, { name: '' }), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.message, 'Give the routine a name.');
    return true;
  });
  assert.equal((await store.get(eight.id)).name, 'x'.repeat(80));
  await assert.rejects(() => store.update('missing', { name: 'Nope' }), (error) => {
    assert.equal(error.status, 404);
    assert.equal(error.message, 'That routine is not on this PC.');
    return true;
  });
});

test('names need not be unique', async (t) => {
  const { store } = await tempStore(t);
  const first = await store.create(tap('Morning'));
  const second = await store.create(tap('Morning'));
  assert.notEqual(first.id, second.id);
  assert.deepEqual((await store.list()).map((routine) => routine.name), ['Morning', 'Morning']);
});

test('two creates at once both remain', async (t) => {
  const { store } = await tempStore(t);
  const [first, second] = await Promise.all([store.create(tap('One')), store.create(tap('Two'))]);
  assert.deepEqual((await store.list()).map((routine) => routine.id).sort(), [first.id, second.id].sort());
});

test('import keeps one routine per phone id, leaves an edit, and does not restore a deleted one', async (t) => {
  const { directory, store } = await tempStore(t);
  const input = tap('Morning', { clientId: 'wf-1', when: { kind: 'cron', cron: '0 9 * * *' } });
  const first = await store.importMany([input]);
  const second = await store.importMany([input, input]);
  assert.equal(first.results[0].status, 'created');
  assert.deepEqual(second.results.map((row) => row.status), ['kept', 'kept']);
  assert.equal((await store.list()).length, 1);
  assert.equal(second.results[0].id, first.results[0].id);

  await store.update(first.results[0].id, { name: 'Morning, edited' });
  const afterEdit = await store.importMany([{ ...input, name: 'Morning from the phone' }]);
  assert.equal(afterEdit.results[0].status, 'kept');
  assert.equal((await store.get(first.results[0].id)).name, 'Morning, edited');

  await store.remove(first.results[0].id);
  const afterDelete = await store.importMany([input]);
  assert.equal(afterDelete.results[0].status, 'removed');
  assert.equal(afterDelete.results[0].id, undefined);
  assert.deepEqual(await store.list(), []);

  const reloaded = createAutomationStore({ directory, now: () => Date.parse('2026-06-15T12:00:30.000Z') });
  assert.equal((await reloaded.importMany([input])).results[0].status, 'removed');

  const fresh = tap('Other', { clientId: 'wf-2' });
  await assert.rejects(
    () => store.importMany([fresh, { ...fresh, clientId: '', name: 'Broken' }]),
    (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.message, 'An imported routine needs an id from this phone.');
      return true;
    },
  );
  assert.deepEqual(await store.list(), []);
});

test('a routine list that cannot be read is left as it is', async (t) => {
  const { directory, store } = await tempStore(t);
  const file = join(directory, 'routines.json');
  await writeFile(file, '{ not json', 'utf8');
  await assert.rejects(() => store.list(), (error) => {
    assert.equal(error.message, 'The routine list on this PC could not be read.');
    return true;
  });
  await assert.rejects(() => store.create(tap('Morning')));
  assert.equal(await readFile(file, 'utf8'), '{ not json');
});

test('pause clears the next time and resume counts from now', async (t) => {
  let clock = Date.parse('2026-06-15T12:00:30.000Z');
  const { store } = await tempStore(t, () => clock);
  const created = await store.create({
    name: 'Hourly',
    steps: [{ prompt: 'Check the queue' }],
    when: { kind: 'cron', cron: '0 * * * *' },
  });
  assert.equal(created.nextRunAt, '2026-06-15T13:00:00.000Z');
  const paused = await store.update(created.id, { paused: true });
  assert.equal(paused.paused, true);
  assert.equal(paused.nextRunAt, null);
  clock = Date.parse('2026-06-15T18:40:00.000Z');
  const resumed = await store.update(created.id, { paused: false });
  assert.equal(resumed.paused, false);
  assert.equal(resumed.nextRunAt, '2026-06-15T19:00:00.000Z');
  assert.ok(resumed.updatedAt > paused.updatedAt);
});

test('finished results stay at 50 per routine and a running one is never dropped', async (t) => {
  const { directory, store } = await tempStore(t);
  const routine = await store.create(tap('Morning'));
  const other = await store.create(tap('Other'));
  await store.saveRun({
    id: 'still-going',
    routineId: routine.id,
    name: 'Morning',
    status: 'running',
    startedAt: '2020-01-01T00:00:00.000Z',
    steps: [{ id: 's1', prompt: 'Sort the invoices', status: 'running' }],
  });
  for (let index = 0; index < 51; index += 1) {
    const at = new Date(Date.parse('2026-01-01T00:00:00.000Z') + index * 1000).toISOString();
    await store.saveRun({
      id: `finished-${String(index).padStart(3, '0')}`,
      routineId: routine.id,
      name: 'Morning',
      status: 'done',
      startedAt: at,
      endedAt: at,
      steps: [],
    });
  }
  await store.saveRun({
    id: 'other-done',
    routineId: other.id,
    name: 'Other',
    status: 'done',
    startedAt: '2026-01-02T00:00:00.000Z',
    endedAt: '2026-01-02T00:00:00.000Z',
    steps: [],
  });
  for (let index = 0; index < 51; index += 1) {
    const at = new Date(Date.parse('2026-03-01T00:00:00.000Z') + index * 1000).toISOString();
    await store.saveRun({
      id: `trial-${String(index).padStart(3, '0')}`,
      routineId: null,
      name: 'Try it',
      status: 'done',
      startedAt: at,
      endedAt: at,
      steps: [],
    });
  }

  const kept = await store.listRuns({ routineId: routine.id });
  assert.equal(kept.length, 51);
  assert.equal(kept.some((run) => run.id === 'still-going'), true);
  assert.equal(kept.some((run) => run.id === 'finished-000'), false);
  assert.equal(kept[0].id, 'finished-050');
  assert.equal((await store.get(routine.id)).lastRunId, 'finished-050');
  assert.equal((await store.listRuns({ routineId: other.id })).length, 1);
  const trials = await store.listRuns({ routineId: null });
  assert.equal(trials.length, 50);
  assert.equal(trials.some((run) => run.id === 'trial-000'), false);
  assert.deepEqual((await store.listRuns({ routineId: routine.id, limit: 1 })).map((run) => run.id), ['finished-050']);

  const runFile = join(directory, 'runs', 'still-going.json');
  assert.equal(JSON.parse(await readFile(runFile, 'utf8')).status, 'running');
  if (process.platform !== 'win32') {
    assert.equal((await stat(runFile)).mode & 0o777, 0o600);
  }

  await assert.rejects(() => store.saveRun({ id: '../outside', routineId: null, status: 'done' }), (error) => {
    assert.equal(error.status, 400);
    assert.equal(error.message, 'That result’s id is not one this PC can keep.');
    return true;
  });

  const reloaded = createAutomationStore({ directory, now: () => Date.parse('2026-06-15T12:00:30.000Z') });
  assert.equal((await reloaded.getRun('still-going')).status, 'running');
  assert.equal(await reloaded.getRun('finished-000'), null);

  await assert.rejects(() => store.remove(routine.id), (error) => error.status === 409);
  await store.saveRun({ ...(await store.getRun('still-going')), status: 'stopped', endedAt: '2026-06-15T12:00:30.000Z' });
  await store.remove(routine.id);
  assert.equal((await store.listRuns({ routineId: routine.id })).length, 0);
  assert.equal((await store.listRuns({ routineId: other.id })).length, 1);
});

test('one damaged result is left out and never overwritten', async (t) => {
  const { directory, store } = await tempStore(t);
  const runs = join(directory, 'runs');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(runs, { recursive: true });
  const file = join(runs, 'broken.json');
  await writeFile(file, '{ not json', 'utf8');
  const mismatched = join(runs, 'mismatched.json');
  await writeFile(mismatched, '{"id":"someone-else","status":"done"}\n', 'utf8');

  const saved = await store.saveRun({
    id: 'another',
    routineId: null,
    name: 'Try it',
    status: 'done',
    startedAt: '2026-01-01T00:00:00.000Z',
    steps: [],
  });
  assert.equal(saved.id, 'another');
  const listed = await store.listRuns();
  assert.deepEqual(listed.map((run) => run.id), ['another']);
  assert.equal(await store.unreadableCount(), 2);
  assert.equal(await store.getRun('broken'), null);
  assert.equal(await readFile(file, 'utf8'), '{ not json');
  assert.equal(await readFile(mismatched, 'utf8'), '{"id":"someone-else","status":"done"}\n');

  await assert.rejects(() => store.saveRun({
    id: 'broken',
    routineId: null,
    name: 'Try it',
    status: 'done',
    startedAt: '2026-01-01T00:00:00.000Z',
    steps: [],
  }), (error) => {
    assert.equal(error.status, 500);
    assert.equal(error.message, 'A saved result on this PC could not be read.');
    return true;
  });
  assert.equal(await readFile(file, 'utf8'), '{ not json');

  const routine = await store.create(tap('Morning'));
  assert.equal(routine.name, 'Morning');
  const reloaded = createAutomationStore({ directory, now: () => Date.parse('2026-06-15T12:00:30.000Z') });
  assert.equal(await reloaded.unreadableCount(), 2);
  assert.equal((await reloaded.getRun('another')).status, 'done');
});

test('one routine that cannot be copied does not hold back the others', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'gate-automations-import-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAutomationStore({ directory });
  const make = (clientId, name) => ({ clientId, name, steps: [{ prompt: 'Go' }], when: { kind: 'tap' } });
  const { results } = await store.importMany([make('a', 'First'), make('b', 'x'.repeat(81)), make('c', 'Third')]);
  assert.deepEqual(results.map((row) => row.status), ['created', 'refused', 'created']);
  assert.equal(results[1].message, 'Keep the name to 80 characters.');
  assert.equal((await store.list()).length, 2);
});

test('a routine with a result still going is not removed', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'gate-automations-remove-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createAutomationStore({ directory });
  const routine = await store.create({ name: 'Busy', steps: [{ prompt: 'Go' }], when: { kind: 'tap' } });
  await store.saveRun({ id: 'going', routineId: routine.id, name: 'Busy', status: 'running', startedAt: '2026-06-15T12:00:00.000Z', steps: [] });
  await assert.rejects(() => store.remove(routine.id), (error) => error.status === 409 && error.message === 'Stop it first.');
  assert.equal((await store.list()).length, 1);
});
