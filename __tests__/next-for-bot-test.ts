import { nextRoutineLine } from '@/lib/routines/next-for-bot';
import type { CronJob } from '@/lib/gateway/cron';

const now = Date.parse('2026-12-23T12:00:00Z');
const job = (patch: Partial<CronJob>): CronJob => ({ id: 'j', title: 'Morning brief', botId: 'writer', ...patch });
const inHours = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

test('the soonest routine of this Bot is the one named', () => {
  const jobs = [
    job({ title: 'Week in review', nextRunAt: inHours(9) }),
    job({ title: 'Inbox sweep', nextRunAt: inHours(3) }),
    job({ title: 'Not mine', botId: 'coder', nextRunAt: inHours(1) }),
    job({ title: 'Gateway job', botId: null, nextRunAt: inHours(1) }),
  ];
  expect(nextRoutineLine(jobs, 'writer', now)).toBe('Inbox sweep, in 3 h');
});

test('a paused or undated routine is not next', () => {
  const jobs = [job({ paused: true, nextRunAt: inHours(1) }), job({ nextRunAt: null }), job({ nextRunAt: 'soon' })];
  expect(nextRoutineLine(jobs, 'writer', now)).toBe('Nothing planned');
});
