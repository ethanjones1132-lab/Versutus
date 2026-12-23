import type { CronJob } from '@/lib/gateway/cron';

import { routineNextRunLabel } from './next-run';

/** The Bot's soonest routine and when it runs, or that it has none coming. */
export function nextRoutineLine(jobs: readonly CronJob[], botId: string, now: number): string {
  let soonest: { at: number; line: string } | undefined;
  for (const job of jobs) {
    if (job.botId !== botId || job.paused || !job.nextRunAt) continue;
    const at = Date.parse(job.nextRunAt);
    const when = routineNextRunLabel(job.nextRunAt, now);
    if (when && (!soonest || at < soonest.at)) soonest = { at, line: `${job.title}, ${when}` };
  }
  return soonest?.line ?? 'Nothing planned';
}
