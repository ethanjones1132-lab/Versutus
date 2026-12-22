import { test } from 'node:test';
import assert from 'node:assert/strict';

import { QuestionService, QUESTION_DECLINED_MESSAGE } from '../core/questions/service.mjs';
import { createQuestionRpc } from '../core/questions/rpc.mjs';

const DEVICE = { deviceId: 'device-1' };
const BOOTSTRAP = { deviceId: null, bootstrap: true };

const call = async (methods, name, params, ctx = DEVICE) => methods[name](params, ctx);
const callWith = async (methods, name, params, ctx) => methods[name](params, ctx);

function makeQuestion(service, overrides = {}) {
  const record = service.open({
    adapterId: 'opencode',
    nativeId: 'frm_1',
    backendId: 'opencode-local',
    environmentId: 'opencode-local',
    botId: 'draft-checker',
    sessionId: 'ses_1',
    title: 'Questions',
    prompts: [{
      key: 'q0',
      header: 'Colour',
      text: 'Which colour?',
      mode: 'single',
      allowCustom: false,
      options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue', description: 'Cool' }],
    }],
    reply: async () => {},
    cancel: async () => {},
    ...overrides,
  });
  assert.ok(record);
  return record;
}

test('questions.pending lists open records', async () => {
  const questions = new QuestionService();
  const record = makeQuestion(questions);
  const { methods } = createQuestionRpc({ questions });
  assert.deepEqual(await call(methods, 'questions.pending', {}), { questions: [record] });
});

test('question.answer forwards the answer and settles the question', async () => {
  const questions = new QuestionService();
  const record = makeQuestion(questions);
  const answers = [];
  const second = makeQuestion(questions, {
    reply: async (answer) => answers.push(answer),
  });
  const { methods } = createQuestionRpc({ questions });
  assert.deepEqual(await call(methods, 'question.answer', {
    questionId: second.questionId,
    answer: { q0: 'Red' },
    backendId: 'opencode-local',
    environmentId: 'opencode-local',
    botId: 'draft-checker',
    sessionId: 'ses_1',
  }), { questionId: second.questionId, state: 'answered' });
  assert.deepEqual(answers, [{ q0: 'Red' }]);
  assert.deepEqual((await call(methods, 'questions.pending', {})).questions.map((q) => q.questionId), [record.questionId]);
});

test('question.decline cancels with the declined message', async () => {
  const questions = new QuestionService();
  const messages = [];
  const record = makeQuestion(questions, { cancel: async (message) => messages.push(message) });
  const { methods } = createQuestionRpc({ questions });
  assert.deepEqual(await call(methods, 'question.decline', { questionId: record.questionId }),
    { questionId: record.questionId, state: 'declined' });
  assert.deepEqual(messages, [QUESTION_DECLINED_MESSAGE]);
});

test('a missing questionId is 400 invalid_request', async () => {
  const { methods } = createQuestionRpc({ questions: new QuestionService() });
  for (const params of [{}, { questionId: '' }, { questionId: '   ' }, { questionId: 42 }]) {
    await assert.rejects(call(methods, 'question.answer', params), (error) => (
      error.status === 400 && error.code === 'invalid_request'
    ));
    await assert.rejects(call(methods, 'question.decline', params), (error) => (
      error.status === 400 && error.code === 'invalid_request'
    ));
  }
});

test('an unknown questionId is 404 unknown_question', async () => {
  const { methods } = createQuestionRpc({ questions: new QuestionService() });
  await assert.rejects(call(methods, 'question.answer', { questionId: 'deadbeefdeadbeef', answer: { q0: 'Red' } }),
    (error) => error.status === 404 && error.code === 'unknown_question');
  await assert.rejects(call(methods, 'question.decline', { questionId: 'deadbeefdeadbeef' }),
    (error) => error.status === 404 && error.code === 'unknown_question');
});

test('a mismatched claim is 403 question_owner_mismatch', async () => {
  const questions = new QuestionService();
  const record = makeQuestion(questions);
  const { methods } = createQuestionRpc({ questions });
  for (const params of [
    { questionId: record.questionId, answer: { q0: 'Red' }, sessionId: 'ses_other' },
    { questionId: record.questionId, answer: { q0: 'Red' }, backendId: 'other-backend' },
    { questionId: record.questionId, answer: { q0: 'Red' }, environmentId: 'other-env' },
    { questionId: record.questionId, answer: { q0: 'Red' }, botId: 'other-bot' },
  ]) {
    await assert.rejects(call(methods, 'question.answer', params), (error) => (
      error.status === 403 && error.code === 'question_owner_mismatch'
    ));
  }
  await assert.rejects(call(methods, 'question.decline', { questionId: record.questionId, sessionId: 'ses_other' }),
    (error) => error.status === 403 && error.code === 'question_owner_mismatch');
  assert.equal(questions.get(record.questionId), record);
});

test('every method requires a paired device or bootstrap', async () => {
  const questions = new QuestionService();
  const record = makeQuestion(questions);
  const { methods } = createQuestionRpc({ questions });
  for (const ctx of [undefined, {}, { deviceId: null, bootstrap: false }, { deviceId: '' }]) {
    await assert.rejects(callWith(methods, 'questions.pending', {}, ctx), (error) => (
      error.status === 403 && error.code === 'pairing_required'
    ));
    await assert.rejects(callWith(methods, 'question.answer', { questionId: record.questionId, answer: { q0: 'Red' } }, ctx),
      (error) => error.status === 403 && error.code === 'pairing_required');
    await assert.rejects(callWith(methods, 'question.decline', { questionId: record.questionId }, ctx),
      (error) => error.status === 403 && error.code === 'pairing_required');
  }
});

test('bootstrap can list, answer and decline', async () => {
  const questions = new QuestionService();
  const record = makeQuestion(questions);
  const { methods } = createQuestionRpc({ questions });
  assert.equal((await call(methods, 'questions.pending', {}, BOOTSTRAP)).questions.length, 1);
  assert.deepEqual(await call(methods, 'question.answer', { questionId: record.questionId, answer: { q0: 'Blue' } }, BOOTSTRAP),
    { questionId: record.questionId, state: 'answered' });
  const second = makeQuestion(questions);
  assert.deepEqual(await call(methods, 'question.decline', { questionId: second.questionId }, BOOTSTRAP),
    { questionId: second.questionId, state: 'declined' });
});

test('without a question service pending is empty and decisions are 501', async () => {
  const { methods } = createQuestionRpc();
  assert.deepEqual(await call(methods, 'questions.pending', {}), { questions: [] });
  await assert.rejects(call(methods, 'question.answer', { questionId: 'abc', answer: { q0: 'Red' } }),
    (error) => error.status === 501 && error.code === 'questions_unavailable');
  await assert.rejects(call(methods, 'question.decline', { questionId: 'abc' }),
    (error) => error.status === 501 && error.code === 'questions_unavailable');
});
