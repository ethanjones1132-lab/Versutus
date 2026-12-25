/** The Activity page's words and small rules, kept out of its components. */
import type { ActivityRun } from '@/lib/gateway/runs';

export const RUN_QUEUED_COPY = "Not sent — you're offline. It will run when the connection returns.";
export const RETRY_REFUSED_COPY = 'Retry did not start — see Chat for the verdict.';

/** The page's one large line, its point in italics, and a smaller one under it. */
export type ActivitySaid = { before: string; mark: string; after?: string; under?: string };

/** How the day stands. `wakes` is who comes next, said only when nothing is going on. */
export function activitySaid({ waiting, working, wakes }: { waiting: number; working: number; wakes?: string }): ActivitySaid {
  if (waiting) return { before: `${waiting} `, mark: 'waiting on you', ...(working ? { under: `${working} working` } : {}) };
  if (working) return { before: `${working} `, mark: 'working' };
  return { before: 'All ', mark: 'quiet', ...(wakes ? { under: wakes } : {}) };
}

/** "15 minutes", "3 hours", for a sentence. */
export function longWait(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const many = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
  if (minutes < 60) return many(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  return hours < 48 ? many(hours, 'hour') : many(Math.round(hours / 24), 'day');
}

export function canTryAgain(run: ActivityRun): boolean {
  return run.status === 'failed' && !!run.prompt.trim();
}

/** `4:05`, or `1:04:05` past the hour. */
export function elapsedClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`;
}
