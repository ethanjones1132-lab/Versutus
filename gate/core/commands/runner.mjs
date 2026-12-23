import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { readJsonFile, writeFileAtomic } from '../atomic-file.mjs';
import { createWindowsJob } from '../cli-environments/windows-job.mjs';
import { createWindowsProcessTree } from './process-tree.mjs';
import { shellCommand, stopsTheGate } from './shell-command.mjs';

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_:-]{1,128}$/.test(id);
const fingerprint = (owner, id) => createHash('sha256').update(JSON.stringify([owner, id])).digest('hex');
const statuses = ['running', 'failed', 'done', 'stopped', 'unknown'];
export class CommandError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// Absolute byte cursors keep polling cheap even after the buffer wraps.
// Decode each pipe independently before combining stdout and stderr.
function outputBuffer(capacity) {
  const bytes = Buffer.alloc(capacity);
  let next = 0;
  function append(text) {
    const chunk = Buffer.from(text);
    next += chunk.length;
    const tail = chunk.subarray(Math.max(0, chunk.length - capacity));
    const at = (next - tail.length) % capacity;
    const written = tail.copy(bytes, at);
    if (written < tail.length) tail.copy(bytes, 0, written);
  }
  function read(after) {
    let start = Math.min(next, Math.max(next - capacity, after));
    while (start < next && (bytes[start % capacity] & 0xc0) === 0x80) start++;
    const at = start % capacity;
    const end = at + next - start;
    const output = end <= capacity ? bytes.toString('utf8', at, end)
      : Buffer.concat([bytes.subarray(at), bytes.subarray(0, end - capacity)]).toString();
    return { next, output, dropped: start !== after };
  }
  function lastLine() {
    const tail = read(Math.max(0, next - 4096)).output;
    const line = stripVTControlCharacters(tail).trimEnd().split(/[\r\n]/).pop();
    return Array.from(line).slice(0, 120).join('');
  }
  return { append, read, lastLine };
}

function validRecord(row) {
  return typeof row?.owner === 'string' && validId(row.runId) && typeof row.name === 'string'
    && statuses.includes(row.status) && Number.isFinite(row.startedAt)
    && (row.finishedAt === null || Number.isFinite(row.finishedAt))
    && (row.exitCode === null || Number.isInteger(row.exitCode));
}

export function createCommandRunner({
  file, spawnImpl = spawn, now = Date.now, limits = {}, onFinished,
  platform = process.platform, treeFactory = createWindowsProcessTree,
} = {}) {
  let rows;
  let saved;
  let expired;
  let closed = false;
  const revoked = new Set();
  const active = new Map();
  const outputs = new WeakMap();
  let pending = Promise.resolve();

  async function load() {
    const { state, value } = await readJsonFile(file);
    if (state === 'missing') {
      rows = [];
      expired = new Set();
      return;
    }
    if (state !== 'ok' || !Array.isArray(value?.runs) || !value.runs.every(validRecord)
        || !Array.isArray(value.expired) || !value.expired.every(id => /^[a-f0-9]{64}$/.test(id))) {
      throw new CommandError('history_unreadable', 'The Gate could not read past runs.', 500);
    }
    saved = JSON.stringify(value);
    rows = value.runs;
    expired = new Set(value.expired);
    for (const row of rows) {
      if (row.status === 'running') Object.assign(row, { status: 'unknown', reason: 'gate_restart' });
    }
  }

  // Serialize reservations, completion and shutdown. Nothing is spawned
  // before its id is durable, even for two simultaneous POSTs.
  function enqueue(action) {
    const next = pending.then(async () => {
      if (!rows) await load();
      return action();
    });
    pending = next.catch(() => {});
    return next;
  }

  async function save() {
    await mkdir(dirname(file), { recursive: true });
    // Also protect a file that became unreadable after the initial load.
    const { state, value } = await readJsonFile(file);
    if (state === 'corrupt' || JSON.stringify(value) !== saved) {
      throw new CommandError('history_unreadable', 'The run history changed or cannot be read.', 500);
    }
    const next = JSON.stringify({ runs: rows, expired: [...expired] });
    await writeFileAtomic(file, next, { mode: 0o600 });
    saved = next;
  }

  const find = (owner, id) => rows.find(r => r.owner === owner && r.runId === id);
  function present(row) {
    if (!row) return null;
    const { runId, name, startedAt, finishedAt, exitCode, status, reason } = row;
    return { runId, name, startedAt, finishedAt, exitCode, status, ...(reason && { reason }),
      lastLine: outputs.get(row)?.lastLine() ?? '' };
  }

  async function finish(row, status, reason, exitCode = null) {
    if (row.status !== 'running') return present(row);
    active.get(row)?.tree.forget();
    clearTimeout(active.get(row)?.timer);
    active.delete(row);
    Object.assign(row, { status, reason, exitCode, finishedAt: now() });
    await save();
    if (!closed && !revoked.has(row.owner)) {
      const event = { trigger: 'button', deviceId: row.owner, name: row.name, runId: row.runId, state: status };
      Promise.resolve().then(() => onFinished?.(event)).catch(() => {});
    }
    return present(row);
  }

  async function stopRow(row, timeout = false) {
    const entry = active.get(row);
    if (!entry) return present(row);
    // A close event during termination queues behind this operation, and must
    // never be mistaken for the command having succeeded.
    entry.stopping = true;
    try {
      if (await entry.terminate() === false) return finish(row, 'unknown', 'stop_unconfirmed');
    } catch {
      console.warn('The Gate could not terminate a command tree.');
      return finish(row, 'unknown', 'stop_unconfirmed');
    }
    return timeout ? finish(row, 'failed', 'too_long') : finish(row, 'stopped');
  }

  function observe(row, child, spawnedAt) {
    const job = createWindowsJob();
    job.add(child);
    const tree = treeFactory().track(child.pid, spawnedAt);
    const entry = {
      timer: null,
      stopping: false,
      exitedAt: null,
      tree,
      async terminate() {
        if (platform !== 'win32' && child.pid && spawnImpl === spawn) {
          try { process.kill(-child.pid, 'SIGKILL'); return; } catch { /* fall back to the child */ }
        }
        const verified = await tree.terminate();
        if (verified !== true) await job.terminate();
        return verified;
      },
    };
    const output = outputs.get(row);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', output.append);
    }
    const settle = action => enqueue(action).catch(() => {
      console.warn('The Gate could not save a command result.');
    });
    child.once('exit', () => {
      // Never pass a recycled root pid to taskkill while waiting for pipe
      // closure. The independent tree keeps tracking the descendants.
      job.remove(child);
      entry.exitedAt = now();
      tree.onExit();
    });
    child.once('error', () => {
      tree.forget();
      settle(() => finish(row, 'failed', 'not_started'));
    });
    child.once('close', code => {
      const closedAt = now();
      settle(() => {
        if (entry.stopping) return;
        // On Windows `close` reports the PowerShell exit code, even when a
        // descendant that inherited the pipes is what kept the stream open.
        // That is not proof that the work succeeded.
        if (platform === 'win32' && entry.exitedAt !== null && code === 0
            && closedAt - entry.exitedAt > 100) {
          return finish(row, 'unknown');
        }
        return finish(row, code === 0 ? 'done' : 'failed', 'exit', code);
      });
    });
    entry.timer = setTimeout(() => settle(() => stopRow(row, true)), limits.timeoutMs ?? 3600000);
    entry.timer.unref();
    active.set(row, entry);
  }

  async function start(owner, { runId, name, command, cwd }) {
    if (closed || revoked.has(owner)) throw new CommandError('closed', 'The Gate is closing or access ended.', 403);
    if (!validId(runId)) throw new CommandError('invalid_id', 'A run needs an id.');
    const existing = find(owner, runId);
    if (existing) return present(existing);
    if (expired.has(fingerprint(owner, runId))) throw new CommandError('expired', 'That run is no longer available.', 410);
    if (typeof command !== 'string' || !command.trim() || command.includes('\0') || command.length > 32768
        || typeof name !== 'string' || !name.trim() || Array.from(name).length > 22) {
      throw new CommandError('invalid_run', 'Enter a button name and command.');
    }
    if (stopsTheGate(command)) throw new CommandError('stops_the_gate', 'A button cannot stop or restart the Gate.');
    if (active.size >= (limits.concurrent ?? 4)) throw new CommandError('too_many', 'Four commands are already running.', 429);
    // The label alone is persisted and sent to the lock screen.
    if (name.includes(command.trim())) name = 'Button';
    const row = { owner, runId, name, startedAt: now(), finishedAt: null, status: 'running', exitCode: null };
    const previous = rows;
    rows = [row, ...rows];
    const owned = rows.filter(r => r.owner === owner);
    // Never evict a still-running job. Retain only a digest for evicted
    // results so that a stale phone retry cannot repeat a side effect.
    const oldest = owned.length > 50 && owned.findLast(r => r.status !== 'running');
    if (oldest) {
      rows.splice(rows.indexOf(oldest), 1);
      expired.add(fingerprint(owner, oldest.runId));
    }
    try {
      await save();
    } catch {
      rows = previous;
      if (oldest) expired.delete(fingerprint(owner, oldest.runId));
      throw new CommandError('history_unwritable', 'The Gate could not save this run.', 500);
    }
    const output = outputBuffer(limits.bytes ?? 256 * 1024);
    outputs.set(row, output);
    if (!cwd || !(await stat(cwd).catch(() => null))?.isDirectory()) {
      output.append('That folder is missing.');
      return finish(row, 'failed', 'not_started');
    }
    if (closed || revoked.has(owner)) return finish(row, 'stopped');
    try {
      const shell = shellCommand(command);
      const spawnedAt = Date.now();
      const child = spawnImpl(shell.command, shell.args, {
        cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: platform !== 'win32',
      });
      observe(row, child, spawnedAt);
    } catch {
      return finish(row, 'failed', 'not_started');
    }
    return present(row);
  }

  function shutdown(owner) {
    if (owner === undefined) closed = true;
    else revoked.add(owner);
    return pending.then(() => {
      if (!active.size) return;
      return enqueue(async () => {
        for (const row of active.keys()) {
          if (owner !== undefined && row.owner !== owner) continue;
          // An unwritable history must not prevent the other jobs stopping.
          await stopRow(row).catch(() => console.warn('Could not save a stopped command.'));
        }
      });
    });
  }

  return {
    start: (owner, input) => enqueue(() => start(owner, input)),
    list: owner => enqueue(() => rows.filter(r => r.owner === owner).map(present)),
    read: (owner, id, after = 0) => enqueue(() => {
      const row = find(owner, id);
      if (!row) return null;
      if (!Number.isSafeInteger(after) || after < 0) throw new CommandError('invalid_cursor', 'Use a valid output position.');
      const page = outputs.get(row)?.read(after) ?? { output: '', next: 0, dropped: true };
      return { run: present(row), ...page };
    }),
    stop: (owner, id) => enqueue(() => stopRow(find(owner, id))),
    closeFor: owner => shutdown(owner),
    close: () => shutdown(),
  };
}
