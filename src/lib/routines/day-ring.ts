import { clockFace, dayFraction, deviceHour12, spokenClock } from '@/lib/routines/day-words';
import { nextCronRun } from '@/lib/routines/schedule';

export type RingItem = {
  key: string;
  name: string;
  paused: boolean;
  cron: string | null;
  botId?: string;
  /** When it last ran. Null is never, and left out is not known. */
  lastRunAt?: number | null;
};

export type RingResult = {
  id: string;
  routineKey: string;
  name: string;
  startedAt?: string;
};

/** One run on the ring: already done, passed without running, the one coming up, or later today. */
export type RingMark = { key: string; hour: number; state: 'done' | 'missed' | 'next' | 'later' };

export type Fire = { key: string; name: string; botId?: string; at: number };

export type DayRingModel = {
  /** The time as hours since midnight, 0 to 24. */
  nowHour: number;
  marks: RingMark[];
  next: Fire | null;
  /** Every routine's next run after that one, soonest first. The one that is next comes round again here. */
  after: Fire[];
  todayCount: number;
  summary: string;
};

const DAY_MS = 86_400_000;
/** Marks closer than this many hours would touch on the ring. */
const APART = 0.28;
/** One due this recently may still be starting. */
const GRACE_MS = 15 * 60_000;

function dayWindow(now: Date): { start: number; end: number } | null {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return { start, end };
}

function firesIn(cron: string, start: number, end: number): number[] {
  const times: number[] = [];
  let cursor = start - 60_000;
  for (let step = 0; step < 2000 && times.length < 1600; step += 1) {
    let next: Date | null = null;
    try {
      next = nextCronRun(cron, new Date(cursor));
    } catch {
      break;
    }
    if (!next) break;
    const at = next.getTime();
    if (!Number.isFinite(at) || at <= cursor || at >= end) break;
    if (at >= start) times.push(at);
    cursor = at;
  }
  return times;
}

function upcoming(cron: string, now: Date): number | null {
  let next: Date | null = null;
  try {
    next = nextCronRun(cron, new Date(now.getTime() - 60_000));
  } catch {
    return null;
  }
  if (!next) return null;
  const at = next.getTime();
  if (!Number.isFinite(at) || at < now.getTime() - 60_000) return null;
  return at;
}


function followingRun(cron: string, at: number): number | null {
  try {
    const next = nextCronRun(cron, new Date(at))?.getTime();
    return next !== undefined && Number.isFinite(next) && next > at ? next : null;
  } catch {
    return null;
  }
}

/** The one that is next always keeps its place. A mark that would touch another gives way. */
function keepApart(marks: RingMark[]): RingMark[] {
  const kept = marks.filter((mark) => mark.state === 'next').slice(0, 1);
  for (const mark of marks) {
    if (mark.state === 'next') continue;
    if (kept.every((other) => Math.abs(other.hour - mark.hour) >= APART)) kept.push(mark);
  }
  return kept.sort((a, b) => a.hour - b.hour);
}

/** Today as a clock face: what has run, what comes next, and what follows. */
export function dayRing(input: {
  now: Date;
  items: readonly RingItem[];
  results: readonly RingResult[];
  hour12?: boolean;
}): DayRingModel {
  const nowMs = input.now.getTime();
  const window = dayWindow(input.now);
  const fires: (Fire & { state: RingMark['state'] })[] = [];

  if (window) {
    for (const item of input.items) {
      if (!item.cron) continue;
      for (const at of firesIn(item.cron, window.start, window.end)) {
        const past = at < nowMs;
        if (item.paused && !past) continue;
        if (past && item.lastRunAt === null) continue;
        // A late run settles every time before it.
        const ran = item.lastRunAt === undefined || item.lastRunAt === null || item.lastRunAt >= at - 60_000;
        const state = !past ? 'later' : ran ? 'done' : at > nowMs - GRACE_MS ? 'later' : 'missed';
        fires.push({ key: item.key, name: item.name, at, state });
      }
    }
    for (const result of input.results) {
      const at = Date.parse(result.startedAt ?? '');
      if (!Number.isFinite(at) || at < window.start || at >= window.end) continue;
      if (fires.some((fire) => fire.key === result.routineKey && Math.abs(fire.at - at) < 90_000)) continue;
      fires.push({ key: result.routineKey, name: result.name, at, state: 'done' });
    }
  }

  const coming: (Fire & { cron: string })[] = [];
  for (const item of input.items) {
    if (item.paused || !item.cron) continue;
    const at = upcoming(item.cron, input.now);
    if (at === null) continue;
    coming.push({ key: item.key, name: item.name, ...(item.botId ? { botId: item.botId } : {}), at, cron: item.cron });
  }
  coming.sort((a, b) => a.at - b.at);
  const [first, ...rest] = coming;
  const fire = ({ key, name, botId, at }: Fire): Fire => ({ key, name, ...(botId ? { botId } : {}), at });
  const next = first ? fire(first) : null;
  const again = first ? followingRun(first.cron, first.at) : null;
  const after = [...rest.map(fire), ...(next && again !== null ? [{ ...next, at: again }] : [])].sort((a, b) => a.at - b.at);

  const marks: RingMark[] = fires
    .sort((a, b) => a.at - b.at)
    .filter((mark) => !(next && mark.key === next.key && mark.at === next.at))
    .map((mark) => ({ key: `${mark.key}@${mark.at}`, hour: dayFraction(new Date(mark.at)), state: mark.state }));
  // One that is due tomorrow at this hour still has its place on the clock.
  if (next && next.at - nowMs < DAY_MS) {
    marks.push({ key: `${next.key}@${next.at}`, hour: dayFraction(new Date(next.at)), state: 'next' });
  }

  const todayCount = new Set(fires.map((mark) => mark.key)).size;
  return {
    nowHour: dayFraction(input.now),
    marks: keepApart(marks),
    next,
    after,
    todayCount,
    summary: ringSummary(next, todayCount, input.hour12 ?? deviceHour12()),
  };
}

function ringSummary(next: Fire | null, todayCount: number, hour12: boolean): string {
  if (!next) return 'Nothing planned yet.';
  const count = todayCount === 1 ? '1 routine today.' : `${todayCount} routines today.`;
  return `Next: ${next.name} at ${spokenClock(clockFace(new Date(next.at), hour12))}. ${count}`;
}
