import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { afterEach } from 'node:test';
import { createGate } from '../core/server.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));
const roots = [];
const gates = [];

afterEach(async () => {
  await Promise.all(gates.splice(0).map((gate) => gate.close().catch(() => {})));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function until(read, ms = 8000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, 20));
  }
}

async function makeGate({ scopesByDevice = {}, pushFetch = null, texts = null, seed = null } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'gate-automations-route-'));
  roots.push(root);
  const gateHome = join(root, '.gate-home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  await mkdir(join(gateHome, 'config', 'environments'), { recursive: true });
  await writeFile(join(gateHome, 'config', 'environments', 'stub-local.json'), JSON.stringify({
    schemaVersion: 1,
    kind: 'cli-environment',
    id: 'stub-local',
    label: 'Stub',
    adapterId: 'stubcli',
    executable: { path: 'C:\\stub.exe' },
    protocolPreference: ['acp'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' },
    providerRefs: [],
    workspacePolicy: { roots: ['C:\\ws'], defaultRoot: 'C:\\ws', defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 },
    enabled: true,
  }), 'utf8');

  const deviceStore = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const tokens = {};
  for (const [deviceId, scopes] of Object.entries(scopesByDevice)) {
    tokens[deviceId] = await deviceStore.issue(deviceId, { role: 'operator', scopes });
  }

  let session = 0;
  const registry = {
    get(id) {
      if (id !== 'stubcli') throw new Error(`unknown CLI adapter "${id}"`);
      return {
        adapterId: 'stubcli',
        adapterRevision: '1',
        supportedCliVersions: '1.x',
        protocolVersions: { acp: '1' },
        capabilities: ['sessions'],
        server: { defaultPort: 1, healthPath: '/', args: () => [], portFromOutput: () => null },
        async probe() { return { state: 'ready', cliVersion: '1.0.0', protocol: 'acp' }; },
        createBackend: () => ({
          async createSession({ title }) {
            session += 1;
            return { id: `sess-${session}`, title };
          },
          async sendMessage(_sessionId, input) {
            texts?.push(input.text);
            if (String(input.text).includes('HANG')) {
              return new Promise((resolve) => {
                const finish = () => resolve({ text: 'Hanging step ended' });
                if (input.signal?.aborted) finish();
                else input.signal?.addEventListener('abort', finish, { once: true });
              });
            }
            const answer = String(input.text).includes('LONG')
              ? `START${'x'.repeat(240)}END`
              : 'ANSWER-TOKEN-routinetest';
            return { text: answer };
          },
        }),
      };
    },
    list() { return [this.get('stubcli')]; },
  };

  if (seed) await seed(gateHome);
  const gate = await createGate({
    root,
    gateHome,
    port: 0,
    environmentRegistry: registry,
    backendServerFactory: () => ({
      ensureRunning: async () => ({ baseUrl: 'http://127.0.0.1:1', attached: true }),
      stop: async () => {},
      isOwned: () => false,
    }),
    ...(pushFetch ? { pushFetch } : {}),
  });
  gates.push(gate);
  return { gate, tokens };
}

async function call(gate, path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`http://127.0.0.1:${gate.port}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token ?? gate.token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed = null;
  if (text) {
    try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
  }
  return { status: response.status, body: parsed };
}

test('the manifest names automations and a routine can be saved, copied and paused', async () => {
  const { gate } = await makeGate();
  const manifest = await call(gate, '/.well-known/gateway.json');
  assert.equal(manifest.status, 200);
  assert.equal(manifest.body.endpoints.automations, '/v1/automations');
  assert.equal(manifest.body.endpoints.jobs, undefined);

  const created = await call(gate, '/v1/automations', {
    method: 'POST',
    body: {
      name: 'Sort the invoices',
      steps: [{ prompt: 'File what arrived' }, { prompt: 'Summarise it' }],
      when: { kind: 'cron', cron: '0 * * * *' },
    },
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.name, 'Sort the invoices');
  assert.equal(typeof created.body.nextRunAt, 'string');

  const refused = await call(gate, '/v1/automations', {
    method: 'POST',
    body: {
      name: 'Needs a word',
      steps: [{ prompt: 'Use {{input}}' }],
      when: { kind: 'cron', cron: '0 * * * *' },
    },
  });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.message, 'This routine asks for input, so it can only run when you tap.');

  const listed = await call(gate, '/v1/automations');
  assert.equal(listed.body.routines.length, 1);

  const patched = await call(gate, `/v1/automations/${created.body.id}`, {
    method: 'PATCH',
    body: { name: 'Sort overnight' },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.name, 'Sort overnight');

  const paused = await call(gate, `/v1/automations/${created.body.id}/pause`, { method: 'POST', body: {} });
  assert.equal(paused.status, 200);
  assert.equal(paused.body.paused, true);
  assert.equal(paused.body.nextRunAt, null);
  const resumed = await call(gate, `/v1/automations/${created.body.id}/resume`, { method: 'POST', body: {} });
  assert.equal(resumed.body.paused, false);
  assert.equal(typeof resumed.body.nextRunAt, 'string');

  const imported = await call(gate, '/v1/automations/import', {
    method: 'POST',
    body: { routines: [{ clientId: 'phone-1', name: 'From the phone', steps: [{ prompt: 'Say hello' }], when: { kind: 'tap' } }] },
  });
  assert.equal(imported.body.results[0].status, 'created');
  const again = await call(gate, '/v1/automations/import', {
    method: 'POST',
    body: { routines: [{ clientId: 'phone-1', name: 'Changed on the phone', steps: [{ prompt: 'Say hello' }], when: { kind: 'tap' } }] },
  });
  assert.equal(again.body.results[0].status, 'kept');
  assert.equal(again.body.results[0].id, imported.body.results[0].id);

  const routines = await call(gate, '/v1/routines');
  assert.equal(routines.status, 200);
  const jobs = await call(gate, '/v1/jobs');
  assert.notEqual(jobs.status, 404);
});

test('a result keeps its answer, the list keeps only the start, and one notice goes out', async () => {
  const pushes = [];
  const pushFetch = async (url, init) => {
    const payload = JSON.parse(init.body);
    if (String(url).endsWith('/push/send')) pushes.push(payload);
    const messages = Array.isArray(payload) ? payload : [];
    return {
      ok: true,
      status: 200,
      async json() {
        if (!Array.isArray(payload)) {
          const ids = Array.isArray(payload.ids) ? payload.ids : [];
          return { data: Object.fromEntries(ids.map((id) => [id, { status: 'ok' }])) };
        }
        return { data: messages.map((message, index) => ({ status: 'ok', id: `ticket-${index}` })) };
      },
    };
  };
  const { gate } = await makeGate({ pushFetch });
  const logs = [];
  const methods = ['log', 'info', 'warn', 'error', 'debug'];
  const original = Object.fromEntries(methods.map((method) => [method, console[method]]));
  for (const method of methods) {
    console[method] = (...args) => {
      logs.push(args.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(' '));
      original[method](...args);
    };
  }
  try {
    const registered = await call(gate, '/v1/capabilities/rpc', {
      method: 'POST',
      body: {
        method: 'notifications.register',
        params: {
          expoPushToken: 'ExponentPushToken[automation-phone]',
          platform: 'ios',
          timezone: 'UTC',
          richBody: true,
          deviceId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
        },
      },
    });
    assert.equal(registered.status, 200);
    const enabled = await call(gate, '/v1/capabilities/rpc', {
      method: 'POST',
      body: {
        method: 'notifications.preferences.set',
        params: {
          enabled: true,
          richBody: true,
          deviceId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
        },
      },
    });
    assert.equal(enabled.status, 200);

    const created = await call(gate, '/v1/automations', {
      method: 'POST',
      body: {
        name: 'Sort the invoices',
        steps: [{ prompt: 'PROMPT-TOKEN-routinetest LONG' }],
        when: { kind: 'tap' },
      },
    });
    const started = await call(gate, `/v1/automations/${created.body.id}/run`, { method: 'POST', body: {} });
    assert.equal(started.status, 200);
    const done = await until(async () => {
      const row = await call(gate, `/v1/automation-runs/${started.body.id}`);
      return row.body.status === 'done' ? row.body : null;
    });
    assert.equal(done.steps[0].prompt, 'PROMPT-TOKEN-routinetest LONG');
    assert.equal(done.steps[0].text.length, 248);
    assert.equal(done.routineId, created.body.id);

    const list = await call(gate, `/v1/automations/${created.body.id}/runs`);
    assert.equal(list.body.runs[0].steps[0].prompt, undefined);
    assert.equal(list.body.runs[0].steps[0].text, undefined);
    assert.equal(list.body.runs[0].answer.length, 200);
    assert.equal(list.body.runs[0].answer.startsWith('START'), true);
    assert.equal(list.body.runs[0].answer.includes('END'), false);

    const tried = await call(gate, '/v1/automation-runs', {
      method: 'POST',
      body: { name: 'Draft', steps: [{ prompt: 'Say {{input}}' }], input: 'hello' },
    });
    assert.equal(tried.status, 200);
    assert.equal(tried.body.routineId, null);
    const triedDone = await until(async () => {
      const row = await call(gate, `/v1/automation-runs/${tried.body.id}`);
      return row.body.status === 'done' ? row.body : null;
    });
    assert.equal(triedDone.steps[0].text, 'ANSWER-TOKEN-routinetest');

    await until(() => pushes.some((batch) => batch.some((message) => message.data?.kind === 'automation')));
    const notices = pushes.flat().filter((message) => message.data?.kind === 'automation');
    assert.equal(notices.length, 1);
    assert.equal(notices[0].title, 'Sort the invoices');
    assert.equal(notices[0].channelId, 'routine-results');
    assert.equal(notices[0].data.runId, done.id);
    assert.equal(logs.some((line) => line.includes('PROMPT-TOKEN-routinetest')), false);
    assert.equal(logs.some((line) => line.includes('ANSWER-TOKEN-routinetest')), false);
  } finally {
    for (const method of methods) console[method] = original[method];
  }
});

test('deleting a running routine waits, and a second delete sees it gone', async () => {
  const texts = [];
  const { gate } = await makeGate({ texts });
  const created = await call(gate, '/v1/automations', {
    method: 'POST',
    body: { name: 'Hold', steps: [{ prompt: 'HANG this step' }], when: { kind: 'tap' } },
  });
  const started = await call(gate, `/v1/automations/${created.body.id}/run`, { method: 'POST', body: {} });
  assert.equal(started.status, 200);
  const blocked = await call(gate, `/v1/automations/${created.body.id}`, { method: 'DELETE' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.message, 'Stop it first.');
  const stopped = await call(gate, `/v1/automation-runs/${started.body.id}/stop`, { method: 'POST', body: {} });
  assert.equal(stopped.status, 200);
  assert.equal(stopped.body.status, 'stopped');
  const [first, second] = await Promise.all([
    call(gate, `/v1/automations/${created.body.id}`, { method: 'DELETE' }),
    call(gate, `/v1/automations/${created.body.id}`, { method: 'DELETE' }),
  ]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(first.body.removed, true);
  assert.equal(second.body.removed, true);
  const gone = await call(gate, `/v1/automations/${created.body.id}`);
  assert.equal(gone.status, 404);
  const runs = await call(gate, '/v1/automation-runs');
  assert.equal(runs.body.unreadable, 0);
  assert.equal(runs.body.runs.some((run) => run.id === started.body.id), false);
  assert.equal(texts.filter((text) => text.includes('HANG')).length, 1);
});

test('a damaged result is counted and left unread, and the rest still answer', async () => {
  const { gate } = await makeGate({
    seed: async (home) => {
      const runsDir = join(home, 'automations', 'runs');
      await mkdir(runsDir, { recursive: true });
      await writeFile(join(runsDir, 'broken.json'), '{ not json', 'utf8');
    },
  });
  const list = await call(gate, '/v1/automation-runs');
  assert.equal(list.status, 200);
  assert.equal(list.body.unreadable, 1);
  assert.deepEqual(list.body.runs, []);
  const created = await call(gate, '/v1/automations', {
    method: 'POST',
    body: { name: 'Still works', steps: [{ prompt: 'File what arrived' }], when: { kind: 'tap' } },
  });
  assert.equal(created.status, 200);
  const again = await call(gate, '/v1/automation-runs');
  assert.equal(again.body.unreadable, 1);
  const file = await call(gate, '/v1/automation-runs/broken');
  assert.equal(file.status, 404);
});

test('a read-only device is refused every write and can still read', async () => {
  const { gate, tokens } = await makeGate({ scopesByDevice: { reader: ['terminal:use'] } });
  const created = await call(gate, '/v1/automations', {
    method: 'POST',
    body: { name: 'Sort the invoices', steps: [{ prompt: 'File what arrived' }], when: { kind: 'tap' } },
  });
  const run = await call(gate, `/v1/automations/${created.body.id}/run`, { method: 'POST', body: {} });
  const before = await call(gate, '/v1/automations', { token: tokens.reader });
  assert.equal(before.status, 200);
  assert.equal(before.body.routines.length, 1);
  const writes = [
    ['POST', '/v1/automations', { name: 'Other', steps: [{ prompt: 'No' }], when: { kind: 'tap' } }],
    ['PATCH', `/v1/automations/${created.body.id}`, { name: 'Renamed' }],
    ['DELETE', `/v1/automations/${created.body.id}`, {}],
    ['POST', '/v1/automations/import', { routines: [] }],
    ['POST', `/v1/automations/${created.body.id}/run`, {}],
    ['POST', `/v1/automations/${created.body.id}/pause`, {}],
    ['POST', `/v1/automations/${created.body.id}/resume`, {}],
    ['POST', '/v1/automation-runs', { name: 'Draft', steps: [{ prompt: 'Try' }] }],
    ['POST', `/v1/automation-runs/${run.body.id}/pause`, {}],
    ['POST', `/v1/automation-runs/${run.body.id}/resume`, {}],
    ['POST', `/v1/automation-runs/${run.body.id}/stop`, {}],
    ['POST', `/v1/automation-runs/${run.body.id}/retry`, {}],
  ];
  for (const [method, path, body] of writes) {
    const response = await call(gate, path, { method, body, token: tokens.reader });
    assert.equal(response.status, 403, `${method} ${path}`);
    assert.equal(response.body.error.code, 'scope_required');
  }
  const after = await call(gate, '/v1/automations');
  assert.equal(after.body.routines.length, 1);
  assert.equal(after.body.routines[0].name, 'Sort the invoices');
});

test('a damaged routine list does not keep the Gate from starting', async () => {
  const { gate } = await makeGate({
    seed: async (home) => {
      await mkdir(join(home, 'automations', 'runs'), { recursive: true });
      await writeFile(join(home, 'automations', 'routines.json'), '{"routines":[', 'utf8');
      await writeFile(join(home, 'automations', 'runs', 'going.json'), JSON.stringify({
        id: 'going', routineId: 'r1', name: 'Mail', status: 'running', startedAt: '2026-12-24T08:00:00.000Z', at: 0,
        steps: [{ id: 's1', prompt: 'Read', status: 'running' }],
      }), 'utf8');
    },
  });
  assert.equal((await call(gate, '/health')).status, 200);
  assert.equal((await call(gate, '/v1/automations')).status, 500);
});
