import { parseResults, type ResultRow } from '@/lib/routines/results';

export const BRIEF_UNREADABLE = 'The brief on this PC could not be read.';

export type BriefWaiting =
  | { kind: 'approval'; id: string; title: string; botId?: string; sessionId?: string }
  | { kind: 'question'; id: string; title: string; botId?: string; sessionId?: string }
  | { kind: 'hermes'; id: string; title: string; since?: number }
  | { kind: 'missed'; routine: string; title: string; due: number };

export type BriefDue = { routine: string; name: string; at: number; botId?: string };

export type Brief = {
  at: number;
  since: number;
  waiting: BriefWaiting[];
  overnight: { results: ResultRow[]; total: number; failed: number; unreadable: boolean };
  today: BriefDue[];
  /** A block the PC could not read in full: empty there does not mean none. */
  partial: { waiting: boolean; today: boolean };
  notes: string[];
};

type Wire = Record<string, unknown>;

function record(value: unknown): Wire | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Wire : null;
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const list = (value: unknown) => (Array.isArray(value) ? value : []);

function waitingRow(value: unknown): BriefWaiting | null {
  const row = record(value);
  const title = text(row?.title);
  if (!row || !title) return null;
  const id = text(row.id);
  if ((row.kind === 'approval' || row.kind === 'question') && id) {
    const botId = text(row.botId);
    const sessionId = text(row.sessionId);
    return { kind: row.kind, id, title, ...(botId ? { botId } : {}), ...(sessionId ? { sessionId } : {}) };
  }
  if (row.kind === 'hermes' && id) {
    const since = number(row.since);
    return { kind: 'hermes', id, title, ...(since !== undefined ? { since } : {}) };
  }
  const routine = text(row.routine);
  const due = number(row.due);
  if (row.kind === 'missed' && routine && due !== undefined) return { kind: 'missed', routine, title, due };
  return null;
}

function dueRow(value: unknown): BriefDue | null {
  const row = record(value);
  const routine = text(row?.routine);
  const name = text(row?.name);
  const at = number(row?.at);
  if (!row || !routine || !name || at === undefined) return null;
  const botId = text(row.botId);
  return { routine, name, at, ...(botId ? { botId } : {}) };
}

/** An answer without its blocks is an error: it must not read as a quiet morning. */
export function parseBrief(value: unknown): Brief {
  const raw = record(value);
  const overnight = record(raw?.overnight);
  const at = number(raw?.at);
  const since = number(raw?.since);
  if (!raw || !overnight || at === undefined || since === undefined
    || !Array.isArray(raw.waiting) || !Array.isArray(raw.today) || !Array.isArray(overnight.results)) {
    throw new Error(BRIEF_UNREADABLE);
  }
  const { results } = parseResults({ results: overnight.results });
  return {
    at,
    since,
    waiting: raw.waiting.flatMap((row) => waitingRow(row) ?? []),
    overnight: {
      results,
      total: number(overnight.total) ?? results.length,
      failed: number(overnight.failed) ?? 0,
      unreadable: overnight.unreadable === true,
    },
    today: raw.today.flatMap((row) => dueRow(row) ?? []),
    partial: { waiting: record(raw.partial)?.waiting === true, today: record(raw.partial)?.today === true },
    notes: list(raw.notes).filter((note): note is string => typeof note === 'string'),
  };
}
