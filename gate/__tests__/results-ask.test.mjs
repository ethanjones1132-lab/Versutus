import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { ASK, asks, withAsk, withoutAsk } from '../core/results/ask.mjs';
import { createAutomationRunner } from '../core/automations/runner.mjs';
import { createAutomationStore } from '../core/automations/store.mjs';
import { createHermesBackend } from '../core/cli-environments/backends/hermes.mjs';
import { collectRoutines, routineBackends, routineRow } from '../core/routines.mjs';
import { createGate } from '../core/server.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));

async function tempDir(t, prefix) {
  const path = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return path;
}

test('ASK is the fixed paragraph and add/remove preserve the routine text', () => {
  assert.equal(
    ASK,
    'Start your final answer with one line: "Headline: " and what you found or did, in plain words, under 90 characters. If you could not do the job, make that line "Could not do it: " and why. If there is nothing to report, answer the way you normally would.',
  );
  const plain = 'Count the boxes.\n\nReturn the total.';
  assert.equal(asks(plain), false);
  const asked = withAsk(plain);
  assert.equal(asked, `${plain}\n\n${ASK}`);
  assert.equal(asks(asked), true);
  assert.equal(withAsk(asked), asked, 'adding twice adds once');
  assert.equal(withoutAsk(asked), plain);

  for (const ending of ['Count the boxes.\n\n', 'Count the boxes.\n\n\n', 'Count the boxes.\n \n']) {
    const added = withAsk(ending);
    assert.equal(withoutAsk(added), ending, JSON.stringify(ending));
    assert.equal(withAsk(added), added);
  }
});

test('words written after ours stay when it is turned off', () => {
  const base = 'Check the shelf.';
  const edited = `${withAsk(base)}\n\nAlso check the back room.\nKeep the note.`;
  assert.equal(asks(edited), true);
  assert.equal(withoutAsk(edited), `${base}\n\nAlso check the back room.\nKeep the note.`);
});

async function tempStore(t) {
  const directory = await tempDir(t, 'gate-ask-store-');
  const store = createAutomationStore({ directory, now: () => Date.parse('2026-06-15T12:00:30.000Z') });
  return { directory, store };
}

test('Gate routines keep a headline switch, true when absent, and refuse non-booleans', async (t) => {
  const directory = await tempDir(t, 'gate-ask-legacy-');
  await writeFile(join(directory, 'routines.json'), JSON.stringify({
    routines: [{
      id: 'legacy-one',
      name: 'Old routine',
      steps: [{ id: 'step-one', prompt: 'Old step.' }],
      when: { kind: 'tap' },
      notify: true,
      paused: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      nextRunAt: null,
      lastRunId: null,
    }],
    removedClientIds: [],
  }), 'utf8');
  const legacyStore = createAutomationStore({ directory });
  assert.equal((await legacyStore.get('legacy-one')).headline, true, 'an absent headline reads as true');

  const { store } = await tempStore(t);
  const created = await store.create({ name: 'Count boxes', steps: [{ prompt: 'Count them.' }], when: { kind: 'tap' } });
  assert.equal(created.headline, true);
  const off = await store.update(created.id, { headline: false });
  assert.equal(off.headline, false);
  assert.equal((await store.get(created.id)).headline, false);
  await assert.rejects(() => store.update(created.id, { headline: 'no' }), (error) => error.status === 400);
  await assert.rejects(
    () => store.create({ name: 'Bad', steps: [{ prompt: 'Go.' }], when: { kind: 'tap' }, headline: 1 }),
    (error) => error.status === 400,
  );
});

function fakeTurns() {
  const rows = new Map();
  const calls = [];
  return {
    calls,
    rows,
    async start(request) {
      calls.push({ op: 'start', ...request });
      const row = { state: 'running', text: '', sessionId: `session-${request.turnId}`, waiting: false };
      rows.set(request.turnId, row);
      return { sessionId: row.sessionId };
    },
    async read(turnId) {
      return rows.get(turnId) ?? { state: 'gone' };
    },
    async cancel(turnId) {
      calls.push({ op: 'cancel', turnId });
      const row = rows.get(turnId);
      if (!row) return;
      row.state = 'failed';
      row.cancelled = true;
      row.error = 'Cancelled';
    },
  };
}

function finish(turns, turnId, text) {
  const row = turns.rows.get(turnId);
  row.state = 'answered';
  row.text = text;
}

test('only the last step is asked, and none when headline is false', async (t) => {
  const { store } = await tempStore(t);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const two = await store.create({
    name: 'Two steps',
    steps: [{ prompt: 'First step.' }, { prompt: 'Second step.' }],
    when: { kind: 'tap' },
  });
  const run = await runner.run(two.id);
  assert.equal(turns.calls[0].text, 'First step.');
  finish(turns, run.steps[0].turnId, 'First done.');
  await runner.check();
  assert.equal(turns.calls[1].text, `Second step.\n\nThe step before this one answered:\nFirst done.\n\n${ASK}`);
  const live = await store.getRun(run.id);
  finish(turns, live.steps[1].turnId, 'Second done.');
  await runner.check();
  assert.equal((await store.getRun(run.id)).status, 'done');

  const quiet = await store.create({
    name: 'Quiet',
    headline: false,
    steps: [{ prompt: 'Only step.' }],
    when: { kind: 'tap' },
  });
  const quietRun = await runner.run(quiet.id);
  assert.equal(turns.calls[2].text, 'Only step.');
  finish(turns, quietRun.steps[0].turnId, 'Done.');
  await runner.check();
  assert.equal((await store.getRun(quietRun.id)).status, 'done');
});

test('a retry asks from the run snapshot after the routine switch changes', async (t) => {
  const { store } = await tempStore(t);
  const turns = fakeTurns();
  const runner = createAutomationRunner({ store, turns });
  const routine = await store.create({
    name: 'Check totals',
    steps: [{ prompt: 'Open the ledger.' }, { prompt: 'Add the rows.' }],
    when: { kind: 'tap' },
  });
  const run = await runner.run(routine.id);
  finish(turns, run.steps[0].turnId, 'Ledger open.');
  await runner.check();
  const live = await store.getRun(run.id);
  assert.equal(turns.calls[1].text, `Add the rows.\n\nThe step before this one answered:\nLedger open.\n\n${ASK}`);
  const stopped = await runner.stopRun(live.id);
  assert.equal(stopped.status, 'stopped');
  await store.update(routine.id, { headline: false });
  const retried = await runner.retryRun(run.id);
  assert.equal(retried.status, 'running');
  assert.equal(turns.calls.at(-1).text, `Add the rows.\n\nThe step before this one answered:\nLedger open.\n\n${ASK}`);
});

test('only Hermes routine rows report asks, and non-Hermes rows keep their old shape', async () => {
  const job = { id: 'job-1', name: 'Check stock', prompt: 'Count the boxes.', schedule: '0 3 * * *', enabled: true };
  const plain = routineRow({ id: 'ops-hermes', label: 'Hermes', adapterId: 'hermes' }, job);
  assert.equal(plain.asks, false);
  const asking = routineRow({ id: 'ops-hermes', label: 'Hermes', adapterId: 'hermes' }, { ...job, prompt: withAsk(job.prompt) });
  assert.equal(asking.asks, true);
  const other = routineRow({ id: 'ops-codex', label: 'Codex', adapterId: 'codex' }, job);
  assert.equal(Object.hasOwn(other, 'asks'), false);
  assert.equal(Object.hasOwn(routineRow({ id: 'ops-codex', label: 'Codex' }, job), 'asks'), false);

  const hermesJob = { ...job };
  const backend = createHermesBackend({
    baseUrl: 'http://127.0.0.1:1',
    fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify({ data: [hermesJob] }) }),
  });
  const backends = await routineBackends({
    entries: [
      { id: 'ops-hermes', label: 'Hermes', adapterId: 'hermes' },
      { id: 'ops-codex', label: 'Codex', adapterId: 'codex' },
    ],
    manager: {
      methodsOf: async () => new Set(['listJobs', 'listBots', 'forBot']),
      get: async (id) => (id === 'ops-hermes'
        ? { ...backend, listBots: async () => ({ data: [] }) }
        : { listJobs: async () => [{ id: 'codex-job', name: 'Codex sweep', prompt: 'Sweep.' }] }),
      getIfAnswering: async (id) => (id === 'ops-hermes'
        ? { ...backend, listBots: async () => ({ data: [] }) }
        : { listJobs: async () => [{ id: 'codex-job', name: 'Codex sweep', prompt: 'Sweep.' }] }),
    },
    routineRegistry: { isScheduled: async () => false },
  });
  const result = await collectRoutines({ backends });
  const hermesRow = result.routines.find((row) => row.backendId === 'ops-hermes');
  const codexRow = result.routines.find((row) => row.backendId === 'ops-codex');
  assert.equal(hermesRow.asks, false);
  assert.equal(Object.hasOwn(codexRow, 'asks'), false);
});

async function standInHermes(t, { jobs, named = {}, refuse = {} } = {}) {
  const homes = new Map([['root', jobs], ...Object.entries(named)]);
  const requests = [];
  const patches = [];
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const scopedMatch = /^\/p\/([^/]+)(\/.*)$/.exec(url.pathname);
      const scope = scopedMatch ? decodeURIComponent(scopedMatch[1]) : null;
      const path = scopedMatch ? scopedMatch[2] : url.pathname;
      requests.push({ method: req.method, path: url.pathname, query: url.search });
      res.setHeader('Content-Type', 'application/json');
      const home = homes.get(scope ?? 'root') ?? [];
      const match = /^\/api\/jobs(?:\/([^/]+))?$/.exec(path);
      if (!match) {
        res.writeHead(404);
        res.end('{}');
        return;
      }
      const id = match[1] ? decodeURIComponent(match[1]) : null;
      if (req.method === 'GET' && !id) {
        res.end(JSON.stringify({ data: home }));
        return;
      }
      if (req.method === 'PATCH' && id) {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const body = raw ? JSON.parse(raw) : null;
        const job = home.find((row) => row.id === id);
        if (!job) {
          res.writeHead(404);
          res.end(JSON.stringify({ error: { message: 'no such job' } }));
          return;
        }
        if (refuse[id]) {
          res.writeHead(500);
          res.end(JSON.stringify({ error: { message: `secret-token-value ${refuse[id]}` } }));
          return;
        }
        patches.push({ scope, id, body });
        Object.assign(job, body);
        res.end(JSON.stringify(job));
        return;
      }
      res.writeHead(404);
      res.end('{}');
    } catch {
      res.writeHead(500);
      res.end('{}');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, requests, patches, homes };
}

async function askGate(t, { upstream, answering = true } = {}) {
  const root = await tempDir(t, 'gate-ask-route-');
  const gateHome = join(root, '.gate-home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  const envDir = join(gateHome, 'config', 'environments');
  await mkdir(envDir, { recursive: true });
  await writeFile(join(envDir, 'ops-hermes.json'), JSON.stringify({
    schemaVersion: 1,
    kind: 'cli-environment',
    id: 'ops-hermes',
    label: 'Stand-in Hermes',
    adapterId: 'hermes',
    executable: { path: join(root, 'stand-in') },
    protocolPreference: ['http'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' },
    providerRefs: [],
    workspacePolicy: { roots: [root], defaultRoot: root, defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 },
    enabled: true,
  }), 'utf8');
  const starts = [];
  function backend(baseUrl) {
    const http = createHermesBackend({ baseUrl });
    return {
      listJobs: http.listJobs,
      updateJob: http.updateJob,
      listBots: async () => [{ id: 'scout', routable: true }],
      forBot: async (botId) => backend(`${baseUrl}/p/${encodeURIComponent(botId)}`),
    };
  }
  const adapter = {
    adapterId: 'hermes',
    adapterRevision: '1',
    supportedCliVersions: '1.x',
    protocolVersions: { http: '1' },
    capabilities: ['sessions', 'cron'],
    server: { defaultPort: 1, healthPath: '/health', args: () => [], portFromOutput: () => null },
    async probe() { return { state: 'ready', cliVersion: '1.0.0', protocol: 'http' }; },
    createBackend: ({ baseUrl }) => backend(baseUrl),
  };
  const gate = await createGate({
    root,
    gateHome,
    port: 0,
    voiceWarmStart: false,
    relayUrl: null,
    environmentRegistry: { get: () => adapter, list: () => [adapter] },
    usageAlerts: { start() {}, stop() {} },
    backendServerFactory: () => ({
      reachable: async () => answering,
      attachIfReachable: async () => (answering ? { baseUrl: upstream.baseUrl, attached: true } : null),
      ensureRunning: async () => {
        starts.push('start');
        return { baseUrl: upstream.baseUrl, attached: true };
      },
      stop: async () => {},
      isOwned: () => false,
    }),
  });
  t.after(() => gate.close());
  const devices = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const tokens = {
    operator: await devices.issue('phone-ops', { role: 'operator', scopes: ['routines:manage'] }),
    narrow: await devices.issue('phone-narrow', { role: 'operator', scopes: ['terminal:use'] }),
  };
  async function call(path, { method = 'GET', body, token = tokens.operator } = {}) {
    const response = await fetch(`http://127.0.0.1:${gate.port}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token ?? gate.token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }
  return { gate, tokens, starts, call };
}

test('the results ask route is scoped, patches one prompt key, and never starts Hermes', async (t) => {
  const upstream = await standInHermes(t, {
    jobs: [{ id: 'job-1', name: 'Count boxes', prompt: 'Count the boxes.', schedule: '0 3 * * *', enabled: true }],
  });
  const { tokens, starts, call } = await askGate(t, { upstream });
  const key = 'backend:ops-hermes:job-1';
  const denied = await call('/v1/results/ask', { method: 'PUT', token: tokens.narrow, body: { routines: [key], on: true } });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'scope_required');
  assert.equal(upstream.requests.length, 0, 'a refused grant reaches neither Hermes nor the prompt');

  const on = await call('/v1/results/ask', { method: 'PUT', body: { routines: [key], on: true } });
  assert.equal(on.status, 200);
  assert.deepEqual(on.body, { changed: [key], failed: [] });
  assert.equal(upstream.patches.length, 1);
  assert.equal(upstream.patches[0].id, 'job-1');
  assert.deepEqual(Object.keys(upstream.patches[0].body), ['prompt']);
  assert.equal(upstream.patches[0].body.prompt, `Count the boxes.\n\n${ASK}`);
  assert.ok(upstream.requests.some((entry) => entry.method === 'GET' && entry.path === '/api/jobs'));

  // Ethan edits the prompt by hand after turning it on: off removes only our words.
  upstream.homes.get('root')[0].prompt = `${withAsk('Count the boxes.')}\n\nAlso check the back room.`;
  const off = await call('/v1/results/ask', { method: 'PUT', body: { routines: [key], on: false } });
  assert.equal(off.status, 200);
  assert.deepEqual(off.body, { changed: [key], failed: [] });
  assert.deepEqual(upstream.patches.at(-1).body, {
    prompt: 'Count the boxes.\n\nAlso check the back room.',
  });
  assert.deepEqual(starts, [], 'the route only asks a Hermes that is already answering');
});

test('ask reads Hermes fresh for each requested key, deduplicates, and keeps partial failures safe', async (t) => {
  const upstream = await standInHermes(t, {
    jobs: [
      { id: 'job-1', name: 'Count boxes', prompt: 'Count the boxes.', schedule: '0 3 * * *', enabled: true },
      { id: 'job-2', name: 'Count bags', prompt: 'Count the bags.', schedule: '0 3 * * *', enabled: true },
      { id: 'job-bad', name: 'Refuse me', prompt: 'Will not change.', schedule: '0 3 * * *', enabled: true },
    ],
    refuse: { 'job-bad': 'refused' },
  });
  const { call } = await askGate(t, { upstream });
  const good = 'backend:ops-hermes:job-1';
  const second = 'backend:ops-hermes:job-2';
  const bad = 'backend:ops-hermes:job-bad';
  const missing = 'backend:ops-hermes:missing';
  const result = await call('/v1/results/ask', {
    method: 'PUT',
    body: { routines: [good, good, bad, second, missing], on: true },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.changed, [good, second]);
  assert.deepEqual(result.body.failed.map((entry) => entry.routine), [bad, missing]);
  assert.ok(result.body.failed.every((entry) => typeof entry.message === 'string' && entry.message.length > 0));
  assert.ok(result.body.failed.every((entry) => !entry.message.includes('secret-token-value') && !entry.message.includes('HTTP')));
  assert.equal(upstream.patches.length, 2);
  assert.deepEqual(upstream.patches.map((entry) => entry.id), ['job-1', 'job-2']);
  assert.deepEqual(upstream.patches.map((entry) => Object.keys(entry.body)), [['prompt'], ['prompt']]);
  assert.equal(upstream.patches[0].body.prompt, `Count the boxes.\n\n${ASK}`);
  assert.equal(upstream.patches[1].body.prompt, `Count the bags.\n\n${ASK}`);
  const listReads = upstream.requests.filter((entry) => entry.method === 'GET' && entry.path === '/api/jobs');
  assert.equal(listReads.length, 4, 'the two changed keys and two failing keys each read their prompt fresh once');
});

test('a named Hermes home is addressed through forBot and the exact scope, never the root', async (t) => {
  const upstream = await standInHermes(t, {
    jobs: [{ id: 'shared', name: 'Root copy', prompt: 'Root prompt.', schedule: '0 3 * * *', enabled: true }],
    named: { scout: [{ id: 'shared', name: 'Scout copy', prompt: 'Scout prompt.', schedule: '0 3 * * *', enabled: true }] },
  });
  const { call } = await askGate(t, { upstream });
  const key = 'backend:ops-hermes:scout:shared';
  const result = await call('/v1/results/ask', { method: 'PUT', body: { routines: [key], on: true } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { changed: [key], failed: [] });
  assert.deepEqual(upstream.patches.map((entry) => [entry.scope, entry.id, entry.body]), [
    ['scout', 'shared', { prompt: `Scout prompt.\n\n${ASK}` }],
  ]);
  assert.equal(upstream.homes.get('root')[0].prompt, 'Root prompt.');
  assert.ok(!upstream.requests.some((entry) => entry.path === '/api/jobs' && entry.method === 'GET'));
});

test('a Hermes that is not answering is refused without starting and its real error stays out of the reply', async (t) => {
  const upstream = await standInHermes(t, {
    jobs: [{ id: 'job-1', name: 'Count boxes', prompt: 'Count the boxes.', schedule: '0 3 * * *', enabled: true }],
  });
  const { starts, call } = await askGate(t, { upstream, answering: false });
  const key = 'backend:ops-hermes:job-1';
  const result = await call('/v1/results/ask', { method: 'PUT', body: { routines: [key], on: true } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.changed, []);
  assert.deepEqual(result.body.failed.map((entry) => entry.routine), [key]);
  assert.ok(!result.body.failed[0].message.includes('secret'));
  assert.deepEqual(starts, []);
  assert.equal(upstream.requests.length, 0);
});

test('Gate routine keys change the stored headline switch and bad bodies are refused', async (t) => {
  const upstream = await standInHermes(t, { jobs: [] });
  const { call } = await askGate(t, { upstream });
  const created = await call('/v1/automations', {
    method: 'POST',
    body: { name: 'Count receipts', steps: [{ prompt: 'Count the receipts.' }], when: { kind: 'tap' } },
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.headline, true);
  const key = `gate:${created.body.id}`;
  const off = await call('/v1/results/ask', { method: 'PUT', body: { routines: [key, key], on: false } });
  assert.equal(off.status, 200);
  assert.deepEqual(off.body, { changed: [key], failed: [] });
  const saved = await call(`/v1/automations/${created.body.id}`);
  assert.equal(saved.body.headline, false);
  const unknown = await call('/v1/results/ask', {
    method: 'PUT',
    body: { routines: ['gate:missing-routine', 'gate:missing-routine'], on: true },
  });
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.body.changed, []);
  assert.deepEqual(unknown.body.failed.map((entry) => entry.routine), ['gate:missing-routine']);

  for (const body of [
    undefined,
    null,
    [],
    {},
    { routines: [key], on: 'yes' },
    { routines: key, on: true },
    { routines: [1], on: true },
    { routines: [''], on: true },
    { routines: ['not-a-key'], on: true },
  ]) {
    const response = await call('/v1/results/ask', { method: 'PUT', body });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(typeof response.body.error.message, 'string');
  }
});
