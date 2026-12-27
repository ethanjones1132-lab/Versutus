import { routineKey, runFailed } from '../alerts/routines.mjs';
import { parseRoutineOwner } from '../cron-view.mjs';
import { readAnswer } from './headline.mjs';
import { reasonFor } from './reasons.mjs';
import { mergeRows, rowsFrom } from './rows.mjs';
import { createResultsStore } from './store.mjs';

const DAY = 86_400_000;
const FIRST_LOOKBACK_MS = 7 * DAY;
const RETENTION_MS = 30 * DAY;
const MAX_ROWS = 500;
const SESSION_LIMIT = 20;
const SESSION_TIMEOUT_MS = 20_000;
const MESSAGE_LIMIT = 40;
const MAX_READS_PER_HOME = 3;
const MAX_TRIES = 3;

const NUMERIC = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/** Milliseconds from a Hermes epoch-seconds value, an ISO string, or millis. */
function time(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value < 1e12 ? value * 1000 : value) : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (NUMERIC.test(trimmed)) {
    const number = Number(trimmed);
    return Number.isFinite(number) ? Math.round(number < 1e12 ? number * 1000 : number) : null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const homeKey = (backendId, scopeBotId) => JSON.stringify([String(backendId), scopeBotId ?? null]);
const record = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const newest = (a, b) => b.startedAt - a.startedAt || byId(a, b);

/** Keep the newest 30 days and 500 rows; drop pending reads whose row is gone. */
function retain(state, at) {
  const cutoff = at - RETENTION_MS;
  const rows = state.rows
    .filter((row) => {
      const atTime = Number.isFinite(row?.startedAt) ? row.startedAt : row?.endedAt;
      return Number.isFinite(atTime) && atTime >= cutoff;
    })
    .sort(newest)
    .slice(0, MAX_ROWS);
  const live = new Set(rows.map((row) => row.id));
  const targets = new Set(rows.filter((row) => row.open?.id !== row.id).map((row) => row.open?.id).filter(Boolean));
  const homes = {};
  for (const [key, home] of Object.entries(state.homes)) {
    if (!record(home)) continue;
    homes[key] = {
      ...home,
      pending: (Array.isArray(home.pending) ? home.pending : [])
        .filter((entry) => entry && live.has(entry.rowId)),
      done: (Array.isArray(home.done) ? home.done : []).filter((target) => targets.has(target)),
    };
  }
  return { ...state, homes, rows };
}

/** A headline read from an answer, or null when no usable answer was returned. */
function applyAnswer(row, text) {
  const answer = readAnswer(text);
  const next = { ...row };
  delete next.headline;
  delete next.from;
  delete next.says;
  delete next.why;
  if (answer.kind === 'none') return next;
  if (answer.kind === 'failed') {
    next.end = 'failed';
    next.why = reasonFor(text);
    return next;
  }
  if (answer.kind === 'nothing') {
    next.headline = 'Nothing to report';
    next.from = 'read';
    next.says = 'nothing';
    return next;
  }
  next.headline = answer.text;
  next.from = answer.kind;
  if (answer.couldNot) next.says = 'could-not';
  return next;
}

/** The text of the last assistant message in a Hermes transcript. */
function lastAssistantText(messages) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message?.role !== 'assistant') continue;
    const text = Array.isArray(message.content)
      ? message.content.filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('')
      : typeof message.content === 'string' ? message.content : '';
    if (text.trim()) return text;
  }
  return null;
}

/** The last answered step's text in a stored Gate automation run. */
function lastStepText(steps) {
  for (let i = (steps?.length ?? 0) - 1; i >= 0; i -= 1) {
    const text = steps[i]?.text;
    if (typeof text === 'string' && text.trim()) return text;
  }
  return null;
}

function endOfStatus(status) {
  if (/^(?:done|completed|complete|finished|success|succeeded|ok)$/i.test(status ?? '')) return 'finished';
  if (runFailed(status)) return 'failed';
  if (/^(?:cancell?ed|stopped)$/i.test(status ?? '')) return 'stopped';
  return 'cut-off';
}

/** Rows from the Gate's own automation store. Status and identity come from the stored run. */
function automationRows(runs, at) {
  const rows = [];
  for (const run of Array.isArray(runs) ? runs : []) {
    if (!record(run) || !run.id || !/^(?:done|completed|complete|finished|success|succeeded|ok|failed|error|stopped|cancell?ed|interrupted)$/i.test(run.status ?? '')) continue;
    const startedAt = time(run.startedAt);
    const endedAt = time(run.endedAt);
    if (startedAt == null || startedAt < at - RETENTION_MS) continue;
    const routine = `gate:${String(run.routineId ?? run.id)}`;
    const row = {
      routine,
      name: String(run.name ?? run.routineId ?? 'Routine'),
      backendId: 'gate',
      id: `${routine}:run:${run.id}`,
      startedAt,
      ...(endedAt != null ? { endedAt } : {}),
      end: endOfStatus(run.status),
      open: { page: 'run', id: String(run.id) },
    };
    if (row.end === 'failed') {
      row.why = reasonFor(run.error);
    } else {
      const text = lastStepText(run.steps);
      if (text != null) Object.assign(row, applyAnswer(row, text) ?? {});
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Rows from the Gate's own scheduler history.
 *
 * `schedulers` is an async callback (or an array) returning an agreed list:
 *   [{ backendId, scopeBotId?, jobs: [{ id, name?, history?: [{
 *        id, started_at, finished_at?, status, output?, error?
 *   }] }] }]
 * `scheduler.listJobs()` from `scheduler/index.mjs` already returns
 * `{ jobs }` with that `history` shape, so Task 4 can wrap each scheduler as
 * `async () => [{ backendId, scopeBotId, jobs: (await scheduler.listJobs()).jobs }]`.
 * The history entry's real `id` opens the Gate's own page (`page: 'own'`).
 */
async function schedulerRows(schedulers, at) {
  const sources = typeof schedulers === 'function' ? await schedulers() : schedulers;
  const rows = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    if (!record(source) || !source.backendId || !Array.isArray(source.jobs)) continue;
    const scopeBotId = source.scopeBotId ?? null;
    for (const job of source.jobs) {
      if (!record(job) || !job.id) continue;
      for (const entry of Array.isArray(job.history) ? job.history : []) {
        if (!record(entry) || !entry.id) continue;
        const startedAt = time(entry.started_at);
        const endedAt = time(entry.finished_at);
        if (startedAt == null || startedAt < at - RETENTION_MS) continue;
        const { botId, title } = parseRoutineOwner(job.name);
        const routine = routineKey({ backendId: source.backendId, scopeBotId, id: String(job.id) });
        const failed = /^(?:error|failed|failure)$/i.test(entry.status ?? '');
        const row = {
          routine,
          name: title || String(job.id),
          backendId: source.backendId,
          ...(scopeBotId || botId ? { botId: scopeBotId || botId } : {}),
          ...(scopeBotId ? { scopeBotId } : {}),
          id: `${routine}:history:${entry.id}`,
          startedAt,
          ...(endedAt != null ? { endedAt } : {}),
          end: /^(?:cancell?ed|stopped)$/i.test(entry.status ?? '') ? 'stopped' : failed ? 'failed' : 'finished',
          open: { page: 'own', id: String(entry.id) },
        };
        if (failed) {
          row.why = reasonFor(entry.error ?? entry.output);
        } else if (typeof entry.output === 'string') {
          Object.assign(row, applyAnswer(row, entry.output) ?? {});
        }
        rows.push(row);
      }
    }
  }
  return rows;
}

/**
 * Keep one durable list of every routine's runs, filling in each run's headline
 * once from its last messages. Nothing here starts Hermes: every Hermes read
 * goes through `manager.getIfAnswering`, and only when a run record changed or a
 * earlier read is still pending.
 */
export function createResults({ gateHome, manager, automationStore, schedulers, now = Date.now } = {}) {
  const store = createResultsStore({ gateHome });
  const clock = () => (typeof now === 'function' ? now() : (typeof now === 'number' ? now : Date.now()));
  const pendingNotes = new Map();
  const activeNotes = new Map();
  let tail = Promise.resolve();
  let scheduled = false;
  let stopped = false;

  function queuePending(home, rowId, target) {
    home.pending = Array.isArray(home.pending) ? home.pending : [];
    if (home.done?.includes(target)) return;
    const existing = home.pending.find((entry) => entry.rowId === rowId || entry.target === target);
    if (existing) {
      if (existing.target !== target) home.pending[home.pending.indexOf(existing)] = { rowId, target, tries: 0 };
      else existing.rowId = rowId;
      return;
    }
    home.pending.push({ rowId, target, tries: 0 });
  }

  async function resolveBackend(cache, backendId, scopeBotId) {
    const key = homeKey(backendId, scopeBotId);
    if (!cache.has(key)) {
      if (!cache.has(backendId)) cache.set(backendId, await manager?.getIfAnswering(backendId) ?? null);
      const root = cache.get(backendId);
      let scoped = scopeBotId ? null : root ?? null;
      if (root && scopeBotId && typeof root.forBot === 'function') {
        try {
          scoped = await root.forBot(scopeBotId);
        } catch {
          scoped = null;
        }
      }
      cache.set(key, scoped);
    }
    return cache.get(key);
  }

  function recordIdentity(job, key) {
    const execution = job?.latest_execution;
    if (!execution || /^(?:claimed|running|missed)$/i.test(execution.status ?? '')
      || /fire claim lost/i.test(execution.error ?? '')) return { recordId: null, status: String(execution?.status ?? '') };
    const started = time(execution.started_at);
    return { recordId: started == null ? null : String(execution.id ?? execution.execution_id ?? `${key}:record:${started}`), status: String(execution.status ?? '') };
  }

  async function readOne(backendId, scopeBotId, entry, backendCache, at) {
    const key = homeKey(backendId, scopeBotId);
    const scoped = await resolveBackend(backendCache, backendId, scopeBotId);
    if (!scoped || typeof scoped.listMessages !== 'function') return false;
    let messages;
    try {
      messages = await scoped.listMessages(entry.target, MESSAGE_LIMIT, { latest: true });
    } catch {
      messages = null;
    }
    await store.update((state) => {
      const homes = { ...state.homes };
      const home = homes[key];
      if (!home) return state;
      const pending = (home.pending ?? []).filter((item) => !(item.rowId === entry.rowId && item.target === entry.target));
      const current = state.rows.find((row) => row.id === entry.rowId && row.open?.id === entry.target);
      const read = Array.isArray(messages);
      const tries = (entry.tries ?? 0) + 1;
      const done = new Set(home.done ?? []);
      if (read || tries >= MAX_TRIES) done.add(entry.target);
      else if (current) pending.push({ ...entry, tries });
      homes[key] = { ...home, pending, done: [...done] };
      const text = read ? lastAssistantText(messages) : null;
      const nextRow = current && read ? (text == null
        ? { ...current, end: 'failed', why: reasonFor('empty response') }
        : applyAnswer(current, text)) : null;
      const rows = nextRow ? state.rows.map((row) => row.id === nextRow.id ? nextRow : row) : state.rows;
      return retain({ ...state, homes, rows }, at);
    });
    return Array.isArray(messages);
  }

  /** The Gate's own stores, read fresh; never cached and never starting Hermes. */
  async function gateSourceRows(at) {
    const schedulerPart = schedulers ? await schedulerRows(schedulers, at).catch(() => []) : [];
    const automationPart = automationStore?.listRuns
      ? automationRows(await automationStore.listRuns().catch(() => []), at) : [];
    return [...schedulerPart, ...automationPart];
  }

  async function pass(backendId, jobs) {
    const at = clock();
    const initial = await store.read();
    if (!initial) return;
    const raw = Array.isArray(jobs) ? jobs : [];

    // Group by the raw job's home scope, never by its display [bot:...] owner.
    const groups = new Map();
    for (const job of raw) {
      if (!record(job) || job.id == null) continue;
      const scopeBotId = job.scopeBotId ?? null;
      const key = homeKey(backendId, scopeBotId);
      if (!groups.has(key)) groups.set(key, { backendId, scopeBotId, jobs: [] });
      groups.get(key).jobs.push(job);
    }

    const changed = new Set();
    const savedJobs = {};
    for (const [key, group] of groups) {
      const home = initial.homes[key];
      const nextJobs = {};
      let different = !record(home);
      for (const job of group.jobs) {
        const id = String(job.id);
        const identity = recordIdentity(job, routineKey({ backendId, scopeBotId: group.scopeBotId, id }));
        const previous = home?.jobs?.[id];
        if (!previous || previous.recordId !== identity.recordId || previous.status !== identity.status) different = true;
        nextJobs[id] = identity;
      }
      savedJobs[key] = nextJobs;
      if (different || home?.scanPending || (home?.pending?.length ?? 0) > 0) changed.add(key);
    }

    const gateRows = await gateSourceRows(at);

    const backendCache = new Map();
    const produced = [];
    const scans = new Map();
    for (const [key, group] of groups) {
      if (!changed.has(key)) continue;
      const home = initial.homes[key];
      const lookback = (home?.seenAt ?? at) - FIRST_LOOKBACK_MS;
      const scoped = await resolveBackend(backendCache, backendId, group.scopeBotId);
      const sessions = scoped && typeof scoped.listSessions === 'function'
        ? await scoped.listSessions(SESSION_LIMIT, { source: 'cron', timeoutMs: SESSION_TIMEOUT_MS }).catch(() => null)
        : null;
      scans.set(key, !Array.isArray(sessions));
      const usableSessions = (Array.isArray(sessions) ? sessions : []).filter((session) => {
        const started = time(session?.started_at);
        const ended = time(session?.ended_at);
        return !session?.parent_session_id && started != null && ended != null
          && started >= lookback;
      });
      const chatsById = new Map(usableSessions.map((session) => [session.id, session]));
      for (const job of group.jobs) {
        const latest = job.latest_execution;
        const started = time(latest?.started_at);
        const execution = record(latest) && started != null && started >= lookback ? latest : null;
        for (const row of rowsFrom({
          backendId,
          scopeBotId: group.scopeBotId,
          job,
          execution,
          sessions: usableSessions,
          jobs: group.jobs,
        })) {
          // A completed execution record can outrank the chat's own no-output
          // verdict inside rowsFrom; Hermes' known no-output mark is a failure.
          const chat = row.open && row.open.id !== row.id ? chatsById.get(row.open.id) : null;
          if (chat?.end_reason === 'cron_incomplete_no_output') {
            row.end = 'failed';
            row.why = reasonFor('empty response');
          }
          const previous = initial.rows.find((saved) => saved.id === row.id && saved.open?.id === row.open?.id);
          if (row.end === 'finished' && previous?.end === 'failed' && home?.done?.includes(row.open?.id)) {
            row.end = 'failed';
            row.why = previous.why;
          }
          produced.push({ key, row });
        }
      }
    }

    // Persist record changes, new rows and pending reads before any message read.
    const persisted = await store.update((state) => {
      const homes = { ...state.homes };
      for (const [key, group] of groups) {
        const previous = homes[key];
        homes[key] = {
          backendId,
          scopeBotId: group.scopeBotId,
          seenAt: previous?.seenAt ?? at,
          jobs: savedJobs[key],
          pending: Array.isArray(previous?.pending) ? previous.pending.slice() : [],
          done: Array.isArray(previous?.done) ? previous.done.slice() : [],
          scanPending: scans.get(key) ?? previous?.scanPending ?? false,
        };
      }
      const rows = mergeRows(state.rows, [...produced.map((item) => item.row), ...gateRows]);
      const byRow = new Map(rows.map((row) => [row.id, row]));
      for (const { key, row } of produced) {
        const current = byRow.get(row.id) ?? rows.find((saved) => saved.routine === row.routine && saved.open?.id === row.open?.id);
        if (!current) continue;
        if (current.end === 'failed' || current.headline !== undefined || current.why) continue;
        const target = current.open && current.open.id !== current.id ? current.open.id : null;
        if (!target) continue; // a record-only target (open.id === row.id) is never message-read
        if (homes[key]) queuePending(homes[key], current.id, target);
      }
      return retain({ ...state, homes, rows }, at);
    });
    if (!persisted) return;

    // At most three runs per home per pass, one at a time, each persisted as it lands.
    for (const [key, group] of groups) {
      const home = persisted.homes[key] ?? { pending: [] };
      const todo = (home.pending ?? []).filter((item) => item && (item.tries ?? 0) < MAX_TRIES).slice(0, MAX_READS_PER_HOME);
      for (const entry of todo) {
        await readOne(backendId, group.scopeBotId, entry, backendCache, at);
      }
    }
  }

  async function settle() {
    while (scheduled) await tail;
  }

  const signatureOf = (jobs) => {
    try {
      return JSON.stringify(jobs ?? []);
    } catch {
      return '';
    }
  };

  function kick() {
    if (scheduled || stopped) return;
    scheduled = true;
    tail = tail.then(async () => {
      try {
        while (pendingNotes.size && !stopped) {
          const batch = [...pendingNotes];
          pendingNotes.clear();
          for (const [backendId, { jobs, signature }] of batch) {
            activeNotes.set(backendId, signature);
            try {
              await pass(backendId, jobs);
            } finally {
              activeNotes.delete(backendId);
            }
          }
        }
      } finally {
        scheduled = false;
        if (pendingNotes.size && !stopped) kick();
      }
    }).catch(() => {});
  }

  return {
    /** Background, non-blocking: callers such as /v1/routines never wait on Hermes reads. */
    note(backendId, jobs) {
      if (stopped) return;
      const id = String(backendId);
      const rows = Array.isArray(jobs) ? jobs : [];
      const signature = signatureOf(rows);
      // Two identical notes at once — even one arriving mid-pass — are one pass.
      if (activeNotes.get(id) === signature || pendingNotes.get(id)?.signature === signature) return;
      pendingNotes.set(id, { jobs: rows, signature });
      kick();
    },
    async list({ limit, before, beforeId, routine } = {}) {
      // Gate-owned runs are read fresh even before the first Hermes note.
      if (schedulers || automationStore?.listRuns) {
        const at = clock();
        const gateRows = await gateSourceRows(at);
        await store.update((state) => state && retain({
          ...state,
          rows: mergeRows(state.rows, gateRows),
        }, at));
      }
      const state = await store.read();
      const unreadable = state ? 0 : 1;
      let rows = state ? state.rows.slice() : [];
      if (routine !== undefined && routine !== null) rows = rows.filter((row) => row.routine === routine);
      if (before !== undefined && before !== null && before !== '') {
        const cursor = String(before);
        if (/^\d+$/.test(cursor)) {
          const cutoff = Number(cursor);
          rows = rows.filter((row) => row.startedAt < cutoff
            || (row.startedAt === cutoff && typeof beforeId === 'string' && row.id > beforeId));
        } else {
          const index = rows.findIndex((row) => row.id === cursor);
          rows = index < 0 ? [] : rows.slice(index + 1);
        }
      }
      rows.sort(newest);
      const size = Number.isInteger(limit) && limit >= 0 ? limit : rows.length;
      return { results: rows.slice(0, size), more: rows.length > size, unreadable };
    },
    /** Deterministic wait for every queued pass and durable write. */
    settle,
    async stop() {
      stopped = true;
      pendingNotes.clear();
      await settle();
    },
  };
}
