import { planDisplayName } from '@/lib/usage/plans';
import type { UsageLimit, UsagePlan } from '@/lib/usage/types';

const FRESH_MS = 60_000;

function stamp(value: string | undefined): number {
  const at = Date.parse(value ?? '');
  return Number.isFinite(at) ? at : Number.NaN;
}

/** Where a steady pace would be now, from 0 to 100. Unknown ends stay blank. */
export function evenUse(limit: Pick<UsageLimit, 'startsAt' | 'resetsAt'>, now: Date): number | null {
  const start = stamp(limit.startsAt);
  const reset = stamp(limit.resetsAt);
  if (!Number.isFinite(start) || !Number.isFinite(reset) || reset <= start) return null;
  const t = now.getTime();
  if (t <= start) return 0;
  if (t >= reset) return 100;
  return ((t - start) / (reset - start)) * 100;
}

/** The even-use mark, for a limit that has been used at all. */
export function evenMark(limit: UsageLimit, now: Date): number | null {
  const even = limit.out || limit.percent > 0 ? evenUse(limit, now) : null;
  return even != null && even > 0 && even < 100 ? even : null;
}

/**
 * Percent per millisecond over the last two full days and today, or null unless
 * the three days before today are all on record: the third only anchors the
 * count, or the second would hold whatever was used before it. The Gate's run
 * out warning holds the same rule.
 */
function recentRate(limit: UsageLimit, now: Date): number | null {
  if (!limit.days) return null;
  const by = new Map(limit.days.map((day) => [day.date, day.percent]));
  const back = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  if (![1, 2, 3].every((n) => by.has(dateKey(back(n))))) return null;
  const since = back(2).getTime();
  if (stamp(limit.startsAt) > since) return null;
  const used = [0, 1, 2].reduce((sum, n) => sum + (by.get(dateKey(back(n))) ?? 0), 0);
  return used / (now.getTime() - since);
}

/**
 * When the limit hits full: at the pace of the last few days where they are on
 * record, else a straight line from the start of the period. Blank before a
 * tenth of the window, when the pace lasts to the refill, when the limit is
 * already out, and when the refill is already in the past.
 */
export function runsOutAt(limit: UsageLimit, now: Date): Date | null {
  if (limit.out || limit.percent <= 0 || limit.percent >= 100) return null;
  const start = stamp(limit.startsAt);
  const reset = stamp(limit.resetsAt);
  const t = now.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(reset) || reset <= start) return null;
  if (t >= reset || t < start) return null;
  if (t < start + (reset - start) / 10) return null;
  const rate = recentRate(limit, now) ?? limit.percent / (t - start);
  if (rate <= 0) return null;
  const eta = t + (100 - limit.percent) / rate;
  if (eta >= reset) return null;
  return new Date(eta);
}

/** An out limit first, then the highest percent, then the longer window. */
export function fullest(plan: { limits?: readonly UsageLimit[] }): UsageLimit | undefined {
  const limits = plan.limits ?? [];
  let best: UsageLimit | undefined;
  for (const limit of limits) {
    if (!best || rank(limit) > rank(best)) best = limit;
  }
  return best;
}

function rank(limit: UsageLimit): number {
  // A month is tens of thousands of minutes, so the percent step has to be
  // wider than any window or a lower percent on a longer limit would win.
  const out = limit.out || limit.percent >= 100 ? 1_000_000_000 : 0;
  return out + limit.percent * 1_000_000 + (limit.minutes ?? 0);
}

/** The limit with the least room left: the one that will run out first. */
export function tightest(plan: { limits?: readonly UsageLimit[] }): UsageLimit | undefined {
  let best: UsageLimit | undefined;
  for (const limit of plan.limits ?? []) {
    if (!best || wholeLeft(limit) < wholeLeft(best)
      || (wholeLeft(limit) === wholeLeft(best) && (limit.minutes ?? 0) < (best.minutes ?? 0))) best = limit;
  }
  return best;
}

/**
 * A whole percent. Rounding must not say 100 while any of the limit is left:
 * 100 is only for a limit that is out, or one whose number really is 100.
 */
export function wholePercent(limit: Pick<UsageLimit, 'percent' | 'out'>): number {
  if (limit.out || limit.percent >= 100) return 100;
  const rounded = Math.round(limit.percent);
  if (rounded >= 100) return 99;
  if (rounded <= 0) return 0;
  return rounded;
}

/** The same limit as what is left of it, the only number the app shows. 0 only when it is out. */
export function wholeLeft(limit: Pick<UsageLimit, 'percent' | 'out'>): number {
  return 100 - wholePercent(limit);
}

/** "left this week", said after a percent. */
export function leftWords(limit: UsageLimit): string {
  const words = windowWords(limit);
  if (words === 'this limit') return 'left';
  return /^(this|today)/.test(words) ? `left ${words}` : `left of ${words}`;
}

/** The limit the kept days belong to: the plan's longest. */
function longest(limits: readonly UsageLimit[]): UsageLimit | undefined {
  let best: UsageLimit | undefined;
  for (const limit of limits) {
    if (!best || (limit.minutes ?? 0) > (best.minutes ?? 0)) best = limit;
  }
  return best;
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * What was left at the end of each day, up to the last seven. Counted back from
 * now by what each day used, and never past the refill this window began with.
 */
export function leftByDay(plan: Pick<UsagePlan, 'limits' | 'days'>, now: Date): { date: string; left: number }[] {
  const limit = longest(plan.limits);
  if (!limit || !plan.days) return [];
  const start = stamp(limit.startsAt);
  const from = Number.isFinite(start) ? dateKey(new Date(start)) : '';
  const today = dateKey(now);
  const days = plan.days
    .filter((day) => day.date >= from && day.date <= today)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 7);
  let left = limit.out ? 0 : Math.max(0, 100 - limit.percent);
  const out: { date: string; left: number }[] = [];
  for (const day of days) {
    out.unshift({ date: day.date, left: Math.min(100, left) });
    left += day.percent;
  }
  return out;
}

function dayNumber(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

function daysAfter(when: Date, now: Date): number {
  return dayNumber(when) - dayNumber(now);
}

function clock(date: Date, locale: string | undefined): string {
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
    .format(date)
    .replace(/[\u202f\u00a0]/g, ' ');
}

function weekday(date: Date, locale: string | undefined, length: 'short' | 'long'): string {
  return new Intl.DateTimeFormat(locale, { weekday: length }).format(date);
}

function monthDay(date: Date, locale: string | undefined): string {
  const month = new Intl.DateTimeFormat(locale, { month: 'short' }).format(date);
  return `${month} ${date.getDate()}`;
}

export function likelyPhrase(limit: UsageLimit, now: Date, locale: string | undefined): string {
  const eta = runsOutAt(limit, now);
  if (!eta) return '';
  const days = daysAfter(eta, now);
  if (days <= 0) return eta.getHours() < 12 ? 'likely out by morning' : 'likely out by tonight';
  if (days === 1) return 'likely out by tomorrow';
  return `likely out ${monthDay(eta, locale)}`;
}

function refillClause(limit: UsageLimit, now: Date, locale: string | undefined, length: 'short' | 'long'): string {
  const reset = stamp(limit.resetsAt);
  if (!Number.isFinite(reset)) return '';
  const when = new Date(reset);
  if (when.getTime() <= now.getTime()) return '';
  const days = daysAfter(when, now);
  const time = clock(when, locale);
  if (days === 0) return `refills at ${time}`;
  if (days < 7) return length === 'long'
    ? `refills ${weekday(when, locale, 'long')} ${time}`
    : `refills ${weekday(when, locale, 'short')} ${time}`;
  return `refills ${monthDay(when, locale)}`;
}

export function windowWords(limit: UsageLimit): string {
  const name = limit.name.trim().toLowerCase();
  if (name === 'week' || limit.minutes === 10080) return 'this week';
  if (name === 'month' || (typeof limit.minutes === 'number' && limit.minutes >= 28 * 1440)) return 'this month';
  if (name === 'day' || limit.minutes === 1440) return 'today';
  if (name === '5 hours' || limit.minutes === 300) return 'these 5 hours';
  return name ? `the ${name}` : 'this limit';
}

/** The line under one limit. Empty when the refill is already past. */
export function refillWords(limit: UsageLimit, now: Date, locale?: string): string {
  if (!limit.out && limit.percent <= 0) return 'Starts with your next message';
  const likely = likelyPhrase(limit, now, locale);
  const refill = refillClause(limit, now, locale, 'short');
  if (likely && refill) {
    return `${likely.charAt(0).toUpperCase()}${likely.slice(1)}, ${refill}`;
  }
  if (likely) return `${likely.charAt(0).toUpperCase()}${likely.slice(1)}`;
  if (!refill) return '';
  return `${refill.charAt(0).toUpperCase()}${refill.slice(1)}`;
}

const COUNT_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

function countWord(days: number): string {
  return COUNT_WORDS[days] ?? String(days);
}

function aboutClock(date: Date, locale: string | undefined): string {
  if (date.getMinutes() === 0) {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric' })
      .format(date)
      .replace(/[\u202f\u00a0]/g, ' ');
  }
  return clock(date, locale);
}

/** A clock time only while it is near enough to mean something. */
export function whenOut(eta: Date, now: Date, locale: string | undefined): string {
  const days = daysAfter(eta, now);
  if (days <= 0) return `about ${aboutClock(eta, locale)}`;
  if (days === 1) return `about ${aboutClock(eta, locale)} tomorrow`;
  if (days < 7) return `on ${weekday(eta, locale, 'long')}`;
  return `about ${monthDay(eta, locale)}`;
}

/**
 * The sentence under the large percent left. The number itself sits above it,
 * so this line names the window and the days left.
 */
export function paceSentence(limit: UsageLimit, now: Date): string {
  const reset = stamp(limit.resetsAt);
  let left = '';
  if (Number.isFinite(reset)) {
    const days = daysAfter(new Date(reset), now);
    if (days <= 0) left = ', with the refill today';
    else if (days === 1) left = ', with one day to go';
    else left = `, with ${countWord(days)} days to go`;
  }
  return `${leftWords(limit)}${left}.`;
}

/** What even use would have left by now, as a whole percent. Blank where there is no mark. */
export function evenLeft(limit: UsageLimit, now: Date): number | null {
  const even = evenMark(limit, now);
  return even == null ? null : Math.round(100 - even);
}

/** The part of the day a plan runs dry in: "tomorrow morning". */
export function dryWords(eta: Date, now: Date, locale?: string): string {
  const days = daysAfter(eta, now);
  const hour = eta.getHours();
  const part = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'night';
  if (days <= 0) return part === 'night' ? 'tonight' : `this ${part}`;
  if (days === 1) return hour < 5 ? 'overnight' : `tomorrow ${part}`;
  if (days < 7) return `on ${weekday(eta, locale, 'long')}`;
  return `about ${monthDay(eta, locale)}`;
}

/** "Saturday at 4:58 PM", after "It refills". Blank when the refill is unknown or past. */
export function refillWhen(limit: UsageLimit, now: Date, locale?: string): string {
  const reset = stamp(limit.resetsAt);
  if (!Number.isFinite(reset) || reset <= now.getTime()) return '';
  const when = new Date(reset);
  const days = daysAfter(when, now);
  const time = clock(when, locale);
  if (days === 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  if (days < 7) return `${weekday(when, locale, 'long')} at ${time}`;
  return `on ${monthDay(when, locale)}`;
}

/** The few words under one tube. `warn` when this pace runs it dry before its refill. */
export function limitNote(limit: UsageLimit, now: Date, locale?: string): { text: string; warn: boolean } {
  if (!limit.out && limit.percent <= 0) return { text: 'Not started', warn: false };
  const eta = runsOutAt(limit, now);
  if (eta) {
    const days = daysAfter(eta, now);
    const text = days <= 0 ? 'Out today' : days === 1 ? 'Out tomorrow' : days < 7 ? `Out ${weekday(eta, locale, 'long')}` : `Out ${monthDay(eta, locale)}`;
    return { text, warn: true };
  }
  const reset = stamp(limit.resetsAt);
  if (!Number.isFinite(reset) || reset <= now.getTime()) return { text: '', warn: false };
  const when = new Date(reset);
  const days = daysAfter(when, now);
  const at = days === 0 ? clock(when, locale) : days < 7 ? weekday(when, locale, 'long') : monthDay(when, locale);
  return { text: `Refills ${at}`, warn: false };
}

/** One spoken line with the part that matters set apart. */
export type SaidLine = { before: string; mark: string; after: string };

/** True once a limit is far enough in for its pace to mean something. */
function paceKnown(limit: UsageLimit, now: Date): boolean {
  return (evenUse(limit, now) ?? 0) >= 10;
}

/** What one limit is heading for, said after its number. */
export function outlook(limit: UsageLimit, now: Date, locale?: string): SaidLine | null {
  const refill = refillWhen(limit, now, locale);
  if (limit.out) return refill ? { before: 'Nothing left. It refills ', mark: refill, after: '.' } : null;
  if (limit.percent <= 0) return { before: 'It starts with ', mark: 'your next message', after: '.' };
  const eta = runsOutAt(limit, now);
  if (eta) return { before: 'At this pace it runs dry ', mark: whenOut(eta, now, locale), after: '.' };
  if (!refill) return null;
  if (paceKnown(limit, now)) return { before: 'At this pace it lasts. It refills ', mark: refill, after: '.' };
  return { before: 'It refills ', mark: refill, after: '.' };
}

/** The one thing to know about every plan: the first to run dry, or that they all last. */
export function plansOutlook(
  plans: readonly UsagePlan[],
  now: Date,
  locale?: string,
): (SaidLine & { planId?: UsagePlan['id'] }) | null {
  const read = plans.flatMap((plan) => (plan.state === 'ok' ? plan.limits.map((limit) => ({ plan, limit })) : []));
  const spent = read.find(({ limit }) => limit.out && refillWhen(limit, now, locale));
  let dry: { at: Date; plan: UsagePlan; limit: UsageLimit } | undefined;
  for (const { plan, limit } of read) {
    const at = runsOutAt(limit, now);
    if (at && (!dry || at.getTime() < dry.at.getTime())) dry = { at, plan, limit };
  }
  if (dry) {
    const refill = refillWhen(dry.limit, now, locale);
    return {
      planId: dry.plan.id,
      before: `${planDisplayName(dry.plan.id)} runs dry `,
      mark: dryWords(dry.at, now, locale),
      after: refill ? `. It refills ${refill}.` : '.',
    };
  }
  if (spent) {
    return {
      planId: spent.plan.id,
      before: `${planDisplayName(spent.plan.id)} is spent. It refills `,
      mark: refillWhen(spent.limit, now, locale),
      after: '.',
    };
  }
  const used = read.filter(({ limit }) => limit.percent > 0);
  if (used.length === 0 || !used.every(({ limit }) => paceKnown(limit, now))) return null;
  return { before: 'At this pace, ', mark: used.length > 1 ? 'everything lasts' : 'it lasts', after: ' until it refills.' };
}

/** What one glass says, in one sentence a screen reader can read straight through. */
export function planSentence(plan: UsagePlan, now: Date, locale?: string): string {
  const name = planDisplayName(plan.id);
  if (plan.state === 'signed-out') return `${name} is signed out on your PC`;
  if (plan.state === 'unavailable') return `${name} could not be read`;
  const limit = fullest(plan);
  if (!limit) return `${name} could not be read`;
  const parts = [`${name}, ${wholeLeft(limit)} percent ${leftWords(limit)}`];
  const likely = likelyPhrase(limit, now, locale);
  const refill = refillClause(limit, now, locale, 'long');
  if (likely) parts.push(likely);
  if (refill) parts.push(refill);
  return parts.join(', ');
}

/**
 * "Read just now" for a successful answer under a minute old.
 * A failed refresh, or an older answer, names the clock time of the numbers
 * still on screen. A future stamp is not described as a negative age.
 */
export function usageTimeLabel(readAt: string | undefined, now: Date, locale?: string, stale = false): string {
  const at = stamp(readAt);
  if (!Number.isFinite(at)) return '';
  if (!stale && (at > now.getTime() || now.getTime() - at < FRESH_MS)) return 'Read just now';
  const when = new Date(at);
  // A clock time alone would pass yesterday's numbers off as today's.
  const ago = -daysAfter(when, now);
  const day = ago <= 0 ? '' : ago === 1 ? 'yesterday ' : `${monthDay(when, locale)} `;
  return `Read ${day}at ${clock(when, locale)}`;
}

/** Open reads again only when the answer on screen is over a minute old. */
export function shouldReadUsage(reading: { readAt?: string } | null, now: Date): boolean {
  const at = stamp(reading?.readAt);
  if (!Number.isFinite(at)) return true;
  if (at > now.getTime()) return false;
  return now.getTime() - at >= FRESH_MS;
}
