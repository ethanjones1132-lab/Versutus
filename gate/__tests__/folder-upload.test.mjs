import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { buildManifest } from '../core/manifest.mjs';
import { MAX_UPLOAD_BYTES, safeFileName } from '../core/workspace-files.mjs';
import { workbench } from './fixtures/workbench.mjs';

async function folder(t) {
  const bench = await workbench(t);
  const path = join(bench.root, 'receipts');
  await mkdir(path);
  const { folders: [added] } = await bench.request('PUT', '/v1/folders', { paths: [path] });
  const send = (name, bytes, phone) =>
    bench.sendBytes(`/v1/folders/${added.id}/files?name=${encodeURIComponent(name)}`, bytes, phone);
  return { ...bench, path, id: added.id, send };
}

test('a file from the phone lands in one of My folders, and nothing is written over', async (t) => {
  const { path, send } = await folder(t);
  const first = Buffer.from([0, 1, 2, 255]);
  assert.deepEqual(await send('photo.jpg', first), { status: 201, name: 'photo.jpg', folder: 'receipts', size: 4 });
  assert.equal((await send('photo.jpg', Buffer.from('second'))).name, 'photo (2).jpg');
  assert.equal((await send('PHOTO.jpg', Buffer.from('third'))).name, process.platform === 'win32' ? 'PHOTO (3).jpg' : 'PHOTO.jpg');
  assert.deepEqual(await readFile(join(path, 'photo.jpg')), first);
  assert.equal(await readFile(join(path, 'photo (2).jpg'), 'utf8'), 'second');
  assert.equal((await readdir(path)).filter((name) => name.endsWith('.tmp')).length, 0);
});

test('a name never leads out of the folder or names a device', () => {
  for (const [given, kept] of [
    ['../../up.txt', 'up.txt'], ['C:\\Windows\\win.ini', 'win.ini'], ['a<b>:c?*|".txt', 'a_b__c____.txt'],
    ['trailing. . ', 'trailing'], ['..', 'file'], ['', 'file'], [undefined, 'file'],
    ['CON', '_CON'], ['nul.txt', '_nul.txt'], ['console.log', 'console.log'], ['.env', '.env'],
    ['line\nbreak.md', 'line_break.md'], ['x'.repeat(300) + '.jpeg', 'x'.repeat(115) + '.jpeg'],
  ]) assert.equal(safeFileName(given), kept, JSON.stringify(given));
});

test('only the phone’s own folders, only with the shell grant, only up to 25 MB', async (t) => {
  const { root, path, send, sendBytes } = await folder(t);
  assert.equal((await send('a.txt', Buffer.from('a'), 'reader')).status, 403);
  assert.equal((await send('a.txt', Buffer.from('a'), 'two')).status, 404);
  assert.equal((await sendBytes('/v1/folders/000000000000/files?name=a.txt', Buffer.from('a'))).status, 404);
  assert.equal((await send('big.bin', Buffer.alloc(MAX_UPLOAD_BYTES + 1))).status, 413);
  assert.equal((await send('..\\outside.txt', Buffer.from('a'))).name, 'outside.txt');
  assert.deepEqual(await readdir(path), ['outside.txt']);
  assert.ok(!(await readdir(root)).includes('outside.txt'));
});

test('the manifest says the Gate takes files', () => {
  assert.equal(buildManifest({ name: 'test' }).endpoints.folderUpload, '/v1/folders/{id}/files');
});
