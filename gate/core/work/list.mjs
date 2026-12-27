import * as fsp from 'node:fs/promises';

const TOOL_TIMEOUT_MS = 8_000;
const PEEK_BYTES = 64 * 1024;

/** Windows paths compare without regard to case or slash direction. */
export function normalizePath(path) {
  const text = typeof path === 'string' ? path : '';
  return process.platform === 'win32'
    ? text.replace(/\//g, '\\').toLowerCase()
    : text;
}

/**
 * Read at most 64 KB from the head and 64 KB from the tail of a transcript.
 * Claude Code projects hold files hundreds of megabytes long; reading one whole
 * to build a list row made /v1/work slower than the phone's read budget.
 */
export async function peekTranscript(path, { fs = fsp, bytes = PEEK_BYTES } = {}) {
  const info = await fs.stat(path);
  const handle = await fs.open(path, 'r');
  try {
    const head = Buffer.alloc(Math.min(bytes, info.size));
    const { bytesRead: headRead } = await handle.read(head, 0, head.length, 0);
    let tailText = '';
    if (info.size > bytes) {
      const tail = Buffer.alloc(bytes);
      const { bytesRead: tailRead } = await handle.read(tail, 0, tail.length, info.size - bytes);
      tailText = tail.subarray(0, tailRead).toString('utf8');
    }
    const lines = head.subarray(0, headRead).toString('utf8').split('\n');
    let title = null;
    for (const line of lines) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (entry.type !== 'user') continue;
      const content = entry.message?.content;
      const text = Array.isArray(content)
        ? content.find((part) => part?.type === 'text' && typeof part.text === 'string')?.text
        : typeof content === 'string' ? content : null;
      if (text) { title = text.slice(0, 80); break; }
    }
    const tailLines = tailText.split('\n').filter(Boolean).slice(1);
    let lastTimestamp = null;
    for (const line of tailLines.reverse()) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (typeof entry.timestamp === 'string') { lastTimestamp = Date.parse(entry.timestamp); break; }
    }
    return { title, lastTimestamp: Number.isFinite(lastTimestamp) ? lastTimestamp : null, mtimeMs: info.mtimeMs };
  } finally {
    await handle.close();
  }
}

function secondsOf(value, now) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return Math.round(now / 1000);
  return Math.round(ms / 1000);
}

/**
 * One list across tools and folders.
 *
 * Each backend answers for each folder in parallel, bounded by 8 s; a tool
 * that fails or times out is named in `missing` without hiding the rest. A
 * folder id travels with each chat; the usual folder (`id: null`) wins when a
 * saved folder points to the same path, so one chat is never listed twice.
 */
export async function listWork({
  backends = [],
  folders = [],
  desk = null,
  limit = 30,
  now = Date.now,
  toolTimeoutMs = TOOL_TIMEOUT_MS,
} = {}) {
  const seenFolders = new Set();
  const scopedFolders = [];
  // Usual folder first, so its null id wins on a path collision.
  for (const folder of [...folders].sort((a, b) => (a.id === null ? -1 : b.id === null ? 1 : 0))) {
    const key = normalizePath(folder.path);
    if (seenFolders.has(key)) continue;
    seenFolders.add(key);
    scopedFolders.push(folder);
  }
  const chats = [];
  const missing = new Array(backends.length).fill(null);
  const nowMs = typeof now === 'function' ? now() : now;

  await Promise.all(backends.map(async (backend, index) => {
    const label = backend.label ?? backend.id;
    const fail = () => { missing[index] = label; };
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), toolTimeoutMs);
      timer.unref?.();
    });
    let answer;
    try {
      answer = await Promise.race([
        Promise.all(scopedFolders.map(async (folder) => {
          const rows = await backend.list(folder.path, folder);
          return { folder, rows: Array.isArray(rows) ? rows : [] };
        })),
        timeout,
      ]);
    } catch {
      fail();
      return;
    } finally {
      clearTimeout(timer);
    }
    if (!answer) {
      fail();
      return;
    }
    const perBackend = new Map();
    for (const { folder, rows } of answer) {
      for (const row of rows) {
        if (!row?.id) continue;
        const key = `${backend.id}:${row.id}`;
        if (perBackend.has(key)) continue;
        const entry = {
          id: row.id,
          backendId: backend.id,
          botId: row.bot ?? null,
          title: row.title ?? row.preview ?? null,
          last_active: secondsOf(row.last_active, nowMs),
          ...(Number.isFinite(Number(row.message_count)) ? { message_count: Number(row.message_count) } : {}),
          folder: { id: folder.id, name: folder.name },
        };
        const state = desk?.stateOf?.(backend.id, row) ?? null;
        if (state) entry.desk = state;
        perBackend.set(key, entry);
      }
    }
    chats.push(...[...perBackend.values()]
      .sort((a, b) => b.last_active - a.last_active)
      .slice(0, limit));
  }));

  chats.sort((a, b) => b.last_active - a.last_active);
  const counts = new Map();
  for (const chat of chats) {
    const key = chat.folder.id === null ? 'null' : chat.folder.id;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    chats,
    folders: scopedFolders.map((folder) => ({
      id: folder.id,
      name: folder.name,
      path: folder.path,
      there: folder.there !== false,
      chats: counts.get(folder.id === null ? 'null' : folder.id) ?? 0,
    })),
    missing: missing.filter(Boolean),
  };
}
