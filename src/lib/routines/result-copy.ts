import { plainLine, resultSubtitle, resultWhen, type ResultTone } from '@/lib/routines/day-words';
import { splitHeadline } from '@/lib/routines/results';

export type ResultHeading = {
  title: string;
  body: string;
};

/** An answer that was asked to open with its headline, or a declared failure. */
function hasAskedHeadline(answer: string): boolean {
  const text = answer.replace(/\r\n/g, '\n').trim();
  if (text.split('\n')[0]?.trim() === '[CRON_FAILURE]') return true;
  return text
    .split('\n')
    .filter((line) => line.trim())
    .slice(0, 3)
    .some((line) => /^(?:headline|could not do it)\s*:/i.test(plainLine(line)));
}

function firstContent(answer: string): { line: string; rest: string } | null {
  const lines = answer.replace(/\r\n/g, '\n').split('\n');
  const index = lines.findIndex((line) => line.trim());
  if (index < 0) return null;
  const line = plainLine(lines[index]);
  const rest = lines.slice(index + 1).join('\n').trim();
  return { line, rest };
}

/** The first sentence of a long line, where cutting there leaves no mark half open. */
function firstSentence(answer: string): { title: string; body: string } | null {
  const text = answer.replace(/\r\n/g, '\n').trimStart();
  const [line] = text.split('\n');
  const said = /^(\S.{6,78}?[.!?])\s+(?=\S)/.exec(line)?.[1];
  if (!said || /[[\]`|]/.test(said) || (said.match(/\*\*/g)?.length ?? 0) % 2 || (said.match(/__/g)?.length ?? 0) % 2) return null;
  return { title: plainLine(said), body: text.slice(said.length).trim() };
}

/**
 * The result's title is the answer's first line when that line is under 80
 * characters, or that line's first sentence. Otherwise it is the routine's
 * name, and the answer stays whole.
 */
export function resultTitle(input: { name: string; answer?: string }): ResultHeading {
  const answer = input.answer?.trim() ?? '';
  if (answer && hasAskedHeadline(answer)) {
    const split = splitHeadline(answer);
    if (split.title) return { title: split.title, body: split.body };
  }
  const found = answer ? firstContent(answer) : null;
  if (!found?.line) return { title: input.name, body: answer };
  if (found.line.length >= 80) return firstSentence(answer) ?? { title: input.name, body: answer };
  return { title: found.line, body: found.rest };
}

/**
 * The step "Go on" repeats. The first one that failed or stopped, otherwise
 * one that is still open, otherwise the last.
 */
export function goOnStep(steps: readonly { status: string }[]): number {
  const failed = steps.findIndex((step) => step.status === 'failed' || step.status === 'stopped');
  if (failed >= 0) return failed + 1;
  const open = steps.findIndex((step) => step.status === 'running' || step.status === 'waiting');
  if (open >= 0) return open + 1;
  return Math.max(steps.length, 1);
}

/**
 * When a result started. `at` on a Gate result is the step it is on, not a
 * clock time, so a small number is not turned into a date.
 */
export function startedMs(run: { startedAt?: string; at?: number }): number {
  const parsed = run.startedAt ? Date.parse(run.startedAt) : Number.NaN;
  if (Number.isFinite(parsed)) return parsed;
  if (typeof run.at === 'number' && run.at > 1_000_000_000_000) return run.at;
  return 0;
}

/** The latest result first. */
export function newestFirst<T extends { startedAt?: string; at?: number }>(runs: readonly T[]): T[] {
  return runs.slice().sort((a, b) => startedMs(b) - startedMs(a));
}

/** "48 s", "6 min", "2 h 5 min". Under a minute stays in seconds. */
export function spanWords(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export type RunBar = { key: string; ms: number; failed: boolean };

type TimedRun = { id: string; from: number; to: number; failed: boolean };

/** How long it usually takes, once there are enough runs to say. */
export function usualSpan(runs: readonly TimedRun[]): string {
  const spans = lately(runs).bars.map((bar) => bar.ms).sort((a, b) => a - b);
  return spans.length ? spanWords(spans[Math.floor(spans.length / 2)]) : '';
}

/** The last runs that were timed, oldest first, and what they say together. */
export function lately(runs: readonly TimedRun[]): { bars: RunBar[]; line: string } {
  const bars = runs
    .filter((run) => Number.isFinite(run.from) && run.from > 0 && Number.isFinite(run.to) && run.to >= run.from)
    .sort((a, b) => a.from - b.from)
    .slice(-14)
    .map((run) => ({ key: run.id, ms: run.to - run.from, failed: run.failed }));
  if (bars.length < 3) return { bars: [], line: '' };
  const spans = bars.map((bar) => bar.ms).sort((a, b) => a - b);
  const usual = spanWords(spans[Math.floor(spans.length / 2)]);
  const longest = spanWords(spans[spans.length - 1]);
  const failed = bars.filter((bar) => bar.failed).length;
  const pace = usual === longest ? `Takes about ${usual}` : `Usually ${usual}, ${longest} at the longest`;
  return { bars, line: failed > 0 ? `${pace}. ${failed} did not finish` : pace };
}

function sameDay(at: number, now: number): boolean {
  const left = new Date(at);
  const right = new Date(now);
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
}

/** "Today at 8:00 AM, took 48 s". */
export function resultOccasion(input: {
  at: number;
  now: number;
  hour12: boolean;
  tookMs?: number;
}): string {
  const when = resultWhen(input.at, input.now, input.hour12);
  const lead = sameDay(input.at, input.now) && when ? `Today at ${when}` : when;
  if (input.tookMs === undefined) return lead;
  const took = spanWords(input.tookMs);
  return took ? `${lead}, took ${took}` : lead;
}

/** "Step 2 of 3, 3 min so far". */
export function runningPace(input: { step: number; total: number; elapsedMs: number }): string {
  const gone = spanWords(input.elapsedMs);
  const pace = gone ? `, ${gone} so far` : '';
  return `Step ${input.step} of ${input.total}${pace}`;
}

export function stepMark(input: { status: string; startedAt?: string; endedAt?: string }): string {
  if (input.status === 'running') return 'Now';
  if (input.status === 'waiting') return 'Next';
  if (!input.startedAt || !input.endedAt) return '';
  const ms = Date.parse(input.endedAt) - Date.parse(input.startedAt);
  return spanWords(ms);
}

/** A row in a routine’s own results: the failure, or the answer’s first line. */
export function resultListTitle(input: {
  name: string;
  status: string;
  answer?: string;
  error?: string;
  steps: readonly { text?: string }[];
}): { text: string; tone: ResultTone } {
  const answer = finalAnswer(input);
  const spoken = resultSubtitle({ status: input.status, answer, error: input.error });
  if (spoken.tone !== 'secondary' || input.status !== 'done') return spoken;
  return { text: resultTitle({ name: input.name, answer }).title, tone: 'secondary' };
}

/** The last answer a person would read. A step's own text wins over the short list copy. */
export function finalAnswer(input: { answer?: string; steps: readonly { text?: string }[] }): string {
  const fromStep = [...input.steps].reverse().find((step) => step.text?.trim())?.text?.trim();
  return fromStep || input.answer?.trim() || '';
}
