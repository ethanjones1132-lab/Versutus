import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  QuestionService,
  QUESTION_DECLINED_MESSAGE,
  QUESTION_EXPIRED_MESSAGE,
} from '../core/questions/service.mjs';

const prompt = (overrides = {}) => ({
  key: 'q0',
  header: 'Colour',
  text: 'Which colour do you want?',
  mode: 'single',
  allowCustom: true,
  options: [
    { label: 'Red', description: 'Warm' },
    { label: 'Blue', description: 'Cool' },
  ],
  ...overrides,
});

const base = (overrides = {}) => ({
  adapterId: 'opencode',
  nativeId: 'frm_1',
  backendId: 'opencode-local',
  environmentId: 'opencode-local',
  botId: 'draft-checker',
  sessionId: 'ses_1',
  title: 'Questions',
  prompts: [prompt()],
  ...overrides,
});

function setup(overrides = {}, serviceOpts = {}, hooks = {}) {
  const events = [];
  const calls = { reply: [], cancel: [] };
  const service = new QuestionService({
    now: () => Date.now(),
    onOpen: (record) => events.push(['open', record.questionId]),
    ...serviceOpts,
  });
  const record = service.open({
    ...base(overrides),
    reply: async (answer) => {
      calls.reply.push(answer);
      await hooks.reply?.(answer);
    },
    cancel: async (message) => {
      calls.cancel.push(message);
      await hooks.cancel?.(message);
    },
    onSettle: (state) => events.push(['settle', state]),
  });
  return { service, record, events, calls };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

const QUESTION_SERVICE_DEADLINE = 25 * 60 * 1000;

test('open returns the wire record and fires onOpen once', () => {
  const at = Date.UTC(2026, 11, 22, 12, 0, 0);
  const { service, record, events, calls } = setup({}, { now: () => at });
  assert.equal(typeof record.questionId, 'string');
  assert.match(record.questionId, /^[0-9a-f]{16}$/);
  assert.deepEqual(record, {
    questionId: record.questionId,
    backendId: 'opencode-local',
    environmentId: 'opencode-local',
    botId: 'draft-checker',
    sessionId: 'ses_1',
    title: 'Questions',
    createdAt: new Date(at).toISOString(),
    deadlineAt: new Date(at + QUESTION_SERVICE_DEADLINE).toISOString(),
    prompts: [{
      key: 'q0',
      header: 'Colour',
      text: 'Which colour do you want?',
      mode: 'single',
      allowCustom: true,
      options: [
        { label: 'Red', description: 'Warm' },
        { label: 'Blue', description: 'Cool' },
      ],
    }],
  });
  assert.equal(service.get(record.questionId), record);
  assert.deepEqual(service.list(), [record]);
  assert.deepEqual(events, [['open', record.questionId]]);
  assert.deepEqual(calls, { reply: [], cancel: [] });
});

test('open refuses past every hard limit and lists nothing', () => {
  const longLabel = 'L'.repeat(201);
  const cases = [
    { prompts: Array.from({ length: 9 }, (_, i) => prompt({ key: `q${i}` })) },
    { prompts: [prompt({ options: Array.from({ length: 13 }, (_, i) => ({ label: `O${i}`, description: '' })) })] },
    { prompts: [prompt({ options: [{ label: longLabel, description: '' }] })] },
    { prompts: [] },
    { title: 'T'.repeat(81) },
    { prompts: [prompt({ header: 'H'.repeat(81) })] },
    { prompts: [prompt({ text: 'X'.repeat(2001) })] },
    { prompts: [prompt({ mode: 'bogus' })] },
  ];
  for (const overrides of cases) {
    const events = [];
    const service = new QuestionService({ onOpen: (record) => events.push(record.questionId) });
    assert.equal(service.open({ ...base(overrides), reply: async () => {}, cancel: async () => {} }), null);
    assert.deepEqual(service.list(), []);
    assert.deepEqual(events, []);
  }
});

test('long descriptions are cut at 500 while labels are kept whole', () => {
  const label = 'L'.repeat(200);
  const description = 'D'.repeat(600);
  const text = 'T'.repeat(1200);
  const { record } = setup({
    prompts: [prompt({ text, options: [{ label, description }] })],
  });
  assert.equal(record.prompts[0].text.length, 1200, 'the question itself is never cut');
  assert.equal(record.prompts[0].options[0].description.length, 500);
  assert.equal(record.prompts[0].options[0].label, label);
});

test('answer forwards the exact answer to reply and settles answered', async () => {
  const { service, record, events, calls } = setup();
  const answer = { q0: 'Red' };
  assert.deepEqual(await service.answer(record.questionId, answer), { questionId: record.questionId, state: 'answered' });
  assert.deepEqual(calls.reply, [answer]);
  assert.deepEqual(calls.cancel, []);
  assert.deepEqual(events, [['open', record.questionId], ['settle', 'answered']]);
  assert.equal(service.get(record.questionId), null);
  assert.deepEqual(service.list(), []);
});

test('every bad answer shape is 400, leaves the question open and never calls reply', async () => {
  const { service, record, events, calls } = setup({
    prompts: [
      prompt({ key: 'q0', allowCustom: false }),
      prompt({ key: 'q1', header: 'Tools', text: 'Pick tools', mode: 'multiple', allowCustom: true,
        options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }),
      prompt({ key: 'q2', header: 'Note', text: 'Write a note', mode: 'text', allowCustom: false, options: [] }),
    ],
  });
  const bad = [
    undefined,
    null,
    [],
    { q0: 'Red', q1: ['A'], q2: 'note', extra: 'x' },
    { q0: 'Red', q1: ['A'] },
    { q0: 'Green', q1: ['A'], q2: 'note' },
    { q0: '', q1: ['A'], q2: 'note' },
    { q0: 'x'.repeat(2001), q1: ['A'], q2: 'note' },
    { q0: ['Red'], q1: ['A'], q2: 'note' },
    { q0: 'Red', q1: [], q2: 'note' },
    { q0: 'Red', q1: 'A', q2: 'note' },
    { q0: 'Red', q1: ['A', 'A'], q2: 'note' },
    { q0: 'Red', q1: ['Custom', 'Another'], q2: 'note' },
    { q0: 'Red', q1: [''], q2: 'note' },
    { q0: 'Red', q1: ['x'.repeat(2001)], q2: 'note' },
    { q0: 'Red', q1: ['A'], q2: '' },
    { q0: 'Red', q1: ['A'], q2: 'x'.repeat(2001) },
    { q0: 'Red', q1: ['A'], q2: ['note'] },
  ];
  for (const answer of bad) {
    await assert.rejects(service.answer(record.questionId, answer), (error) => (
      error.status === 400 && error.code === 'invalid_question_answer'
    ));
  }
  // One custom string alongside option labels is accepted.
  assert.deepEqual(await service.answer(record.questionId, { q0: 'Red', q1: ['A', 'Typed'], q2: 'note' }),
    { questionId: record.questionId, state: 'answered' });
  assert.equal(calls.reply.length, 1);
  assert.deepEqual(calls.reply[0], { q0: 'Red', q1: ['A', 'Typed'], q2: 'note' });
  assert.deepEqual(events, [['open', record.questionId], ['settle', 'answered']]);
});

test('allowCustom accepts one typed string on a single-choice prompt', async () => {
  const { service, record, calls } = setup();
  assert.deepEqual(await service.answer(record.questionId, { q0: 'Chartreuse' }),
    { questionId: record.questionId, state: 'answered' });
  assert.deepEqual(calls.reply, [{ q0: 'Chartreuse' }]);
});

test('typed answers on select prompts are refused when allowCustom is false', async () => {
  const { service, record, calls } = setup({
    prompts: [prompt({ allowCustom: false }), prompt({ key: 'q1', header: 'Text', text: 'Note', mode: 'text', allowCustom: true, options: [] })],
  });
  await assert.rejects(service.answer(record.questionId, { q0: 'Custom', q1: 'note' }), (error) => (
    error.status === 400 && error.code === 'invalid_question_answer'
  ));
  assert.equal(calls.reply.length, 0);
  assert.ok(service.get(record.questionId));
});

test('decline calls cancel with the declined message and settles declined', async () => {
  const { service, record, events, calls } = setup();
  assert.deepEqual(await service.decline(record.questionId), { questionId: record.questionId, state: 'declined' });
  assert.deepEqual(calls.cancel, [QUESTION_DECLINED_MESSAGE]);
  assert.deepEqual(calls.reply, []);
  assert.deepEqual(events, [['open', record.questionId], ['settle', 'declined']]);
  assert.equal(service.get(record.questionId), null);
});

test('the deadline cancels with the expired message and settles expired exactly once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { service, record, events, calls } = setup({}, { deadlineMs: 1000 });
  assert.equal(record.deadlineAt, new Date(Date.now() + 1000).toISOString());
  t.mock.timers.tick(999);
  await flush();
  assert.equal(calls.cancel.length, 0);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(calls.cancel, [QUESTION_EXPIRED_MESSAGE]);
  assert.deepEqual(events, [['open', record.questionId], ['settle', 'expired']]);
  assert.equal(service.get(record.questionId), null);
  await assert.rejects(service.answer(record.questionId, { q0: 'Red' }), (error) => (
    error.status === 404 && error.code === 'unknown_question'
  ));
});

test('withdraw settles resolved with no native call and a later answer is 404', async () => {
  const { service, record, events, calls } = setup();
  assert.deepEqual(service.withdraw(record.questionId), { questionId: record.questionId, state: 'resolved' });
  assert.deepEqual(calls, { reply: [], cancel: [] });
  assert.deepEqual(events, [['open', record.questionId], ['settle', 'resolved']]);
  await assert.rejects(service.answer(record.questionId, { q0: 'Red' }), (error) => (
    error.status === 404 && error.code === 'unknown_question'
  ));
  await assert.rejects(service.decline(record.questionId), (error) => (
    error.status === 404 && error.code === 'unknown_question'
  ));
  assert.deepEqual(calls, { reply: [], cancel: [] });
});

test('a second answer or decline while forwarding is 409', async () => {
  let resume;
  let started;
  const begin = new Promise((resolve) => { started = resolve; });
  const { service, record, events } = setup({}, {}, {
    reply: () => {
      started();
      return new Promise((resolve) => { resume = resolve; });
    },
  });
  const first = service.answer(record.questionId, { q0: 'Red' });
  await begin;
  await assert.rejects(service.answer(record.questionId, { q0: 'Blue' }), (error) => (
    error.status === 409 && error.code === 'question_decision_in_progress'
  ));
  await assert.rejects(service.decline(record.questionId), (error) => (
    error.status === 409 && error.code === 'question_decision_in_progress'
  ));
  assert.deepEqual(events, [['open', record.questionId]]);
  resume();
  assert.deepEqual(await first, { questionId: record.questionId, state: 'answered' });
  assert.deepEqual(events, [['open', record.questionId], ['settle', 'answered']]);
});

test('reply throwing 404 settles resolved and throws 404 unknown_question', async () => {
  const { service, record, events } = setup({}, {}, {
    reply: async () => { throw Object.assign(new Error('gone'), { status: 404 }); },
  });
  await assert.rejects(service.answer(record.questionId, { q0: 'Red' }), (error) => (
    error.status === 404 && error.code === 'unknown_question'
  ));
  assert.deepEqual(events, [['open', record.questionId], ['settle', 'resolved']]);
  assert.equal(service.get(record.questionId), null);
});

test('reply throwing another error keeps the question open and rethrows', async () => {
  const { service, record, events } = setup({}, {}, {
    reply: async () => { throw Object.assign(new Error('network down'), { status: 503 }); },
  });
  await assert.rejects(service.answer(record.questionId, { q0: 'Red' }), /network down/);
  assert.equal(service.get(record.questionId), record);
  assert.deepEqual(events, [['open', record.questionId]]);
});

test('withdraw during a failing reply settles resolved', async () => {
  let fail;
  let started;
  const begin = new Promise((resolve) => { started = resolve; });
  const { service, record, events } = setup({}, {}, {
    reply: () => {
      started();
      return new Promise((_resolve, reject) => { fail = reject; });
    },
  });
  const answering = service.answer(record.questionId, { q0: 'Red' });
  await begin;
  assert.equal(service.withdraw(record.questionId), null);
  fail(Object.assign(new Error('gone'), { status: 404 }));
  await assert.rejects(answering, (error) => error.status === 404 && error.code === 'unknown_question');
  assert.deepEqual(events, [['open', record.questionId], ['settle', 'resolved']]);
  assert.equal(service.get(record.questionId), null);
});

test('withdraw during a succeeding reply settles answered', async () => {
  let resume;
  let started;
  const begin = new Promise((resolve) => { started = resolve; });
  const { service, record, events } = setup({}, {}, {
    reply: () => {
      started();
      return new Promise((resolve) => { resume = resolve; });
    },
  });
  const answering = service.answer(record.questionId, { q0: 'Red' });
  await begin;
  assert.equal(service.withdraw(record.questionId), null);
  resume();
  assert.deepEqual(await answering, { questionId: record.questionId, state: 'answered' });
  assert.deepEqual(events, [['open', record.questionId], ['settle', 'answered']]);
});

test('decline with a 404 cancel settles resolved; other cancel errors keep it open', async () => {
  const first = setup({}, {}, {
    cancel: async () => { throw Object.assign(new Error('gone'), { status: 404 }); },
  });
  await assert.rejects(first.service.decline(first.record.questionId), (error) => (
    error.status === 404 && error.code === 'unknown_question'
  ));
  assert.deepEqual(first.events, [['open', first.record.questionId], ['settle', 'resolved']]);

  const second = setup({}, {}, { cancel: async () => { throw new Error('network down'); } });
  await assert.rejects(second.service.decline(second.record.questionId), /network down/);
  assert.equal(second.service.get(second.record.questionId), second.record);
  assert.deepEqual(second.events, [['open', second.record.questionId]]);
});

test('close settles every open question restarted with no native call and refuses later opens', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { service, record, events, calls } = setup({}, { deadlineMs: 1000 });
  const second = service.open({ ...base(), reply: async () => {}, cancel: async () => {}, onSettle: (state) => events.push(['settle2', state]) });
  service.close();
  assert.deepEqual(events, [
    ['open', record.questionId],
    ['open', second.questionId],
    ['settle', 'restarted'],
    ['settle2', 'restarted'],
  ]);
  assert.deepEqual(calls, { reply: [], cancel: [] });
  assert.deepEqual(service.list(), []);
  assert.equal(service.open({ ...base(), reply: async () => {}, cancel: async () => {} }), null);
  t.mock.timers.tick(60_000);
  await flush();
  assert.deepEqual(calls, { reply: [], cancel: [] });
  assert.deepEqual(events.length, 4);
});

test('a decline that fails after the question was settled elsewhere settles resolved', async () => {
  const states = [];
  let fail;
  const service = new QuestionService();
  const record = service.open({
    ...base(),
    reply: async () => {},
    cancel: () => new Promise((_resolve, reject) => { fail = reject; }),
    onSettle: (state) => states.push(state),
  });
  const declining = service.decline(record.questionId);
  service.withdraw(record.questionId);
  fail(new Error('socket hang up'));
  await assert.rejects(declining, /socket hang up/);
  assert.deepEqual(states, ['resolved']);
  assert.deepEqual(service.list(), []);
});

test('a reply that fails after the deadline passed still expires the question', async () => {
  const states = [];
  const cancelled = [];
  let fail;
  const service = new QuestionService({ deadlineMs: 5 });
  const record = service.open({
    ...base(),
    reply: () => new Promise((_resolve, reject) => { fail = reject; }),
    cancel: async (message) => { cancelled.push(message); },
    onSettle: (state) => states.push(state),
  });
  const answering = service.answer(record.questionId, { q0: 'Blue' });
  await new Promise((resolve) => setTimeout(resolve, 30));
  fail(new Error('socket hang up'));
  await assert.rejects(answering, /socket hang up/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(cancelled, [QUESTION_EXPIRED_MESSAGE]);
  assert.deepEqual(states, ['expired']);
});

test('a deadline whose cancel fails is tried again until the agent is told', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let failures = 2;
  const { service, record, events, calls } = setup({}, { deadlineMs: 1000 }, {
    cancel: () => {
      if (failures === 0) return;
      failures -= 1;
      throw Object.assign(new Error('unavailable'), { status: 503 });
    },
  });
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(calls.cancel.length, 1);
  assert.notEqual(service.get(record.questionId), null, 'a failed expiry leaves it open');
  t.mock.timers.tick(30_000);
  await flush();
  t.mock.timers.tick(30_000);
  await flush();
  assert.equal(calls.cancel.length, 3);
  assert.deepEqual(events.at(-1), ['settle', 'expired']);
  assert.equal(service.get(record.questionId), null);
});

test('a question withdrawn while its expiry is failing settles resolved', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let fail;
  const { service, record, events } = setup({}, { deadlineMs: 1000 }, {
    cancel: () => new Promise((_resolve, reject) => { fail = reject; }),
  });
  t.mock.timers.tick(1000);
  await flush();
  service.withdraw(record.questionId);
  fail(Object.assign(new Error('unavailable'), { status: 503 }));
  await flush();
  assert.deepEqual(events.at(-1), ['settle', 'resolved']);
});
