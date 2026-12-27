import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createGate } from '../core/server.mjs';
import { createHermesBackend } from '../core/cli-environments/backends/hermes.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';
import { ASK } from '../core/results/ask.mjs';

test('every scheduled and stepped result appears once across two Hermes homes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gate-results-e2e-'));
  const gateHome = join(root, '.gate-home');
  let gate;
  let answering = true;
  let starts = 0;
  const now = Date.now();
  const minute = 60_000;
  const job = (id, name, minutesAgo, extra = {}) => {
    const start = now - minutesAgo * minute;
    return { id, name, enabled: true, prompt: 'Check the incoming items.', schedule: '0 * * * *',
      latest_execution: { id: `execution-${id}`, status: 'completed', started_at: start / 1000,
        finished_at: (start + 20_000) / 1000, ...extra } };
  };
  const rootJobs = [
    job('good', 'Count packages', 6),
    job('silent', 'Watch stock', 5),
    job('notice', 'Check records', 4),
    job('blocked', 'Deliver receipt', 3, { status: 'failed', error: "delivery platform 'discord' has no gateway credentials" }),
  ];
  const namedJobs = [job('shared', 'Check doors', 2), job('other', 'Count lights', 2)];
  const sessions = (jobs) => jobs.filter((row) => row.id !== 'blocked').map((row) => ({
    id: `local-${row.id}`, source: 'cron', title: `${row.name} · Dec 26 12:01`,
    started_at: row.latest_execution.started_at, ended_at: row.latest_execution.finished_at,
    end_reason: 'cron_complete', message_count: 2,
  }));
  const replies = {
    good: 'Headline: Six packages arrived.', silent: '[SILENT]',
    notice: 'Your request was not processed. Send it again if you still want me to carry it out.',
    shared: 'Headline: All doors closed.', other: 'Could not do it: two lights are offline.',
  };
  const requests = [];
  const patches = [];
  const hermes = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      requests.push({ method: req.method, path: url.pathname, query: url.search });
      res.setHeader('Content-Type', 'application/json');
      if (!answering) { res.writeHead(503); res.end('{}'); return; }
      const scoped = url.pathname.startsWith('/p/scout/');
      const path = scoped ? url.pathname.slice('/p/scout'.length) : url.pathname;
      const jobs = scoped ? namedJobs : rootJobs;
      if (path === '/health') res.end('{"status":"healthy"}');
      else if (path === '/api/jobs' && req.method === 'GET') res.end(JSON.stringify({ data: jobs }));
      else if (path === '/api/sessions') res.end(JSON.stringify({ data: sessions(jobs) }));
      else if (path.startsWith('/api/sessions/') && path.endsWith('/messages')) {
        const id = path.split('/')[3].replace('local-', '');
        assert.ok(jobs.some((row) => row.id === id), 'transcript must belong to this home');
        res.end(JSON.stringify({ data: [{ id: 1, role: 'assistant', content: replies[id], timestamp: now / 1000 }] }));
      } else if (path.startsWith('/api/jobs/') && req.method === 'PATCH') {
        const id = decodeURIComponent(path.split('/')[3]);
        const updated = jobs.find((row) => row.id === id);
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw);
        patches.push({ scope: scoped ? 'scout' : null, id, body });
        assert.ok(updated);
        Object.assign(updated, body);
        res.end(JSON.stringify(updated));
      } else { res.writeHead(404); res.end('{}'); }
    } catch {
      res.writeHead(500); res.end('{}');
    }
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
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url)),
    join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  const envDir = join(gateHome, 'config', 'environments');
  await mkdir(envDir, { recursive: true });
  await writeFile(join(envDir, 'hermes-fixture.json'), JSON.stringify({
    schemaVersion: 1, kind: 'cli-environment', id: 'hermes-fixture', label: 'Hermes fixture', adapterId: 'hermes',
    executable: { path: join(root, 'stand-in') }, protocolPreference: ['http'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' }, providerRefs: [],
    workspacePolicy: { roots: [root], defaultRoot: root, defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 }, enabled: true,
  }));
  const sent = [];
  let nextSession = 0;
  function backend(baseUrl) {
    const http = createHermesBackend({ baseUrl });
    return {
      listJobs: http.listJobs, listSessions: http.listSessions, listMessages: http.listMessages, updateJob: http.updateJob,
      listBots: async () => [{ id: 'scout', routable: true }],
      forBot: async () => backend(`${baseUrl}/p/scout`),
      createSession: async () => ({ id: `workflow-${++nextSession}` }),
      sendMessage: async (_id, input) => {
        sent.push(input.text);
        return { text: sent.length === 1 ? 'The count is three.' : 'Headline: Three forms checked.' };
      },
    };
  }
  const adapter = { adapterId: 'hermes', adapterRevision: '1', supportedCliVersions: '1.x',
    protocolVersions: { http: '1' }, capabilities: ['sessions', 'cron'],
    server: { defaultPort: hermes.address().port, healthPath: '/health', args: () => [], portFromOutput: () => null },
    async probe() { return { state: 'ready', cliVersion: '1.0.0', protocol: 'http' }; },
    createBackend: ({ baseUrl }) => backend(baseUrl),
  };
  gate = await createGate({ root, gateHome, port: 0, voiceWarmStart: false, relayUrl: null,
    environmentRegistry: { get: () => adapter, list: () => [adapter] },
    usageAlerts: { start() {}, stop() {} },
    backendServerFactory: () => ({
      reachable: async () => answering,
      attachIfReachable: async () => answering ? { baseUrl: upstream, attached: true } : null,
      ensureRunning: async () => {
        if (!answering) { starts += 1; throw new Error('Stand-in cannot be started'); }
        return { baseUrl: upstream, attached: true };
      },
      stop: async () => {}, isOwned: () => false,
    }),
  });
  const devices = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const token = await devices.issue('fixture-phone', { role: 'operator', scopes: ['routines:manage'] });
  async function call(path, method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${gate.port}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.ok(response.ok, `${method} ${path}: ${response.status}`);
    return response.json();
  }
  async function until(read) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const result = await read();
      if (result) return result;
      await delay(30);
    }
    assert.fail('Results did not settle');
  }
  const roster = await call('/v1/routines');
  assert.equal(roster.routines.length, 6);
  const saved = await call('/v1/automations', 'POST', { name: 'Check forms', when: { kind: 'tap' },
    steps: [{ prompt: 'Count forms.', backendId: 'hermes-fixture' }, { prompt: 'Check totals.', backendId: 'hermes-fixture' }] });
  const run = await call(`/v1/automations/${saved.id}/run`, 'POST', {});
  await until(async () => (await call(`/v1/automation-runs/${run.id}`)).status === 'done');
  const results = await until(async () => {
    const { results: rows } = await call('/v1/results');
    return rows.length === 7 && rows.filter((row) => row.headline || row.why || row.says).length === 7 ? rows : null;
  });
  assert.equal(new Set(results.map((row) => row.id)).size, 7);
  assert.ok(results.every((row, index) => !index || results[index - 1].startedAt >= row.startedAt));
  const byName = new Map(results.map((row) => [row.name, row]));
  assert.equal(byName.get('Count packages').headline, 'Six packages arrived.');
  assert.equal(byName.get('Watch stock').says, 'nothing');
  assert.equal(byName.get('Check records').end, 'failed');
  assert.equal(byName.get('Deliver receipt').why.text, 'Discord isn’t signed in, so it couldn’t start.');
  assert.equal(byName.get('Check doors').headline, 'All doors closed.');
  assert.equal(byName.get('Count lights').says, 'could-not');
  assert.equal(byName.get('Check forms').headline, 'Three forms checked.');
  const tied = results.filter((row) => row.startedAt === namedJobs[0].latest_execution.started_at * 1000);
  assert.equal(tied.length, 2);
  const tiePage = await call(`/v1/results?limit=1&before=${tied[0].startedAt}&beforeId=${encodeURIComponent(tied[0].id)}`);
  assert.equal(tiePage.results[0].id, tied[1].id);
  assert.equal(sent.length, 2);
  assert.ok(!sent[0].includes(ASK) && sent[1].includes(ASK));
  const key = 'backend:hermes-fixture:scout:shared';
  assert.deepEqual(await call('/v1/results/ask', 'PUT', { routines: [key], on: true }), { changed: [key], failed: [] });
  assert.equal(namedJobs[0].prompt, `Check the incoming items.\n\n${ASK}`);
  assert.deepEqual(patches.map((entry) => [entry.scope, entry.id, Object.keys(entry.body)]), [['scout', 'shared', ['prompt']]]);
  const messageReads = requests.filter((entry) => entry.path.endsWith('/messages'));
  assert.equal(messageReads.length, 5);
  assert.ok(messageReads.every((entry) => entry.query === '?limit=40&order=latest'));
  answering = false;
  assert.equal((await call('/v1/results')).results.length, 7);
  assert.equal(starts, 0);
});
