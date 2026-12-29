/**
 * What the phone is allowed to keep from GET /v1/usage.
 * Percents, times, and plan names. Nothing that could name an account.
 */

export type PlanId = 'chatgpt' | 'claude' | 'opencode-go' | 'grok' | 'antigravity';
export type PlanState = 'ok' | 'signed-out' | 'unavailable';

export type UsageLimit = {
  id: string;
  name: string;
  percent: number;
  minutes?: number;
  startsAt?: string;
  resetsAt?: string;
  group?: string;
  out: boolean;
  /** The share used on each day, on the plan's longest limit only. */
  days?: UsageDay[];
};

export type UsageDay = {
  date: string;
  percent: number;
};

export type UsagePlan = {
  id: PlanId;
  state: PlanState;
  plan?: string;
  readAt?: string;
  limits: UsageLimit[];
  days?: UsageDay[];
};

export type UsageReading = {
  readAt: string;
  plans: UsagePlan[];
};

const PLAN_IDS: readonly PlanId[] = ['chatgpt', 'claude', 'opencode-go', 'grok', 'antigravity'];
const PLAN_STATES: readonly PlanState[] = ['ok', 'signed-out', 'unavailable'];

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && PLAN_IDS.some((id) => id === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function iso(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return '';
  return new Date(value).toISOString();
}

function percentOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value <= 0) return 0;
  if (value >= 100) return 100;
  return value;
}

function parseLimit(value: unknown): UsageLimit | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, 80);
  const name = text(value.name, 80);
  const percent = percentOf(value.percent);
  if (!id || !name || percent === null) return null;
  const minutes = typeof value.minutes === 'number' && Number.isFinite(value.minutes) && value.minutes > 0
    ? value.minutes
    : undefined;
  const startsAt = iso(value.startsAt);
  const resetsAt = iso(value.resetsAt);
  const group = text(value.group, 80);
  return {
    id,
    name,
    percent,
    ...(minutes !== undefined ? { minutes } : {}),
    ...(startsAt ? { startsAt } : {}),
    ...(resetsAt ? { resetsAt } : {}),
    ...(group ? { group } : {}),
    out: value.out === true || percent >= 100,
  };
}

function parseDay(value: unknown): UsageDay | null {
  if (!isRecord(value)) return null;
  const date = text(value.date, 10);
  const percent = percentOf(value.percent);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || percent === null) return null;
  return { date, percent };
}

/** The limit the PC counts its days on: the longest, the later refill on a tie. */
function countedLimit(limits: readonly UsageLimit[]): UsageLimit | undefined {
  return limits.filter((limit) => limit.minutes !== undefined).reduce<UsageLimit | undefined>((best, limit) => {
    if (!best || limit.minutes! > best.minutes!) return limit;
    if (limit.minutes! < best.minutes!) return best;
    return Date.parse(limit.resetsAt ?? '') > Date.parse(best.resetsAt ?? '') ? limit : best;
  }, undefined);
}

function parsePlan(value: unknown): UsagePlan | null {
  if (!isRecord(value) || !isPlanId(value.id)) return null;
  const state = PLAN_STATES.find((item) => item === value.state);
  if (!state) return null;
  const limits = Array.isArray(value.limits)
    ? value.limits.flatMap((row) => {
      const limit = parseLimit(row);
      return limit ? [limit] : [];
    })
    : [];
  const days = Array.isArray(value.days)
    ? value.days.flatMap((row) => {
      const day = parseDay(row);
      return day ? [day] : [];
    })
    : [];
  const plan = text(value.plan, 40);
  const readAt = iso(value.readAt);
  const counted = countedLimit(limits);
  return {
    id: value.id,
    state,
    ...(plan ? { plan } : {}),
    ...(readAt ? { readAt } : {}),
    limits: days.length > 0 ? limits.map((limit) => (limit === counted ? { ...limit, days } : limit)) : limits,
    ...(days.length > 0 ? { days } : {}),
  };
}

/** Keep the fields the page can show. Extra fields, including any account mark, are dropped. */
export function parseUsageReading(raw: unknown): UsageReading {
  if (!isRecord(raw) || typeof raw.readAt !== 'string') {
    throw new Error('Could not read usage');
  }
  const readAt = iso(raw.readAt);
  if (!readAt) throw new Error('Could not read usage');
  const plans = Array.isArray(raw.plans)
    ? raw.plans.flatMap((row) => {
      const plan = parsePlan(row);
      return plan ? [plan] : [];
    })
    : [];
  return { readAt, plans };
}
