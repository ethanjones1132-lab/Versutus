import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPushNotifier } from '../core/push-notifier.mjs';

function notifier() {
  const sent = [];
  const rows = ['one', 'two'].map((id) => ({ deviceId: id, enabled: true, expoPushToken: id, richBody: true }));
  const push = createPushNotifier({
    tokens: { listEnabled: () => rows, removeByToken() {}, get: (id) => rows.find((row) => row.deviceId === id) },
    send(messages) { sent.push(...messages); return { ok: true }; },
  });
  return { push, sent };
}

test('every phone gets its own plan notice, once', async () => {
  const { push, sent } = notifier();
  const event = { trigger: 'usage', planId: 'chatgpt', limitId: 'week', kind: 'nearlyOut', resetsAt: '2026-12-26T00:00:00.000Z', title: 'ChatGPT is nearly out', text: 'Week' };
  await push.notify({ ...event, deviceId: 'one' });
  await push.notify({ ...event, deviceId: 'two' });
  await push.notify({ ...event, deviceId: 'two' });
  assert.deepEqual(sent.map((message) => message.to), ['one', 'two']);
});

test('a routine tried again tells its second ending too', async () => {
  const { push, sent } = notifier();
  const event = { trigger: 'automation', runId: 'r1', name: 'Mail', text: 'No', state: 'failed' };
  await push.notify({ ...event, endedAt: '2026-12-24T08:00:00.000Z' });
  await push.notify({ ...event, endedAt: '2026-12-24T08:00:00.000Z' });
  await push.notify({ ...event, endedAt: '2026-12-24T09:00:00.000Z' });
  assert.equal(sent.filter((message) => message.to === 'one').length, 2);
});

test('a plan notice held back by quiet hours can still be told afterwards', async () => {
  const sent = [];
  let hour = 23;
  const row = { deviceId: 'one', enabled: true, expoPushToken: 'one', timezone: 'UTC', quietHours: { startMinutes: 1320, endMinutes: 420 } };
  const push = createPushNotifier({
    tokens: { listEnabled: () => [row], removeByToken() {}, get: () => row },
    send(messages) { sent.push(...messages); return { ok: true }; },
    now: () => new Date(Date.UTC(2026, 11, 24, hour)),
  });
  const event = { trigger: 'usage', deviceId: 'one', planId: 'chatgpt', limitId: 'week', kind: 'tellMe', title: 'ChatGPT has room again', text: '' };
  assert.equal((await push.notify(event)).sent, 0);
  assert.equal(sent.length, 0);
  hour = 9;
  await push.notify(event);
  assert.equal(sent.length, 1);
});
