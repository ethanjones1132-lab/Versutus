import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  QuestionService,
  QUESTION_DECLINED_MESSAGE,
} from '../core/questions/service.mjs';
import { createOpenCodeQuestionBridge } from '../core/cli-environments/opencode-questions.mjs';
import { createOpenCodeBackend } from '../core/cli-environments/backends/opencode.mjs';

const REFUSED_MESSAGE = 'This question could not be shown on the phone. Ask it in your reply instead.';
const VOICE_MESSAGE = 'The operator is on a voice call. Ask this question in your spoken reply and wait for the answer.';

function makeForm(overrides = {}) {
  return {
    id: 'frm_1',
    sessionID: 'ses_1',
    title: 'Questions',
    metadata: { kind: 'question', tool: { messageID: 'msg_1', id: 'call_1' } },
    fields: [
      {
        key: 'q0',
        title: 'Colour',
        description: 'Which colour do you want?',
        type: 'string',
        options: [
          { value: 'Red', label: 'Red', description: 'Red' },
          { value: 'Blue', label: 'Blue', description: 'Blue' },
        ],
        custom: true,
      },
    ],
    ...overrides,
  };
}

function created(form) {
  return { type: 'form.created', data: { form } };
}

function bridgeSetup(serviceOptions = {}) {
  const questions = new QuestionService(serviceOptions);
  const calls = { reply: [], cancel: [] };
  const bridge = createOpenCodeQuestionBridge({
    questions,
    backendId: 'opencode-local',
    environmentId: 'opencode-local',
  });
  bridge.setTransport({
    reply: async (...args) => { calls.reply.push(args); },
    cancel: async (...args) => { calls.cancel.push(args); },
  });
  return { questions, bridge, calls };
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test('a question form opens one record with string, multiselect and text modes', async () => {
  const { questions, bridge } = bridgeSetup();
  const form = makeForm({
    fields: [
      {
        key: 'q0',
        title: 'Colour',
        description: 'Which colour do you want?',
        type: 'string',
        options: [{ value: 'Blue', label: 'Blue', description: 'Cool' }],
        custom: true,
      },
      {
        key: 'q1',
        title: 'Tools',
        description: 'Pick tools',
        type: 'multiselect',
        options: [{ value: 'a', label: 'A', description: '' }, { value: 'b', label: 'B', description: '' }],
        custom: false,
      },
      {
        key: 'q2',
        title: 'Note',
        description: 'Write a note',
        type: 'string',
        options: [],
        custom: false,
      },
    ],
  });
  await bridge.asked(created(form), 'writer');
  const [record] = questions.list();
  assert.ok(record);
  assert.equal(record.sessionId, 'ses_1');
  assert.equal(record.botId, 'writer');
  assert.equal(record.title, 'Questions');
  assert.deepEqual(record.prompts.map((prompt) => ({
    key: prompt.key,
    header: prompt.header,
    text: prompt.text,
    mode: prompt.mode,
    allowCustom: prompt.allowCustom,
    options: prompt.options,
  })), [
    {
      key: 'q0', header: 'Colour', text: 'Which colour do you want?', mode: 'single', allowCustom: true,
      options: [{ label: 'Blue', description: 'Cool' }],
    },
    {
      key: 'q1', header: 'Tools', text: 'Pick tools', mode: 'multiple', allowCustom: false,
      options: [{ label: 'A', description: '' }, { label: 'B', description: '' }],
    },
    {
      key: 'q2', header: 'Note', text: 'Write a note', mode: 'text', allowCustom: false, options: [],
    },
  ]);
});

test('a non-question form opens nothing', async () => {
  const { questions, bridge, calls } = bridgeSetup();
  await bridge.asked(created(makeForm({ metadata: { kind: 'elicitation' } })), 'writer');
  assert.deepEqual(questions.list(), []);
  assert.deepEqual(calls, { reply: [], cancel: [] });
});

test('the same question form twice opens once', async () => {
  const { questions, bridge } = bridgeSetup();
  const event = created(makeForm());
  await bridge.asked(event, 'writer');
  await bridge.asked(event, 'writer');
  assert.equal(questions.list().length, 1);
});

test('a refused question is cancelled with the fixed message', async () => {
  const { questions, bridge, calls } = bridgeSetup();
  const form = makeForm({ title: 'T'.repeat(81) });
  await bridge.asked(created(form), 'writer');
  assert.deepEqual(questions.list(), []);
  assert.deepEqual(calls.cancel, [['ses_1', 'frm_1', REFUSED_MESSAGE]]);
});

test('a form during a voice turn opens nothing and is cancelled with the voice message', async () => {
  const { questions, bridge, calls } = bridgeSetup();
  const release = bridge.registerVoiceTurn('ses_1');
  await bridge.asked(created(makeForm()), 'writer');
  assert.deepEqual(questions.list(), []);
  assert.deepEqual(calls.cancel, [['ses_1', 'frm_1', VOICE_MESSAGE]]);
  release();
});

test('answering forwards the answer labels through the transport', async () => {
  const { questions, bridge, calls } = bridgeSetup();
  await bridge.asked(created(makeForm()), 'writer');
  const [record] = questions.list();
  assert.deepEqual(await questions.answer(record.questionId, { q0: 'Blue' }), {
    questionId: record.questionId,
    state: 'answered',
  });
  assert.deepEqual(calls.reply, [['ses_1', 'frm_1', { q0: 'Blue' }]]);
});

test('declining cancels the native form with the declined message', async () => {
  const { questions, bridge, calls } = bridgeSetup();
  await bridge.asked(created(makeForm()), 'writer');
  const [record] = questions.list();
  assert.deepEqual(await questions.decline(record.questionId), {
    questionId: record.questionId,
    state: 'declined',
  });
  assert.deepEqual(calls.cancel, [['ses_1', 'frm_1', QUESTION_DECLINED_MESSAGE]]);
});

test('form.replied withdraws the question without a native call', async () => {
  const { questions, bridge, calls } = bridgeSetup();
  await bridge.asked(created(makeForm()), 'writer');
  const [record] = questions.list();
  bridge.resolved({ type: 'form.replied', data: { id: 'frm_1', sessionID: 'ses_1', answer: { q0: 'Blue' } } });
  assert.equal(questions.get(record.questionId), null);
  assert.deepEqual(questions.list(), []);
  assert.deepEqual(calls, { reply: [], cancel: [] });
});

test('reconcile opens an unknown pending form, withdraws a missing one, and spares one first seen after mark()', async () => {
  const { questions, bridge } = bridgeSetup();
  const pending = makeForm({ id: 'frm_pending', sessionID: 'ses_1' });
  bridge.reconcile('ses_1', [pending], 'writer');
  assert.equal(questions.list().length, 1);
  assert.equal(questions.list()[0].sessionId, 'ses_1');
  assert.equal(questions.list()[0].botId, 'writer');

  bridge.reconcile('ses_1', [], 'writer');
  assert.deepEqual(questions.list(), []);

  const asOf = bridge.mark();
  await bridge.asked(created(makeForm({ id: 'frm_late' })), 'writer');
  bridge.reconcile('ses_1', [], 'writer', asOf);
  assert.equal(questions.list().length, 1, 'a form seen after the snapshot cannot be judged missing');
});

test('watch reports open and settle exactly once', async () => {
  const { questions, bridge } = bridgeSetup();
  const phases = [];
  const stop = bridge.watch(({ phase, sessionId, requestId }) => phases.push(`${phase}:${sessionId}:${requestId}`));
  await bridge.asked(created(makeForm()), 'writer');
  const [record] = questions.list();
  await questions.answer(record.questionId, { q0: 'Blue' });
  stop();
  assert.deepEqual(phases, ['open:ses_1:frm_1', 'settle:ses_1:frm_1']);
});

test('endSession withdraws that session\'s open questions only', async () => {
  const { questions, bridge } = bridgeSetup();
  await bridge.asked(created(makeForm({ id: 'frm_a', sessionID: 'ses_1' })), 'writer');
  await bridge.asked(created(makeForm({ id: 'frm_b', sessionID: 'ses_2' })), 'writer');
  assert.equal(questions.list().length, 2);
  bridge.endSession('ses_1');
  assert.deepEqual(questions.list().map((record) => record.sessionId), ['ses_2']);
});

// ─── backend wiring ─────────────────────────────────────────────────

function eventStream() {
  const encoder = new TextEncoder();
  let controller = null;
  return {
    response: {
      ok: true,
      status: 200,
      body: new ReadableStream({ start(start) { controller = start; } }),
    },
    send(event) {
      if (!controller) return;
      try {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      } catch {
        // published to nobody
      }
    },
  };
}

function backendSetup() {
  const questions = new QuestionService();
  const bridge = createOpenCodeQuestionBridge({
    questions,
    backendId: 'opencode-local',
    environmentId: 'opencode-local',
  });
  const shared = eventStream();
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    const target = new URL(String(url));
    const method = init.method ?? 'GET';
    requests.push({
      method,
      path: target.pathname,
      query: target.search,
      url: String(url),
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    if (target.pathname === '/session' && method === 'GET') {
      return { ok: true, status: 200, async text() { return '<html>spa</html>'; } };
    }
    if (target.pathname === '/api/info' && method === 'GET') {
      return { ok: true, status: 200, async text() { return JSON.stringify({ version: '2.0.32' }); } };
    }
    if (target.pathname === '/api/event' && method === 'GET') {
      return shared.response;
    }
    if (target.pathname === '/api/session/ses_1/form' && method === 'GET') {
      return { ok: true, status: 200, async text() { return JSON.stringify({ data: [] }); } };
    }
    if (/^\/api\/session\/[^/]+\/form\/[^/]+(\/reply)?$/.test(target.pathname)) {
      return { ok: true, status: 204, async text() { return ''; } };
    }
    return { ok: false, status: 404, async text() { return 'not found'; } };
  };
  const backend = createOpenCodeBackend({
    baseUrl: 'http://127.0.0.1:4096',
    fetchImpl,
    questionBridge: bridge,
  });
  return { questions, bridge, backend, shared, requests };
}

function waitUntil(check, what = 'condition', timeoutMs = 2_000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (check()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error(`timed out waiting for ${what}`));
      setTimeout(tick, 5);
    };
    tick();
  });
}

function startEventStream(backend) {
  const controller = new AbortController();
  const events = [];
  const done = backend.streamEvents('ses_1', (event) => events.push(event), controller.signal);
  done.catch(() => undefined);
  return { controller, events, done };
}

test('a streamed form.created for the turn session opens a record and answering POSTs the reply', async () => {
  const { questions, backend, shared, requests } = backendSetup();
  const { controller, done } = startEventStream(backend);
  try {
    await waitUntil(() => requests.some((request) => request.path === '/api/event'), 'event subscription');
    shared.send({
      id: 'evt_1',
      type: 'form.created',
      data: { form: makeForm() },
    });
    await waitUntil(() => questions.list().length === 1, 'question record');
    const [record] = questions.list();
    await questions.answer(record.questionId, { q0: 'Blue' });
    const reply = requests.find((request) => request.path === '/api/session/ses_1/form/frm_1/reply');
    assert.ok(reply, 'reply route was called');
    assert.equal(reply.method, 'POST');
    assert.deepEqual(reply.body, { answer: { q0: 'Blue' } });
  } finally {
    controller.abort();
    await done.catch(() => undefined);
  }
});

test('declining a streamed form sends DELETE with a message', async () => {
  const { questions, backend, shared, requests } = backendSetup();
  const { controller, done } = startEventStream(backend);
  try {
    await waitUntil(() => requests.some((request) => request.path === '/api/event'), 'event subscription');
    shared.send({
      id: 'evt_2',
      type: 'form.created',
      data: { form: makeForm() },
    });
    await waitUntil(() => questions.list().length === 1, 'question record');
    const [record] = questions.list();
    await questions.decline(record.questionId);
    const cancel = requests.find((request) => request.path === '/api/session/ses_1/form/frm_1');
    assert.ok(cancel, 'cancel route was called');
    assert.equal(cancel.method, 'DELETE');
    assert.equal(cancel.query.startsWith('?message='), true);
    assert.equal(new URLSearchParams(cancel.query).get('message'), QUESTION_DECLINED_MESSAGE);
  } finally {
    controller.abort();
    await done.catch(() => undefined);
  }
});

test('a form.created for another session produces nothing', async () => {
  const { questions, backend, shared, requests } = backendSetup();
  const { controller, done } = startEventStream(backend);
  try {
    await waitUntil(() => requests.some((request) => request.path === '/api/event'), 'event subscription');
    shared.send({
      id: 'evt_3',
      type: 'form.created',
      data: { form: makeForm({ id: 'frm_other', sessionID: 'ses_other' }) },
    });
    await nextTurn();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(questions.list(), []);
  } finally {
    controller.abort();
    await done.catch(() => undefined);
  }
});

test('a voice-turn cancel that fails is retried when the form is seen again', async () => {
  const { bridge } = bridgeSetup();
  const sent = [];
  bridge.setTransport({
    cancel: async (...args) => {
      sent.push(args);
      if (sent.length === 1) throw new Error('socket hang up');
    },
  });
  bridge.registerVoiceTurn('ses_1');
  await bridge.asked(created(makeForm()), 'writer');
  bridge.reconcile('ses_1', [makeForm()], 'writer');
  await nextTurn();
  assert.equal(sent.length, 2);
  bridge.reconcile('ses_1', [makeForm()], 'writer');
  await nextTurn();
  assert.equal(sent.length, 2, 'a cancel that worked is not sent again');
});

test('the turn is held while an unopened form is being cancelled', async () => {
  const { bridge } = bridgeSetup();
  const seen = [];
  let release;
  bridge.watch(({ phase, sessionId, requestId }) => seen.push([phase, sessionId, requestId]));
  bridge.setTransport({ cancel: () => new Promise((resolve) => { release = resolve; }) });
  bridge.registerVoiceTurn('ses_1');
  const asking = bridge.asked(created(makeForm()), 'writer');
  await nextTurn();
  assert.deepEqual(seen, [['open', 'ses_1', 'frm_1']]);
  release();
  await asking;
  assert.deepEqual(seen, [['open', 'ses_1', 'frm_1'], ['settle', 'ses_1', 'frm_1']]);
});
