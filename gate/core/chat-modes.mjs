import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

/**
 * What an agent may do without asking, chat by chat (ADR 0028).
 *
 * Ask is every chat's start and the answer for any chat not listed. Auto lets
 * the Gate approve, for that chat alone, the commands an agent asks to run and
 * the edits it asks to make inside the chat's own folder. Planning denies every
 * request that would change or run something. The Gate's approval service asks
 * `ruling` before it puts a request in front of the phone.
 *
 * A tool that cannot ask before it edits offers fewer modes (`limit`), and its
 * chats start on one of those.
 */

export const CHAT_MODES = ['ask', 'auto', 'planning'];
const MAX_CHATS = 500;
/** The newest rulings each chat keeps, for the phone to show in the chat. */
const MAX_RULINGS = 50;
const SUMMARY_MAX = 160;

const keyOf = (environmentId, sessionId) => `${environmentId}\u0000${sessionId}`;

/** Whether a path resolves inside a folder, following links that exist. */
export async function insideFolder(root, path) {
  if (typeof root !== 'string' || !root || typeof path !== 'string' || !path || path.includes('\0')) return false;
  let realRoot;
  try { realRoot = await realpath(root); } catch { return false; }
  const full = isAbsolute(path) ? resolve(path) : resolve(realRoot, path);
  let probe = full;
  for (;;) {
    try {
      const real = await realpath(probe);
      const rest = full.slice(probe.length);
      const target = rest ? join(real, rest) : real;
      return target === realRoot || target.startsWith(realRoot + sep);
    } catch {
      const up = dirname(probe);
      if (up === probe) return false;
      probe = up;
    }
  }
}

/**
 * The ruling a chat's mode gives one request, or null to ask the phone.
 * `change` is the caller's reading of the request: its kind and the paths it
 * names. A request nobody classified is asked about in every mode but
 * Planning, which refuses it.
 */
export async function modeRuling(entry, change = {}) {
  const mode = entry?.mode;
  if (mode !== 'auto' && mode !== 'planning') return null;
  const kind = change?.kind ?? 'other';
  if (mode === 'planning') return kind === 'read' ? null : 'deny';
  if (kind === 'command') return 'approve';
  if (kind !== 'edit') return null;
  const paths = Array.isArray(change.paths) ? change.paths.filter((path) => typeof path === 'string' && path) : [];
  if (paths.length === 0) return null;
  for (const path of paths) {
    if (!(await insideFolder(entry.root, path))) return null;
  }
  return 'approve';
}

export function createChatModes({ gateHome, now = Date.now } = {}) {
  const file = join(gateHome, 'state', 'chat-modes.json');
  let rows = null;
  let writing = Promise.resolve();
  const limits = new Map();
  const choices = (environmentId) => limits.get(environmentId) ?? { modes: CHAT_MODES, start: 'ask' };
  const unset = (environmentId) => ({ mode: choices(environmentId).start });

  async function load() {
    if (rows) return rows;
    rows = new Map();
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      for (const row of Array.isArray(parsed) ? parsed : []) {
        if (typeof row?.environmentId !== 'string' || typeof row?.sessionId !== 'string') continue;
        if (!CHAT_MODES.includes(row.mode)) continue;
        // An Ask row is kept only for what the chat's earlier mode did, or
        // for what Planning still has to put back.
        if (row.mode === 'ask' && row.held === undefined && !(Array.isArray(row.rulings) && row.rulings.length > 0)) continue;
        rows.set(keyOf(row.environmentId, row.sessionId), row);
      }
    } catch {
      // Missing or unreadable: every chat asks, which is the safe reading.
    }
    return rows;
  }

  function save() {
    const list = [...rows.values()];
    writing = writing.then(async () => {
      await mkdir(dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify(list));
      await rename(temp, file);
    }).catch(() => undefined);
    return writing;
  }

  return {
    /** Read the list once; `peek` answers from it without waiting. */
    ready: () => load(),
    /** The modes one tool's chats may be on, and the one they start on. */
    choices,
    limit(environmentId, { modes, start }) {
      limits.set(environmentId, { modes, start });
    },
    /** What `get` answers, from memory: the start mode until the list is read. */
    peek(environmentId, sessionId) {
      return rows?.get(keyOf(environmentId, sessionId)) ?? unset(environmentId);
    },
    async get(environmentId, sessionId) {
      if (typeof environmentId !== 'string' || typeof sessionId !== 'string') return { mode: 'ask' };
      const row = (await load()).get(keyOf(environmentId, sessionId));
      return row ?? unset(environmentId);
    },
    async set(environmentId, sessionId, mode, root) {
      if (!choices(environmentId).modes.includes(mode)) {
        const names = choices(environmentId).modes.map((name) => name.charAt(0).toUpperCase() + name.slice(1));
        throw Object.assign(new Error(`A chat can be on ${names.slice(0, -1).join(', ')} or ${names.at(-1)}.`), { status: 400, code: 'bad_mode' });
      }
      const map = await load();
      const key = keyOf(environmentId, sessionId);
      // What the chat's mode already did stays shown after the mode changes.
      const rulings = Array.isArray(map.get(key)?.rulings) ? map.get(key).rulings : [];
      const held = map.get(key)?.held;
      map.delete(key);
      if (mode !== 'ask' || rulings.length > 0 || held !== undefined) {
        map.set(key, { environmentId, sessionId, mode, root: typeof root === 'string' ? root : null, at: now(), rulings, ...(held !== undefined ? { held } : {}) });
        // The oldest go first when the list is full; they fall back to Ask.
        for (const old of [...map.keys()].slice(0, Math.max(0, map.size - MAX_CHATS))) map.delete(old);
      }
      await save();
      return { mode };
    },
    /** What Planning changed in the tool's own settings for this chat. */
    held(environmentId, sessionId) {
      return rows?.get(keyOf(environmentId, sessionId))?.held;
    },
    /** Keep, or with null forget, what the chat must be put back to. */
    async hold(environmentId, sessionId, value) {
      const map = await load();
      const key = keyOf(environmentId, sessionId);
      const row = map.get(key) ?? { environmentId, sessionId, mode: 'ask', root: null, at: now(), rulings: [] };
      if (value === null) delete row.held;
      else row.held = value;
      if (row.mode === 'ask' && row.held === undefined && !(row.rulings?.length > 0)) map.delete(key);
      else map.set(key, row);
      await save();
    },
    /** The approval service's question: does this chat's mode settle the request? */
    async ruling(request = {}) {
      const environmentId = request.environmentId ?? request.backendId;
      const sessionId = request.sessionId ?? request.runId;
      if (typeof environmentId !== 'string' || typeof sessionId !== 'string') return null;
      const map = await load();
      const key = keyOf(environmentId, sessionId);
      const { start } = choices(environmentId);
      const entry = map.get(key)
        ?? (start === 'ask' ? null : { environmentId, sessionId, mode: start, root: null, at: now(), rulings: [] });
      if (!entry) return null;
      const ruled = await modeRuling(entry, request.change);
      if (!ruled) return null;
      map.set(key, entry);
      // Kept so the phone can show in the chat what the mode did on its own.
      const summary = String(request.summary ?? request.operation ?? 'a request')
        .replace(/[\r\n\u2028\u2029]+/g, ' ').trim().slice(0, SUMMARY_MAX);
      entry.rulings = [...(Array.isArray(entry.rulings) ? entry.rulings : []), {
        at: now(), decision: ruled, mode: entry.mode, kind: request.change?.kind ?? 'other', summary,
      }].slice(-MAX_RULINGS);
      await save();
      return { decision: ruled, mode: entry.mode };
    },
    /** What the chat's mode decided on its own, oldest first. */
    async rulings(environmentId, sessionId) {
      const entry = (await load()).get(keyOf(environmentId, sessionId));
      return Array.isArray(entry?.rulings) ? entry.rulings : [];
    },
  };
}
