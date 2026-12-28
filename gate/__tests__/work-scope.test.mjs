import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createGate } from '../core/server.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';

const kindModule = new URL('../core/capabilities/provider/kind.mjs', import.meta.url);

/** A Gate with one stand-in CLI backend that records the folder it was asked to use. */
async function startScopeGate(t, { cwd = null } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'gate-work-scope-'));
  const gateHome = join(root, 'home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModule, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'));
  await mkdir(join(gateHome, 'config', 'environments'), { recursive: true });
  await writeFile(join(gateHome, 'config', 'environments', 'stand-in.json'), JSON.stringify({
    schemaVersion: 1,
    kind: 'cli-environment',
    id: 'stand-in',
    label: 'Stand-in',
    adapterId: 'stand-in',
    executable: { path: '/usr/bin/true' },
    protocolPreference: ['acp'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' },
    providerRefs: [],
    workspacePolicy: { roots: [root], defaultRoot: root, defaultSandbox: 'read_only', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 },
    enabled: true,
  }));

  const calls = [];
  const makeBackend = (folder) => ({
    workFolder: folder,
    async listSessions() { calls.push(['listSessions', folder]); return [{ id: 's1', title: 'chat' }]; },
    async deleteSession(id) { calls.push(['deleteSession', folder, id]); },
    async createSession() { calls.push(['createSession', folder]); return { id: 's1', title: 'chat' }; },
    async listMessages(id) { calls.push(['listMessages', folder, id]); return [{ id: 'm1', role: 'user', content: [{ type: 'text', text: 'hi' }] }]; },
    async getSessionChanges(id) { calls.push(['getSessionChanges', folder, id]); return { files: [], supported: true }; },
    async sendMessage(id, opts) { calls.push(['sendMessage', folder, id, opts?.text]); return { text: 'ok' }; },
    async forBot(botId) {
      return { ...makeBackend(folder), bot: botId };
    },
    inFolder(path) {
      return makeBackend(path);
    },
  });
  const registry = {
    get: (id) => adapters.find((a) => a.adapterId === id),
    list: () => adapters,
  };
  const adapters = [{
    adapterId: 'stand-in',
    adapterRevision: '1',
    supportedCliVersions: '1.x',
    protocolVersions: { acp: '1' },
    capabilities: ['sessions'],
    server: { defaultPort: 1, healthPath: '/', args: () => [], portFromOutput: () => null },
    async probe() { return { state: 'ready', cliVersion: '1.0.0' }; },
    createBackend: () => makeBackend(cwd ?? join(root, 'usual')),
  }];

  const tokens = new DeviceTokenStore(join(root, '.device-tokens.json'));
  const token = await tokens.issue('phone', { role: 'operator', scopes: ['terminal:use', 'sessions:manage', 'chat:send'] });
  const gate = await createGate({
    root, port: 0, gateHome,
    environmentRegistry: registry,
    backendServerFactory: () => ({
      ensureRunning: async () => ({ baseUrl: 'http://127.0.0.1:1', attached: true }),
      stop: async () => {},
      isOwned: () => false,
    }),
  });
  t.after(async () => {
    await gate.close();
    await rm(root, { recursive: true, force: true });
  });
  const request = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${gate.port}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });
    return { status: response.status, ...await response.json() };
  };
  return { root, request, calls };
}

test('a folder id travels with every chat route, and the switch is checked on each read and send', async (t) => {
  const { root, request, calls } = await startScopeGate(t);
  const folder = join(root, 'orchard');
  await mkdir(folder);
  const added = await request('PUT', '/v1/folders', { paths: [folder] });
  assert.equal(added.status, 200);
  const id = added.folders[0].id;
  assert.equal(added.folders[0].chats, undefined);
  const routes = [
    ['GET', `/v1/sessions?backendId=stand-in&folderId=${id}`],
    ['POST', '/v1/sessions', { backendId: 'stand-in', folderId: id }],
    ['GET', `/v1/sessions/s1/messages?backendId=stand-in&folderId=${id}`],
    ['GET', `/v1/sessions/s1/changes?backendId=stand-in&folderId=${id}`],
    ['POST', '/v1/chat/completions', { backendId: 'stand-in', folderId: id, messages: [{ role: 'user', content: 'hi' }] }],
  ];
  for (const [method, path, body] of routes) {
    const refused = await request(method, path, body);
    assert.equal(refused.status, 403, `${method} ${path}`);
    assert.equal(refused.error?.code, 'folder_not_allowed');
    assert.match(refused.error?.message, /Chats can’t work in that folder/);
  }
  assert.equal(calls.length, 0);
  const switched = await request('PUT', `/v1/folders/${id}`, { chats: true });
  assert.equal(switched.status, 200);
  assert.equal(switched.folders[0].chats, true);
  for (const [method, path, body] of routes) {
    const answered = await request(method, path, body);
    assert.equal(answered.status, 200, `${method} ${path}`);
  }
  assert.deepEqual(calls.map(([name, folder]) => [name, folder]), [
    ['listSessions', folder],
    ['createSession', folder],
    ['listMessages', folder],
    ['getSessionChanges', folder],
    ['createSession', folder],
    ['sendMessage', folder],
  ]);
  // Switch off mid-chat: the next message is refused before reaching the backend.
  await request('PUT', `/v1/folders/${id}`, { chats: false });
  const after = await request('POST', '/v1/chat/completions', {
    backendId: 'stand-in', folderId: id, messages: [{ role: 'user', content: 'again' }],
  });
  assert.equal(after.status, 403);
  assert.equal(calls.length, 6);
});

test('a missing or redirected folder is refused plainly, and an unsupported backend says so', async (t) => {
  const { root, request, calls } = await startScopeGate(t);
  const folder = join(root, 'orchard');
  const elsewhere = join(root, 'elsewhere');
  await mkdir(folder);
  await mkdir(elsewhere);
  const id = (await request('PUT', '/v1/folders', { paths: [folder] })).folders[0].id;
  await request('PUT', `/v1/folders/${id}`, { chats: true });
  await request('PUT', `/v1/folders/${id}`, { chats: false });
  assert.equal((await request('PUT', '/v1/folders/unknown', { chats: true })).status, 404);
  await rm(folder, { recursive: true });
  const gone = await request('GET', `/v1/sessions?backendId=stand-in&folderId=${id}`);
  assert.equal(gone.status, 403);
  await request('PUT', `/v1/folders/${id}`, { chats: true });
  const missing = await request('GET', `/v1/sessions?backendId=stand-in&folderId=${id}`);
  assert.equal(missing.status, 409);
  assert.equal(missing.error?.code, 'folder_missing');
  assert.match(missing.error?.message, /isn’t on this PC any more/);
  await mkdir(folder);
  await rm(folder, { recursive: true });
  await symlink(elsewhere, folder, 'junction');
  const redirected = await request('GET', `/v1/sessions?backendId=stand-in&folderId=${id}`);
  assert.equal(redirected.status, 409);
  assert.equal(redirected.error?.code, 'folder_missing');
  assert.equal(calls.length, 0);
});

test('opening and deleting a chat stay inside its folder', async (t) => {
  const { root, request, calls } = await startScopeGate(t);
  const folder = join(root, 'orchard');
  await mkdir(folder);
  const id = (await request('PUT', '/v1/folders', { paths: [folder] })).folders[0].id;
  const rpc = (method) => request('POST', '/v1/capabilities/rpc', { method, params: { sessionId: 's1', backendId: 'stand-in', folderId: id } });

  const off = await rpc('session.restore');
  assert.equal(off.status, 403);
  assert.equal(off.error?.code, 'folder_not_allowed');
  assert.equal((await request('DELETE', `/v1/sessions/s1?backendId=stand-in&folderId=${id}`)).status, 403);
  assert.deepEqual(calls, []);

  assert.equal((await request('PUT', `/v1/folders/${id}`, { chats: true })).status, 200);
  for (const method of ['session.restore', 'session.get']) {
    calls.length = 0;
    const found = await rpc(method);
    assert.equal(found.result?.id, 's1', method);
    assert.deepEqual(calls, [['listSessions', folder]]);
  }
  calls.length = 0;
  assert.equal((await request('DELETE', `/v1/sessions/s1?backendId=stand-in&folderId=${id}`)).status, 200);
  assert.deepEqual(calls, [['deleteSession', folder, 's1']]);
});
