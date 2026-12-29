import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * What changed in an agent's working folder, read from git.
 *
 * Claude Code, Codex and ACP agents keep no per-session diff the Gate can ask
 * for, but each works in one folder (the environment's workspace root). When
 * that folder is a git checkout, its uncommitted changes against HEAD are the
 * honest answer to "what did the agent change": every edited, added, deleted
 * and new untracked file, with its patch. It is the folder's state, not one
 * session's, so the result says so (`scope: 'workspace'`) and the app labels it.
 *
 * git runs with no shell and with every setting that could start another
 * program turned off for this call (fsmonitor, external diff, textconv,
 * pager, content filters), because a repository's own config could name one.
 */

/** Files listed at most; past this the list ends with `truncated: true`. */
export const MAX_FILES = 300;
/** An untracked file larger than this is listed without its contents. */
export const MAX_UNTRACKED_BYTES = 512 * 1024;
const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 16 * 1024 * 1024;
/** git's id for the empty tree: the base for a repository with no commit yet. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const SAFE_CONFIG = [
  '-c', 'core.fsmonitor=false',
  '-c', 'core.pager=cat',
  '-c', 'diff.external=',
  '-c', 'core.quotepath=false',
  '-c', 'color.ui=false',
];

/**
 * The repository's own content filters, switched off by name for each call.
 * `git status` and `git diff` run a filter's clean command on files whose
 * stat changed, and a repository's config can name any program there. Reading
 * config runs nothing, so the names are read first and each is emptied.
 */
async function filterOff(cwd, execFileImpl = execFile) {
  const out = await new Promise((resolvePromise) => {
    execFileImpl('git', [...SAFE_CONFIG, 'config', '--get-regexp', '^filter\\.'], {
      cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true, encoding: 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    }, (error, stdout) => resolvePromise(error ? '' : String(stdout ?? '')));
  });
  const names = new Set();
  for (const line of out.split('\n')) {
    const match = /^filter\.(.+)\.(?:clean|smudge|process|required)\s/.exec(line);
    if (match) names.add(match[1]);
  }
  return [...names].flatMap((name) => [
    '-c', `filter.${name}.clean=`, '-c', `filter.${name}.smudge=`,
    '-c', `filter.${name}.process=`, '-c', `filter.${name}.required=false`,
  ]);
}

function runGit(args, { cwd, execFileImpl = execFile, allowExitOne = false, bytes = false, off = [] } = {}) {
  return new Promise((resolvePromise, reject) => {
    execFileImpl('git', [...SAFE_CONFIG, ...off, ...args], {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: GIT_MAX_BUFFER,
      windowsHide: true,
      encoding: bytes ? 'buffer' : 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat' },
    }, (error, stdout, stderr) => {
      // `git diff --no-index` exits 1 when the files differ, which is the answer.
      if (error && !(allowExitOne && error.code === 1)) {
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolvePromise(bytes ? Buffer.from(stdout ?? '') : String(stdout ?? ''));
    });
  });
}

/** Split one `git diff` output into per-file patches keyed by the new path. */
export function splitPatches(output) {
  const patches = new Map();
  const starts = [...output.matchAll(/^diff --git /gm)].map((match) => match.index);
  starts.forEach((start, index) => {
    const chunk = output.slice(start, starts[index + 1] ?? output.length);
    const plus = /^\+\+\+ (?:b\/)?(.+)$/m.exec(chunk);
    const minus = /^--- (?:a\/)?(.+)$/m.exec(chunk);
    const header = /^diff --git a\/(.+) b\/(.+)$/m.exec(chunk);
    let path = plus && plus[1] !== '/dev/null' ? plus[1] : minus && minus[1] !== '/dev/null' ? minus[1] : header?.[2];
    if (!path) return;
    path = path.replace(/\t$/, '');
    patches.set(path, chunk.replace(/\n$/, '') + '\n');
  });
  return patches;
}

/** Parse `git diff --numstat -z` (rename-aware) into path → counts. */
export function parseNumstat(output) {
  const counts = new Map();
  const fields = output.split('\0');
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (!field) continue;
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(field);
    if (!match) continue;
    let path = match[3];
    // A rename prints an empty path, then the old and new paths as fields.
    if (path === '') {
      index += 2;
      path = fields[index] ?? '';
    }
    counts.set(path, {
      additions: match[1] === '-' ? 0 : Number(match[1]),
      deletions: match[2] === '-' ? 0 : Number(match[2]),
      binary: match[1] === '-',
    });
  }
  return counts;
}

/** Parse `git status --porcelain=v1 -z` into rows with a plain status word. */
export function parseStatus(output) {
  const rows = [];
  const fields = output.split('\0');
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (!field || field.length < 4) continue;
    const code = field.slice(0, 2);
    const path = field.slice(3);
    if (code[0] === 'R' || code[0] === 'C') index += 1; // the original path follows
    if (code === '!!') continue;
    let status = 'modified';
    if (code === '??') status = 'untracked';
    else if (code.includes('D')) status = 'deleted';
    else if (code[0] === 'A') status = 'added';
    else if (code[0] === 'R') status = 'renamed';
    rows.push({ path, status });
  }
  return rows;
}

/**
 * @param {object} options
 * @param {string} options.cwd             the agent's working folder
 * @param {Function} [options.execFileImpl]
 * @returns {Promise<{ supported: boolean, scope?: 'workspace', reason?: string, truncated?: boolean, files: object[] }>}
 */
export async function readGitChanges({ cwd, execFileImpl } = {}) {
  if (typeof cwd !== 'string' || !cwd) return { supported: false, reason: 'no_folder', files: [] };
  let top;
  try {
    top = (await runGit(['rev-parse', '--show-toplevel'], { cwd, execFileImpl })).trim();
  } catch (error) {
    const missingGit = error?.code === 'ENOENT';
    return { supported: false, reason: missingGit ? 'git_not_installed' : 'not_a_git_repository', files: [] };
  }
  let base = 'HEAD';
  try {
    await runGit(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: top, execFileImpl });
  } catch {
    base = EMPTY_TREE;
  }

  const off = await filterOff(top, execFileImpl);
  const [statusOut, numstatOut, diffOut] = await Promise.all([
    runGit(['status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd: top, execFileImpl, off }),
    runGit(['diff', base, '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv'], { cwd: top, execFileImpl, off }),
    runGit(['diff', base, '-M', '--no-ext-diff', '--no-textconv', '--no-color'], { cwd: top, execFileImpl, off }),
  ]);
  const counts = parseNumstat(numstatOut);
  const patches = splitPatches(diffOut);
  // A folder inside a larger repository only reports what is under it.
  const prefix = relative(top, resolve(cwd)).replace(/\\/g, '/');
  const inScope = (path) => !prefix || path === prefix || path.startsWith(`${prefix}/`);

  const files = [];
  let truncated = false;
  for (const row of parseStatus(statusOut)) {
    if (!inScope(row.path)) continue;
    if (files.length >= MAX_FILES) {
      truncated = true;
      break;
    }
    if (row.status === 'untracked') {
      files.push({ ...(await untrackedFile(top, row.path, execFileImpl, off)), fingerprint: await fingerprintOf(join(top, row.path)) });
      continue;
    }
    const count = counts.get(row.path) ?? { additions: 0, deletions: 0, binary: false };
    const patch = patches.get(row.path);
    files.push({
      path: row.path,
      status: row.status,
      additions: count.additions,
      deletions: count.deletions,
      ...(patch && !count.binary ? { patch } : {}),
      ...(count.binary ? { binary: true } : {}),
      fingerprint: await fingerprintOf(join(top, row.path)),
    });
  }
  return { supported: true, scope: 'workspace', ...(truncated ? { truncated: true } : {}), files };
}

async function untrackedFile(top, path, execFileImpl, off) {
  const full = join(top, path);
  let size = 0;
  try {
    const info = await stat(full);
    if (!info.isFile()) return { path, status: 'added', additions: 0, deletions: 0 };
    size = info.size;
  } catch {
    return { path, status: 'added', additions: 0, deletions: 0 };
  }
  if (size > MAX_UNTRACKED_BYTES) return { path, status: 'too_large', additions: 0, deletions: 0 };
  if (isAbsolute(path) || path.split('/').includes('..')) return { path, status: 'added', additions: 0, deletions: 0 };
  const patch = await runGit(
    ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color', '--', '/dev/null', path],
    { cwd: top, execFileImpl, allowExitOne: true, off },
  ).catch(() => '');
  const binary = /^Binary files /m.test(patch);
  const additions = binary ? 0 : patch.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).length;
  return {
    path,
    status: 'added',
    additions,
    deletions: 0,
    ...(patch && !binary ? { patch } : {}),
    ...(binary ? { binary: true } : {}),
  };
}

// ─── Discard, and bring it back ─────────────────────────────────────
// docs/plans/2026-12-28-review-code-changes.md. No git command that writes the
// working tree runs here: checkout and restore apply a repository's own
// filters, and a filter can name a program. The committed bytes are read with
// `cat-file --filters`, with every named filter emptied, so only git's own
// line-ending rules apply, and written with Node; `reset` only touches the index.
// A file stored through a filter is refused: without it the bytes are wrong.

/** How long a kept copy waits to be brought back. */
export const DISCARD_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export class ChangeError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** sha256 of a file's bytes, or of the word "absent" when it is not there. */
export async function fingerprintOf(full) {
  try {
    const info = await lstat(full);
    if (!info.isFile()) return createHash('sha256').update(info.isSymbolicLink() ? 'symlink' : 'other').digest('hex');
    return createHash('sha256').update(await readFile(full)).digest('hex');
  } catch {
    return createHash('sha256').update('absent').digest('hex');
  }
}

const literal = (path) => `:(literal)${path}`;
const isCopyId = (id) => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);

/** The repository's top, and the path's full name inside it, refusing escapes. */
async function placeIn(cwd, path, execFileImpl) {
  if (typeof path !== 'string' || !path || path.includes('\0') || isAbsolute(path) || path.split(/[\\/]/).includes('..')) {
    throw new ChangeError('bad_path', 'That isn’t a file in the agent’s folder.');
  }
  let top;
  try {
    top = (await runGit(['rev-parse', '--show-toplevel'], { cwd, execFileImpl })).trim();
  } catch {
    throw new ChangeError('not_a_git_repository', 'The agent’s folder is not a git repository.', 409);
  }
  const realTop = await realpath(top);
  const full = resolve(realTop, path);
  if (full !== realTop && !full.startsWith(realTop + sep)) {
    throw new ChangeError('bad_path', 'That isn’t a file in the agent’s folder.');
  }
  // The deepest folder that exists must still be inside: a linked folder
  // cannot carry the write somewhere else.
  let probe = dirname(full);
  for (;;) {
    try {
      const real = await realpath(probe);
      if (real !== realTop && !real.startsWith(realTop + sep)) {
        throw new ChangeError('bad_path', 'That isn’t a file in the agent’s folder.');
      }
      break;
    } catch (error) {
      if (error instanceof ChangeError) throw error;
      const up = dirname(probe);
      if (up === probe) break;
      probe = up;
    }
  }
  return { top: realTop, full };
}

async function pruneCopies(home, now) {
  const root = join(home, 'discarded');
  let names = [];
  try { names = await readdir(root); } catch { return; }
  for (const name of names) {
    if (!isCopyId(name)) continue;
    try {
      const record = JSON.parse(await readFile(join(root, name, 'record.json'), 'utf8'));
      if (now - Number(record.at) > DISCARD_KEEP_MS) await rm(join(root, name), { recursive: true, force: true });
    } catch {
      // An unreadable copy is left for a person to look at.
    }
  }
}

/**
 * Put one changed file back as it is in HEAD, keeping a copy first.
 * Refused unless the path is in the folder's change list now and the file is
 * exactly as the list showed it.
 */
export async function discardGitChange({ cwd, path, fingerprint, home, execFileImpl, now = Date.now() } = {}) {
  if (typeof home !== 'string' || !home) throw new ChangeError('no_home', 'The Gate has nowhere to keep a copy.', 500);
  const { top, full } = await placeIn(cwd, path, execFileImpl);
  const listed = await readGitChanges({ cwd, execFileImpl });
  const row = listed.files.find((file) => file.path === path);
  if (!listed.supported || !row) throw new ChangeError('not_changed', 'That file has no changes to discard.', 404);
  if (row.status === 'renamed') throw new ChangeError('not_supported', 'A renamed file can’t be discarded from the phone.', 409);
  if (typeof fingerprint !== 'string' || row.fingerprint !== fingerprint) {
    throw new ChangeError('changed_since_shown', 'The file changed since it was shown. Open Changes again.', 409);
  }

  // What HEAD has at that path: a plain file to write back, or nothing.
  let base = null;
  const off = await filterOff(top, execFileImpl);
  const tree = (await runGit(['ls-tree', '-z', 'HEAD', '--', literal(path)], { cwd: top, execFileImpl, off }).catch(() => '')).split('\0')[0];
  if (tree) {
    const mode = tree.split(' ')[0];
    if (mode !== '100644' && mode !== '100755') {
      throw new ChangeError('not_supported', 'Links and submodules can’t be discarded from the phone.', 409);
    }
    const attr = (await runGit(['check-attr', '-z', 'filter', '--', path], { cwd: top, execFileImpl, off })).split('\0')[2];
    if (attr && attr !== 'unspecified' && attr !== 'unset') {
      throw new ChangeError('not_supported', 'This file is stored through a git filter, so it can’t be discarded from the phone.', 409);
    }
    base = await runGit(['cat-file', '--filters', `HEAD:${path}`], { cwd: top, execFileImpl, bytes: true, off });
  }
  const current = await lstat(full).catch(() => null);
  if (current && !current.isFile()) throw new ChangeError('not_supported', 'Only files can be discarded from the phone.', 409);

  // The copy comes first. Nothing is touched if it can't be written.
  await pruneCopies(home, now);
  const copyId = randomUUID();
  const dir = join(home, 'discarded', copyId);
  await mkdir(dir, { recursive: true });
  const existed = Boolean(current);
  if (existed) await writeFile(join(dir, 'file'), await readFile(full));

  await runGit(['reset', '-q', '--', literal(path)], { cwd: top, execFileImpl, off }).catch(() => undefined);
  if (base) {
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, base);
  } else if (existed) {
    await unlink(full);
  }
  const after = await fingerprintOf(full);
  await writeFile(join(dir, 'record.json'), JSON.stringify({ top, path, existed, after, at: now }));
  return { copyId, path };
}

/** Bring a discarded file back, if nothing has touched it since. */
export async function restoreGitDiscard({ home, copyId, execFileImpl } = {}) {
  if (!isCopyId(copyId) || typeof home !== 'string' || !home) throw new ChangeError('no_copy', 'There is no copy to bring back.', 404);
  const dir = join(home, 'discarded', copyId);
  let record;
  try {
    record = JSON.parse(await readFile(join(dir, 'record.json'), 'utf8'));
  } catch {
    throw new ChangeError('no_copy', 'There is no copy to bring back.', 404);
  }
  const { full } = await placeIn(record.top, record.path, execFileImpl);
  if (await fingerprintOf(full) !== record.after) {
    throw new ChangeError('changed_since_discard', 'The file changed after it was discarded, so the copy was kept and nothing was written.', 409);
  }
  if (record.existed) {
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, await readFile(join(dir, 'file')));
  } else {
    await unlink(full).catch(() => undefined);
  }
  await rm(dir, { recursive: true, force: true });
  return { path: record.path };
}
