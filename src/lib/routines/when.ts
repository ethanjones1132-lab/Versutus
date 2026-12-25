import { nextCronRun } from '@/lib/routines/schedule';

/**
 * When a routine runs, in the form the builder can edit.
 * Anything the builder does not offer stays as its own text.
 */
export type WhenChoice =
  | { kind: 'tap' }
  | { kind: 'days'; days: number[]; hour: number; minute: number }
  | { kind: 'every'; count: number; unit: 'hours' | 'minutes' }
  | { kind: 'text'; text: string };

/** Hours the "every few hours" chips offer. One hour is `0 * * * *`. */
export const EVERY_HOURS = [1, 2, 3, 4, 6, 8, 12] as const;

/** Minute repeats the chips offer. `30 * * * *` is not one of these. */
export const EVERY_MINUTES = [15, 30] as const;

const HOUR_SET = new Set<number>(EVERY_HOURS);
const MINUTE_SET = new Set<number>(EVERY_MINUTES);
const PLURAL = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const SINGULAR = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function clockNumber(value: number, max: number): number | null {
  if (!Number.isInteger(value) || value < 0 || value > max) return null;
  return value;
}

function fieldsOf(cron: string): [string, string, string, string, string] | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  return [fields[0], fields[1], fields[2], fields[3], fields[4]];
}

function integerField(value: string, max: number): number | null {
  if (!/^\d+$/.test(value)) return null;
  return clockNumber(Number(value), max);
}

/** Sunday is 0. A list comes back sorted, with no repeats. */
function parseDays(week: string): number[] | null {
  if (week === '*') return [0, 1, 2, 3, 4, 5, 6];
  if (week === '1-5') return [1, 2, 3, 4, 5];
  if (/^\d$/.test(week)) {
    const day = Number(week);
    return day <= 6 ? [day] : null;
  }
  if (!/^\d(,\d)+$/.test(week)) return null;
  const days: number[] = [];
  for (const part of week.split(',')) {
    const day = Number(part);
    if (!Number.isInteger(day) || day < 0 || day > 6) return null;
    if (!days.includes(day)) days.push(day);
  }
  days.sort((left, right) => left - right);
  return days;
}

function dayField(days: readonly number[]): string | null {
  const unique: number[] = [];
  for (const day of days) {
    if (!Number.isInteger(day) || day < 0 || day > 6) return null;
    if (!unique.includes(day)) unique.push(day);
  }
  unique.sort((left, right) => left - right);
  if (unique.length === 0) return null;
  if (unique.length === 7) return '*';
  if (unique.length === 5 && unique.every((day, index) => day === index + 1)) return '1-5';
  if (unique.length === 1) return String(unique[0]);
  return unique.join(',');
}

function everyCount(minute: string, hour: string, day: string, month: string, week: string): WhenChoice | null {
  if (day !== '*' || month !== '*' || week !== '*') return null;
  if (hour === '*' && minute.startsWith('*/')) {
    const count = Number(minute.slice(2));
    if (MINUTE_SET.has(count)) return { kind: 'every', count, unit: 'minutes' };
    return null;
  }
  if (minute !== '0') return null;
  if (hour === '*') return { kind: 'every', count: 1, unit: 'hours' };
  if (!hour.startsWith('*/')) return null;
  const count = Number(hour.slice(2));
  if (!HOUR_SET.has(count)) return null;
  return { kind: 'every', count, unit: 'hours' };
}

/** The expression this choice stores. Tap has none. */
export function whenToCron(choice: WhenChoice): string | null {
  if (choice.kind === 'tap') return null;
  if (choice.kind === 'text') return choice.text;
  if (choice.kind === 'every') {
    if (choice.unit === 'minutes' && MINUTE_SET.has(choice.count)) return `*/${choice.count} * * * *`;
    if (choice.unit === 'hours' && HOUR_SET.has(choice.count)) {
      return choice.count === 1 ? '0 * * * *' : `0 */${choice.count} * * *`;
    }
    return `${choice.count} ${choice.unit}`;
  }
  const minute = clockNumber(choice.minute, 59);
  const hour = clockNumber(choice.hour, 23);
  const week = dayField(choice.days);
  if (minute === null || hour === null || week === null) {
    return `${choice.minute} ${choice.hour} * * ${choice.days.join(',')}`;
  }
  return `${minute} ${hour} * * ${week}`;
}

/** Read an expression back. Null, or a blank one, means tap. */
export function whenFromCron(cron: string | null): WhenChoice {
  if (!cron || !cron.trim()) return { kind: 'tap' };
  const text = cron.trim();
  const fields = fieldsOf(text);
  if (!fields) return { kind: 'text', text };
  const every = everyCount(fields[0], fields[1], fields[2], fields[3], fields[4]);
  if (every) return every;
  const minute = integerField(fields[0], 59);
  const hour = integerField(fields[1], 23);
  if (minute === null || hour === null || fields[2] !== '*' || fields[3] !== '*') {
    return { kind: 'text', text };
  }
  const days = parseDays(fields[4]);
  if (!days) return { kind: 'text', text };
  return { kind: 'days', days, hour, minute };
}

/**
 * A clock time with no leading zero. The same face as `clockFace` in day-words.
 * It lives here so the arc can ask for these words without a cycle.
 */
export function timeWords(hour: number, minute: number, hour12: boolean): string {
  const minuteText = String(minute).padStart(2, '0');
  if (!hour12) return `${hour}:${minuteText}`;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 || 12}:${minuteText} ${suffix}`;
}

export function dayWords(days: readonly number[]): string {
  if (days.length === 7) return 'Every day';
  if (days.length === 5 && days.every((day, index) => day === index + 1)) return 'Weekdays';
  const names = days.flatMap((day) => {
    const name = PLURAL[day];
    return name ? [name] : [];
  });
  if (names.length === 0) return 'Days';
  if (names.length === 1) return names[0] ?? 'Days';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The line under a routine's name, and on the When row. */
export function whenWords(choice: WhenChoice, hour12: boolean): string {
  if (choice.kind === 'tap') return 'When you tap';
  if (choice.kind === 'text') return choice.text;
  if (choice.kind === 'every') {
    if (choice.unit === 'hours') return choice.count === 1 ? 'Every hour' : `Every ${choice.count} hours`;
    return `Every ${choice.count} minutes`;
  }
  return `${dayWords(choice.days)} at ${timeWords(choice.hour, choice.minute, hour12)}`;
}

/** The next times this expression fires, starting from the current minute. */
export function nextTimes(cron: string | null, now: Date, count: number): Date[] {
  if (!cron || !cron.trim() || count < 1) return [];
  const times: Date[] = [];
  let after = new Date(now.getTime() - 60_000);
  for (let index = 0; index < count; index += 1) {
    const next = nextCronRun(cron, after);
    if (!next) break;
    times.push(next);
    after = next;
  }
  return times;
}

function dayOffset(date: Date, now: Date): number {
  const start = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  return Math.round((start(date) - start(now)) / 86_400_000);
}

function firstWords(date: Date, now: Date, hour12: boolean): string {
  const time = timeWords(date.getHours(), date.getMinutes(), hour12);
  const days = dayOffset(date, now);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `${SINGULAR[date.getDay()]} at ${time}`;
}

function sameDay(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
}

/** "Next: today at 6:00 PM, then Friday". Empty when nothing is due. */
export function nextWords(cron: string | null, now: Date, hour12: boolean): string {
  const times = nextTimes(cron, now, 2);
  const first = times[0];
  if (!first) return '';
  const opening = firstWords(first, now, hour12);
  const second = times[1];
  if (!second) return `Next: ${opening}`;
  const then = sameDay(first, second)
    ? timeWords(second.getHours(), second.getMinutes(), hour12)
    : SINGULAR[second.getDay()];
  return `Next: ${opening}, then ${then}`;
}

/** Wheel stops. An odd minute already stored stays on the wheel, in order. */
export function minuteStops(minute: number): number[] {
  const stops = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
  if (!Number.isInteger(minute) || minute <= 0 || minute >= 60 || minute % 5 === 0) return stops;
  const next = stops.slice();
  const index = next.findIndex((value) => value > minute);
  if (index === -1) next.push(minute);
  else next.splice(index, 0, minute);
  return next;
}
