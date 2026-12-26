import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPushNotifier } from '../core/push-notifier.mjs';

function harness(richBody = true) {
  const messages = [];
  const row = { enabled: true, richBody, expoPushToken: 'fake', profileKey: 'pc', timezone: 'UTC' };
  const notifier = createPushNotifier({
    tokens: { get: async () => row, listEnabled: async () => assert.fail('broadcast'), removeByToken: async () => {} },
    send: async (batch) => { messages.push(...batch); return { ok: true, tickets: [{ status: 'ok' }] }; },
    now: () => new Date('2026-12-26T12:00Z'),
  });
  const event = { trigger: 'alert', deviceId: 'phone', noticeId: 'failed:job:1', title: 'Job failed',
    text: 'Ada. Tap to see why.', open: { kind: 'routine-alert', routine: 'backend:hermes:job' },
    prompt: 'private prompt', output: 'private output', error: 'private error' };
  return { messages, row, notify: () => notifier.notify(event) };
}
test('with message text off only the title is sent', async () => {
  const h = harness(false);
  assert.equal((await h.notify()).sent, 1);
  assert.equal(h.messages[0].title, 'Job failed');
  assert.equal(h.messages[0].body, '');
});
test('no prompt, output or error text is in any payload', async () => {
  const h = harness();
  await h.notify();
  assert.deepEqual(h.messages[0].data, { kind: 'routine-alert', routine: 'backend:hermes:job', gatewayKey: 'pc' });
  assert.equal(h.messages[0].channelId, 'routine-results');
  assert.equal(JSON.stringify(h.messages).includes('private'), false);
});
test('quiet alerts release the notifier slot', async () => {
  const h = harness();
  h.row.quietHours = { startMinutes: 0, endMinutes: 800 };
  assert.equal((await h.notify()).held, 'quiet');
  delete h.row.quietHours;
  assert.equal((await h.notify()).sent, 1);
});
test('a refused Expo ticket is retried and an accepted ticket is remembered', async () => {
  let calls = 0;
  const notifier = createPushNotifier({
    tokens: { get: async () => ({ enabled: true, expoPushToken: 'fake' }), listEnabled: async () => [], removeByToken: async () => {} },
    send: async () => ({ ok: true, tickets: [{ status: ++calls === 1 ? 'error' : 'ok' }] }),
  });
  const event = { trigger: 'alert', deviceId: 'phone', noticeId: 'stopped:hermes:1', title: 'Hermes stopped', open: { kind: 'hermes' } };
  assert.equal((await notifier.notify(event)).ok, false);
  assert.equal((await notifier.notify(event)).sent, 1);
  assert.equal((await notifier.notify(event)).sent, 1);
  assert.equal(calls, 2);
});
