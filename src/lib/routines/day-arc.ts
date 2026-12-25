import { nextCronRun } from '@/lib/routines/schedule';
import { dayWords, timeWords, whenFromCron, whenWords } from '@/lib/routines/when';

/**
 * The day as the prototype draws it: a circle of radius 258 at 390 wide,
 * midnight at either end, noon at the top. One CSS px is one dp, and the
 * circle scales with the width so a 320 dp phone keeps the same shape.
 */

const BASE_WIDTH = 390;
const RADIUS = 258;
const TOP = 64;
const HALF_ANGLE = 41.2;
const FIGURE = 42;
const APART = 40;

export type DayArcItem = {
  key: string;
  name: string;
  paused: boolean;
  cron: string | null;
  botId?: string;
};

export type DayArcResult = {
  id: string;
  routineKey: string;
  name: string;
  startedAt?: string;
  botId?: string;
};

export type DayArcBot = {
  key: string;
  routineKey: string;
  name: string;
  botId?: string;
  x: number;
  y: number;
  size: number;
  past: boolean;
  at: number;
};

export type DayArcDot = {
  key: string;
  x: number;
  y: number;
  past: boolean;
};

export type DayArcNext = {
  key: string;
  name: string;
  at: number;
};

export type DayArc = {
  now: { x: number; y: number };
  nowHour: number;
  bots: DayArcBot[];
  dots: DayArcDot[];
  next: DayArcNext | null;
  summary: string;
  todayCount: number;
  width: number;
  height: number;
};

export type ClockFace = { clock: string; meridiem?: string };

type Mark = {
  key: string;
  routineKey: string;
  name: string;
  botId?: string;
  at: number;
  hour: number;
  past: boolean;
};

function scaleOf(width: number): number {
  return width / BASE_WIDTH;
}

/** Where `hour` (0 midnight, 12 noon, 24 the next midnight) sits on the circle. */
export function arcPoint(hour: number, width: number, offset = 0): { x: number; y: number } {
  const scale = scaleOf(width);
  const radius = RADIUS * scale;
  const angle = ((-HALF_ANGLE + (2 * HALF_ANGLE * hour) / 24) * Math.PI) / 180;
  return {
    x: width / 2 + (radius + offset) * Math.sin(angle),
    y: TOP * scale + radius - (radius + offset) * Math.cos(angle),
  };
}

/** The stroke from one hour to another, matching the prototype's sweep. */
export function arcPath(width: number, fromHour: number, toHour: number): string {
  if (toHour <= fromHour) return '';
  const radius = RADIUS * scaleOf(width);
  const start = arcPoint(fromHour, width, 0);
  const end = arcPoint(toHour, width, 0);
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 0 1 ${end.x} ${end.y}`;
}

function figureGap(hour: number, width: number): number {
  const scale = scaleOf(width);
  const size = FIGURE * scale;
  const outward = Math.abs(hour - 12) / 12;
  return size / 2 + (5 + outward * 9) * scale;
}

function figureCenter(hour: number, width: number): { x: number; y: number } {
  return arcPoint(hour, width, figureGap(hour, width));
}

export function dayFraction(now: Date): number {
  const hour = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
  if (!Number.isFinite(hour)) return 0;
  return Math.min(24, Math.max(0, hour));
}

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

function separate(hours: number[], width: number): number[] {
  const placed = hours.slice();
  for (let pass = 0; pass < 48; pass += 1) {
    let moved = false;
    const order = placed
      .map((hour, index) => ({ hour, index }))
      .sort((a, b) => a.hour - b.hour || a.index - b.index);
    for (let pair = 0; pair < order.length - 1; pair += 1) {
      const left = order[pair].index;
      const right = order[pair + 1].index;
      const from = figureCenter(placed[left], width);
      const to = figureCenter(placed[right], width);
      const distance = Math.hypot(to.x - from.x, to.y - from.y);
      if (distance >= APART - 0.05) continue;
      const span = Math.abs(placed[right] - placed[left]);
      const gap = distance < 1 ? 2.6 : span * (APART / Math.max(distance, 0.5));
      const mid = (placed[left] + placed[right]) / 2;
      let lo = mid - gap / 2;
      let hi = mid + gap / 2;
      if (lo < 0) {
        hi += -lo;
        lo = 0;
      }
      if (hi > 24) {
        lo -= hi - 24;
        hi = 24;
      }
      lo = Math.max(0, Math.min(24, lo));
      hi = Math.max(0, Math.min(24, hi));
      if (Math.abs(lo - placed[left]) > 0.0001 || Math.abs(hi - placed[right]) > 0.0001) {
        placed[left] = lo;
        placed[right] = hi;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return placed;
}

function keepSpread(dots: DayArcDot[]): DayArcDot[] {
  const kept: DayArcDot[] = [];
  for (const dot of dots) {
    const crowded = kept.some((other) => Math.hypot(other.x - dot.x, other.y - dot.y) < 8);
    if (!crowded) kept.push(dot);
  }
  return kept;
}

function rank(mark: Mark, nowMs: number): number {
  if (mark.at >= nowMs) return mark.at;
  return Number.MAX_SAFE_INTEGER - mark.at;
}

export function dayArc(input: {
  now: Date;
  items: readonly DayArcItem[];
  results: readonly DayArcResult[];
  width: number;
  hour12?: boolean;
}): DayArc {
  const width = Number.isFinite(input.width) && input.width > 0 ? input.width : BASE_WIDTH;
  const hour12 = input.hour12 ?? deviceHour12();
  const nowMs = input.now.getTime();
  const nowHour = dayFraction(input.now);
  const window = dayWindow(input.now);
  const marks: Mark[] = [];

  if (window) {
    for (const item of input.items) {
      if (!item.cron) continue;
      for (const at of firesIn(item.cron, window.start, window.end)) {
        if (item.paused && at > nowMs) continue;
        const when = new Date(at);
        marks.push({
          key: `${item.key}@${at}`,
          routineKey: item.key,
          name: item.name,
          ...(item.botId ? { botId: item.botId } : {}),
          at,
          hour: dayFraction(when),
          past: at < nowMs,
        });
      }
    }
    for (const result of input.results) {
      const at = Date.parse(result.startedAt ?? '');
      if (!Number.isFinite(at) || at < window.start || at >= window.end) continue;
      const near = marks.some((mark) => mark.routineKey === result.routineKey && Math.abs(mark.at - at) < 90_000);
      if (near) continue;
      const item = input.items.find((row) => row.key === result.routineKey);
      marks.push({
        key: `${result.routineKey}@${at}`,
        routineKey: result.routineKey,
        name: item?.name ?? result.name,
        ...(result.botId ? { botId: result.botId } : item?.botId ? { botId: item.botId } : {}),
        at,
        hour: dayFraction(new Date(at)),
        past: true,
      });
    }
  }

  const perRoutine = new Map<string, number>();
  for (const mark of marks) perRoutine.set(mark.routineKey, (perRoutine.get(mark.routineKey) ?? 0) + 1);
  const figures: Mark[] = [];
  const dotted: Mark[] = [];
  const eligible: Mark[] = [];
  for (const mark of marks) {
    if ((perRoutine.get(mark.routineKey) ?? 0) >= 4) dotted.push(mark);
    else eligible.push(mark);
  }
  eligible.sort((a, b) => rank(a, nowMs) - rank(b, nowMs));
  figures.push(...eligible.slice(0, 6));
  dotted.push(...eligible.slice(6));

  const size = FIGURE * scaleOf(width);
  const hours = separate(figures.map((mark) => mark.hour), width);
  const bots: DayArcBot[] = figures.map((mark, index) => {
    const center = figureCenter(hours[index] ?? mark.hour, width);
    return {
      key: mark.key,
      routineKey: mark.routineKey,
      name: mark.name,
      ...(mark.botId ? { botId: mark.botId } : {}),
      x: center.x,
      y: center.y,
      size,
      past: mark.past,
      at: mark.at,
    };
  });
  const dots = keepSpread(dotted.map((mark) => {
    const point = arcPoint(mark.hour, width, 0);
    return { key: mark.key, x: point.x, y: point.y, past: mark.past };
  }));

  let next: DayArcNext | null = null;
  for (const item of input.items) {
    if (item.paused || !item.cron) continue;
    const at = upcoming(item.cron, input.now);
    if (at == null) continue;
    if (!next || at < next.at) next = { key: item.key, name: item.name, at };
  }

  const todayCount = new Set(marks.map((mark) => mark.routineKey)).size;
  return {
    now: arcPoint(nowHour, width, 0),
    nowHour,
    bots,
    dots,
    next,
    summary: arcSummary(next, todayCount, hour12),
    todayCount,
    width,
    height: 262 * scaleOf(width),
  };
}

function arcSummary(next: DayArcNext | null, todayCount: number, hour12: boolean): string {
  if (!next) return 'Nothing planned yet.';
  const face = clockFace(new Date(next.at), hour12);
  const time = face.meridiem ? `${face.clock} ${face.meridiem}` : face.clock;
  const count = todayCount === 1 ? '1 routine today.' : `${todayCount} routines today.`;
  return `Next: ${next.name} at ${time}. ${count}`;
}

/** The phone's own 12- or 24-hour setting. */
export function deviceHour12(): boolean {
  const cycle = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
  if (cycle === 'h11' || cycle === 'h12') return true;
  if (cycle === 'h23' || cycle === 'h24') return false;
  const sample = new Date(2000, 0, 1, 13, 0).toLocaleTimeString(undefined, { hour: 'numeric' });
  return /am|pm/i.test(sample);
}

/** A clock time with no leading zero. Minutes stay two digits. */
export function clockFace(date: Date, hour12: boolean): ClockFace {
  const minute = String(date.getMinutes()).padStart(2, '0');
  if (!hour12) return { clock: `${date.getHours()}:${minute}` };
  const meridiem = date.getHours() >= 12 ? 'PM' : 'AM';
  const hour = date.getHours() % 12 || 12;
  return { clock: `${hour}:${minute}`, meridiem };
}

/** "in 2 h 49 min", updated by the caller once a minute. */
export function relativeUntil(at: number, now: number): string {
  const minutes = Math.round((at - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return 'due';
  if (minutes >= 48 * 60) return `in ${Math.round(minutes / (24 * 60))} days`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `in ${rest} min`;
  if (rest === 0) return `in ${hours} h`;
  return `in ${hours} h ${rest} min`;
}

function cronWords(cron: string, hour12: boolean): string | null {
  const choice = whenFromCron(cron);
  if (choice.kind !== 'text') return whenWords(choice, hour12);
  // A repeat the builder does not offer, such as every 5 hours, still has words.
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute, hour, day, month, week] = fields;
  if (minute === '0' && day === '*' && month === '*' && week === '*' && /^\*\/\d+$/.test(hour)) {
    const every = Number(hour.slice(2));
    if (Number.isInteger(every) && every >= 1 && every <= 23) {
      return every === 1 ? 'Every hour' : `Every ${every} hours`;
    }
  }
  if (/^\d+$/.test(minute) && /^\d+(,\d+)+$/.test(hour) && day === '*' && month === '*') {
    const hours = [...new Set(hour.split(',').map(Number))].sort((a, b) => a - b);
    const first = whenFromCron(`${minute} ${hours[0]} * * ${week}`);
    if (first.kind !== 'days' || hours[hours.length - 1] > 23) return null;
    const time = (at: number) => timeWords(at, Number(minute), hour12);
    const gap = hours[1] - hours[0];
    // The same gap all the way round the clock is a repeat, not a list.
    const even = hours.length > 2 && hours.every((at, index) => (hours[index + 1] ?? hours[0] + 24) - at === gap);
    if (even && first.days.length === 7) return `Every ${gap} hours from ${time(hours[0])}`;
    if (hours.length > 3) return `${dayWords(first.days)}, ${hours.length} times from ${time(hours[0])}`;
    return `${dayWords(first.days)} at ${hours.slice(0, -1).map(time).join(', ')} and ${time(hours[hours.length - 1])}`;
  }
  return null;
}

/** The line under a routine's name. A schedule this cannot read stays as its text. */
export function scheduleLine(input: {
  cron: string | null;
  paused: boolean;
  steps: number;
  hour12: boolean;
}): string {
  const steps = input.steps > 1 ? `, ${input.steps} steps` : '';
  if (!input.cron?.trim()) {
    if (input.paused) return steps ? `Paused${steps}` : 'Paused';
    return `When you tap${steps}`;
  }
  const cron = input.cron.trim();
  const words = `${cronWords(cron, input.hour12) ?? cron}${steps}`;
  return input.paused ? `Paused, was ${words}` : words;
}

export type ResultTone = 'secondary' | 'danger' | 'amber';

/** One line of an answer as words. The marks that shape it on its own page are noise in a list. */
export function plainLine(line: string): string {
  return line
    .trim()
    .replace(/^(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)?(?:\[[ xX]\]\s+)?/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])([*_])(\S(?:.*?\S)?)\2(?=$|[\s).,;:!?])/g, '$1$3')
    .replace(/`+([^`]+)`+/g, '$1')
    .trim();
}

function firstLine(value: string | undefined): string | undefined {
  for (const part of value?.split('\n') ?? []) {
    // A rule or a fence is not a line anyone reads.
    if (/^\s*(?:[-*_=]{3,}|`{3,}.*)\s*$/.test(part)) continue;
    const line = plainLine(part);
    if (line) return line;
  }
  return undefined;
}

/** What a finished result says on the home list. */
export function resultSubtitle(input: {
  status: string;
  answer?: string;
  error?: string;
}): { text: string; tone: ResultTone } {
  const error = input.error?.trim();
  const line = firstLine(input.answer);
  // Only one that did not finish is waiting. A good answer may say these words too.
  const waiting = input.status !== 'done' && `${error ?? ''} ${line ?? ''}`.toLowerCase().includes('needs your answer');
  if (waiting) return { text: 'Needs your answer', tone: 'amber' };
  if (input.status === 'stopped') return { text: error ? `Stopped, ${error}` : 'Stopped', tone: 'danger' };
  if (input.status === 'failed') return { text: error || line || 'Failed', tone: 'danger' };
  if (input.status === 'interrupted') return { text: error ? `Interrupted, ${error}` : 'Interrupted', tone: 'danger' };
  return { text: line || 'Done', tone: 'secondary' };
}

function localMidnight(value: number): number {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Today as a clock, this week as a weekday, further out as a date. */
export function resultWhen(at: number, now: number, hour12: boolean): string {
  if (!Number.isFinite(at)) return '';
  const date = new Date(at);
  const days = Math.round((localMidnight(at) - localMidnight(now)) / 86_400_000);
  if (days === 0) {
    const face = clockFace(date, hour12);
    return face.meridiem ? `${face.clock} ${face.meridiem}` : face.clock;
  }
  if (days > -7 && days < 7) return date.toLocaleDateString(undefined, { weekday: 'short' });
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
