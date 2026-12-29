import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createGate } from '../core/server.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';

// The real Gate, so the brief's sources are the ones it serves.
async function harness(t) {
  const root = await mkdtemp(join(tmpdir(), 'gate-brief-'));
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url)), join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  const gate = await createGate({
    root, gateHome: join(root, '.gate-home'), port: 0, voiceWarmStart: false, relayUrl: null,
    environmentRegistry: { get() { return null; }, list() { return []; } },
  });
  t.after(async () => { await gate.close(); await rm(root, { recursive: true, force: true }); });
  const devices = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const token = await devices.issue('phone-a', { role: 'operator', scopes: [] });
  async function call(path, { method = 'GET', body, auth = token } = {}) {
    const response = await fetch(`http://127.0.0.1:${gate.port}${path}`, {
      method, headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }
  return { call };
}

test('the brief is read from the Gate’s own records', async (t) => {
  const { call } = await harness(t);
  const { status, body } = await call('/v1/brief?tz=America%2FChicago');
  assert.equal(status, 200);
  assert.deepEqual([body.waiting, body.today, body.notes], [[], [], []]);
  assert.deepEqual([body.overnight.total, body.overnight.failed, body.overnight.unreadable], [0, 0, false]);
  assert.equal(body.at - body.since > 0, true);
});

test('a phone turns its own brief on, and reads the choice back', async (t) => {
  const { call } = await harness(t);
  assert.deepEqual((await call('/v1/alerts')).body.brief, { on: false, at: 420 });
  const saved = await call('/v1/alerts/brief', { method: 'PUT', body: { on: true, at: 390 } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.brief, { on: true, at: 390 });
  assert.equal((await call('/v1/alerts/brief', { method: 'PUT', body: { on: true } })).status, 400);
});

test('the brief needs a signed-in phone', async (t) => {
  const { call } = await harness(t);
  assert.equal((await call('/v1/brief', { auth: null })).status, 401);
});
