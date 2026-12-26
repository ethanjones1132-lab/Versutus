import { dayWords, timeWords, whenFromCron, whenWords } from '@/lib/routines/when';

export type ClockFace = { clock: string; meridiem?: string };

/** The time as hours since midnight, 0 to 24. */
export function dayFraction(now: Date): number {
  const hour = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
  if (!Number.isFinite(hour)) return 0;
  return Math.min(24, Math.max(0, hour));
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

/** The same time as one string. */
export function spokenClock(face: ClockFace): string {
  return face.meridiem ? `${face.clock} ${face.meridiem}` : face.clock;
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

/** How often, for a row that already shows the time: "Every day", "Every 6 hours". */
export function cadenceLine(input: { cron: string; steps: number; hour12: boolean }): string {
  const words = cronWords(input.cron.trim(), input.hour12) ?? input.cron.trim();
  const often = words.replace(/,? (?:at|from) \d.*$/, '').replace(/, \d+ times$/, '');
  return input.steps > 1 ? `${often}, ${input.steps} steps` : often;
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

/** A job's whole text as words: no marks, with its lines and lists kept. */
export function plainWords(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const [, indent, mark, rest] = /^(\s*)(?:([-*+]|\d+[.)])\s+)?(.*)$/.exec(line) ?? ['', '', '', line];
      const lead = !mark ? '' : /\d/.test(mark) ? `${mark} ` : '•\u00a0';
      return `${indent}${lead}${plainLine(rest)}`;
    })
    .join('\n');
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

/** When it runs next, as a fact: "9:56 PM", "Tomorrow, 3:30 AM", "Mon, 8:00 AM". */
export function nextLook(at: number, now: number, hour12: boolean): string {
  const clock = spokenClock(clockFace(new Date(at), hour12));
  const days = Math.round((localMidnight(at) - localMidnight(now)) / 86_400_000);
  if (days === 0) return clock;
  return days === 1 ? `Tomorrow, ${clock}` : `${resultWhen(at, now, hour12)}, ${clock}`;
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

/** A routine's name for two short lines: a dash stays with the word before it. */
export function nameToWrap(name: string): string {
  return name.replace(/ ([—–-]) /g, '\u00a0$1 ');
}
