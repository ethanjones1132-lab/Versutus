import { plainWords } from '@/lib/routines/day-words';
import {
  cadenceLine,
  clockFace,
  deviceHour12,
  relativeUntil,
  resultSubtitle,
  resultWhen,
  scheduleLine,
  nameToWrap,
} from '@/lib/routines/day-words';

const day = new Date(2026, 5, 15, 9, 41, 0);

describe('clock and list words', () => {
  test('the clock has no leading zero and follows 12- or 24-hour', () => {
    const morning = new Date(2026, 5, 15, 9, 5, 0);
    expect(clockFace(morning, false)).toEqual({ clock: '9:05' });
    expect(clockFace(morning, true)).toEqual({ clock: '9:05', meridiem: 'AM' });
    expect(clockFace(new Date(2026, 5, 15, 0, 5, 0), true)).toEqual({ clock: '12:05', meridiem: 'AM' });
    expect(clockFace(new Date(2026, 5, 15, 15, 5, 0), true)).toEqual({ clock: '3:05', meridiem: 'PM' });
    expect(clockFace(new Date(2026, 5, 15, 15, 5, 0), false)).toEqual({ clock: '15:05' });
    expect(deviceHour12()).toEqual(expect.any(Boolean));
  });

  test('the gap under the arc reads hours and minutes', () => {
    const at = new Date(2026, 5, 15, 12, 30, 0).getTime();
    const now = day.getTime();
    expect(relativeUntil(at, now)).toBe('in 2 h 49 min');
    expect(relativeUntil(now + 60_000, now)).toBe('in 1 min');
    expect(relativeUntil(now + 3_600_000, now)).toBe('in 1 h');
    expect(relativeUntil(now - 1_000, now)).toBe('due');
    expect(relativeUntil(now + 47 * 3_600_000, now)).toBe('in 47 h');
    expect(relativeUntil(now + 60.5 * 3_600_000, now)).toBe('in 3 days');
  });

  test('a row says the schedule the way the picture does', () => {
    expect(scheduleLine({ cron: '30 12 * * 1-5', paused: false, steps: 1, hour12: true })).toBe('Weekdays at 12:30 PM');
    expect(scheduleLine({ cron: '0 17 * * 5', paused: false, steps: 1, hour12: true })).toBe('Fridays at 5:00 PM');
    expect(scheduleLine({ cron: '0 7 * * 1', paused: true, steps: 1, hour12: true })).toBe('Paused, was Mondays at 7:00 AM');
    expect(scheduleLine({ cron: '*/30 * * * *', paused: false, steps: 1, hour12: true })).toBe('Every 30 minutes');
    expect(scheduleLine({ cron: '0 */6 * * *', paused: false, steps: 1, hour12: false })).toBe('Every 6 hours');
    expect(scheduleLine({ cron: '0 18 * * 1-5', paused: false, steps: 3, hour12: true })).toBe('Weekdays at 6:00 PM, 3 steps');
    const several = (cron: string) => scheduleLine({ cron, paused: false, steps: 1, hour12: true });
    expect(several('56 3,9,15,21 * * *')).toBe('Every 6 hours from 3:56 AM');
    expect(several('0 8,16 * * *')).toBe('Every day at 8:00 AM and 4:00 PM');
    expect(several('0 8,12,16,20 * * 1-5')).toBe('Weekdays, 4 times from 8:00 AM');
    expect(scheduleLine({ cron: null, paused: false, steps: 1, hour12: true })).toBe('When you tap');
    expect(scheduleLine({ cron: '0 0 1 * *', paused: false, steps: 1, hour12: false })).toBe('0 0 1 * *');
    expect(scheduleLine({ cron: '5 9 * * *', paused: false, steps: 1, hour12: false })).toBe('Every day at 9:05');
  });

  test('a card that shows the time says only how often', () => {
    const often = (cron: string, steps = 1) => cadenceLine({ cron, steps, hour12: true });
    expect(often('30 3 * * *')).toBe('Every day');
    expect(often('0 17 * * 5')).toBe('Fridays');
    expect(often('56 3,9,15,21 * * *')).toBe('Every 6 hours');
    expect(often('0 */6 * * *')).toBe('Every 6 hours');
    expect(often('30 3 * * *', 3)).toBe('Every day, 3 steps');
  });

  test('a result row uses the first line, a reason, or an answer that is still needed', () => {
    expect(resultSubtitle({ status: 'done', answer: 'Two things need you today\nMore' })).toEqual({
      text: 'Two things need you today',
      tone: 'secondary',
    });
    expect(resultSubtitle({ status: 'stopped', error: 'sign-in expired' })).toEqual({
      text: 'Stopped, sign-in expired',
      tone: 'danger',
    });
    expect(resultSubtitle({ status: 'failed', answer: 'Needs your answer' })).toEqual({
      text: 'Needs your answer',
      tone: 'amber',
    });
    expect(resultSubtitle({ status: 'done', answer: 'The landlord needs your answer by Friday' })).toEqual({
      text: 'The landlord needs your answer by Friday',
      tone: 'secondary',
    });
    expect(resultSubtitle({ status: 'done', answer: '---\n## **Two** things [need you](https://a.b) today\nMore' }).text)
      .toBe('Two things need you today');
    expect(resultSubtitle({ status: 'done', answer: '- `build` is green, snake_case_name stays, 2 * 3 * 4' }).text)
      .toBe('build is green, snake_case_name stays, 2 * 3 * 4');
    const at = new Date(2026, 5, 15, 8, 0, 0).getTime();
    expect(resultWhen(at, day.getTime(), true)).toBe('8:00 AM');
    expect(resultWhen(at, new Date(2026, 5, 18, 9, 0, 0).getTime(), true)).toBe(
      new Date(2026, 5, 15).toLocaleDateString(undefined, { weekday: 'short' }),
    );
  });
});

test('a dash in a name stays with the word before it when the line wraps', () => {
  expect(nameToWrap('Kalshi Monster — morning pass')).toBe('Kalshi Monster\u00a0— morning pass');
  expect(nameToWrap('pre-run check')).toBe('pre-run check');
});

test('a job’s words read as words, with its lists still lists', () => {
  expect(plainWords('## Task\n**Scan** the `inbox`.\n\n- first\n  * nested\n2. second')).toBe(
    'Task\nScan the inbox.\n\n• first\n  • nested\n2. second',
  );
  expect(plainWords('Say 2 * 3 * 4 and snake_case_name')).toBe('Say 2 * 3 * 4 and snake_case_name');
});
