import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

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
 * pager), because a repository's own config could name one.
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

function runGit(args, { cwd, execFileImpl = execFile, allowExitOne = false } = {}) {
  return new Promise((resolvePromise, reject) => {
    execFileImpl('git', [...SAFE_CONFIG, ...args], {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: GIT_MAX_BUFFER,
      windowsHide: true,
      encoding: 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat' },
    }, (error, stdout, stderr) => {
      // `git diff --no-index` exits 1 when the files differ, which is the answer.
      if (error && !(allowExitOne && error.code === 1)) {
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolvePromise(String(stdout ?? ''));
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

  const [statusOut, numstatOut, diffOut] = await Promise.all([
    runGit(['status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd: top, execFileImpl }),
    runGit(['diff', base, '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv'], { cwd: top, execFileImpl }),
    runGit(['diff', base, '-M', '--no-ext-diff', '--no-textconv', '--no-color'], { cwd: top, execFileImpl }),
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
      files.push(await untrackedFile(top, row.path, execFileImpl));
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
    });
  }
  return { supported: true, scope: 'workspace', ...(truncated ? { truncated: true } : {}), files };
}

async function untrackedFile(top, path, execFileImpl) {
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
    { cwd: top, execFileImpl, allowExitOne: true },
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
