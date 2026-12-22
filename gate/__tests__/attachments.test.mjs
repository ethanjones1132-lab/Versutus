import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { readAttachments, saveAttachments, attachmentNote } from '../core/cli-environments/attachments.mjs';

const roots = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'attach-test-'));
  roots.push(root);
  return root;
}

const PNG = Buffer.from('not really a png').toString('base64');
const image = (url) => ({ type: 'image_url', image_url: { url } });
const file = (filename, file_data) => ({ type: 'file', file: { filename, file_data } });

test('a data URL image and a raw base64 file are read with their media types', () => {
  const read = readAttachments({
    images: [image(`data:image/png;base64,${PNG}`)],
    files: [file('notes.md', Buffer.from('# hi').toString('base64'))],
  });
  assert.deepEqual(read, [
    { kind: 'image', name: 'image-1.png', mime: 'image/png', data: PNG },
    { kind: 'file', name: 'notes.md', mime: 'text/markdown', data: Buffer.from('# hi').toString('base64') },
  ]);
});

test('a file sent as a data URL keeps the media type it declares', () => {
  const [read] = readAttachments({ files: [file('scan', 'data:application/pdf;base64,QUJD')] });
  assert.equal(read.mime, 'application/pdf');
  assert.equal(read.data, 'QUJD');
});

test('a turn with nothing attached reads as an empty list', () => {
  assert.deepEqual(readAttachments({ images: null, files: undefined }), []);
});

test('an image that is not inline data is refused rather than dropped', () => {
  assert.throws(
    () => readAttachments({ images: [image('https://example.test/cat.png')] }),
    (error) => error.code === 'attachment_invalid' && error.status === 400,
  );
});

test('saved attachments land in their own folder with the bytes that were sent', async () => {
  const root = await makeRoot();
  const saved = await saveAttachments(
    [{ kind: 'image', name: 'image-1.png', mime: 'image/png', data: PNG }],
    { root },
  );
  assert.equal(dirname(saved.files[0].path), saved.directory);
  assert.equal(dirname(saved.directory), resolve(root));
  assert.equal((await readFile(saved.files[0].path)).toString('base64'), PNG);
});

test('a filename cannot climb out of the folder, and two of the same name both survive', async () => {
  const root = await makeRoot();
  const attachments = [
    { kind: 'file', name: '..\\..\\evil.txt', mime: 'text/plain', data: 'YQ==' },
    { kind: 'file', name: '../../evil.txt', mime: 'text/plain', data: 'Yg==' },
    { kind: 'file', name: 'CON', mime: 'text/plain', data: 'Yw==' },
    { kind: 'file', name: '..', mime: 'text/plain', data: 'ZA==' },
  ];
  const saved = await saveAttachments(attachments, { root });
  for (const entry of saved.files) assert.equal(dirname(entry.path), saved.directory);
  assert.equal((await readdir(saved.directory)).length, 4);
});

test('folders from more than a week ago are cleared, newer ones are kept', async () => {
  const root = await makeRoot();
  const old = join(root, 'old');
  const recent = join(root, 'recent');
  await mkdir(old);
  await mkdir(recent);
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60_000);
  await utimes(old, eightDaysAgo, eightDaysAgo);
  await saveAttachments([{ kind: 'file', name: 'a.txt', mime: 'text/plain', data: 'YQ==' }], { root });
  const kept = await readdir(root);
  assert.equal(kept.includes('old'), false);
  assert.equal(kept.includes('recent'), true);
});

test('the note names every saved file by path', () => {
  const note = attachmentNote([{ path: 'C:\\tmp\\a\\shot.png' }, { path: 'C:\\tmp\\a\\log.txt' }]);
  assert.match(note, /shot\.png/);
  assert.match(note, /log\.txt/);
  assert.equal(attachmentNote([]), '');
});
