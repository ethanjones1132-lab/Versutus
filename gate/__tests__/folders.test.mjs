import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { createFolderStore } from '../core/folders.mjs';
import { createWorkspaceFiles } from '../core/workspace-files.mjs';
import { workbench } from './fixtures/workbench.mjs';

test('validation is all or nothing, deduplicated and limited to 30', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'folders-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'folders.json');
  const store = createFolderStore({ file });
  const saved = await store.replace([root, root]);
  assert.equal(saved.length, 1);
  assert.match(saved[0].id, /^[0-9a-f]{12}$/);
  assert.equal(await store.pathFor(saved[0].id), saved[0].path);
  const drive = join(root, 'drive');
  await symlink(parse(root).root, drive, 'junction');
  for (const path of ['C:\\', 'C:', drive]) {
    await assert.rejects(store.replace([path]), { code: 'whole_drive' });
  }
  for (const [path, why] of [['relative', /full path/], ['\\\\host\\share', /network/], [file, /file/], [join(root, 'missing'), /missing/]]) {
    await assert.rejects(store.replace([root, path]), why);
  }
  await assert.rejects(store.replace(Array.from({ length: 31 }, (_, i) => join(root, String(i)))), /30/);
  assert.deepEqual(await store.list(), saved);
  for (const damaged of ['!', '{}', '[{"id":"abc"}]']) {
    await writeFile(file, damaged);
    await assert.rejects(store.replace([]));
    assert.equal(await readFile(file, 'utf8'), damaged);
  }
});

test('My folders stay separate from every Bot and are private to the calling phone', async (t) => {
  const { request, root } = await workbench(t);
  const folder = join(root, 'mine');
  await mkdir(folder);
  await symlink(root, join(folder, 'outside'), 'junction');
  const agents = [{ id: 'bot', workspacePolicy: { roots: [root] } }];
  const files = createWorkspaceFiles({ listEnvironments: async () => agents });
  const before = await request('GET', '/v1/files/roots');
  for (const method of ['GET', 'PUT']) assert.equal((await request(method, '/v1/folders', (method === 'PUT' ? { paths: [] } : undefined), 'reader')).status, 403);
  const added = await request('PUT', '/v1/folders', { paths: [folder] });
  assert.equal(added.status, 200);
  assert.deepEqual(await request('GET', '/v1/folders'), added);
  assert.deepEqual((await request('GET', '/v1/folders', undefined, 'two')).folders, []);
  assert.deepEqual(await request('GET', '/v1/files/roots'), before);
  const environmentId = 'folder:' + added.folders[0].id;
  await assert.rejects(files.list(environmentId, 0));
  assert.deepEqual(agents[0].workspacePolicy.roots, [root]);
  const query = '?environmentId=' + environmentId + '&root=0&path=';
  const write = (text, phone) => request('PUT', '/v1/files/write', { environmentId, root: 0, path: 'a', ifMatch: null, text }, phone);
  assert.equal((await write('no', 'two')).status, 404);
  const results = await Promise.all(['one', 'two'].map((text) => write(text)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await request('GET', '/v1/files/read' + query + 'a')).text, results[0].status === 200 ? 'one' : 'two');
  assert.equal((await request('GET', '/v1/files/read' + query + 'a', undefined, 'two')).status, 404);
  for (const path of ['..', 'outside']) assert.equal((await request('GET', '/v1/files/list' + query + path)).status, 403);
});

test('a saved folder that has gone missing does not block the list', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'folders-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createFolderStore({ file: join(root, 'folders.json') });
  const [one, two, good] = ['one', 'two', 'good'].map((name) => join(root, name));
  for (const path of [one, two, good]) await mkdir(path);
  const [a, b] = await store.replace([one, two]);
  await rm(one, { recursive: true });
  await rm(two, { recursive: true });
  // A good folder can still be added, and the missing ones stay as they were.
  const added = await store.replace([a.path, b.path, good]);
  assert.deepEqual(added.slice(0, 2), [a, b]);
  assert.equal(added.length, 3);
  // One missing folder can be removed while another is still missing.
  assert.deepEqual(await store.replace([b.path, added[2].path]), [b, added[2]]);
  // A new path is still checked.
  await assert.rejects(store.replace([b.path, one]), /missing/);
});

test('the chats switch is off for saved folders, separate per phone, and survives replace', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'folders-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'folders.json');
  const store = createFolderStore({ file });
  const [one, two, three] = ['one', 'two', 'three'].map((name) => join(root, name));
  for (const path of [one, two, three]) await mkdir(path);
  // A file written by today's app has no chats flags at all.
  const initial = await store.replace([one]);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].chats, undefined);
  assert.equal(await store.chatPathFor(initial[0].id), null);
  assert.deepEqual(await store.setChats(initial[0].id, true), [{ ...initial[0], chats: true }]);
  assert.equal(await store.chatPathFor(initial[0].id), one);
  // Another phone using the same home has its own switch.
  const other = createFolderStore({ file: join(root, 'other.json') });
  const otherRows = await other.replace([one]);
  assert.equal(await other.chatPathFor(otherRows[0].id), null);
  await assert.rejects(other.setChats('unknown', true), { code: 'not_found' });
  const replaced = await store.replace([one, two]);
  assert.equal(replaced.find((row) => row.path === one).chats, true);
  assert.equal(replaced.find((row) => row.path === two).chats, undefined);
  assert.equal((await store.setChats(initial[0].id, false)).find((row) => row.id === initial[0].id).chats, undefined);
  assert.equal(await store.chatPathFor(initial[0].id), null);
  // A folder replaced by a link elsewhere is no longer the saved folder.
  await store.setChats(replaced[1].id, true);
  await rm(two, { recursive: true });
  await symlink(three, two, 'junction');
  assert.equal(await store.chatPathFor(replaced[1].id), null);
});
