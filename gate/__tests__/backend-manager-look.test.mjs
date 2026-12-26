import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackendManager } from '../core/cli-environments/backend-manager.mjs';
import { createNativeServer } from '../core/cli-environments/native-server.mjs';

function harness() {
  let up = false;
  let calls = 0;
  let reads = 0;
  let ensure = async () => {
    if (!up) throw new Error('refused');
    return { baseUrl: 'http://127.0.0.1:1' };
  };
  const record = { id: 'hermes', adapterId: 'hermes', enabled: true, credentialBindings: { KEY: 'key' } };
  const manager = createBackendManager({
    store: { get: async (id) => id === record.id ? record : null },
    registry: { get: () => ({ server: { transport: 'http' }, createBackend: () => ({ id: record.id }) }) },
    vault: { get: async () => { reads++; return 'value'; } },
    createServer: () => ({
      reachable: async () => up,
      ensureRunning: async () => { calls++; return ensure(); },
    }),
  });
  return { manager, up: () => { up = true; }, calls: () => calls, reads: () => reads, ensure: (fn) => { ensure = fn; } };
}

test('looking at a stopped backend starts nothing and opens no credentials', async () => {
  const h = harness();
  assert.equal(await h.manager.isAnswering('hermes'), false);
  assert.equal(await h.manager.isAnswering('missing'), false);
  assert.equal(h.calls(), 0);
  assert.equal(h.reads(), 0);
});

test('getIfAnswering is null while it is down and the backend while it is up', async () => {
  const h = harness();
  assert.equal(await h.manager.getIfAnswering('hermes'), null);
  h.up();
  assert.deepEqual(await h.manager.getIfAnswering('hermes'), { id: 'hermes' });
});

test('start ignores the remembered refusal', async () => {
  const h = harness();
  await assert.rejects(h.manager.get('hermes'), /refused/);
  await assert.rejects(h.manager.get('hermes'), /refused/);
  assert.equal(h.calls(), 1);
  await assert.rejects(h.manager.start('hermes'), /refused/);
  assert.equal(h.calls(), 2);
});

test('two starts at once are one start', async () => {
  const h = harness();
  let release;
  h.ensure(() => new Promise((resolve) => { release = resolve; }));
  const first = h.manager.start('hermes');
  const second = h.manager.start('hermes');
  assert.equal(h.manager.isStarting('hermes'), true);
  while (!release) await Promise.resolve();
  release({ baseUrl: 'http://127.0.0.1:1' });
  await Promise.all([first, second]);
  assert.equal(h.calls(), 1);
  assert.equal(h.manager.isStarting('hermes'), false);
});

test('an answer disappearing before an attach never spawns a backend', async () => {
  let answer = true;
  const server = createNativeServer({
    record: { server: { baseUrl: 'http://127.0.0.1:1' } },
    adapter: { adapterId: 'hermes', server: { healthPath: '/health' } },
    fetchImpl: async () => ({ ok: answer }),
    spawnImpl: () => assert.fail('look attempted a spawn'),
  });
  assert.equal(await server.reachable(), true);
  answer = false;
  assert.equal(await server.attachIfReachable(), null);
});
