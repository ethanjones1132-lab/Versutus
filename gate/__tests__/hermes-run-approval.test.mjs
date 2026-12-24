import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, copyFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createGate } from '../core/server.mjs';
import { createHermesBackend } from '../core/cli-environments/backends/hermes.mjs';

/**
 * Answering a Hermes run approval. The fake below enforces what the installed
 * Hermes does (api_server_runs.py `_handle_run_approval` and, on the canonical
 * gateway, `respond_run`): `choice` is required, an execution generation allows
 * no other field than the three, and only the pending request can be answered.
 */
function fakeHermes({ fenced = false, pending = ['a'] } = {}) {
  const posted = [];
  const waiting = [...pending];
  const refuse = (status, message) => Response.json({ error: { message } }, { status });
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path === '/v1/runs' && init.method === 'POST') return Response.json({ run_id: 'run_1' }, { status: 202 });
    if (!path.endsWith('/approval')) return Response.json({});
    const body = JSON.parse(init.body);
    posted.push(body);
    if (fenced) {
      if (Object.keys(body).sort().join() !== 'choice,execution_generation,request_id') return refuse(400, 'invalid_params');
      if (body.execution_generation !== 3) return refuse(409, 'stale_generation');
    }
    if (!['once', 'session', 'always', 'deny'].includes(body.choice)) return refuse(400, 'Invalid approval choice');
    const at = body.request_id === undefined ? 0 : waiting.indexOf(body.request_id);
    if (at < 0 || waiting.length === 0) return refuse(409, 'Run has no pending approval: run_1');
    waiting.splice(at, 1);
    return Response.json({ choice: body.choice, resolved: 1 });
  };
  const hermes = createHermesBackend({ baseUrl: 'http://h:8642', apiKey: 'k', fetchImpl });
  return { hermes, posted, waiting };
}

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));
const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** The common route surface a stub backend must carry. */
function plainBackend() {
  return {
    async listSessions() { return []; },
    async createSession() { return {}; },
    async deleteSession() {},
    async listMessages() { return []; },
    async sendMessage() { return { text: '', message: null }; },
    async listModels() { return []; },
    async abort() {},
    async replyApproval() {},
    async streamEvents() {},
  };
}

function registryFor(replyApproval) {
  const backend = {
    ...plainBackend(),
    async startRun() { return { run_id: 'run_1' }; },
    async getRunStatus() { return { run_id: 'run_1', status: 'waiting_for_approval' }; },
    async stopRun() {},
    async runEvents() { throw new Error('unused'); },
    replyApproval,
  };
  const adapter = {
    adapterId: 'hermescli',
    adapterRevision: '1',
    supportedCliVersions: '1.x',
    protocolVersions: { acp: '1' },
    capabilities: ['sessions', 'tools', 'models', 'runs'],
    server: { defaultPort: 1, healthPath: '/', args: () => [], portFromOutput: () => null },
    async probe() { return { state: 'ready', cliVersion: '1.0.0', protocol: 'acp' }; },
    createBackend: () => backend,
  };
  return { get: () => adapter, list: () => [adapter] };
}

async function environmentFile(gateHome, id) {
  await writeFile(join(gateHome, 'config', 'environments', `${id}.json`), JSON.stringify({
    schemaVersion: 1, kind: 'cli-environment', id, label: id,
    adapterId: 'hermescli', executable: { path: 'C:\\stub.exe' }, protocolPreference: ['acp'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' }, providerRefs: [],
    workspacePolicy: { roots: ['C:\\ws'], defaultRoot: 'C:\\ws', defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 },
    enabled: true,
  }), 'utf8');
}

async function makeGate(backend) {
  const root = await mkdtemp(join(tmpdir(), 'gate-runstreams-'));
  roots.push(root);
  const gateHome = join(root, '.gate-home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  await mkdir(join(gateHome, 'config', 'environments'), { recursive: true });
  await environmentFile(gateHome, 'hermescli');

  const gate = await createGate({
    root,
    port: 0,
    gateHome,
    environmentRegistry: registryFor(backend),
    backendServerFactory: () => ({
      ensureRunning: async () => ({ baseUrl: 'http://127.0.0.1:1', attached: true }),
      stop: async () => {},
      isOwned: () => false,
    }),
  });
  return gate;
}

async function answer(fake, body) {
  const gate = await makeGate((runId, reply) => fake.hermes.replyApproval(runId, reply));
  try {
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${gate.token}` };
    const base = `http://127.0.0.1:${gate.port}/v1/runs`;
    await fetch(base, { method: 'POST', headers, body: JSON.stringify({ input: 'go' }) });
    const response = await fetch(`${base}/run_1/approval`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  } finally {
    await gate.close();
  }
}

test('an older app sending only approved gets the choice added, and no identity is looked up', async () => {
  for (const [approved, choice] of [[true, 'once'], [false, 'deny']]) {
    const fake = fakeHermes();
    assert.equal((await answer(fake, { approved })).status, 200);
    assert.deepEqual(fake.posted, [{ approved, choice }]);
  }
});

test('a fenced Hermes gets exactly request_id, execution_generation and choice', async () => {
  const fake = fakeHermes({ fenced: true });
  const result = await answer(fake, {
    approved: true, choice: 'once', request_id: 'a', execution_generation: 3, feedback: 'fine', resolve_all: true, all: true,
  });
  assert.equal(result.status, 200);
  assert.deepEqual(fake.posted, [{ choice: 'once', request_id: 'a', execution_generation: 3 }]);
});

test('an old app cannot approve a fenced request it never named: the refusal comes back', async () => {
  const fake = fakeHermes({ fenced: true });
  const result = await answer(fake, { approved: true });
  assert.equal(result.status, 400);
  assert.match(result.body.error.message, /invalid_params/);
  assert.deepEqual(fake.waiting, ['a']);
});

test('an answer for a request that is gone is a 409 and settles nothing else', async () => {
  const fake = fakeHermes({ pending: ['b'] });
  const result = await answer(fake, { approved: true, request_id: 'a' });
  assert.equal(result.status, 409);
  assert.deepEqual(fake.waiting, ['b']);
});

test('a malformed or widening answer is refused and never reaches Hermes', async () => {
  for (const body of [
    {},
    { approved: 'yes' },
    { approved: true, choice: 'always' },
    { choice: 'session' },
    { approved: false, choice: 'once' },
    { approved: true, request_id: '' },
    { approved: true, request_id: 'x'.repeat(257) },
    { approved: true, request_id: 7 },
    { approved: true, request_id: 'a', execution_generation: '3' },
    { approved: true, request_id: 'a', execution_generation: -1 },
  ]) {
    const fake = fakeHermes();
    const result = await answer(fake, body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(result.body.error.code, 'invalid_approval_request');
    assert.deepEqual(fake.posted, []);
  }
});
