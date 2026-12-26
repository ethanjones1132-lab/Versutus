import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, copyFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createGate } from '../core/server.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';
import { createAlertStore } from '../core/alerts/store.mjs';
import { CHECK_MS } from '../core/alerts/watch.mjs';

test('one stopped, back, failed, missed and finished notice through a Gate restart', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gate-alerts-end-to-end-'));
  const gateHome = join(root, '.gate-home');
  let gate;
  let answering = true;
  const base = Date.parse('2026-12-26T12:00:00Z');
  let clock = base;
  const time = (minute) => new Date(base + minute * CHECK_MS).toISOString();
  const jobs = [
    { id: 'failure', name: '[bot:default] Evening maintenance', schedule: '0 20 * * *', enabled: true, last_run_at: time(-60), last_status: 'ok', next_run_at: time(480) },
    { id: 'missed', name: 'Afternoon maintenance', schedule: '20 12 * * *', enabled: true, last_run_at: time(-1440), last_status: 'ok', next_run_at: time(20) },
    { id: 'finish', name: '[bot:default] Daily report', schedule: '55 12 * * *', enabled: true, last_run_at: time(-60), last_status: 'ok', next_run_at: time(55) },
  ];
  const requests = [];
  const hermes = createServer((req, res) => {
    requests.push(req.url);
    res.setHeader('Content-Type', 'application/json');
    if (!answering) { res.writeHead(503); res.end('{}'); return; }
    if (req.url === '/health') res.end('{"status":"healthy"}');
    else if (req.url === '/api/bots') res.end(JSON.stringify([{ id: 'default', displayName: 'Default', routable: true }]));
    else if (req.url === '/api/jobs') res.end(JSON.stringify(jobs));
    else { res.writeHead(404); res.end('{}'); }
  });
  hermes.listen(0, '127.0.0.1');
  await once(hermes, 'listening');
  t.after(async () => {
    await gate?.close();
    hermes.closeAllConnections();
    await new Promise((resolve) => hermes.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const upstream = `http://127.0.0.1:${hermes.address().port}`;
  const json = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Stand-in Hermes did not answer');
    return response.json();
  };
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url)), join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  const envDir = join(gateHome, 'config', 'environments');
  await mkdir(envDir, { recursive: true });
  await writeFile(join(envDir, 'hermes.json'), JSON.stringify({
    schemaVersion: 1, kind: 'cli-environment', id: 'hermes', label: 'Hermes',
    adapterId: 'hermes', executable: { path: join(root, 'stand-in') }, protocolPreference: ['http'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' }, providerRefs: [],
    workspacePolicy: { roots: [root], defaultRoot: root, defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 }, enabled: true,
  }));
  const adapter = {
    adapterId: 'hermes', adapterRevision: '1', supportedCliVersions: '1.x',
    protocolVersions: { http: '1' }, capabilities: ['sessions', 'cron'],
    server: { defaultPort: hermes.address().port, healthPath: '/health', args: () => [], portFromOutput: () => null },
    async probe() { return { state: 'ready', cliVersion: '1.0.0', protocol: 'http' }; },
    createBackend({ baseUrl }) {
      return {
        listBots: () => json(`${baseUrl}/api/bots`),
        listJobs: () => json(`${baseUrl}/api/jobs`),
        forBot() { return this; },
      };
    },
  };
  const received = [];
  let starts = 0;
  const realInterval = globalThis.setInterval;
  let tick;
  // Capture the production watcher's minute callback, leaving other Gate
  // timers on real time. The clock moves only between completed checks.
  t.mock.method(globalThis, 'setInterval', (fn, ms, ...args) => {
    if (ms === CHECK_MS && String(fn).includes('void tick()')) {
      tick = fn;
      return realInterval(fn, 2_147_483_647, ...args);
    }
    return realInterval(fn, ms, ...args);
  });
  t.mock.method(Date, 'now', () => clock);
  const startGate = () => createGate({
    root, gateHome, port: 0, voiceWarmStart: false, relayUrl: null,
    usageAlerts: { start: async () => {}, stop() {} },
    environmentRegistry: { get: () => adapter, list: () => [adapter] },
    backendServerFactory: () => ({
      reachable: async () => (await fetch(`${upstream}/health`)).ok,
      attachIfReachable: async () => answering ? { baseUrl: upstream, attached: true } : null,
      ensureRunning: async () => { starts += 1; throw new Error('Stand-in cannot be started'); },
      stop: async () => {},
      isOwned: () => false,
    }),
    pushFetch: async (url, init) => {
      assert.match(url, /\/push\/(send|getReceipts)$/);
      if (url.endsWith('/send')) {
        const messages = JSON.parse(init.body);
        received.push(...messages);
        return Response.json({ data: messages.map(() => ({ status: 'ok' })) });
      }
      return Response.json({ data: {} });
    },
  });
  gate = await startGate();
  assert.equal(typeof tick, 'function');
  const deviceStore = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const token = await deviceStore.issue('phone', { role: 'operator', scopes: ['routines:manage'] });
  async function call(path, method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${gate.port}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const rpc = (method, params) => call('/v1/capabilities/rpc', 'POST', { method, params });
  await rpc('notifications.register', { expoPushToken: 'ExponentPushToken[stand-in]', platform: 'android', timezone: 'UTC', profileKey: 'pc' });
  await rpc('notifications.preferences.set', { enabled: true, richBody: true });
  await call('/v1/alerts/finished', 'PUT', { key: 'backend:hermes:finish', on: true });
  const store = createAlertStore({ gateHome });
  async function check(minute, up, expected) {
    answering = up;
    clock = base + minute * CHECK_MS;
    // A check writes the health first, then the phone's delivery ledger.
    // Wait for both before moving the clock or restarting the Gate.
    for (let attempt = 0; attempt < 200; attempt += 1) {
      tick();
      await delay(15);
      const state = await store.read();
      const told = Object.values(state?.phones.phone?.told ?? {}).filter((at) => at > 0);
      if (state?.hermes.hermes?.lastCheckAt === clock && told.length === expected) {
        assert.equal(received.length, expected);
        return;
      }
    }
    assert.fail(`Check at minute ${minute} did not settle with ${expected} notices`);
  }
  await check(0, true, 0);
  await check(1, false, 0);
  await check(2, true, 0);
  const beforeStop = requests.filter((url) => url === '/api/jobs').length;
  for (let i = 3; i <= 8; i += 1) await check(i, false, i === 8 ? 1 : 0);
  assert.equal(requests.filter((url) => url === '/api/jobs').length, beforeStop);
  assert.equal((await call('/v1/alerts/now')).hermes[0].state, 'down');
  await gate.close();
  gate = undefined;
  gate = await startGate();
  await check(9, false, 1);
  await check(10, true, 2);
  for (let i = 11; i <= 55; i += 1) {
    if (i === 15) Object.assign(jobs[0], { last_run_at: time(15), last_status: 'error' });
    if (i === 25) jobs[1].next_run_at = time(1460);
    if (i === 55) Object.assign(jobs[2], { last_run_at: time(55), next_run_at: time(1495) });
    await check(i, true, i < 15 ? 2 : i < 50 ? 3 : i < 55 ? 4 : 5);
  }
  await check(56, true, 5);
  assert.deepEqual(received.map(({ title, body, data, channelId }) => ({ title, body, data, channelId })), [
    { title: 'Hermes stopped', body: 'No answer since 12:02 PM. Its routines wait until it is back.', data: { kind: 'hermes', gatewayKey: 'pc' }, channelId: 'routine-results' },
    { title: 'Hermes is back', body: 'It was down for 8 minutes. No routines were due.', data: { kind: 'hermes', gatewayKey: 'pc' }, channelId: 'routine-results' },
    { title: 'Evening maintenance failed', body: 'Default. Tap to see why.', data: { kind: 'routine-alert', routine: 'backend:hermes:failure', gatewayKey: 'pc' }, channelId: 'routine-results' },
    { title: 'Afternoon maintenance hasn’t run', body: 'It was due at 12:20 PM.', data: { kind: 'routine-alert', routine: 'backend:hermes:missed', gatewayKey: 'pc' }, channelId: 'routine-results' },
    { title: 'Daily report finished', body: 'Default. Tap to see the result.', data: { kind: 'routine-alert', routine: 'backend:hermes:finish', gatewayKey: 'pc' }, channelId: 'routine-results' },
  ]);
  assert.equal(starts, 0);
  assert.ok(requests.includes('/api/bots'));
  assert.deepEqual((await call('/v1/alerts/now')).missed, [{ key: 'backend:hermes:missed', due: base + 20 * CHECK_MS }]);
});
