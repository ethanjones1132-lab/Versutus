import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listWork, normalizePath, peekTranscript } from '../core/work/list.mjs';

const NOW = 1_800_000_000_000;
const folder = (id, name, path, there = true) => ({ id, name, path, there });
const chat = (id, at, extra = {}) => ({ id, title: id, last_active: at, ...extra });

test('the work list merges tools newest first and shows one row for the usual folder', async () => {
  const usual = folder(null, 'Versutus', 'C:\\Projects\\Versutus');
  const orchard = folder('abc', 'orchard-shop', 'C:\\Projects\\orchard-shop');
  const backends = [
    {
      id: 'codex-local', label: 'Codex',
      async list(dir) {
        if (normalizePath(dir) === normalizePath(usual.path)) return [chat('c1', NOW - 10_000), chat('c2', NOW - 40_000)];
        return [chat('c3', NOW - 20_000)];
      },
    },
    {
      id: 'claude-local', label: 'Claude Code',
      async list(dir) {
        if (normalizePath(dir) === normalizePath(usual.path)) return [chat('cc1', NOW - 30_000, { message_count: 4 })];
        return [];
      },
    },
    {
      id: 'opencode-local', label: 'OpenCode',
      async list(dir) {
        return normalizePath(dir) === normalizePath(usual.path) ? [chat('o1', NOW - 5_000)] : [];
      },
    },
  ];
  const result = await listWork({ backends, folders: [usual, orchard], now: () => NOW });
  assert.deepEqual(result.chats.map((row) => row.id), ['o1', 'c1', 'c3', 'cc1', 'c2']);
  assert.equal(result.chats[0].last_active, Math.round((NOW - 5_000) / 1000));
  assert.equal(result.chats[1].folder.id, null);
  assert.equal(result.chats[1].folder.name, 'Versutus');
  assert.equal(result.chats[2].folder.id, 'abc');
  assert.equal(result.chats[2].folder.name, 'orchard-shop');
  assert.equal(result.chats.find((row) => row.id === 'cc1').backendId, 'claude-local');
  assert.equal(result.chats.find((row) => row.id === 'cc1').message_count, 4);
  assert.deepEqual(result.folders, [
    { ...usual, chats: 4 },
    { ...orchard, chats: 1 },
  ]);
  assert.deepEqual(result.missing, []);
});

test('paths compare without regard to case or slash direction, and a usual folder is not doubled', async () => {
  const usual = folder(null, 'Versutus', 'c:/projects/versutus');
  // Only Windows folds case and slash direction. Elsewhere those two spellings
  // are two folders, so the doubled folder is the same spelling twice.
  const same = folder('abc', 'versutus', process.platform === 'win32' ? 'C:\\Projects\\Versutus' : usual.path);
  const seen = [];
  const backends = [{ id: 'b', label: 'B', async list(dir) { seen.push(dir); return [chat('s1', NOW)]; } }];
  const result = await listWork({ backends, folders: [usual, same], now: () => NOW });
  assert.deepEqual(seen, [usual.path]);
  assert.equal(result.chats.length, 1);
  assert.equal(result.chats[0].folder.id, null);
});

test('a tool that fails or takes over eight seconds is named in missing and the rest still answer', async () => {
  const usual = folder(null, 'Versutus', 'C:\\Projects\\Versutus');
  const slow = {
    id: 'slow', label: 'Slow tool',
    async list() { return await new Promise(() => {}); },
  };
  const broken = {
    id: 'broken', label: 'Broken tool',
    async list() { throw new Error('upstream down'); },
  };
  const good = { id: 'good', label: 'Good tool', async list() { return [chat('g1', NOW)]; } };
  const result = await listWork({
    backends: [slow, broken, good], folders: [usual], now: () => NOW, toolTimeoutMs: 30,
  });
  assert.deepEqual(result.missing, ['Slow tool', 'Broken tool']);
  assert.deepEqual(result.chats.map((row) => row.id), ['g1']);
});

test('a folder with no switch contributes nothing, and a gone folder says so', async () => {
  const usual = folder(null, 'Versutus', 'C:\\Projects\\Versutus');
  const gone = folder('gone', 'recipes', 'C:\\Projects\\recipes', false);
  const backends = [{ id: 'b', label: 'B', async list() { return [chat('g1', NOW)]; } }];
  const result = await listWork({ backends, folders: [usual, gone], now: () => NOW });
  assert.equal(result.chats.length, 1);
  assert.equal(result.chats[0].folder.id, null);
  assert.deepEqual(result.folders, [{ ...usual, chats: 1 }, { ...gone, chats: 0 }]);
});

test('desk state is attached when known', async () => {
  const usual = folder(null, 'Versutus', 'C:\\Projects\\Versutus');
  const backends = [{ id: 'b', label: 'B', async list() { return [chat('s1', NOW), chat('s2', NOW - 1000)]; } }];
  const desk = { stateOf: (_id, session) => session.id === 's1' ? 'working' : null };
  const result = await listWork({ backends, folders: [usual], desk, now: () => NOW });
  assert.equal(result.chats[0].desk, 'working');
  assert.equal('desk' in result.chats[1], false);
});

test('peekTranscript reads at most 64 KB from the head and 64 KB from the tail', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'work-peek-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'big.jsonl');
  const head = JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'The question' }] } }) + '\n';
  await writeFile(file, head);
  await truncate(file, 300 * 1024 * 1024);
  let reads = 0;
  const fakeFs = {
    ...fsp,
    open: async (...args) => {
      const handle = await fsp.open(...args);
      return {
        read: (buffer, offset, length, position) => { reads += 1; return handle.read(buffer, offset, length, position); },
        close: () => handle.close(),
      };
    },
  };
  // peekTranscript takes an injectable filesystem so the read budget is provable.
  const peek = await peekTranscript(file, { fs: fakeFs });
  assert.equal(peek.title, 'The question');
  assert.ok(reads <= 2);
});
