import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWorkHandler } from '../core/routes/work.mjs';
import { createFolderStore } from '../core/folders.mjs';
import { transcriptDirFor } from '../core/cli-environments/backends/claude-code.mjs';
import { buildManifest } from '../core/manifest.mjs';
import { workbench } from './fixtures/workbench.mjs';

const NOW = Date.now();

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'gate-work-route-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const usual = join(root, 'usual');
  const orchard = join(root, 'orchard-shop');
  const claudeHome = join(root, '.claude');
  await mkdir(usual);
  await mkdir(orchard);
  const folderFile = join(root, 'folders.json');
  const folderStore = createFolderStore({ file: folderFile });
  const rows = await folderStore.replace([usual, orchard]);
  const saved = rows.find((row) => row.path === orchard);
  await folderStore.setChats(saved.id, true);
  const usualDir = transcriptDirFor(claudeHome, usual);
  await mkdir(usualDir, { recursive: true });
  const transcript = join(usualDir, '11111111-1111-4111-8111-111111111111.jsonl');
  await writeFile(transcript, JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'Fix the checkout total' }] } }) + '\n');
  await utimes(transcript, new Date(NOW - 5000), new Date(NOW - 5000));
  return { root, usual, orchard, saved, claudeHome, folderStore, folderFile };
}

test('GET /v1/work lists Claude Code files and running Codex/OpenCode handles across folders', async (t) => {
  const { usual, orchard, saved, claudeHome, folderStore } = await setup(t);
  const entries = [
    { id: 'claude-local', label: 'Claude Code', adapterId: 'claude-code', workspaceRoot: usual },
    { id: 'codex-local', label: 'Codex', adapterId: 'codex', workspaceRoot: usual },
    { id: 'opencode-local', label: 'OpenCode', adapterId: 'opencode', workspaceRoot: usual },
  ];
  const backendManager = {
    describe: async () => entries,
    getIfAnswering: async (id) => {
      if (id === 'codex-local') {
        return {
          async listWorkSessions(paths) {
            assert.equal(paths.length, 2);
            assert.ok(paths.includes(usual) && paths.includes(orchard));
            return [
              { id: 'th_1', title: 'Speed up the search page', last_active: NOW - 10_000, cwd: orchard },
              { id: 'th_2', title: 'Opening hours page', last_active: NOW - 20_000, cwd: usual },
            ];
          },
        };
      }
      if (id === 'opencode-local') {
        return {
          inFolder: (path) => ({
            async listSessions() {
              return path === orchard ? [{ id: 'ses_1', title: 'Sort the seed list', last_active: NOW - 30_000 }] : [];
            },
          }),
        };
      }
      return null;
    },
  };
  const handle = createWorkHandler({
    backendManager,
    foldersFor: () => folderStore,
    claudeHome,
  });
  const result = await handle('phone');
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.folders.map((row) => [row.id, row.name, row.there, row.chats]), [
    [null, 'usual', true, 2],
    [saved.id, 'orchard-shop', true, 2],
  ]);
  assert.deepEqual(result.chats.map((row) => [row.backendId, row.id, row.folder.id]), [
    ['claude-local', '11111111-1111-4111-8111-111111111111', null],
    ['codex-local', 'th_1', saved.id],
    ['codex-local', 'th_2', null],
    ['opencode-local', 'ses_1', saved.id],
  ]);
  assert.equal(result.chats[0].title, 'Fix the checkout total');
  assert.ok(result.chats[0].last_active < 1_000_000_000_000, 'last_active is in seconds');
});

test('a folder without the switch is not listed, and a stopped tool is named in missing', async (t) => {
  const { usual, saved, claudeHome, folderStore, folderFile } = await setup(t);
  await folderStore.setChats(saved.id, false);
  const handle = createWorkHandler({
    backendManager: {
      describe: async () => [
        { id: 'claude-local', label: 'Claude Code', adapterId: 'claude-code', workspaceRoot: usual },
        { id: 'codex-local', label: 'Codex', adapterId: 'codex', workspaceRoot: usual },
      ],
      getIfAnswering: async () => null,
    },
    foldersFor: () => createFolderStore({ file: folderFile }),
    claudeHome,
  });
  const result = await handle('phone');
  assert.deepEqual(result.folders.map((row) => row.id), [null]);
  assert.deepEqual(result.missing, ['Codex']);
  assert.equal(result.chats.length, 1);
  assert.equal(result.chats[0].folder.id, null);
});

test('desk state is added to the rows of /v1/work', async (t) => {
  const { usual, claudeHome, folderStore } = await setup(t);
  const handle = createWorkHandler({
    backendManager: {
      describe: async () => [{ id: 'claude-local', label: 'Claude Code', adapterId: 'claude-code', workspaceRoot: usual }],
      getIfAnswering: async () => null,
    },
    foldersFor: () => folderStore,
    claudeHome,
    desk: {
      async look() {},
      stateOf: () => 'open',
    },
  });
  const result = await handle('phone');
  assert.equal(result.chats.length, 1);
  assert.equal(result.chats[0].desk, 'open');
});

test('the manifest advertises the work endpoint and the Gate serves it', async (t) => {
  const manifest = buildManifest({ name: 'test' });
  assert.equal(manifest.endpoints.work, '/v1/work');
  const { request } = await workbench(t);
  const answered = await request('GET', '/v1/work');
  assert.equal(answered.status, 200);
  assert.deepEqual(answered, { status: 200, chats: [], folders: [], missing: [] });
  assert.equal((await request('GET', '/v1/work', undefined, 'reader')).status, 200);
});
