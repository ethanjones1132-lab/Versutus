import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  MAX_UNTRACKED_BYTES,
  parseNumstat,
  parseStatus,
  readGitChanges,
  splitPatches,
} from '../core/cli-environments/git-changes.mjs';
import { createAcpBackend } from '../core/cli-environments/backends/acp.mjs';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
}

async function repo(t) {
  const dir = await mkdtemp(join(tmpdir(), 'gate-git-changes-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q');
  return dir;
}

test('every kind of change in the folder comes back with counts and a patch', async (t) => {
  const dir = await repo(t);
  await writeFile(join(dir, 'a.txt'), 'a\nb\n');
  await writeFile(join(dir, 'gone.txt'), 'x\n');
  await writeFile(join(dir, 'old.txt'), 'line\n'.repeat(10));
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'init');

  await writeFile(join(dir, 'a.txt'), 'a\nB\nc\n');
  await rm(join(dir, 'gone.txt'));
  git(dir, 'mv', 'old.txt', 'new.txt');
  await mkdir(join(dir, 'sub'));
  await writeFile(join(dir, 'sub', 'n.txt'), 'new\n');
  await writeFile(join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 0]));
  await writeFile(join(dir, 'huge.txt'), 'x'.repeat(MAX_UNTRACKED_BYTES + 1));

  const result = await readGitChanges({ cwd: dir });
  assert.equal(result.supported, true);
  assert.equal(result.scope, 'workspace');
  const byPath = Object.fromEntries(result.files.map((file) => [file.path, file]));
  assert.deepEqual(Object.keys(byPath).sort(), ['a.txt', 'bin.dat', 'gone.txt', 'huge.txt', 'new.txt', 'sub/n.txt']);
  assert.equal(byPath['a.txt'].status, 'modified');
  assert.equal(byPath['a.txt'].additions, 2);
  assert.equal(byPath['a.txt'].deletions, 1);
  assert.match(byPath['a.txt'].patch, /^diff --git a\/a\.txt b\/a\.txt/);
  assert.match(byPath['a.txt'].patch, /^\+B$/m);
  assert.equal(byPath['gone.txt'].status, 'deleted');
  assert.equal(byPath['new.txt'].status, 'renamed');
  assert.equal(byPath['sub/n.txt'].status, 'added');
  assert.match(byPath['sub/n.txt'].patch, /^\+new$/m);
  assert.equal(byPath['bin.dat'].binary, true);
  assert.equal(byPath['bin.dat'].patch, undefined);
  assert.equal(byPath['huge.txt'].status, 'too_large');

  // A folder inside the repository sees only what is under it.
  const sub = await readGitChanges({ cwd: join(dir, 'sub') });
  assert.deepEqual(sub.files.map((file) => file.path), ['sub/n.txt']);
});

test('a repository with no commit yet compares against nothing, and a plain folder says why there is no review', async (t) => {
  const dir = await repo(t);
  await writeFile(join(dir, 'first.txt'), 'hello\n');
  const fresh = await readGitChanges({ cwd: dir });
  assert.equal(fresh.supported, true);
  assert.deepEqual(fresh.files.map((file) => [file.path, file.status, file.additions]), [['first.txt', 'added', 1]]);

  const plain = await mkdtemp(join(tmpdir(), 'gate-plain-'));
  t.after(() => rm(plain, { recursive: true, force: true }));
  assert.deepEqual(await readGitChanges({ cwd: plain }), { supported: false, reason: 'not_a_git_repository', files: [] });
  assert.deepEqual(await readGitChanges({}), { supported: false, reason: 'no_folder', files: [] });
});

test('a repository config cannot make git run another program while reading', async (t) => {
  const dir = await repo(t);
  const marker = join(dir, 'ran');
  await writeFile(join(dir, 'f.txt'), 'x\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'init', '--no-verify');
  // Set after the setup commit, so only the read below could trigger them.
  git(dir, 'config', 'core.fsmonitor', `touch ${marker}`);
  git(dir, 'config', 'diff.external', `touch ${marker}`);
  await writeFile(join(dir, 'f.txt'), 'y\n');
  const { access } = await import('node:fs/promises');
  const ran = () => access(marker).then(() => true, () => false);

  // Control: a plain read in this repository does start the program, so the
  // check below means something. A git wrapper on PATH that already blocks it
  // leaves nothing to prove.
  try { execFileSync('git', ['diff'], { cwd: dir, stdio: 'ignore' }); } catch { /* the program's own exit */ }
  if (!(await ran())) {
    t.skip('this git does not run repository-configured programs');
    return;
  }
  await rm(marker, { force: true });

  const result = await readGitChanges({ cwd: dir });
  assert.equal(result.files.find((file) => file.path === 'f.txt')?.status, 'modified');
  assert.equal(await ran(), false);
});

test('git is missing: the review says so instead of failing', async () => {
  const execFileImpl = (file, args, options, callback) => {
    const error = new Error('spawn git ENOENT');
    error.code = 'ENOENT';
    callback(error, '', '');
  };
  assert.deepEqual(await readGitChanges({ cwd: '/anywhere', execFileImpl }), { supported: false, reason: 'git_not_installed', files: [] });
});

test('the parsers read git output exactly', () => {
  assert.deepEqual(parseStatus(' M a.txt\0R  new.txt\0old.txt\0?? n.txt\0 D d.txt\0A  x.txt\0'), [
    { path: 'a.txt', status: 'modified' },
    { path: 'new.txt', status: 'renamed' },
    { path: 'n.txt', status: 'untracked' },
    { path: 'd.txt', status: 'deleted' },
    { path: 'x.txt', status: 'added' },
  ]);
  const counts = parseNumstat('2\t1\ta.txt\0-\t-\tbin.dat\0' + '0\t0\t\0old.txt\0new.txt\0');
  assert.deepEqual(counts.get('a.txt'), { additions: 2, deletions: 1, binary: false });
  assert.deepEqual(counts.get('bin.dat'), { additions: 0, deletions: 0, binary: true });
  assert.ok(counts.has('new.txt'));
  const patches = splitPatches('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/d b/d\ndeleted file mode 100644\n--- a/d\n+++ /dev/null\n@@ -1 +0,0 @@\n-z\n');
  assert.deepEqual([...patches.keys()], ['a', 'd']);
  assert.match(patches.get('d'), /^-z$/m);
});

test('an ACP agent reviews its own folder', async (t) => {
  const dir = await repo(t);
  await writeFile(join(dir, 'made-by-agent.md'), '# hi\n');
  const backend = createAcpBackend({ rpc: { request: async () => ({}) }, cwd: dir, subscribe: () => () => {}, record: { id: 'x', label: 'X' } });
  const changes = await backend.getSessionChanges('any');
  assert.equal(changes.scope, 'workspace');
  assert.deepEqual(changes.files.map((file) => file.path), ['made-by-agent.md']);
});
