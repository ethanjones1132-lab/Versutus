import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DeviceTokenStore } from '../core/device-tokens.mjs';
import { createGate } from '../core/server.mjs';

async function boot(t) {
  const root = await mkdtemp(join(tmpdir(), 'gate-question-rpc-'));
  const store = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const tokens = {
    full: await store.issue('phone-full', { role: 'operator', scopes: ['runs:start'] }),
    narrow: await store.issue('phone-narrow', { role: 'operator', scopes: ['chat:read'] }),
  };
  const gate = await createGate({ root, port: 0 });
  // Closed first: a Gate still writing its home keeps the folder from going.
  t.after(async () => {
    await gate.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { gate, tokens };
}

function rpc(gate, method, params, token) {
  return fetch(`http://127.0.0.1:${gate.port}/v1/capabilities/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ method, params }),
  });
}

test('the manifest lists all three question RPC methods', async (t) => {
  const { gate } = await boot(t);
  const response = await fetch(`http://127.0.0.1:${gate.port}/.well-known/gateway.json`);
  assert.equal(response.status, 200);
  const manifest = await response.json();
  for (const method of ['questions.pending', 'question.answer', 'question.decline']) {
    assert.ok(manifest.rpcMethods.includes(method), `manifest must list ${method}`);
  }
});

test('questions.pending returns an empty list on a fresh Gate', async (t) => {
  const { gate, tokens } = await boot(t);
  const response = await rpc(gate, 'questions.pending', {}, tokens.full);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.result, { questions: [] });
});

test('question.answer and question.decline fail closed on an unknown id', async (t) => {
  const { gate, tokens } = await boot(t);
  for (const method of ['question.answer', 'question.decline']) {
    const params = method === 'question.answer'
      ? { questionId: 'deadbeefdeadbeef', answer: { q0: 'Red' } }
      : { questionId: 'deadbeefdeadbeef' };
    const response = await rpc(gate, method, params, tokens.full);
    assert.equal(response.status, 404, `${method} must answer 404`);
    const body = await response.json();
    assert.equal(body.error.code, 'unknown_question', `${method} must carry unknown_question`);
  }
});

test('a device without runs:start cannot answer or decline a question', async (t) => {
  const { gate, tokens } = await boot(t);
  for (const [method, params] of [
    ['question.answer', { questionId: 'deadbeefdeadbeef', answer: { q0: 'Red' } }],
    ['question.decline', { questionId: 'deadbeefdeadbeef' }],
  ]) {
    const response = await rpc(gate, method, params, tokens.narrow);
    assert.equal(response.status, 403, `${method} must be refused`);
    const body = await response.json();
    assert.equal(body.error.code, 'scope_required', `${method} must carry scope_required`);
    assert.match(body.error.message, /runs:start/);
  }
});
