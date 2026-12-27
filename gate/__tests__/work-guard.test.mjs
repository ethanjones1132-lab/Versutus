import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createSendGuard } from '../core/routes/work.mjs';
import { createGate } from '../core/server.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';

const chat = (id = 's1') => ({ id, backendId: 'claude-local', last_active: 1_800_000_000 });

test('a fresh desk check refuses an open chat and lets maybe pass only with evenIfOpen', async () => {
  let looks = 0;
  let state = 'open';
  let lastFresh = null;
  const guard = createSendGuard({
    desk: {
      async look({ fresh }) {
        looks += 1;
        lastFresh = fresh;
        return {};
      },
      stateOf: () => state,
    },
  });
  const open = await guardSend(guard, {});
  assert.equal(open.status, 409);
  assert.equal(open.code, 'open_at_desk');
  assert.equal(lastFresh, true, 'asked fresh, not from the five-second list cache');
  state = 'maybe';
  const maybe = await guardSend(guard, {});
  assert.equal(maybe.code, 'maybe_at_desk');
  assert.equal(await guardSend(guard, { evenIfOpen: true }), null);
  state = 'open';
  assert.equal((await guardSend(guard, { evenIfOpen: true })).code, 'open_at_desk');
  assert.equal(looks, 4);
});

test('a chat the Gate itself just created is not slowed by a second look', async () => {
  let looks = 0;
  const guard = createSendGuard({
    isOwn: (id) => id === 'fresh-phone-chat',
    desk: { async look() { looks += 1; }, stateOf: () => 'open' },
  });
  assert.equal(await guard({ backendId: 'claude-local', sessionId: 'fresh-phone-chat' }), null);
  assert.equal(looks, 0);
});

async function guardSend(guard, opts) {
  return guard({ backendId: 'claude-local', sessionId: 's1', chat: chat(), ...opts });
}

test('a chat opened at the desk between the phone’s last look and Send is never written to', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gate-work-guard-'));
  const gateHome = join(root, 'home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(new URL('../core/capabilities/provider/kind.mjs', import.meta.url),
    join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'));
  await mkdir(join(gateHome, 'config', 'environments'), { recursive: true });
  await writeFile(join(gateHome, 'config', 'environments', 'claude-local.json'), JSON.stringify({
    schemaVersion: 1, kind: 'cli-environment', id: 'claude-local', label: 'Claude Code',
    adapterId: 'claude-code', executable: { path: '/usr/bin/true' },
    protocolPreference: ['acp'], versionPolicy: { supported: '1.x', adapterRevision: '1' },
    providerRefs: [],
    workspacePolicy: { roots: [root], defaultRoot: root, defaultSandbox: 'read_only', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 },
    enabled: true,
  }));
  const sends = [];
  const copies = [];
  const backend = {
    async sendMessage(id, opts) { sends.push([id, opts?.text]); return { text: 'ok' }; },
    async copySession(id, { title }) {
      copies.push([id, title]);
      return { id: 'copy-1', title, source: 'claude-code' };
    },
  };
  const registry = {
    get: (id) => adapters.find((a) => a.adapterId === id),
    list: () => adapters,
  };
  const adapters = [{
    adapterId: 'claude-code', adapterRevision: '1', supportedCliVersions: '1.x',
    protocolVersions: { jsonl: '1' }, capabilities: ['sessions'],
    server: { transport: 'per-turn' },
    async probe() { return { state: 'ready', cliVersion: '2.1.140' }; },
    createBackend: () => backend,
  }];
  const tokens = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const token = await tokens.issue('phone', { role: 'operator', scopes: ['terminal:use', 'sessions:manage', 'chat:send'] });
  const gate = await createGate({
    root, port: 0, gateHome,
    environmentRegistry: registry,
    // The desk opens the chat after the phone last listed, before Send.
    deskRun: async (kind) => kind === 'claude'
      ? { ok: true, rows: [{ sessionId: 'desk-chat', kind: 'interactive', status: 'idle', cwd: root }] }
      : { ok: true, active: {} },
  });
  t.after(async () => { await gate.close(); await rm(root, { recursive: true, force: true }); });
  const request = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${gate.port}${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });
    return { status: response.status, ...await response.json() };
  };
  const refused = await request('POST', '/v1/chat/completions', {
    backendId: 'claude-local', sessionId: 'desk-chat',
    messages: [{ role: 'user', content: 'carry on' }],
  });
  assert.equal(refused.status, 409);
  assert.equal(refused.error.code, 'open_at_desk');
  assert.deepEqual(sends, []);
  const copy = await request('POST', '/v1/sessions/desk-chat/copy', {
    backendId: 'claude-local', title: 'Checkout total',
  });
  assert.equal(copy.status, 200);
  assert.equal(copy.title, 'Checkout total (copy)');
  assert.deepEqual(copies, [['desk-chat', 'Checkout total (copy)']]);
});
