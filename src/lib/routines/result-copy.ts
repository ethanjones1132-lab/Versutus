import { plainLine, resultSubtitle, resultWhen, type ResultTone } from '@/lib/routines/day-arc';

export type ResultHeading = {
  title: string;
  body: string;
};

function firstContent(answer: string): { line: string; rest: string } | null {
  const lines = answer.replace(/\r\n/g, '\n').split('\n');
  const index = lines.findIndex((line) => line.trim());
  if (index < 0) return null;
  const line = plainLine(lines[index]);
  const rest = lines.slice(index + 1).join('\n').trim();
  return { line, rest };
}

/**
 * The result's title is the answer's first line when that line is under 80
 * characters. Otherwise it is the routine's name, and the answer stays whole.
 */
export function resultTitle(input: { name: string; answer?: string }): ResultHeading {
  const answer = input.answer?.trim() ?? '';
  const found = answer ? firstContent(answer) : null;
  if (!found?.line || found.line.length >= 80) return { title: input.name, body: answer };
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
