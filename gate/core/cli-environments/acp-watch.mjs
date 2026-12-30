/**
 * Stop an ACP coding tool that acts on the PC without having asked first.
 *
 * Grok's or Antigravity's own settings may be set to approve everything. The
 * Gate asks for `default` mode, but a tool that changes a file with no
 * `session/request_permission` behind it is a breach of the rule in ADR 0026:
 * cancel the turn, fail it with `acted_without_asking`, and refuse further
 * messages until the operator taps Connect again.
 */

import { isAbsolute, relative, resolve, sep } from 'node:path';

const ACT_KINDS = new Set(['edit', 'delete', 'move']);
const SAFE_KINDS = new Set(['read', 'search', 'think', 'fetch']);
const ACTIVE_STATUSES = new Set(['in_progress', 'completed']);

export function isBreachingKind(kind) {
  return ACT_KINDS.has(kind) || kind === 'execute';
}

/** Every file a tool call or its update names. agy writes one as `/C:/...`. */
function pathsOf(call) {
  const locations = Array.isArray(call.locations) ? call.locations : [];
  const diffs = Array.isArray(call.content) ? call.content.filter((part) => part?.type === 'diff') : [];
  return [...locations, ...diffs].map((part) => String(part?.path ?? '').replace(/^\/(?=[A-Za-z]:)/, ''));
}

function insideOne(dirs, path) {
  if (!isAbsolute(path)) return false;
  return dirs.some((dir) => {
    const rest = relative(dir, resolve(path));
    return rest !== '' && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
  });
}

/**
 * @param {object} options
 * @param {string[]} [options.scratchDirs] the tool's own note folders: an edit wholly inside one needs no request
 * @param {Function} [options.autoRoot] `(sessionId)` → the chat's folder while it is on Auto, else null.
 *   There, edits, deletes and moves inside it and commands need no request.
 * @param {Function} [options.onBreach] called with `{ kind, title, toolCallId }` on the first breach
 * @param {boolean} [options.executeAllowedUnasked] true only if Task 1 proved this tool runs harmless commands unasked
 * @param {Function} [options.onUnaskedCommand] called with `{ command, title, toolCallId }` for an allowed unasked command
 * @param {Function} [options.now]
 */
export function createAskWatch({
  onBreach,
  executeAllowedUnasked = false,
  onUnaskedCommand,
  scratchDirs = [],
  autoRoot,
  now = () => Date.now(),
} = {}) {
  /** key -> { id, title, kind, allowed, command, openedAt } */
  const calls = new Map();
  const allowedRequests = new Set();
  const alwaysAllowed = new Set();
  /** Ids of calls the operator said no to. */
  const refused = new Set();
  let tripped = false;
  let lastOpen = null;

  const keyOf = (id, title) => (typeof id === 'string' && id ? id : title ? `title:${title}` : '');

  function openCall(call, sessionId) {
    const id = typeof call.toolCallId === 'string' ? call.toolCallId : '';
    const title = typeof call.title === 'string' ? call.title : '';
    const key = keyOf(id, title) || `anon-${now()}-${calls.size}`;
    const kind = typeof call.kind === 'string' ? call.kind : 'other';
    const command = typeof call.command === 'string' ? call.command : '';
    const root = autoRoot?.(sessionId) ?? null;
    const allowed = SAFE_KINDS.has(kind)
      || (kind === 'execute' && (executeAllowedUnasked || Boolean(root)))
      || allowedRequests.has(key)
      || allowedRequests.has(`title:${title}`)
      || alwaysAllowed.has(title);
    // Where this call may write unasked: the tool's notes, and on Auto the folder.
    const dirs = [...(kind === 'edit' ? scratchDirs : []), ...(root && ACT_KINDS.has(kind) ? [root] : [])];
    const paths = pathsOf(call);
    const freeDirs = paths.length > 0 && paths.every((path) => insideOne(dirs, path)) ? dirs : null;
    const entry = { id: key, toolCallId: id, title, kind, allowed, freeDirs, command, openedAt: now() };
    calls.set(key, entry);
    if (id) calls.set(id, entry);
    lastOpen = entry;
    if (kind === 'execute' && executeAllowedUnasked && !allowedRequests.has(key) && !alwaysAllowed.has(title)) {
      onUnaskedCommand?.({ command, title, toolCallId: id });
    }
    return entry;
  }

  function findCall(id, title) {
    if (id && calls.has(id)) return calls.get(id);
    if (id && calls.has(`title:${title}`)) return calls.get(`title:${title}`);
    // A permission request or update with no toolCallId matches the open call
    // of the same title.
    if (title) {
      for (const entry of [...calls.values()].reverse()) {
        if (entry.title === title) return entry;
      }
    }
    return id ? calls.get(id) ?? null : lastOpen;
  }

  function trip(entry) {
    if (tripped) return;
    tripped = true;
    onBreach?.({ kind: entry.kind, title: entry.title, toolCallId: entry.toolCallId });
  }

  /** Fed every `session/update` and `session/request_permission` notification. */
  function observe(message) {
    if (tripped) return;
    if (message?.method !== 'session/update') return;
    const update = message.params?.update;
    if (!update || typeof update !== 'object') return;
    if (update.sessionUpdate === 'tool_call') {
      openCall(update, message.params?.sessionId);
      return;
    }
    if (update.sessionUpdate === 'tool_call_update' && ACTIVE_STATUSES.has(update.status)) {
      const entry = findCall(update.toolCallId, update.title);
      if (!entry || !isBreachingKind(entry.kind)) return;
      if (entry.allowed || allowedRequests.has(entry.id) || allowedRequests.has(`title:${entry.title}`)
        || alwaysAllowed.has(entry.title)) return;
      if (entry.freeDirs && pathsOf(update).every((path) => insideOne(entry.freeDirs, path))) return;
      // agy reports a refused call as in progress before failing it.
      if (update.status === 'in_progress' && refused.has(entry.id)) return;
      trip(entry);
    }
  }

  /** Fed the agent's `session/request_permission` once the operator has ruled. */
  function notePermission(params, optionKind) {
    if (tripped) return;
    const title = params?.toolCall?.title;
    const id = params?.toolCall?.toolCallId;
    const key = keyOf(id, title);
    if (optionKind !== 'allow_once' && optionKind !== 'allow_always') {
      const entry = findCall(id, title);
      if (entry) refused.add(entry.id);
      return;
    }
    if (key) allowedRequests.add(key);
    if (title) allowedRequests.add(`title:${title}`);
    if (optionKind === 'allow_always' && title) alwaysAllowed.add(title);
    const entry = findCall(id, title);
    if (entry) entry.allowed = true;
  }

  return {
    observe,
    notePermission,
    trip,
    get tripped() { return tripped; },
    reset() {
      calls.clear();
      allowedRequests.clear();
      alwaysAllowed.clear();
      refused.clear();
      lastOpen = null;
      tripped = false;
    },
  };
}
