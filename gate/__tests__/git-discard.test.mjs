import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DISCARD_KEEP_MS,
  discardGitChange,
  readGitChanges,
  restoreGitDiscard,
} from '../core/cli-environments/git-changes.mjs';

// docs/plans/2026-12-28-review-code-changes.md: discard keeps a copy first,
// refuses a file that changed since it was shown, and can be brought back.

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
}

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'gate-git-discard-'));
  const home = await mkdtemp(join(tmpdir(), 'gate-home-discard-'));
  t.after(() => Promise.all([rm(dir, { recursive: true, force: true }), rm(home, { recursive: true, force: true })]));
  git(dir, 'init', '-q');
  // The PC's own line-ending setting must not decide what these tests read.
  git(dir, 'config', 'core.autocrlf', 'false');
  await writeFile(join(dir, 'a.txt'), 'one\ntwo\n');
  await writeFile(join(dir, 'gone.txt'), 'kept\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'init');
  return { dir, home };
}

const row = async (dir, path) => (await readGitChanges({ cwd: dir })).files.find((file) => file.path === path);

test('a changed file goes back to HEAD, and comes back as the agent left it', async (t) => {
  const { dir, home } = await setup(t);
  await writeFile(join(dir, 'a.txt'), 'one\nTWO\nthree\n');
  git(dir, 'add', 'a.txt'); // staged as well as changed
  const shown = await row(dir, 'a.txt');
  assert.match(shown.fingerprint, /^[0-9a-f]{64}$/);

  const { copyId } = await discardGitChange({ cwd: dir, path: 'a.txt', fingerprint: shown.fingerprint, home });
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'one\ntwo\n');
  assert.equal(await row(dir, 'a.txt'), undefined, 'nothing staged or changed is left');

  await restoreGitDiscard({ home, copyId });
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'one\nTWO\nthree\n');
  assert.deepEqual(await readdir(join(home, 'discarded')), [], 'the copy is used up');
});

test('a new file is removed and a deleted one is written back, each recoverable', async (t) => {
  const { dir, home } = await setup(t);
  await mkdir(join(dir, 'sub'));
  await writeFile(join(dir, 'sub', 'new.txt'), 'fresh\n');
  await rm(join(dir, 'gone.txt'));

  const added = await discardGitChange({ cwd: dir, path: 'sub/new.txt', fingerprint: (await row(dir, 'sub/new.txt')).fingerprint, home });
  await assert.rejects(readFile(join(dir, 'sub', 'new.txt')), { code: 'ENOENT' });
  const deleted = await discardGitChange({ cwd: dir, path: 'gone.txt', fingerprint: (await row(dir, 'gone.txt')).fingerprint, home });
  assert.equal(await readFile(join(dir, 'gone.txt'), 'utf8'), 'kept\n');

  await restoreGitDiscard({ home, copyId: added.copyId });
  assert.equal(await readFile(join(dir, 'sub', 'new.txt'), 'utf8'), 'fresh\n');
  await restoreGitDiscard({ home, copyId: deleted.copyId });
  await assert.rejects(readFile(join(dir, 'gone.txt')), { code: 'ENOENT' });
});

test('a file that changed since it was shown is refused and left alone', async (t) => {
  const { dir, home } = await setup(t);
  await writeFile(join(dir, 'a.txt'), 'first edit\n');
  const shown = await row(dir, 'a.txt');
  await writeFile(join(dir, 'a.txt'), 'second edit\n');
  await assert.rejects(
    discardGitChange({ cwd: dir, path: 'a.txt', fingerprint: shown.fingerprint, home }),
    { code: 'changed_since_shown', status: 409 },
  );
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'second edit\n');
  await assert.rejects(readdir(join(home, 'discarded')), { code: 'ENOENT' }, 'no copy was made');
});

test('a path that is not in the change list, or leaves the folder, is refused', async (t) => {
  const { dir, home } = await setup(t);
  const fingerprint = 'f'.repeat(64);
  for (const path of ['a.txt', '../outside.txt', '/etc/passwd', 'sub/../../x']) {
    await assert.rejects(discardGitChange({ cwd: dir, path, fingerprint, home }), (error) => ['not_changed', 'bad_path'].includes(error.code), path);
  }
});

test('a linked folder cannot carry a discard outside the repository', { skip: process.platform === 'win32' }, async (t) => {
  const { dir, home } = await setup(t);
  const outside = await mkdtemp(join(tmpdir(), 'gate-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await symlink(outside, join(dir, 'link'));
  await writeFile(join(outside, 'x.txt'), 'theirs\n');
  await assert.rejects(
    discardGitChange({ cwd: dir, path: 'link/x.txt', fingerprint: 'f'.repeat(64), home }),
    { code: 'bad_path' },
  );
  assert.equal(await readFile(join(outside, 'x.txt'), 'utf8'), 'theirs\n');
});

test('bringing back a file that changed after the discard is refused, and the copy stays', async (t) => {
  const { dir, home } = await setup(t);
  await writeFile(join(dir, 'a.txt'), 'agent\n');
  const { copyId } = await discardGitChange({ cwd: dir, path: 'a.txt', fingerprint: (await row(dir, 'a.txt')).fingerprint, home });
  await writeFile(join(dir, 'a.txt'), 'someone else\n');
  await assert.rejects(restoreGitDiscard({ home, copyId }), { code: 'changed_since_discard', status: 409 });
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'someone else\n');
  assert.deepEqual(await readdir(join(home, 'discarded')), [copyId]);
  await assert.rejects(restoreGitDiscard({ home, copyId: '../../etc' }), { code: 'no_copy' });
});

test('copies older than a week are cleared when a new one is made', async (t) => {
  const { dir, home } = await setup(t);
  await writeFile(join(dir, 'a.txt'), 'v1\n');
  const old = await discardGitChange({ cwd: dir, path: 'a.txt', fingerprint: (await row(dir, 'a.txt')).fingerprint, home, now: 1_000 });
  await writeFile(join(dir, 'gone.txt'), 'v2\n');
  const fresh = await discardGitChange({
    cwd: dir, path: 'gone.txt', fingerprint: (await row(dir, 'gone.txt')).fingerprint, home, now: 1_000 + DISCARD_KEEP_MS + 1,
  });
  assert.deepEqual(await readdir(join(home, 'discarded')), [fresh.copyId]);
  assert.notEqual(old.copyId, fresh.copyId);
});

test('a repository filter is never run by a discard, which is refused', async (t) => {
  const { dir, home } = await setup(t);
  const mark = join(home, 'filter-ran');
  git(dir, 'config', 'filter.spy.smudge', `sh -c 'touch ${mark}; cat'`);
  git(dir, 'config', 'filter.spy.clean', `sh -c 'touch ${mark}; cat'`);
  await writeFile(join(dir, '.gitattributes'), 'a.txt filter=spy\n');
  await writeFile(join(dir, 'a.txt'), 'changed\n');
  await rm(mark, { force: true });
  // Without the filter the written bytes would not be the file, so nothing is.
  await assert.rejects(
    discardGitChange({ cwd: dir, path: 'a.txt', fingerprint: (await row(dir, 'a.txt')).fingerprint, home }),
    { code: 'not_supported' },
  );
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'changed\n');
  await assert.rejects(readFile(mark), { code: 'ENOENT' });
});

test('a discarded file comes back with the line endings a checkout would give it', async (t) => {
  const { dir, home } = await setup(t);
  git(dir, 'config', 'core.autocrlf', 'true');
  await writeFile(join(dir, 'a.txt'), 'changed\r\n');
  await discardGitChange({ cwd: dir, path: 'a.txt', fingerprint: (await row(dir, 'a.txt')).fingerprint, home });
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'one\r\ntwo\r\n');
});

test('a file stored through a git filter is refused and left alone', async (t) => {
  const { dir, home } = await setup(t);
  await writeFile(join(dir, '.gitattributes'), '*.bin filter=lfs\n');
  await writeFile(join(dir, 'big.bin'), 'pointer\n');
  git(dir, '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false', 'add', '.');
  git(dir, '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false', 'commit', '-qm', 'lfs');
  await writeFile(join(dir, 'big.bin'), 'the real bytes, changed\n');
  await assert.rejects(
    discardGitChange({ cwd: dir, path: 'big.bin', fingerprint: (await row(dir, 'big.bin')).fingerprint, home }),
    { code: 'not_supported', status: 409 },
  );
  assert.equal(await readFile(join(dir, 'big.bin'), 'utf8'), 'the real bytes, changed\n');
});
