import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAutomationStore } from '../core/automations/store.mjs';
import { createAutomationRunner } from '../core/automations/runner.mjs';
import { ASK } from '../core/results/ask.mjs';

test.before(() => {
  process.env.TZ = 'UTC';
});

const COULD_NOT_STOP = 'Couldn\u2019t stop it. Try again.';

async function tempStore(t) {
  const directory = await mkdtemp(join(tmpdir(), 'gate-automation-runner-'));
  // A run let go at the end of a test may still be writing its last line.
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return createAutomationStore({ directory, now: () => Date.parse('2026-06-15T12:00:30.000Z') });
}

function fakeTurns() {
  const rows = new Map();
  const calls = [];
  return {
    calls,
    rows,
    async start(request) {
      calls.push({ op: 'start', ...request });
      const row = {
        state: 'running',
        text: '',
        sessionId: `session-${request.turnId}`,
        waiting: false,
      };
      rows.set(request.turnId, row);
      return { sessionId: row.sessionId };
    },
    async read(turnId) {
      return rows.get(turnId) ?? { state: 'gone' };
    },
    async cancel(turnId) {
      calls.push({ op: 'cancel', turnId });
      const row = rows.get(turnId);
      // A turn the journal no longer has is already gone. Cancelling it is not a refusal.
      if (!row) return;
      if (row.refuseCancel) throw new Error('cancel refused');
      if (row.stick) return;
      row.state = 'failed';
      row.cancelled = true;
      row.error = 'Cancelled';
    },
  };
}

function answer(turns, turnId, text) {
  const row = turns.rows.get(turnId);
  row.state = 'answered';
  row.text = text;
  row.finishedAt = Date.parse('2026-06-15T12:05:00.000Z');
}

async function routine(store, steps, extra = {}) {
  return store.create({
    name: 'Sort the invoices',
    steps: steps.map((prompt) => (typeof prompt === 'string' ? { prompt } : prompt)),
    when: { kind: 'tap' },
    ...extra,
  });
}

test('a step is saved with its turn id before anything is sent', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  let starts = 0;
  const guarded = {
    ...turns,
    async start(request) {
      starts += 1;
      return turns.start(request);
    },
  };
  const original = store.saveRun.bind(store);
  let sawTurn = false;
  store.saveRun = async (run) => {
    if (!sawTurn && run.steps?.[0]?.turnId) {
      assert.equal(starts, 0);
      sawTurn = true;
    }
    assert.equal(typeof run.steps[0].turnId, 'string');
    return original(run);
  };
  const runner = createAutomationRunner({ store, turns: guarded });
  const run = await runner.run(created.id);
  assert.equal(starts, 1);
  assert.equal(run.steps[0].status, 'running');
  assert.equal(run.steps[0].sessionId, `session-${run.steps[0].turnId}`);
  assert.equal(turns.calls[0].text, `File what arrived\n\n${ASK}`);
  assert.equal(turns.calls[0].title, 'Sort the invoices \u00b7 Step 1');
  const saved = await store.getRun(run.id);
  assert.equal(saved.steps[0].turnId, run.steps[0].turnId);
});

test('a failed save sends nothing', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  store.saveRun = async () => {
    throw Object.assign(new Error('The result could not be saved.'), { status: 500 });
  };
  const runner = createAutomationRunner({ store, turns });
  await assert.rejects(() => runner.run(created.id), /could not be saved/);
  assert.equal(turns.calls.length, 0);
  assert.equal((await store.listRuns()).length, 0);
});

test('a restart marks an unfinished run Interrupted and does not send it again', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived', 'Summarise it']);
  const first = fakeTurns();
  const runner = createAutomationRunner({ store, turns: first });
  const run = await runner.run(created.id);
  answer(first, run.steps[0].turnId, 'Filed.');
  await runner.check();
  const mid = await store.getRun(run.id);
  assert.equal(mid.at, 1);
  assert.equal(mid.steps[0].text, 'Filed.');
  assert.equal(mid.steps[1].status, 'running');

  const second = fakeTurns();
  const restarted = createAutomationRunner({ store, turns: second });
  await restarted.recover();
  await restarted.check();
  const settled = await store.getRun(run.id);
  assert.equal(settled.status, 'interrupted');
  assert.equal(settled.error, 'Interrupted');
  assert.equal(second.calls.length, 0);
  assert.equal(first.calls.filter((call) => call.op === 'start').length, 2);

  const again = await restarted.retryRun(run.id);
  assert.equal(again.status, 'running');
  assert.equal(again.at, 1);
  assert.equal(again.steps[0].text, 'Filed.');
  assert.notEqual(again.steps[1].turnId, mid.steps[1].turnId);
  assert.equal(second.calls.length, 1);
  assert.equal(
    second.calls[0].text,
    `Summarise it\n\nThe step before this one answered:\nFiled.\n\n${ASK}`,
  );
  await restarted.retryRun(run.id);
  assert.equal(second.calls.length, 1);
});

test('a paused run is left paused across a restart', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived', 'Summarise it']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const run = await runner.run(created.id);
  await runner.pauseRun(run.id);
  answer(turns, run.steps[0].turnId, 'Filed.');
  await runner.check();
  assert.equal((await store.getRun(run.id)).status, 'paused');
  const restarted = createAutomationRunner({ store, turns: fakeTurns() });
  await restarted.recover();
  assert.equal((await store.getRun(run.id)).status, 'paused');
});

test('stop stays unanswered until the turn is known to have ended', async (t) => {
  const store = await tempStore(t);
  let clock = 1_000;
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns, now: () => clock });
  const run = await runner.run(created.id);
  turns.rows.get(run.steps[0].turnId).stick = true;
  const stopping = await runner.stopRun(run.id);
  assert.equal(stopping.status, 'stopping');
  assert.notEqual(stopping.status, 'stopped');
  assert.equal(stopping.error, undefined);
  clock = 5_999;
  await runner.check();
  assert.equal((await store.getRun(run.id)).error, undefined);
  assert.equal((await store.getRun(run.id)).status, 'stopping');
  clock = 6_000;
  await runner.check();
  assert.equal((await store.getRun(run.id)).status, 'stopping');
  assert.equal((await store.getRun(run.id)).error, COULD_NOT_STOP);

  const row = turns.rows.get(run.steps[0].turnId);
  row.stick = false;
  row.state = 'answered';
  row.text = 'Half an answer';
  await runner.check();
  const stopped = await store.getRun(run.id);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.error, 'Stopped at step 1.');
  assert.equal(stopped.steps[0].text, 'Half an answer');
});

test('a cancel that fails does not say the routine stopped', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const run = await runner.run(created.id);
  turns.rows.get(run.steps[0].turnId).refuseCancel = true;
  const stuck = await runner.stopRun(run.id);
  assert.equal(stuck.status, 'stopping');
  assert.equal(stuck.error, COULD_NOT_STOP);
  await runner.stopRun(run.id);
  assert.equal(turns.calls.filter((call) => call.op === 'cancel').length, 2);
  assert.equal((await store.getRun(run.id)).error, COULD_NOT_STOP);
});

test('two taps on run, pause and stop each act once', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived', 'Summarise it']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const [first, second] = await Promise.allSettled([runner.run(created.id), runner.run(created.id)]);
  const ok = [first, second].find((item) => item.status === 'fulfilled');
  const denied = [first, second].find((item) => item.status === 'rejected');
  assert.equal(turns.calls.filter((call) => call.op === 'start').length, 1);
  assert.equal(denied.reason.status, 409);
  assert.equal(denied.reason.runId, ok.value.id);
  assert.equal(denied.reason.message, 'This routine is already running.');

  await Promise.all([runner.pauseRun(ok.value.id), runner.pauseRun(ok.value.id)]);
  assert.equal((await store.getRun(ok.value.id)).status, 'pausing');
  answer(turns, ok.value.steps[0].turnId, 'Filed.');
  await runner.check();
  const paused = await store.getRun(ok.value.id);
  assert.equal(paused.status, 'paused');
  assert.equal(turns.calls.filter((call) => call.op === 'start').length, 1);

  await runner.resumeRun(paused.id);
  assert.equal(turns.calls.filter((call) => call.op === 'start').length, 2);
  const live = await store.getRun(paused.id);
  turns.rows.get(live.steps[1].turnId).stick = true;
  await Promise.all([runner.stopRun(live.id), runner.stopRun(live.id)]);
  assert.equal(turns.calls.filter((call) => call.op === 'cancel').length, 2);
  assert.equal((await store.getRun(live.id)).status, 'stopping');
});

test('pause finishes the current step and resume continues at the next one', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, [
    { prompt: 'Hello {{input}}', botId: 'ada', backendId: 'hermes-1' },
    'Next {{input}}',
  ]);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  await assert.rejects(() => runner.run(created.id), (error) => error.status === 400);
  const run = await runner.run(created.id, { input: '  Ada  ' });
  assert.equal(turns.calls[0].text, 'Hello Ada');
  assert.equal(turns.calls[0].botId, 'ada');
  assert.equal(turns.calls[0].backendId, 'hermes-1');
  await runner.pauseRun(run.id);
  answer(turns, run.steps[0].turnId, 'Hello back');
  await runner.check();
  const paused = await store.getRun(run.id);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.steps[0].status, 'done');
  assert.equal(turns.calls.filter((call) => call.op === 'start').length, 1);
  await runner.resumeRun(run.id);
  assert.equal(
    turns.calls.at(-1).text,
    `Next Ada\n\nThe step before this one answered:\nHello back\n\n${ASK}`,
  );
});

test('the last step finishing while paused is the result, not another wait', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  const notices = [];
  const runner = createAutomationRunner({
    store,
    turns,
    notify: async (event) => { notices.push(event); },
  });
  const run = await runner.run(created.id);
  await runner.pauseRun(run.id);
  answer(turns, run.steps[0].turnId, 'Filed.\nSecond line');
  await runner.check();
  const done = await store.getRun(run.id);
  assert.equal(done.status, 'done');
  assert.equal(notices.length, 1);
  assert.deepEqual(notices[0], {
    trigger: 'automation',
    runId: done.id,
    name: 'Sort the invoices',
    text: 'Filed.',
    state: 'done',
    endedAt: done.endedAt,
  });
  await runner.check();
  assert.equal(notices.length, 1);
});

test('a routine that asked not to be told stays quiet unless it failed or was interrupted', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived'], { notify: false });
  const turns = fakeTurns();
  const notices = [];
  const runner = createAutomationRunner({
    store,
    turns,
    notify: async (event) => { notices.push(event); },
  });
  const run = await runner.run(created.id);
  answer(turns, run.steps[0].turnId, 'Filed.');
  await runner.check();
  assert.equal(notices.length, 0);
  const again = await runner.run(created.id);
  turns.rows.get(again.steps[0].turnId).state = 'failed';
  turns.rows.get(again.steps[0].turnId).error = 'disk full';
  await runner.check();
  assert.equal((await store.getRun(again.id)).error, 'Step 1: disk full');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].text, 'Step 1: disk full');
  assert.equal(notices[0].state, 'failed');
});

test('a notice carries the headline without its label, and a could-not keeps its words', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['Count the boxes'], { notify: true });
  const turns = fakeTurns();
  const notices = [];
  const runner = createAutomationRunner({ store, turns, notify: async (event) => { notices.push(event.text); } });
  for (const said of ['Headline: 40 boxes are left\n\nThe rest went out.', 'Could not do it: the shed was locked', 'Forty boxes.\nMore.']) {
    const run = await runner.run(created.id);
    answer(turns, run.steps[0].turnId, said);
    await runner.check();
  }
  assert.deepEqual(notices, ['40 boxes are left', 'Could not do it: the shed was locked', 'Forty boxes.']);
});

test('an empty answer is a failure and a cancelled turn nobody asked for is a failure', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived', 'Summarise it']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const run = await runner.run(created.id);
  answer(turns, run.steps[0].turnId, '   ');
  await runner.check();
  assert.equal((await store.getRun(run.id)).error, 'Step 1 gave no answer');

  const second = await runner.retryRun(run.id);
  const row = turns.rows.get(second.steps[0].turnId);
  row.state = 'failed';
  row.cancelled = true;
  row.error = 'Cancelled';
  await runner.check();
  const failed = await store.getRun(run.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /^Step 1: /);
});

test('ten minutes excludes time spent waiting on the person', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  let clock = 0;
  const runner = createAutomationRunner({
    store,
    turns,
    now: () => clock,
    stepTimeoutMs: 1_000,
  });
  const run = await runner.run(created.id);
  const row = turns.rows.get(run.steps[0].turnId);
  row.waiting = true;
  await runner.check();
  clock = 60_000;
  await runner.check();
  assert.equal((await store.getRun(run.id)).status, 'running');
  row.waiting = false;
  await runner.check();
  clock = 61_000;
  row.stick = true;
  await runner.check();
  const quiet = await store.getRun(run.id);
  assert.equal(quiet.status, 'running');
  assert.equal(quiet.error, undefined);
  clock = 66_000;
  await runner.check();
  const stuck = await store.getRun(run.id);
  assert.equal(stuck.status, 'running');
  assert.equal(stuck.error, COULD_NOT_STOP);
  row.stick = false;
  await runner.check();
  const failed = await store.getRun(run.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Step 1 took longer than 10 minutes.');
});

test('a scheduled routine that asks for input is not sent', async (t) => {
  const store = await tempStore(t);
  const created = await store.create({
    name: 'Needs a word',
    steps: [{ prompt: 'Use {{input}}' }],
    when: { kind: 'cron', cron: '0 * * * *' },
  });
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const occupied = await runner.occupy(created, { late: true, scheduled: true });
  assert.equal(occupied, null);
  assert.equal(turns.calls.length, 0);
  await assert.rejects(
    () => runner.run(created.id),
    (error) => error.status === 400 && error.message === 'Enter what this routine should use.',
  );
});

test('try it runs without a saved routine and only speaks when it fails', async (t) => {
  const store = await tempStore(t);
  const turns = fakeTurns();
  const notices = [];
  const runner = createAutomationRunner({
    store,
    turns,
    notify: async (event) => { notices.push(event); },
  });
  const run = await runner.tryIt({
    name: 'Draft',
    steps: [{ prompt: 'Say {{input}}' }],
    input: 'hello',
  });
  assert.equal(run.routineId, null);
  assert.equal((await store.list()).length, 0);
  assert.equal(turns.calls[0].text, `Say hello\n\n${ASK}`);
  answer(turns, run.steps[0].turnId, 'hello');
  await runner.check();
  assert.equal(notices.length, 0);
  assert.equal((await store.getRun(run.id)).status, 'done');
});

test('a second stop asks the turn to cancel again', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const run = await runner.run(created.id);
  turns.rows.get(run.steps[0].turnId).stick = true;
  await runner.stopRun(run.id);
  await runner.stopRun(run.id);
  assert.equal(turns.calls.filter((call) => call.op === 'cancel').length, 2);
  assert.equal((await store.getRun(run.id)).status, 'stopping');
  assert.equal((await store.getRun(run.id)).error, undefined);
});

test('a gone turn ends a stop or a timeout instead of holding a slot', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const run = await runner.run(created.id);
  turns.rows.get(run.steps[0].turnId).stick = true;
  await runner.stopRun(run.id);
  turns.rows.delete(run.steps[0].turnId);
  await runner.check();
  const stopped = await store.getRun(run.id);
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.error, 'Stopped at step 1.');
  assert.equal(await store.openRun(created.id), null);

  let clock = 0;
  const timed = createAutomationRunner({
    store,
    turns,
    now: () => clock,
    stepTimeoutMs: 1_000,
  });
  const again = await timed.run(created.id);
  clock = 1_000;
  turns.rows.delete(again.steps[0].turnId);
  await timed.check();
  const failed = await store.getRun(again.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'Step 1 took longer than 10 minutes.');
  assert.equal(await store.openRun(created.id), null);
});

function within(work, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

test('a chat that never opens does not hold up another routine', async (t) => {
  const store = await tempStore(t);
  const blocked = await routine(store, ['Wait here']);
  const other = await routine(store, ['Keep going']);
  const turns = fakeTurns();
  let releaseStart = () => {};
  const gate = new Promise((resolve) => { releaseStart = resolve; });
  const realStart = turns.start.bind(turns);
  let opened = 0;
  turns.start = async (request) => {
    opened += 1;
    if (request.text === 'Wait here') await gate;
    return realStart(request);
  };
  const runner = createAutomationRunner({ store, turns });
  const waiting = runner.run(blocked.id);
  try {
    await within(
      (async () => {
        while (opened < 1) await new Promise((done) => setTimeout(done, 10));
      })(),
      2_000,
      'the first chat did not start',
    );
    const live = await within(
      runner.run(other.id),
      2_000,
      'Stop and the next routine waited behind the open chat',
    );
    assert.equal(live.status, 'running');
    await within(runner.pauseRun(live.id), 2_000, 'Pause waited behind the open chat');
    assert.equal((await store.getRun(live.id)).status, 'pausing');
    const occupied = runner.occupy(
      { id: null, name: 'Later', steps: [{ id: 'step-1', prompt: 'Do the next one' }] },
      {},
    );
    await within(
      (async () => {
        while (opened < 3) await new Promise((done) => setTimeout(done, 10));
      })(),
      2_000,
      'the schedule waited behind the open chat',
    );
    await new Promise((done) => setTimeout(done, 20));
    const third = (await store.listRuns()).find((run) => run.name === 'Later');
    assert.ok(third);
    const stopped = await within(
      runner.stopRun(third.id),
      2_000,
      'Stop waited behind another routine opening a chat',
    );
    assert.equal(stopped.status, 'stopped');
    releaseStart();
    await waiting;
    const runs = await store.listRuns();
    for (const run of runs) {
      const turnId = run.steps?.[run.at]?.turnId;
      if (turnId && turns.rows.has(turnId) && run.status === 'running') answer(turns, turnId, 'Done');
    }
    await runner.check();
    await occupied;
  } finally {
    releaseStart();
  }
});

test('a chat that is slow to open inside a check does not hold the other routines', async (t) => {
  const store = await tempStore(t);
  const slow = await routine(store, ['First', 'Open the next chat']);
  const other = await routine(store, ['Keep going']);
  const turns = fakeTurns();
  let releaseStart = () => {};
  const gate = new Promise((resolve) => { releaseStart = resolve; });
  const realStart = turns.start.bind(turns);
  let openedSlow = false;
  turns.start = async (request) => {
    if (request.text.startsWith('Open the next chat')) {
      openedSlow = true;
      await gate;
    }
    return realStart(request);
  };
  const timers = [];
  const runner = createAutomationRunner({
    store,
    turns,
    checkMs: 1_000,
    setTimer(fn, ms) {
      const handle = { fn, ms, cleared: false };
      timers.push(handle);
      return handle;
    },
    clearTimer(handle) { handle.cleared = true; },
  });
  const slowRun = await runner.run(slow.id);
  const otherRun = await runner.run(other.id);
  answer(turns, slowRun.steps[0].turnId, 'Filed.');
  runner.start();
  assert.equal(timers.length, 1);
  const first = timers[0];
  const tick = Promise.resolve(first.fn());
  const started = Date.now();
  while (!openedSlow && Date.now() - started < 2_000) {
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.equal(openedSlow, true);
  assert.ok(timers.length >= 2, 'the next check waited for the chat to open');
  answer(turns, otherRun.steps[0].turnId, 'Done.');
  const second = Promise.resolve(timers[1].fn());
  const deadline = Date.now() + 2_000;
  let moved = null;
  while (Date.now() < deadline) {
    moved = await store.getRun(otherRun.id);
    if (moved.status === 'done') break;
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.equal(moved.status, 'done', 'the other routine did not move while a chat was opening');
  assert.equal((await store.getRun(slowRun.id)).status, 'running');
  releaseStart();
  await tick;
  await second;
});

test('a timed-out step that is retried and fails again is not cancelled at once on the next retry', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived', 'Summarise it']);
  const turns = fakeTurns();
  let clock = 0;
  const runner = createAutomationRunner({
    store,
    turns,
    now: () => clock,
    stepTimeoutMs: 1_000,
  });
  const run = await runner.run(created.id);
  answer(turns, run.steps[0].turnId, 'Filed.');
  await runner.pauseRun(run.id);
  await runner.check();
  assert.equal((await store.getRun(run.id)).status, 'paused');

  const restarted = createAutomationRunner({
    store,
    turns,
    now: () => clock,
    stepTimeoutMs: 1_000,
  });
  const resumed = await restarted.resumeRun(run.id);
  assert.equal(resumed.status, 'running');
  const stepTurn = resumed.steps[1].turnId;
  const row = turns.rows.get(stepTurn);
  row.stick = true;
  clock = 1_000;
  await restarted.check();
  clock = 6_000;
  await restarted.check();
  assert.equal((await store.getRun(run.id)).error, COULD_NOT_STOP);
  turns.rows.delete(stepTurn);
  await restarted.check();
  assert.equal((await store.getRun(run.id)).status, 'failed');

  const again = await restarted.retryRun(run.id);
  assert.equal(again.status, 'running');
  assert.notEqual(again.steps[1].turnId, stepTurn);
  await restarted.check();
  const live = await store.getRun(run.id);
  assert.equal(live.status, 'running');
  assert.equal(live.error, undefined);
  assert.equal(
    turns.calls.filter((call) => call.op === 'cancel' && call.turnId === again.steps[1].turnId).length,
    0,
  );
});

test('a retry and a new run asked for together leave one going', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const first = await runner.run(created.id);
  turns.rows.get(first.steps[0].turnId).state = 'failed';
  await runner.check();
  const [fresh, retried] = await Promise.allSettled([runner.run(created.id), runner.retryRun(first.id)]);
  const open = (await store.listRuns({ routineId: created.id })).filter((run) => run.status === 'running');
  assert.equal(open.length, 1);
  const refused = [fresh, retried].filter((one) => one.status === 'rejected');
  assert.equal(refused.length, 1);
  assert.equal(refused[0].reason.runId, open[0].id);
});

test('retry and resume refuse while another result of that routine is open', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived', 'Summarise it']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const first = await runner.run(created.id);
  turns.rows.get(first.steps[0].turnId).state = 'failed';
  turns.rows.get(first.steps[0].turnId).error = 'disk full';
  await runner.check();
  assert.equal((await store.getRun(first.id)).status, 'failed');

  const second = await runner.run(created.id);
  await assert.rejects(
    () => runner.retryRun(first.id),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.runId, second.id);
      assert.equal(error.message, 'This routine is already running.');
      return true;
    },
  );
  assert.equal((await store.getRun(first.id)).status, 'failed');
  assert.equal(turns.calls.filter((call) => call.op === 'start').length, 2);

  answer(turns, second.steps[0].turnId, 'Filed.');
  await runner.pauseRun(second.id);
  await runner.check();
  assert.equal((await store.getRun(second.id)).status, 'paused');
  const paused = await store.getRun(second.id);
  await store.saveRun({
    ...paused,
    id: 'run-other-open',
    status: 'running',
    at: 1,
    endedAt: null,
    steps: paused.steps.map((step, index) => (
      index === 1 ? { ...step, status: 'running', turnId: 'turn-other' } : step
    )),
  });
  await assert.rejects(
    () => runner.resumeRun(paused.id),
    (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.runId, 'run-other-open');
      assert.equal(error.message, 'This routine is already running.');
      return true;
    },
  );
  assert.equal((await store.getRun(paused.id)).status, 'paused');
});

test('the running step keeps the text so far', async (t) => {
  const store = await tempStore(t);
  const created = await routine(store, ['File what arrived']);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const run = await runner.run(created.id);
  turns.rows.get(run.steps[0].turnId).text = 'Filed so far';
  await runner.check();
  assert.equal((await store.getRun(run.id)).steps[0].text, 'Filed so far');
  assert.equal((await store.getRun(run.id)).status, 'running');
});
