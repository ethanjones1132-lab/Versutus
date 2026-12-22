import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPushNotifier } from '../core/push-notifier.mjs';

const fixtureToken = (id) => `ExponentPushToken[${id}]`;

function row(overrides = {}) {
  return {
    expoPushToken: fixtureToken('token-1'),
    platform: 'ios',
    timezone: 'UTC',
    enabled: true,
    richBody: false,
    botIds: [],
    quietHours: null,
    ...overrides,
  };
}

function notifierFor(rows, options = {}) {
  const sent = [];
  const notifier = createPushNotifier({
    tokens: { listEnabled: async () => rows, removeByToken: async () => false },
    send: async (messages) => { sent.push(...messages); return { ok: true }; },
    ...options,
  });
  return { notifier, sent };
}

const question = {
  trigger: 'question',
  questionId: '0123456789abcdef',
  sessionId: 'ses_x',
  botId: 'scout',
  richBody: true,
  text: 'Which colour? Red or Blue?',
};

test('a question push carries only the identifying data keys, a fixed title, and an empty body', async () => {
  const { notifier, sent } = notifierFor([row({ richBody: true, profileKey: 'profile-1' })]);

  await notifier.notify(question);

  assert.equal(sent.length, 1);
  const message = sent[0];
  assert.deepEqual(Object.keys(message.data).sort(), ['botId', 'gatewayKey', 'kind', 'questionId', 'sessionId']);
  assert.deepEqual(message.data, {
    kind: 'question',
    questionId: '0123456789abcdef',
    sessionId: 'ses_x',
    botId: 'scout',
    gatewayKey: 'profile-1',
  });
  assert.equal(message.title, 'An agent is asking');
  assert.equal(message.body, '', 'no question text in the body even for a rich-body device');
  assert.equal(message.channelId, 'approvals');
  assert.equal(message.priority, 'high');
  assert.equal('categoryId' in message, false);
  assert.equal(JSON.stringify(message).includes('Which colour?'), false);
});

test('a question without a botId or profileKey carries only kind, questionId and sessionId', async () => {
  const { notifier, sent } = notifierFor([row()]);

  await notifier.notify({ trigger: 'question', questionId: 'aaaaaaaaaaaaaaaa', sessionId: 'ses_y' });

  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].data, {
    kind: 'question',
    questionId: 'aaaaaaaaaaaaaaaa',
    sessionId: 'ses_y',
  });
  assert.equal(sent[0].body, '');
  assert.equal('categoryId' in sent[0], false);
});

test('one questionId sends at most one push, while a different questionId sends', async () => {
  const { notifier, sent } = notifierFor([row()]);

  await notifier.notify(question);
  await notifier.notify(question);
  assert.equal(sent.length, 1, 'a repeated questionId is deduped');

  await notifier.notify({ ...question, questionId: 'fedcba9876543210' });
  assert.equal(sent.length, 2, 'a distinct questionId sends');
});

test('quiet hours are pierced only when the row allows approvals through', async () => {
  const quietHours = { startMinutes: 600, endMinutes: 700 };
  const clock = { now: () => new Date(Date.UTC(2026, 8, 14, 10, 1)) }; // minute 601

  for (const allow of [false, undefined]) {
    const { notifier, sent } = notifierFor(
      [row({ quietHours, quietHoursAllowApprovals: allow })],
      clock,
    );
    await notifier.notify({ ...question, questionId: `q-${String(allow)}` });
    assert.deepEqual(sent, [], `without the exemption, ${String(allow)} stays silenced`);
  }

  const { notifier, sent } = notifierFor(
    [row({ quietHours, quietHoursAllowApprovals: true })],
    clock,
  );
  await notifier.notify(question);
  assert.equal(sent.length, 1, 'the exemption lets the question through');
  assert.equal(sent[0].data.kind, 'question');
  assert.equal(sent[0].body, '');
});

test('a question missing either questionId or sessionId sends nothing', async () => {
  const { notifier, sent } = notifierFor([row()]);

  await notifier.notify({ trigger: 'question', sessionId: 'ses_x' });
  await notifier.notify({ trigger: 'question', questionId: '0123456789abcdef' });
  await notifier.notify({ trigger: 'question' });

  assert.deepEqual(sent, []);
});
