/**
 * The day folded into marks on a timeline: a bar is work with a real start and
 * end, a dot is only "last active", an outline is a routine that is due.
 *
 * Work with no recorded Bot sits in its backend's lane. It is never guessed
 * onto a Bot.
 */
import { UNTITLED_SESSION } from '@/lib/activity/backends';
import { runIsInFlight } from '@/lib/activity/run-partition';
import type { ActivityItem, RoutineEntry } from '@/lib/gateway/activity-feed';
import type { ActivityRun } from '@/lib/gateway/runs';
import type { TurnMeta } from '@/lib/gateway/turns';

/** The lane of work whose backend nothing names. */
export const NOT_RECORDED = 'Not recorded';

export const DAY_WINDOW = { backMs: 8 * 3_600_000, aheadMs: 2 * 3_600_000 };

export type DayMark = {
  id: string;
  lane: string;
  shape: 'bar' | 'dot' | 'outline';
  from: number;
  to: number;
  live: boolean;
  title: string;
  /** What a tap opens. */
  kind: 'turn' | 'run' | 'session' | 'routine';
  sessionId?: string;
  runId?: string;
  routineId?: string;
  botId?: string;
  backendId?: string;
  /** How a finished chat turn ended, when it did not end well. */
  ended?: 'failed' | 'cancelled' | 'interrupted';
  /** Was still going when the phone last saw it; `to` is that moment. */
  lastSeen?: true;
  /** A chat with no title of its own: whoever shows it names it. */
  untitled?: true;
};

/** A conversation last active this soon after one of its bars is that same work. */
const SAME_WORK_MS = 2 * 60_000;
const LIVE_ITEM_STATES = ['starting', 'running', 'active', 'in_progress', 'waiting-approval'];

type Owner = { botId?: string | null; backendId?: string | null };
type Work = Owner &
  Pick<DayMark, 'id' | 'kind' | 'title' | 'runId' | 'ended' | 'lastSeen' | 'untitled'> & {
    sessionId?: string;
    start: number;
    end?: number;
    live: boolean;
  };

const stamp = (value: string | undefined) => (value ? Date.parse(value) : NaN);
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

function owned({ botId, backendId }: Owner): Pick<DayMark, 'lane' | 'botId' | 'backendId'> {
  return {
    lane: botId ? `bot:${botId}` : `backend:${backendId || 'unknown'}`,
    ...(botId ? { botId } : {}),
    ...(backendId ? { backendId } : {}),
  };
}

/** The same conversation: one id, and one backend when both say which. */
function sameSession(a: { sessionId?: string; backendId?: string | null }, b: ActivityItem): boolean {
  return !!a.sessionId && a.sessionId === b.sessionId && (!a.backendId || a.backendId === b.backendId);
}

/**
 * A turn with no Bot on record takes the one the feed names for that very
 * conversation: a record, not a guess.
 */
export function withFeedBots(turns: TurnMeta[], items: ActivityItem[]): TurnMeta[] {
  return turns.map((turn) => {
    if (turn.botId) return turn;
    const botId = items.find((item) => item.kind === 'session' && !!item.botId && sameSession(turn, item))?.botId;
    return botId ? { ...turn, botId } : turn;
  });
}

export function foldDay(input: {
  now: number;
  turns: TurnMeta[] | null;
  runs: ActivityRun[];
  items: ActivityItem[];
  routines: RoutineEntry[];
  /** An earlier or later start than the timeline's, for a count since midnight. */
  since?: number;
  /**
   * Set while not connected: when the turns, the app's runs and the feed were
   * each last known. Nothing is drawn as going past that.
   */
  away?: { turns?: number; runs?: number; items?: number };
}): DayMark[] {
  const { now, items, away } = input;
  const seenAs = (live: boolean, end: number | undefined, seen: number | undefined, held?: number) =>
    (away || held !== undefined) && live ? { live: false, end: held ?? seen, lastSeen: true as const } : { live, end };
  const first = input.since ?? now - DAY_WINDOW.backMs;
  const last = now + DAY_WINDOW.aheadMs;
  const marks = new Map<string, DayMark>();

  // The PC's clock can run ahead, so work is never drawn past now.
  const addWork = ({ start, end, live, botId, backendId, sessionId, ended, lastSeen, ...rest }: Work) => {
    if (!Number.isFinite(start)) return;
    const until = live ? now : end !== undefined && Number.isFinite(end) && end >= start ? end : undefined;
    if ((until ?? start) < first || start > last) return;
    const from = Math.max(Math.min(start, now), first);
    marks.set(rest.id, {
      ...rest,
      ...owned({ botId, backendId }),
      ...(sessionId ? { sessionId } : {}),
      ...(ended ? { ended } : {}),
      ...(lastSeen && until !== undefined ? { lastSeen } : {}),
      shape: until === undefined ? 'dot' : 'bar',
      from,
      to: until === undefined ? from : Math.max(Math.min(until, now), from),
      live,
    });
  };

  const sessions = items.filter((item) => item.kind === 'session');
  for (const turn of withFeedBots(input.turns ?? [], items)) {
    const running = turn.status === 'running';
    const title = oneLine(sessions.find((item) => sameSession(turn, item))?.title ?? '') || 'Chat';
    addWork({
      id: `turn:${turn.turnId}`,
      kind: 'turn',
      title,
      ...(title === UNTITLED_SESSION ? { untitled: true as const } : {}),
      sessionId: turn.sessionId,
      botId: turn.botId,
      backendId: turn.backendId,
      start: turn.startedAt ?? NaN,
      ...seenAs(
        running,
        turn.finishedAt ?? (turn.status === 'interrupted' ? turn.updatedAt : undefined),
        away?.turns,
      ),
      ended:
        turn.status === 'failed' || turn.status === 'cancelled' || turn.status === 'interrupted'
          ? turn.status
          : undefined,
    });
  }

  // The Gate names a run `<backend>:run:<runId>` (gate/core/activity.mjs).
  const gateRunId = (item: ActivityItem) => {
    const prefix = `${item.backendId}:run:`;
    return item.id.startsWith(prefix) ? item.id.slice(prefix.length) : item.id;
  };
  const gateRuns = new Map(items.filter((item) => item.kind === 'run').map((item) => [gateRunId(item), item]));
  for (const run of input.runs) {
    // Shown once, the app's row winning; the Gate's still says whose it is.
    const twin = gateRuns.get(run.id);
    gateRuns.delete(run.id);
    // Nobody knows how it ended, so it is not drawn as work still going.
    const unknown = run.status === 'unresolved' && typeof run.finishedAt !== 'number';
    addWork({
      id: `run:${run.id}`,
      kind: 'run',
      runId: run.id,
      title: oneLine(run.prompt) || 'Run',
      sessionId: twin?.sessionId,
      botId: run.botId ?? twin?.botId,
      backendId: twin?.backendId,
      start: run.startedAt,
      ...seenAs(!unknown && runIsInFlight(run), run.finishedAt, away?.runs),
    });
  }
  for (const [runId, item] of gateRuns) {
    addWork({
      id: `run:${item.id}`,
      kind: 'run',
      runId,
      title: oneLine(item.title),
      sessionId: item.sessionId,
      botId: item.botId,
      backendId: item.backendId,
      start: stamp(item.startedAt),
      // One kept from an earlier read is only known as far as that read.
      ...seenAs(
        !item.finishedAt && LIVE_ITEM_STATES.includes(item.status.toLowerCase()),
        item.finishedAt ? stamp(item.finishedAt) : undefined,
        away?.items,
        item.seenAt,
      ),
    });
  }

  const bars = [...marks.values()].filter((mark) => mark.shape === 'bar');
  for (const item of sessions) {
    if (saidNothing(item)) continue;
    const active = stamp(item.lastActiveAt);
    if (!Number.isFinite(active) || active < first || active > last) continue;
    const at = Math.min(active, now);
    if (bars.some((bar) => sameSession(bar, item) && at <= bar.to + SAME_WORK_MS)) continue;
    marks.set(`session:${item.id}`, {
      id: `session:${item.id}`,
      kind: 'session',
      title: oneLine(item.title) || 'Chat',
      ...(item.title === UNTITLED_SESSION ? { untitled: true as const } : {}),
      ...owned(item),
      ...(item.sessionId ? { sessionId: item.sessionId } : {}),
      shape: 'dot',
      from: at,
      to: at,
      live: false,
    });
  }

  for (const routine of input.routines) {
    const at = stamp(routine.nextRunAt);
    if (routine.paused || !Number.isFinite(at) || at < now || at > last) continue;
    // Each Bot home numbers its own jobs, so the home is part of the id.
    const id = `routine:${routine.backendId}:${routine.scopeBotId ?? ''}:${routine.id}`;
    marks.set(id, {
      id,
      kind: 'routine',
      title: oneLine(routine.name),
      routineId: routine.id,
      ...owned(routine),
      shape: 'outline',
      from: at,
      to: at,
      live: false,
    });
  }

  return [...marks.values()].sort((a, b) => a.from - b.from || a.id.localeCompare(b.id));
}

/** A chat that was opened and never used: untitled, uncounted, and last touched when it was made. */
export function saidNothing(item: ActivityItem): boolean {
  if (item.kind !== 'session' || item.title !== UNTITLED_SESSION || Object.keys(item.metrics).length > 0) return false;
  const second = (value?: string) => Math.floor(Date.parse(value ?? '') / 1000);
  return second(item.lastActiveAt) === second(item.startedAt);
}

/** A count of minutes in words, in hours from an hour up. */
export function durationWords(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`;
}

/** Minutes of bars in a lane since local midnight, overlaps counted once. */
export function minutesToday(marks: DayMark[], lane: string, now: number): number {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const spans = marks
    .filter((mark) => mark.lane === lane && mark.shape === 'bar')
    .map((mark) => [Math.max(mark.from, midnight), mark.live ? now : Math.min(mark.to, now)])
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let counted = midnight;
  for (const [from, to] of spans) {
    total += Math.max(0, to - Math.max(from, counted));
    counted = Math.max(counted, to);
  }
  return Math.round(total / 60_000);
}

/** Where a mark sits in the timeline's window, in percent. */
export function markPlace(mark: DayMark, now: number): { left: number; width: number } {
  const span = DAY_WINDOW.backMs + DAY_WINDOW.aheadMs;
  const place = (at: number) => Math.min(100, Math.max(0, ((at - (now - DAY_WINDOW.backMs)) / span) * 100));
  const left = place(mark.from);
  return { left, width: mark.shape === 'bar' ? place(mark.to) - left : 0 };
}

/** Finished bars closer than this on screen are drawn as one. */
const MERGE_PX = 2;

export type DrawnBar = { from: number; to: number; live: boolean; marks: DayMark[] };

/** One lane's bars as they are drawn. Picking still works on the marks inside. */
export function drawnBars(marks: DayMark[], trackWidth: number): DrawnBar[] {
  const perMs = trackWidth / (DAY_WINDOW.backMs + DAY_WINDOW.aheadMs);
  const drawn: DrawnBar[] = [];
  const bars = marks.filter((mark) => mark.shape === 'bar').sort((a, b) => a.from - b.from);
  for (const mark of bars) {
    const last = drawn[drawn.length - 1];
    if (trackWidth > 0 && last && !last.live && !mark.live && (mark.from - last.to) * perMs < MERGE_PX) {
      last.to = Math.max(last.to, mark.to);
      last.marks.push(mark);
    } else drawn.push({ from: mark.from, to: mark.to, live: mark.live, marks: [mark] });
  }
  return drawn;
}

/** The time of day, spaced the same on every runtime. */
export function clockTime(at: number): string {
  // No-break spaces, so AM or PM never falls to the next line.
  return new Date(at)
    .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    .replace(/\s/g, '\u00a0');
}

const ENDED_WORD = { failed: 'failed', cancelled: 'stopped', interrupted: 'interrupted' } as const;

/** What a mark is known to be. A dot is only "last active", never work. */
export function markCaption(mark: DayMark, name: string, now: number): string {
  const caption = captionOf(mark, name, now);
  // An untitled chat is already called by this name, so it is not said again.
  if (!mark.untitled || name === NOT_RECORDED) return caption;
  const rest = caption.slice(name.length + 2);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

function captionOf(mark: DayMark, name: string, now: number): string {
  if (mark.shape === 'dot') return `${name}, last active ${clockTime(mark.from)}`;
  if (mark.shape === 'outline') return `${name}, due ${clockTime(mark.from)}`;
  if (mark.live) return `${name}, since ${clockTime(mark.from)}`;
  if (mark.lastSeen) return `${name}, ${clockTime(mark.from)}, last seen ${clockTime(mark.to)}`;
  const span = `${name}, ${clockTime(mark.from)} to ${clockTime(Math.min(mark.to, now))}`;
  return mark.ended ? `${span}, ${ENDED_WORD[mark.ended]}` : span;
}
