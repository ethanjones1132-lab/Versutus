import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ApprovalService } from '../core/cli-environments/approvals.mjs';
import { QuestionService } from '../core/questions/service.mjs';
import { createTurnJournal } from '../core/turns/turn-journal.mjs';
import { createAutomationTurns, AUTOMATION_CALLER_ID } from '../core/automations/turns.mjs';

test.before(() => {
  process.env.TZ = 'UTC';
});

async function until(read, ms = 4000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, 10));
  }
}

function prompt() {
  return [{ key: 'pick', header: 'Pick', text: 'Which file?', mode: 'single', options: [{ label: 'A' }] }];
}

async function harness(t) {
  const dir = await mkdtemp(join(tmpdir(), 'gate-automation-turns-'));
  const journal = createTurnJournal({ dir });
  const approvals = new ApprovalService();
  const questions = new QuestionService();
  t.after(async () => {
    approvals.close();
    questions.close();
    await journal.close();
    await rm(dir, { recursive: true, force: true });
  });
  return { dir, journal, approvals, questions };
}

test('a step tells the Bot nobody is there to answer for it', async (t) => {
  const { journal, approvals, questions } = await harness(t);
  let asked = null;
  const backend = {
    async createSession() { return { id: 'sess-2' }; },
    async sendMessage(_sessionId, input) { asked = input; return { text: 'Done.' }; },
  };
  const turns = createAutomationTurns({
    journal, approvals, questions,
    resolveBackend: async () => ({ backend, backendId: 'codex-local' }),
  });
  await turns.start({ backendId: 'codex-local', title: 'Nightly', text: 'Sort it', turnId: 'turn-2' });
  await until(() => asked);
  assert.equal(asked.unattended, true);
});

test('a step says which tool and Bot ran it, so what it changed can be listed', async (t) => {
  const { journal, approvals, questions } = await harness(t);
  let asked = null;
  const turns = createAutomationTurns({
    journal, approvals, questions,
    resolveBackend: async () => ({ backend: { async createSession() { return { id: 's' }; } }, backendId: 'codex-local', botId: 'ada' }),
    async runTurn(_backend, _sessionId, _input, options) { asked = options; return { hasContent: true, text: 'Done.' }; },
  });
  await turns.start({ title: 'Nightly', text: 'Sort it', turnId: 'turn-note' });
  await until(() => asked);
  assert.deepEqual(asked.noteAs, { environmentId: 'codex-local', botId: 'ada', owner: AUTOMATION_CALLER_ID });
});

test('a step is journaled before the Bot is asked, and the answer is the same turn', async (t) => {
  const { journal, approvals, questions } = await harness(t);
  let release = () => {};
  let journalOpen = false;
  let sessionSeen = null;
  const backend = {
    async createSession({ title }) {
      assert.equal(title, 'Sort the invoices · Step 1');
      return { id: 'sess-1', title };
    },
    async sendMessage(sessionId, input) {
      sessionSeen = sessionId;
      const row = await journal.get(AUTOMATION_CALLER_ID, 'turn-1');
      journalOpen = row?.status === 'running';
      return new Promise((resolve) => {
        release = () => resolve({ text: 'Filed.\nThe rest' });
        if (input.signal?.aborted) release();
        else input.signal?.addEventListener('abort', () => release(), { once: true });
      });
    },
  };
  const turns = createAutomationTurns({
    journal,
    approvals,
    questions,
    resolveBackend: async () => ({ backend, backendId: 'hermes-1', botId: 'ada' }),
  });
  const started = await turns.start({
    botId: 'ada',
    backendId: 'hermes-1',
    title: 'Sort the invoices · Step 1',
    text: 'File what arrived',
    turnId: 'turn-1',
  });
  assert.equal(started.sessionId, 'sess-1');
  await until(() => sessionSeen);
  assert.equal(journalOpen, true);
  const pending = await approvals.normalize({
    type: 'workspace_write',
    runId: 'sess-1',
    environmentId: 'hermes-1',
    operation: 'edit',
    summary: 'Edit a file',
  });
  assert.equal(pending.decision, 'pending');
  await approvals.normalize({
    type: 'workspace_write',
    runId: 'someone-else',
    environmentId: 'hermes-1',
    operation: 'edit',
    summary: 'Edit another file',
  });
  const waiting = await turns.read('turn-1');
  assert.equal(waiting.state, 'running');
  assert.equal(waiting.waiting, true);
  await approvals.decide(pending.approvalId, 'deny');
  assert.equal((await turns.read('turn-1')).waiting, false);
  questions.open({
    sessionId: 'sess-1',
    title: 'Which one',
    prompts: prompt(),
    reply: async () => {},
    cancel: async () => {},
  });
  assert.equal((await turns.read('turn-1')).waiting, true);
  questions.close();
  assert.equal((await turns.read('turn-1')).waiting, false);

  release();
  const answered = await until(async () => {
    const row = await turns.read('turn-1');
    return row.state === 'answered' ? row : null;
  });
  assert.equal(answered.text, 'Filed.\nThe rest');
  assert.equal(answered.sessionId, 'sess-1');
});

test('cancel asks the Bot to stop and the turn stays running until that ask lands', async (t) => {
  const { journal, approvals, questions } = await harness(t);
  let signal = null;
  let entered = false;
  const backend = {
    async createSession() {
      return { id: 'sess-2', title: 'Step' };
    },
    async sendMessage(_sessionId, input) {
      signal = input.signal;
      entered = true;
      return new Promise((resolve) => {
        const finish = () => resolve({ text: '' });
        if (input.signal?.aborted) finish();
        else input.signal?.addEventListener('abort', finish, { once: true });
      });
    },
  };
  const turns = createAutomationTurns({
    journal,
    approvals,
    questions,
    resolveBackend: async () => ({ backend, backendId: 'hermes-1', botId: 'ada' }),
  });
  await turns.start({ title: 'Step', text: 'Keep going', turnId: 'turn-2' });
  await until(() => entered);
  const before = await turns.read('turn-2');
  assert.equal(before.state, 'running');
  await turns.cancel('turn-2');
  assert.equal(signal.aborted, true);
  const ended = await until(async () => {
    const row = await turns.read('turn-2');
    return row.state === 'running' ? null : row;
  });
  assert.equal(ended.cancelled, true);
  assert.notEqual(ended.state, 'running');
});

test('cancel returns once the abort is sent when the Bot ignores it', async (t) => {
  const { journal, approvals, questions } = await harness(t);
  let signal = null;
  let release = () => {};
  const backend = {
    async createSession() {
      return { id: 'sess-stuck', title: 'Step' };
    },
  };
  const timers = [];
  const turns = createAutomationTurns({
    journal,
    approvals,
    questions,
    resolveBackend: async () => ({ backend, backendId: 'hermes-1', botId: 'ada' }),
    runTurn(_backend, _sessionId, _input, options) {
      signal = options.signal;
      return new Promise((resolve) => {
        release = () => resolve({ hasContent: true, text: 'late' });
      });
    },
    setTimer(fn, ms) {
      const handle = { fn, ms, cleared: false };
      timers.push(handle);
      return handle;
    },
    clearTimer(handle) { handle.cleared = true; },
  });
  await turns.start({ title: 'Step', text: 'Keep going', turnId: 'turn-stuck' });
  await until(() => signal);
  let settled = false;
  const pending = turns.cancel('turn-stuck').then(() => { settled = true; });
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(signal.aborted, true);
  assert.equal(settled, false);
  const wait = timers.find((item) => item.ms === 1_000 && !item.cleared);
  assert.ok(wait, 'cancel did not limit the wait to 1 second');
  wait.fn();
  await pending;
  assert.equal(settled, true);
  assert.equal((await turns.read('turn-stuck')).state, 'running');
  release();
  const ended = await until(async () => {
    const row = await turns.read('turn-stuck');
    return row.state === 'running' ? null : row;
  });
  assert.equal(ended.cancelled, true);
  assert.equal(ended.state, 'failed');
});

test('a chat that does not open within 30 seconds fails and a late open is not used', async (t) => {
  const { journal, approvals, questions } = await harness(t);
  let sent = false;
  let late = () => {};
  const backend = {
    createSession() {
      return new Promise((resolve) => { late = () => resolve({ id: 'late-session' }); });
    },
    async sendMessage() {
      sent = true;
      return { text: 'should not be sent' };
    },
  };
  const timers = [];
  const turns = createAutomationTurns({
    journal,
    approvals,
    questions,
    resolveBackend: async () => ({ backend, backendId: 'hermes-1', botId: 'ada' }),
    setTimer(fn, ms) {
      const handle = { fn, ms };
      timers.push(handle);
      return handle;
    },
    clearTimer(handle) { handle.cleared = true; },
  });
  const pending = turns.start({ title: 'Step', text: 'File what arrived', turnId: 'turn-late' });
  const armed = Date.now() + 1_000;
  while (timers.length < 1 && Date.now() < armed) {
    await new Promise((done) => setTimeout(done, 5));
  }
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 30_000);
  timers[0].fn();
  await assert.rejects(pending, (error) => {
    assert.equal(error.message, 'The Bot did not open a chat for this step.');
    return true;
  });
  late();
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(sent, false);
  assert.equal((await turns.read('turn-late')).state, 'gone');
});
