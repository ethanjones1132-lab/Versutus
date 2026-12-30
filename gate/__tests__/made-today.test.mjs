import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createMadeToday, KEEP_MS, MAX_PER_TURN } from '../core/made-today.mjs';
import { buildManifest } from '../core/manifest.mjs';
import { createWorkspaceFiles } from '../core/workspace-files.mjs';
import { workbench } from './fixtures/workbench.mjs';

async function temp(t) {
  const path = await mkdtemp(join(tmpdir(), 'made-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

async function put(root, path, at) {
  const full = join(root, path);
  await mkdir(join(full, '..'), { recursive: true });
  await writeFile(full, 'x');
  if (at) await utimes(full, new Date(at), new Date(at));
}

const START = Date.parse('2026-01-05T10:00:00Z');

/** A tool with one folder of its own, and a phone with one of My folders. */
async function bench(t, { now = () => START + 60_000 } = {}) {
  const gateHome = await temp(t);
  const work = await temp(t);
  const mine = await temp(t);
  const environments = [{ id: 'tool', label: 'Codex', workspacePolicy: { roots: [work] } }];
  const folders = { pathFor: async (id) => (id === 'abc' ? mine : null) };
  const made = createMadeToday({
    gateHome,
    now,
    places: async (environmentId, owner) => ({
      label: 'Codex',
      roots: environmentId === 'tool' ? [{ environmentId: 'tool', root: 0, path: work }] : [],
      mine: owner === 'phone' ? [{ environmentId: 'folder:abc', root: 0, path: mine }] : [],
    }),
  });
  const files = createWorkspaceFiles({ folders, listEnvironments: async () => environments });
  return { made, files, gateHome, work, mine, environments, list: () => made.list(files) };
}

const turn = (over = {}) => ({ environmentId: 'tool', owner: 'phone', since: START, ...over });

test('what changed in the turn’s folder is listed, newest first, and nothing older', async (t) => {
  const { made, work, list } = await bench(t);
  await put(work, 'before.txt', START - 5_000);
  await put(work, 'notes/plan.md', START + 1_000);
  await put(work, 'report.pdf', START + 2_000);
  for (const noise of ['node_modules/a.js', '.git/index', 'dist/out.js', '.env', 'app/__pycache__/x.pyc']) await put(work, noise, START + 3_000);
  await made.note(turn({ workFolder: work }));
  assert.deepEqual(await list(), [
    { environmentId: 'tool', root: 0, path: 'report.pdf', name: 'report.pdf', who: 'Codex', at: START + 2_000, size: 1 },
    { environmentId: 'tool', root: 0, path: 'notes/plan.md', name: 'plan.md', who: 'Codex', at: START + 1_000, size: 1 },
  ]);
});

test('a Bot’s turn has no folder, so My folders are looked in', async (t) => {
  const { made, work, mine, list } = await bench(t);
  await put(work, 'elsewhere.txt', START + 1_000);
  await put(mine, 'list.txt', START + 1_000);
  await made.note(turn({ environmentId: 'hermes', botId: 'scout' }));
  assert.deepEqual((await list()).map((file) => [file.environmentId, file.path, file.who]), [['folder:abc', 'list.txt', 'scout']]);
});

test('only files the phone could open anyway: gone, outside or taken away ones are not listed', async (t) => {
  const { made, work, environments, list } = await bench(t);
  const outside = await temp(t);
  await put(outside, 'secret.txt', START + 1_000);
  await symlink(outside, join(work, 'link'), 'junction');
  await put(work, 'kept.txt', START + 1_000);
  await put(work, 'gone.txt', START + 1_000);
  await made.note(turn({ workFolder: work }));
  await made.note(turn({ workFolder: outside }));
  await rm(join(work, 'gone.txt'));
  assert.deepEqual((await list()).map((file) => file.path), ['kept.txt']);
  environments[0].workspacePolicy.roots = [outside];
  assert.deepEqual(await list(), []);
});

test('a file changed again is one line, with the latest name and time', async (t) => {
  const { made, work, list } = await bench(t);
  await put(work, 'plan.md', START + 1_000);
  await made.note(turn({ workFolder: work }));
  await put(work, 'plan.md', START + 9_000);
  await made.note(turn({ workFolder: work, botId: 'scout' }));
  assert.deepEqual((await list()).map((file) => [file.who, file.at]), [['scout', START + 9_000]]);
});

test('at most 50 a turn, and a week is kept', async (t) => {
  let clock = START + 60_000;
  const { made, work, list } = await bench(t, { now: () => clock });
  for (let number = 0; number < MAX_PER_TURN + 5; number += 1) await put(work, `f${number}.txt`, START + 1_000 + number);
  await made.note(turn({ workFolder: work }));
  const listed = await list();
  assert.equal(listed.length, MAX_PER_TURN);
  assert.equal(listed[0].path, `f${MAX_PER_TURN + 4}.txt`);
  clock += KEEP_MS;
  assert.deepEqual(await list(), []);
});

test('a chat turn that writes a file is listed for the phone, with the shell grant only', async (t) => {
  const work = await temp(t);
  const adapter = {
    adapterId: 'stubcli', adapterRevision: '1', supportedCliVersions: '1.x', protocolVersions: { acp: '1' },
    capabilities: ['sessions'], server: { defaultPort: 1, healthPath: '/', args: () => [], portFromOutput: () => null },
    async probe() { return { state: 'ready', cliVersion: '1.0.0', protocol: 'acp' }; },
    createBackend: () => ({
      workFolder: work,
      async listSessions() { return []; },
      async createSession() { return { id: 's1' }; },
      async sendMessage() { await writeFile(join(work, 'summary.md'), 'done'); return { text: 'done', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } }; },
      async listMessages() { return []; },
      async listModels() { return []; },
      async abort() {}, async replyApproval() {}, async streamEvents() {},
    }),
  };
  const { root, request } = await workbench(t, {
    environmentRegistry: { get: () => adapter, list: () => [adapter] },
    // The stub needs no process: report it as already reachable.
    backendServerFactory: () => ({ ensureRunning: async () => ({ baseUrl: 'http://127.0.0.1:1', attached: true }), stop: async () => {}, isOwned: () => false }),
  });
  const environments = join(root, 'home', 'config', 'environments');
  await mkdir(environments, { recursive: true });
  await writeFile(join(environments, 'stub.json'), JSON.stringify({
    schemaVersion: 1, kind: 'cli-environment', id: 'stub', label: 'Stub tool', adapterId: 'stubcli',
    executable: { path: 'C:\\stub.exe' }, protocolPreference: ['acp'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' }, providerRefs: [],
    workspacePolicy: { roots: [work], defaultRoot: work, defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 }, enabled: true,
  }));
  const reply = await request('POST', '/v1/chat/completions', { backendId: 'stub', session_id: 's1', stream: false, messages: [{ role: 'user', content: 'go' }] }, 'admin');
  assert.equal(reply.status, 200, JSON.stringify(reply));
  const { files } = await request('GET', '/v1/files/recent');
  assert.deepEqual(files.map((file) => [file.environmentId, file.path, file.who]), [['stub', 'summary.md', 'Stub tool']]);
  assert.equal((await request('GET', '/v1/files/recent', undefined, 'reader')).status, 403);
});

test('the manifest says the Gate lists them', () => {
  assert.equal(buildManifest({ name: 'test' }).endpoints.filesRecent, '/v1/files/recent');
});
