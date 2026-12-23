/** The Activity page's words and small rules, kept out of its components. */
import type { ActivityRun } from '@/lib/gateway/runs';

export const RUN_QUEUED_COPY = "Not sent — you're offline. It will run when the connection returns.";
export const RETRY_REFUSED_COPY = 'Retry did not start — see Chat for the verdict.';

export function activitySummary(waiting: number, working: number): string {
  const parts = [waiting ? `${waiting} waiting on you` : '', working ? `${working} working` : ''].filter(Boolean);
  return parts.join(', ') || 'All quiet';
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
