import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from '../core/server.mjs';
import { createAutomationStore } from '../core/automations/store.mjs';

async function harness(t) {
  const root = await mkdtemp(join(tmpdir(), 'gate-results-route-'));
  const gateHome = join(root, '.gate-home');
  const now = Date.now();
  const older = now - 5_000;
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url)),
    join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  await mkdir(join(gateHome, 'results'), { recursive: true });
  await mkdir(join(gateHome, 'config', 'environments'), { recursive: true });
  await writeFile(join(gateHome, 'config', 'environments', 'hermes-fixture.json'), JSON.stringify({
    schemaVersion: 1, kind: 'cli-environment', id: 'hermes-fixture', label: 'Hermes fixture',
    adapterId: 'hermes', executable: { path: 'C:\\stub.exe' }, protocolPreference: ['acp'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' }, providerRefs: [],
    workspacePolicy: { roots: ['C:\\ws'], defaultRoot: 'C:\\ws', defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 }, enabled: true,
  }));
  const hermes = { id: 'record-one', routine: 'backend:hermes-fixture:job', name: 'Check stock',
    backendId: 'hermes-fixture', startedAt: older, endedAt: older + 1000, end: 'finished',
    headline: 'Eight items in stock.', from: 'asked', tries: 1 };
  await writeFile(join(gateHome, 'results', 'index.json'), JSON.stringify({ version: 1, homes: {}, rows: [hermes] }));
  const store = createAutomationStore({ directory: join(gateHome, 'automations') });
  const routine = await store.create({ name: 'Count receipts', steps: [{ prompt: 'Count the receipts.' }], when: { kind: 'tap' } });
  await store.saveRun({ id: 'run-one', routineId: routine.id, name: routine.name, status: 'done',
    startedAt: new Date(now - 2_000).toISOString(), endedAt: new Date(now - 1_000).toISOString(),
    steps: [{ id: 'step-one', status: 'done', text: 'Headline: Four receipts counted.' }] });
  const starts = [];
  const adapter = { adapterId: 'hermes', capabilities: ['sessions'], adapterRevision: '1',
    supportedCliVersions: '1.x', protocolVersions: { acp: '1' },
    server: { defaultPort: 1, healthPath: '/', args: () => [], portFromOutput: () => null },
    createBackend: () => ({ listJobs: async () => [] }),
  };
  const gate = await createGate({ root, gateHome, port: 0, voiceWarmStart: false, relayUrl: null,
    environmentRegistry: { get: () => adapter, list: () => [adapter] },
    backendServerFactory: () => ({
      ensureRunning: async () => { starts.push('start'); throw new Error('stand-in is down'); },
      stop: async () => {}, isOwned: () => false,
    }),
  });
  t.after(async () => { await gate.close(); await rm(root, { recursive: true, force: true }); });
  async function read(path, authorized = true) {
    const response = await fetch(`http://127.0.0.1:${gate.port}${path}`, {
      headers: authorized ? { Authorization: `Bearer ${gate.token}` } : {},
    });
    return { status: response.status, body: await response.json() };
  }
  return { read, starts, older, routine };
}

test('results are authenticated, advertised, newest first across sources and omit internal tries', async (t) => {
  const { read, starts, older, routine } = await harness(t);
  assert.equal((await read('/v1/results', false)).status, 401);
  const manifest = await read('/.well-known/gateway.json');
  assert.equal(manifest.body.endpoints.results, '/v1/results');
  const page = await read('/v1/results');
  assert.equal(page.status, 200);
  assert.deepEqual(page.body.results.map((row) => row.headline), ['Four receipts counted.', 'Eight items in stock.']);
  assert.ok(page.body.results.every((row) => !Object.hasOwn(row, 'tries')));
  assert.equal(page.body.more, false);
  assert.equal((await read('/v1/results?limit=1')).body.more, true);
  const scoped = await read(`/v1/results?routine=${encodeURIComponent(`gate:${routine.id}`)}`);
  assert.deepEqual(scoped.body.results.map((row) => row.headline), ['Four receipts counted.']);
  const earlier = await read(`/v1/results?before=${older + 1}`);
  assert.deepEqual(earlier.body.results.map((row) => row.headline), ['Eight items in stock.']);
  assert.deepEqual(starts, []);
});

test('results reject invalid bounds', async (t) => {
  const { read } = await harness(t);
  for (const query of ['limit=0', 'limit=201', 'limit=banana', 'limit=1.5', 'before=tomorrow']) {
    assert.equal((await read(`/v1/results?${query}`)).status, 400, query);
  }
});
