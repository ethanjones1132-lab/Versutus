import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { normalizePath } from './list.mjs';

const CLAUDE_TIMEOUT_MS = 5_000;
const CACHE_MS = 5_000;
const RECENT_MS = 30 * 60_000;

/** `claude agents --json`, bounded at 5 s; never prints or logs a credential. */
function probeClaudeAgents() {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const child = spawn(
      isWin ? 'cmd.exe' : 'claude',
      isWin ? ['/d', '/s', '/c', '"claude" agents --json'] : ['agents', '--json'],
      { windowsHide: true, ...(isWin ? { windowsVerbatimArguments: true } : {}) },
    );
    let out = '';
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      if (isWin) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill();
      finish({ ok: false, reason: 'timeout' });
    }, CLAUDE_TIMEOUT_MS);
    child.stdout?.on('data', (chunk) => { out += String(chunk); });
    child.on('error', () => finish({ ok: false, reason: 'spawn' }));
    child.on('close', (code) => {
      if (code !== 0) return finish({ ok: false, reason: 'exit' });
      try {
        const parsed = JSON.parse(out);
        const rows = Array.isArray(parsed) ? parsed : parsed?.agents;
        if (!Array.isArray(rows)) return finish({ ok: false, reason: 'shape' });
        finish({ ok: true, rows });
      } catch {
        finish({ ok: false, reason: 'json' });
      }
    });
  });
}

/**
 * OpenCode's documented `/api/session/active`, using the local service file.
 * Its address and password are held in memory only and never logged or sent
 * to the phone.
 */
async function probeOpenCodeActive() {
  const raw = await readFile(join(homedir(), '.local', 'state', 'opencode', 'service.json'), 'utf8');
  const service = JSON.parse(raw);
  const headers = service.password
    ? { Authorization: `Basic ${Buffer.from(`opencode:${service.password}`).toString('base64')}` }
    : {};
  const response = await fetch(`${String(service.url).replace(/\/+$/, '')}/api/session/active`, {
    headers,
    signal: AbortSignal.timeout(2_000),
  });
  if (!response.ok) return { ok: false };
  const parsed = await response.json();
  return { ok: true, active: parsed.data?.data ?? parsed.data ?? {} };
}

async function defaultRun(kind) {
  try {
    if (kind === 'claude') return await probeClaudeAgents();
    if (kind === 'opencode') return await probeOpenCodeActive();
  } catch {
    return { ok: false };
  }
  return { ok: false };
}

function claudeRowState(row) {
  if (row.state !== undefined) {
    if (['working', 'blocked', 'running'].includes(row.state)) return 'working';
    if (['done', 'failed', 'stopped', 'completed'].includes(row.state)) return null;
    return 'maybe';
  }
  if (['busy', 'waiting', 'working'].includes(row.status)) return 'working';
  if (row.status === 'idle') return 'open';
  return 'maybe';
}

function keyOf(backendId, id) {
  return `${backendId}:${id}`;
}

function asSet(ownTurns) {
  const value = typeof ownTurns === 'function' ? ownTurns() : ownTurns;
  return new Set(Array.isArray(value) ? value : value instanceof Set ? value : []);
}

/**
 * What is open or working at the desk, kept across one list and reusable fresh
 * before a send. A failed probe is always "can't tell" (`maybe`), never
 * "closed", so the phone offers a copy rather than writing into a live chat.
 */
export function createDesk({
  run = defaultRun,
  ownTurns = () => new Set(),
  now = Date.now,
  cacheMs = CACHE_MS,
  recentMs = RECENT_MS,
} = {}) {
  let cached = null;
  const states = new Map();

  function compute(claude, openCode, chats, own) {
    states.clear();
    const claudeById = new Map();
    const badFolders = new Set();
    let claudeBadAll = false;
    if (!claude?.ok) {
      claudeBadAll = true;
    } else {
      for (const row of claude.rows ?? []) {
        const folder = normalizePath(row.cwd ?? '');
        if (!row.sessionId) {
          if (folder) badFolders.add(folder);
          else claudeBadAll = true;
          continue;
        }
        if (own.has(row.sessionId)) continue;
        const state = claudeRowState(row);
        const key = row.sessionId;
        const rank = { null: 0, open: 1, working: 2, maybe: 3 };
        const previous = claudeById.get(key);
        if (previous === undefined || (rank[state] ?? 3) > (rank[previous] ?? 3)) {
          claudeById.set(key, state);
        }
      }
    }
    const active = new Set();
    if (openCode?.ok) {
      const data = openCode.active;
      if (Array.isArray(data)) {
        for (const row of data) if (row?.id ?? row?.sessionID) active.add(row.id ?? row.sessionID);
      } else if (data && typeof data === 'object') {
        for (const id of Object.keys(data)) active.add(id);
      }
    }
    const at = typeof now === 'function' ? now() : now;
    for (const chat of chats ?? []) {
      if (!chat?.id) continue;
      let state = null;
      if (own.has(chat.id)) {
        state = null;
      } else if (chat.backendId?.includes('claude')) {
        if (claudeById.has(chat.id)) state = claudeById.get(chat.id);
        else if (badFolders.has(normalizePath(chat.cwd ?? chat.folder?.path ?? ''))) state = 'maybe';
        else if (claudeBadAll) state = 'maybe';
      } else if (chat.backendId?.includes('opencode')) {
        if (active.has(chat.id)) state = 'working';
      } else if (chat.backendId?.includes('codex')) {
        const seconds = Number(chat.last_active);
        if (Number.isFinite(seconds) && at - seconds * 1000 >= 0 && at - seconds * 1000 < recentMs) {
          state = 'maybe';
        }
      }
      if (state) states.set(keyOf(chat.backendId, chat.id), state);
    }
  }

  return {
    async look({ fresh = false, chats = [], probe = 'all' } = {}) {
      const at = typeof now === 'function' ? now() : now;
      const needClaude = probe === 'all' || probe === 'claude';
      const needOpenCode = probe === 'all' || probe === 'opencode';
      if (fresh || !cached || at - cached.at >= cacheMs) {
        const [claude, openCode] = await Promise.all([
          needClaude ? run('claude') : Promise.resolve(cached?.claude ?? null),
          needOpenCode ? run('opencode') : Promise.resolve(cached?.openCode ?? null),
        ]);
        cached = {
          claude: needClaude ? claude : cached?.claude ?? null,
          openCode: needOpenCode ? openCode : cached?.openCode ?? null,
          at,
        };
      }
      compute(cached.claude, cached.openCode, chats, asSet(ownTurns));
      return { at: cached.at, states: Object.fromEntries(states) };
    },
    stateOf(backendId, chat) {
      return states.get(keyOf(backendId, chat?.id ?? chat)) ?? null;
    },
  };
}
