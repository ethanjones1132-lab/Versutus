/**
 * The Gate's universal activity and routine reads, parsed and folded without
 * tying their wire contract to a screen or transport.
 */

import { GatewayHttpError } from './errors';

export type ActivityBackendStatus = 'complete' | 'partial' | 'unavailable' | 'failed';

export type ActivityCoverage = {
  id: string;
  label: string;
  status: ActivityBackendStatus;
  error?: string;
  /** The Gate answered from its copy and is still reading newer rows. */
  reading?: true;
};

export type ActivityMetrics = {
  turns?: number;
  tools?: number;
  tokens?: number;
  costUsd?: number;
};

export type ActivityItem = {
  id: string;
  backendId: string;
  botId?: string;
  kind: 'run' | 'session';
  sessionId?: string;
  startedAt: string;
  /** Last session activity used to include an older long-lived conversation in today's feed. */
  lastActiveAt?: string;
  finishedAt?: string;
  status: string;
  title: string;
  metrics: ActivityMetrics;
  /** Kept from an earlier read because its backend could not be read whole: when that was. */
  seenAt?: number;
};

export type ActivityFeed = {
  since: string;
  generatedAt: string;
  backends: ActivityCoverage[];
  items: ActivityItem[];
  truncated?: { window?: true; items?: true };
};

export type RoutineEntry = {
  id: string;
  backendId: string;
  /** Display/group owner; does not prove which Hermes home stores the job. */
  botId?: string;
  /** The Bot home that answered the read; null means the backend root. */
  scopeBotId?: string | null;
  name: string;
  schedule?: string;
  /** Human schedule text returned by the scheduler, including its own timezone when known. */
  scheduleDisplay?: string;
  paused: boolean;
  /** True when the Gate asks this routine to open with a headline. */
  asks?: boolean;
  lastRunAt?: string;
  lastStatus?: string;
  nextRunAt?: string;
};

/** An exact routine owner. `botId: null` explicitly selects the backend root. */
export type RoutineScope = {
  backendId?: string;
  botId?: string | null;
};

export type RoutineFeed = {
  generatedAt: string;
  backends: ActivityCoverage[];
  routines: RoutineEntry[];
};

export class ActivityFeedParseError extends Error {
  constructor(route: string) {
    super(`Invalid response from ${route}.`);
    this.name = 'ActivityFeedParseError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function stringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function rows(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function parseCoverage(value: unknown): ActivityCoverage | null {
  if (!isRecord(value)) return null;
  // A coverage row the app cannot match to an item or a chip is not a fact it
  // can show; an empty id would only ever collide with every other empty one.
  const id = nonEmptyString(value.id);
  if (!id) return null;
  if (
    value.status !== 'complete' &&
    value.status !== 'partial' &&
    value.status !== 'unavailable' &&
    value.status !== 'failed'
  ) {
    return null;
  }
  const coverage: ActivityCoverage = {
    id,
    // An unlabelled backend still needs a name on the chip: its id is the one
    // the Gate proved, which beats a blank row.
    label: nonEmptyString(value.label) ?? id,
    status: value.status,
  };
  const error = nonEmptyString(value.error);
  if (error) coverage.error = error;
  if (value.reading === true) coverage.reading = true;
  return coverage;
}

function parseMetrics(value: unknown): ActivityMetrics {
  if (!isRecord(value)) return {};
  const metrics: ActivityMetrics = {};
  for (const key of ['turns', 'tools', 'tokens'] as const) {
    const metric = value[key];
    if (typeof metric === 'number' && Number.isFinite(metric) && metric > 0) metrics[key] = metric;
  }
  const costUsd = value.costUsd;
  if (typeof costUsd === 'number' && Number.isFinite(costUsd) && costUsd >= 0) {
    metrics.costUsd = costUsd;
  }
  return metrics;
}

function parseActivityItem(value: unknown): ActivityItem | null {
  if (!isRecord(value)) return null;
  const id = nonEmptyString(value.id);
  const backendId = nonEmptyString(value.backendId);
  const title = nonEmptyString(value.title);
  const startedAt = nonEmptyString(value.startedAt);
  if (!id || !backendId || !title || !startedAt || !Number.isFinite(Date.parse(startedAt))) return null;
  if (value.kind !== 'run' && value.kind !== 'session') return null;
  const item: ActivityItem = {
    id,
    backendId,
    kind: value.kind,
    startedAt,
    status: stringOrEmpty(value.status),
    title,
    metrics: parseMetrics(value.metrics),
  };
  const botId = nonEmptyString(value.botId);
  const sessionId = nonEmptyString(value.sessionId);
  const finishedAt = nonEmptyString(value.finishedAt);
  const lastActiveAt = nonEmptyString(value.lastActiveAt);
  if (botId) item.botId = botId;
  if (sessionId) item.sessionId = sessionId;
  if (finishedAt) item.finishedAt = finishedAt;
  if (lastActiveAt) item.lastActiveAt = lastActiveAt;
  return item;
}

function parseRoutine(value: unknown): RoutineEntry | null {
  if (!isRecord(value)) return null;
  const id = nonEmptyString(value.id);
  const backendId = nonEmptyString(value.backendId);
  const name = nonEmptyString(value.name);
  if (!id || !backendId || !name) return null;
  const routine: RoutineEntry = { id, backendId, name, paused: value.paused === true };
  const botId = nonEmptyString(value.botId);
  const scopeBotId = nonEmptyString(value.scopeBotId);
  const schedule = nonEmptyString(value.schedule);
  const scheduleDisplay = nonEmptyString(value.scheduleDisplay);
  const lastRunAt = nonEmptyString(value.lastRunAt);
  const lastStatus = nonEmptyString(value.lastStatus);
  const nextRunAt = nonEmptyString(value.nextRunAt);
  if (botId) routine.botId = botId;
  if (value.scopeBotId === null) routine.scopeBotId = null;
  else if (scopeBotId) routine.scopeBotId = scopeBotId;
  if (schedule) routine.schedule = schedule;
  if (scheduleDisplay) routine.scheduleDisplay = scheduleDisplay;
  if (typeof value.asks === 'boolean') routine.asks = value.asks;
  if (lastRunAt) routine.lastRunAt = lastRunAt;
  if (lastStatus) routine.lastStatus = lastStatus;
  if (nextRunAt) routine.nextRunAt = nextRunAt;
  return routine;
}

export function parseActivityFeed(raw: unknown): ActivityFeed {
  if (!isRecord(raw) || typeof raw.since !== 'string' || typeof raw.generatedAt !== 'string') {
    throw new ActivityFeedParseError('/v1/activity');
  }
  const backends = rows(raw.backends).flatMap((backend) => {
    const parsed = parseCoverage(backend);
    return parsed ? [parsed] : [];
  });
  const items = rows(raw.items).flatMap((item) => {
    const parsed = parseActivityItem(item);
    return parsed ? [parsed] : [];
  });
  const truncatedRaw = isRecord(raw.truncated) ? raw.truncated : undefined;
  const truncated = truncatedRaw && (truncatedRaw.window === true || truncatedRaw.items === true)
    ? {
        ...(truncatedRaw.window === true ? { window: true as const } : {}),
        ...(truncatedRaw.items === true ? { items: true as const } : {}),
      }
    : undefined;
  return {
    since: stringOrEmpty(raw.since),
    generatedAt: stringOrEmpty(raw.generatedAt),
    backends,
    items,
    ...(truncated ? { truncated } : {}),
  };
}

export function parseRoutineFeed(raw: unknown): RoutineFeed {
  if (!isRecord(raw) || typeof raw.generatedAt !== 'string') throw new ActivityFeedParseError('/v1/routines');
  const backends = rows(raw.backends).flatMap((backend) => {
    const parsed = parseCoverage(backend);
    return parsed ? [parsed] : [];
  });
  const routines = rows(raw.routines).flatMap((routine) => {
    const parsed = parseRoutine(routine);
    return parsed ? [parsed] : [];
  });
  return { generatedAt: stringOrEmpty(raw.generatedAt), backends, routines };
}

export function todaySince(now = new Date()): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
}

export function activityCounts(items: ActivityItem[]): { runs: number; sessions: number } {
  return items.reduce(
    (counts, item) => {
      if (item.kind === 'run') counts.runs += 1;
      else counts.sessions += 1;
      return counts;
    },
    { runs: 0, sessions: 0 },
  );
}

export function coverageNotice(coverage: ActivityCoverage): string | undefined {
  switch (coverage.status) {
    case 'complete':
      return undefined;
    case 'partial':
      return "Some of this backend's activity could not be read";
    case 'unavailable':
      return "Activity isn't supported by this backend";
    case 'failed':
      return "This backend's activity could not be read";
  }
}

export function readFailureKind(error: unknown): 'unsupported' | 'unauthorized' | 'offline' | 'failed' {
  if (error instanceof GatewayHttpError) {
    // 404 is an older Gate with no route; 405 is a host that has the path but
    // not this method. Both mean "this gateway cannot report activity".
    if (error.status === 404 || error.status === 405) return 'unsupported';
    if (error.status === 401 || error.status === 403) return 'unauthorized';
    return 'failed';
  }
  if (error instanceof TypeError) return 'offline';
  const message = error instanceof Error ? error.message : '';
  if (/network|fetch|timed out|abort/i.test(message)) return 'offline';
  return 'failed';
}

/** One routine across homes: each numbers its own jobs. */
export const routineIdentity = (routine: RoutineEntry) =>
  JSON.stringify([routine.backendId, routine.scopeBotId ?? null, routine.id]);

/**
 * A backend not read whole says nothing about what it left out, so those rows
 * stay as they were. A fresh row beats a held one; a backend no longer listed
 * keeps nothing (roster-gaps.ts does the same for Bots).
 */
function keepUnread<T extends { backendId: string }>(
  fresh: T[],
  held: readonly T[],
  backends: readonly ActivityCoverage[],
  identity: (row: T) => string,
): T[] {
  const unread = new Set(backends.filter((backend) => backend.status !== 'complete').map((backend) => backend.id));
  const have = new Set(fresh.map(identity));
  const kept = held.filter((row) => unread.has(row.backendId) && !have.has(identity(row)));
  return kept.length ? [...fresh, ...kept] : fresh;
}

const itemIdentity = (item: ActivityItem) => JSON.stringify([item.backendId, item.kind, item.id]);

/** The last moment an item is known to have been anything. */
const latestOf = (item: ActivityItem) =>
  Math.max(...[item.startedAt, item.lastActiveAt, item.finishedAt].map((value) => Date.parse(value ?? '') || 0));

export type ActivityState = {
  feed?: ActivityFeed;
  loaded: boolean;
  failed: boolean;
  error?: string;
  updatedAt?: number;
};

export const EMPTY_ACTIVITY_STATE: ActivityState = { loaded: false, failed: false };

export function applyActivityRead(
  previous: ActivityState,
  read: { ok: true; feed: ActivityFeed } | { ok: false; error?: string },
  now?: number,
): ActivityState {
  if (read.ok) {
    const generatedAt = Date.parse(read.feed.generatedAt);
    const since = Date.parse(read.feed.since);
    const held = (previous.feed?.items ?? [])
      .filter((item) => !(latestOf(item) < since))
      .map((item) => ({ ...item, seenAt: item.seenAt ?? previous.updatedAt }));
    const items = keepUnread(read.feed.items, held, read.feed.backends, itemIdentity);
    return {
      feed: items === read.feed.items ? read.feed : { ...read.feed, items },
      loaded: true,
      failed: false,
      updatedAt: Number.isFinite(generatedAt) ? generatedAt : (now ?? Date.now()),
    };
  }
  if (previous.loaded) {
    return {
      feed: previous.feed,
      loaded: true,
      failed: true,
      error: read.error,
      updatedAt: previous.updatedAt,
    };
  }
  return { loaded: false, failed: true, error: read.error };
}

export type RoutineFeedState = {
  feed?: RoutineFeed;
  loaded: boolean;
  failed: boolean;
  error?: string;
  updatedAt?: number;
};

export const EMPTY_ROUTINE_FEED_STATE: RoutineFeedState = { loaded: false, failed: false };

export function applyRoutineFeedRead(
  previous: RoutineFeedState,
  read: { ok: true; feed: RoutineFeed } | { ok: false; error?: string },
  now?: number,
): RoutineFeedState {
  if (read.ok) {
    const generatedAt = Date.parse(read.feed.generatedAt);
    const routines = keepUnread(
      read.feed.routines,
      previous.feed?.routines ?? [],
      read.feed.backends,
      routineIdentity,
    );
    return {
      feed: routines === read.feed.routines ? read.feed : { ...read.feed, routines },
      loaded: true,
      failed: false,
      updatedAt: Number.isFinite(generatedAt) ? generatedAt : (now ?? Date.now()),
    };
  }
  if (previous.loaded) {
    return {
      feed: previous.feed,
      loaded: true,
      failed: true,
      error: read.error,
      updatedAt: previous.updatedAt,
    };
  }
  return { loaded: false, failed: true, error: read.error };
}
