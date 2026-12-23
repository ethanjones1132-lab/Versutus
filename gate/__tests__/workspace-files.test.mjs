import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, stat, symlink, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWorkspaceFiles, MAX_TEXT_BYTES } from '../core/workspace-files.mjs';

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'gate-files-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'project');
  const secret = join(base, 'secret');
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(secret);
  await writeFile(join(root, 'README.md'), '# hello\n');
  await writeFile(join(root, 'src', 'main.js'), 'console.log(1);\n');
  await writeFile(join(root, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
  await writeFile(join(secret, 'key.txt'), 'do not read\n');
  const files = createWorkspaceFiles({
    listEnvironments: async () => [
      { id: 'cc', label: 'Claude Code', workspacePolicy: { roots: [root] } },
      { id: 'empty', label: 'No folders', workspacePolicy: { roots: [] } },
    ],
  });
  return { base, root, secret, files };
}

test('lists folders first, then files, with sizes', async (t) => {
  const { files } = await fixture(t);
  const roots = await files.roots();
  assert.deepEqual(roots.map((entry) => [entry.environmentId, entry.roots[0].name]), [['cc', 'project']]);
  const listing = await files.list('cc', 0, '');
  assert.deepEqual(listing.entries.map((entry) => [entry.name, entry.type]), [['src', 'folder'], ['logo.png', 'file'], ['README.md', 'file']]);
  assert.equal(listing.entries.find((entry) => entry.name === 'README.md').size, 8);
  assert.deepEqual((await files.list('cc', 0, 'src')).entries.map((entry) => entry.name), ['main.js']);
  await assert.rejects(() => files.list('cc', 0, 'README.md'), { code: 'not_a_folder' });
  await assert.rejects(() => files.list('empty', 0, ''), { code: 'unknown_environment' });
  await assert.rejects(() => files.list('cc', 3, ''), { code: 'not_found' });
});

test('nothing outside the agent folder can be reached, by path or by link', async (t) => {
  const { files, root, secret } = await fixture(t);
  for (const path of ['../secret/key.txt', 'src/../../secret/key.txt', '/etc/passwd', 'C:/Windows/win.ini', 'a\0b']) {
    await assert.rejects(() => files.read('cc', 0, path), { code: 'outside_workspace' }, path);
  }
  // Junctions exercise real directory traversal on Windows without requiring
  // developer mode or an elevated symlink privilege.
  const directoryLink = process.platform === 'win32' ? 'junction' : 'dir';
  await symlink(secret, join(root, 'escape'), directoryLink);
  await assert.rejects(() => files.list('cc', 0, 'escape'), { code: 'outside_workspace' });
  await assert.rejects(() => files.read('cc', 0, 'escape/key.txt'), { code: 'outside_workspace' });
  await assert.rejects(() => files.write('cc', 0, 'escape/new.txt', { text: 'x', ifMatch: null }), { code: 'outside_workspace' });
  const listing = await files.list('cc', 0, '');
  assert.equal(listing.entries.find((entry) => entry.name === 'escape').type, 'link_outside');
  // A link that stays inside is followed.
  await symlink(join(root, 'src'), join(root, 'src-link'), directoryLink);
  assert.equal((await files.list('cc', 0, '')).entries.find((entry) => entry.name === 'src-link').type, 'folder');
});

test('a file symlink to a secret outside the workspace cannot be read', async (t) => {
  const { files, root, secret } = await fixture(t);
  try {
    await symlink(join(secret, 'key.txt'), join(root, 'escape-file'), 'file');
  } catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('File symlinks require Windows developer mode or elevation');
    throw error;
  }
  await assert.rejects(() => files.read('cc', 0, 'escape-file'), { code: 'outside_workspace' });
});

test('reads text with a version tag, and lists binaries and large files without opening them', async (t) => {
  const { files, root } = await fixture(t);
  const readme = await files.read('cc', 0, 'README.md');
  assert.equal(readme.kind, 'text');
  assert.equal(readme.text, '# hello\n');
  assert.match(readme.etag, /^[\w-]{22}$/);
  assert.equal((await files.read('cc', 0, 'logo.png')).kind, 'binary');
  await writeFile(join(root, 'big.log'), 'x'.repeat(MAX_TEXT_BYTES + 1));
  const big = await files.read('cc', 0, 'big.log');
  assert.equal(big.kind, 'too_large');
  assert.equal(big.text, undefined);
  await assert.rejects(() => files.read('cc', 0, 'src'), { code: 'not_a_file' });
  await assert.rejects(() => files.read('cc', 0, 'nope.txt'), { code: 'not_found' });
});

test('a save needs the version it edited, so a change made meanwhile is never overwritten', async (t) => {
  const { files, root } = await fixture(t);
  await chmod(join(root, 'src', 'main.js'), 0o750);
  const opened = await files.read('cc', 0, 'src/main.js');
  const saved = await files.write('cc', 0, 'src/main.js', { text: 'console.log(2);\n', ifMatch: opened.etag });
  assert.equal(await readFile(join(root, 'src', 'main.js'), 'utf8'), 'console.log(2);\n');
  if (process.platform !== 'win32') assert.equal((await stat(join(root, 'src', 'main.js'))).mode & 0o777, 0o750, 'mode kept');

  // The agent edits the file; the phone's next save with the old tag is refused.
  await writeFile(join(root, 'src', 'main.js'), 'console.log("agent");\n');
  await assert.rejects(
    () => files.write('cc', 0, 'src/main.js', { text: 'mine\n', ifMatch: saved.etag }),
    { code: 'conflict', status: 409 },
  );
  assert.equal(await readFile(join(root, 'src', 'main.js'), 'utf8'), 'console.log("agent");\n');

  const created = await files.write('cc', 0, 'src/new.txt', { text: 'new\n', ifMatch: null });
  assert.equal(created.path, 'src/new.txt');
  await assert.rejects(() => files.write('cc', 0, 'src/new.txt', { text: 'again\n', ifMatch: null }), { code: 'conflict' });
  await assert.rejects(() => files.write('cc', 0, 'missing/dir/file.txt', { text: 'x', ifMatch: null }), { code: 'not_found' });
  await assert.rejects(() => files.write('cc', 0, 'logo.png', { text: 'x', ifMatch: 'whatever' }), { code: 'not_text' });
  await assert.rejects(() => files.write('cc', 0, 'README.md', { text: 'x'.repeat(MAX_TEXT_BYTES + 1), ifMatch: 'x' }), { code: 'too_large' });
  await assert.rejects(() => files.write('cc', 0, 'README.md', { ifMatch: 'x' }), { code: 'invalid_body' });
});

test('ifMatch null falls back to exclusive creation where hard links are unsupported, keeping collisions', async (t) => {
  const { root } = await fixture(t);
  let linkCalls = 0;
  const noHardLinks = async () => {
    linkCalls += 1;
    throw Object.assign(new Error('hard links are not supported on this volume'), { code: 'EPERM' });
  };
  const files = createWorkspaceFiles({
    listEnvironments: async () => [{ id: 'cc', workspacePolicy: { roots: [root] } }],
    linkImpl: noHardLinks,
  });

  const created = await files.write('cc', 0, 'src/fresh.txt', { text: 'first\n', ifMatch: null });
  assert.equal(created.path, 'src/fresh.txt');
  assert.equal(await readFile(join(root, 'src', 'fresh.txt'), 'utf8'), 'first\n');
  assert.equal(linkCalls, 1, 'the hard link was attempted before the fallback');

  await assert.rejects(
    () => files.write('cc', 0, 'src/fresh.txt', { text: 'second\n', ifMatch: null }),
    { code: 'conflict', status: 409 },
  );
  assert.equal(await readFile(join(root, 'src', 'fresh.txt'), 'utf8'), 'first\n');
  const opened = await files.read('cc', 0, 'src/fresh.txt');
  assert.equal((await files.write('cc', 0, 'src/fresh.txt', { text: 'edited\n', ifMatch: opened.etag })).path, 'src/fresh.txt');
  assert.equal(await readFile(join(root, 'src', 'fresh.txt'), 'utf8'), 'edited\n');

  const results = await Promise.all([
    files.write('cc', 0, 'src/race.txt', { text: 'one', ifMatch: null }).then(() => 200, error => error.code),
    files.write('cc', 0, 'src/race.txt', { text: 'two', ifMatch: null }).then(() => 200, error => error.code),
  ]);
  assert.deepEqual(results.sort(), [200, 'conflict']);
  assert.ok(['one', 'two'].includes(await readFile(join(root, 'src', 'race.txt'), 'utf8')));
  assert.deepEqual((await readdir(join(root, 'src'))).filter(entry => entry.endsWith('.tmp')), []);
});
