import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from '../core/server.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';
import { createAlerts } from '../core/alerts/service.mjs';

async function harness(t) {
  const root = await mkdtemp(join(tmpdir(), 'gate-alerts-'));
  const gateHome = join(root, '.gate-home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url)), join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  const starts = [];
  const alerts = createAlerts({
    gateHome, listEnvironments: async () => [{ id: 'hermes', adapterId: 'hermes', enabled: true }],
    manager: { start: (id) => { starts.push(id); return new Promise(() => {}); } },
    phones: { listRegistered: async () => [] },
  });
  const gate = await createGate({
    root, gateHome, port: 0, alerts, voiceWarmStart: false, relayUrl: null,
    environmentRegistry: { get() { return null; }, list() { return []; } },
  });
  t.after(async () => { await gate.close(); await rm(root, { recursive: true, force: true }); });
  const deviceStore = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const a = await deviceStore.issue('phone-a', { role: 'operator', scopes: ['routines:manage'] });
  const b = await deviceStore.issue('phone-b', { role: 'operator', scopes: ['terminal:use'] });
  async function call(path, method = 'GET', body, token = a) {
    const response = await fetch(`http://127.0.0.1:${gate.port}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }
  return { call, a, b, starts };
}
test('a phone reads and changes only its own switches', async (t) => {
  const { call, b } = await harness(t);
  assert.equal((await call('/v1/alerts', 'PUT', { hermes: false, failed: true, missed: false })).status, 200);
  assert.equal((await call('/v1/alerts')).body.hermes, false);
  assert.equal((await call('/v1/alerts?deviceId=phone-a', 'GET', undefined, b)).body.hermes, true);
  assert.equal((await call('/v1/alerts/finished', 'PUT', { key: 'backend:hermes:job', on: true })).status, 200);
  assert.deepEqual((await call('/v1/alerts')).body.finished, ['backend:hermes:job']);
});
test('auto-start without routines:manage is refused', async (t) => {
  const { call, b } = await harness(t);
  assert.equal((await call('/v1/alerts/auto-start', 'PUT', { on: true }, b)).status, 403);
  assert.equal((await call('/v1/alerts/auto-start', 'PUT', { on: true })).status, 200);
});
test('start answers 202 and does not wait', async (t) => {
  const { call, starts } = await harness(t);
  assert.equal((await call('/v1/alerts/start', 'POST', { id: 'hermes' })).status, 202);
  assert.deepEqual(starts, ['hermes']);
});
test('an id that is not Hermes is a 404', async (t) => {
  const { call, starts } = await harness(t);
  assert.equal((await call('/v1/alerts/start', 'POST', { id: 'other' })).status, 404);
  assert.deepEqual(starts, []);
});
