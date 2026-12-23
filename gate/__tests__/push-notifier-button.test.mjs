import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPushNotifier } from '../core/push-notifier.mjs';

test('button notices go only to the pressing phone and never include the command', async () => {
  const sent = [];
  const tokens = {
    listEnabled: () => { throw new Error('must address only the owner'); },
    removeByToken() {},
    get: id => ({ enabled: true, expoPushToken: id, richBody: id === 'two' }),
  };
  const push = createPushNotifier({ tokens, send(messages) { sent.push(...messages); return { ok: true }; } });
  const event = { trigger: 'button', name: 'Run tests', runId: 'a', command: 'secret', text: 'secret', state: 'done' };
  await push.notify({ ...event, deviceId: 'one' });
  await push.notify({ ...event, deviceId: 'two' });
  await push.notify({ ...event, deviceId: 'two', state: 'failed', runId: 'b' });
  await push.notify({ ...event, deviceId: 'one', state: 'unknown', runId: 'c' });
  assert.deepEqual(sent.map(m => m.to), ['one', 'two', 'two', 'one']);
  assert.equal(sent[0].title, 'Run tests finished');
  assert.equal(sent[2].title, 'Run tests failed');
  assert.equal(sent[3].title, 'Run tests · outcome unknown');
  assert.ok(!sent[0].body);
  assert.deepEqual(sent[0].data, { kind: 'button', runId: 'a' });
  assert.doesNotMatch(JSON.stringify(sent), /secret/);
});
