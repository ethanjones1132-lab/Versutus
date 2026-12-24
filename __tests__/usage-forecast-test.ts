import { evenUse, fullest, planSentence, refillWords, runsOutAt, wholePercent } from '@/lib/usage/forecast';
import type { UsageLimit, UsagePlan } from '@/lib/usage/types';

const LOCALE = 'en-US';

function limit(partial: Partial<UsageLimit> & Pick<UsageLimit, 'id' | 'name' | 'percent'>): UsageLimit {
  return { out: false, ...partial };
}

function at(year: number, month: number, day: number, hour: number, minute = 0): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

describe('even use and when a limit runs out', () => {
  const start = at(2026, 12, 24, 6).toISOString();
  const reset = at(2026, 12, 24, 11).toISOString();
  const row = limit({
    id: 'primary',
    name: '5 hours',
    percent: 80,
    minutes: 300,
    startsAt: start,
    resetsAt: reset,
  });

  test('even use is how far a steady pace would be, and unknown ends stay blank', () => {
    expect(evenUse(row, at(2026, 12, 24, 6))).toBe(0);
    expect(evenUse(row, at(2026, 12, 24, 8, 30))).toBeCloseTo(50, 5);
    expect(evenUse(row, at(2026, 12, 24, 11))).toBe(100);
    expect(evenUse(limit({ id: 'primary', name: '5 hours', percent: 80 }), at(2026, 12, 24, 8))).toBeNull();
  });

  test('a straight line is shown only after a tenth, and never once it lasts or is already out', () => {
    expect(runsOutAt(row, at(2026, 12, 24, 6, 20))).toBeNull();
    const eta = runsOutAt(row, at(2026, 12, 24, 8));
    expect(eta?.getHours()).toBe(8);
    expect(eta?.getMinutes()).toBe(30);

    const lasts = limit({
      ...row,
      percent: 10,
      startsAt: at(2026, 12, 24, 0).toISOString(),
      resetsAt: at(2026, 12, 31, 0).toISOString(),
    });
    expect(runsOutAt(lasts, at(2026, 12, 25, 12))).toBeNull();
    expect(runsOutAt({ ...row, out: true, percent: 100 }, at(2026, 12, 24, 8))).toBeNull();
    expect(runsOutAt(row, at(2026, 12, 24, 12))).toBeNull();
  });
});

describe('the fullest limit and a whole percent', () => {
  test('an out limit wins, then the fullest, then the longer one', () => {
    const week = limit({ id: 'week', name: 'Week', percent: 40, minutes: 10080 });
    const hours = limit({ id: 'hours', name: '5 hours', percent: 90, minutes: 300 });
    const spent = limit({ id: 'spent', name: 'Week', percent: 100, minutes: 10080, out: true });
    const plan = { limits: [week, hours, spent] };
    expect(fullest(plan)?.id).toBe('spent');
    expect(fullest({ limits: [week, hours] })?.id).toBe('hours');
    const longer = limit({ id: 'long', name: 'Week', percent: 90, minutes: 10080 });
    expect(fullest({ limits: [hours, longer] })?.id).toBe('long');
    expect(fullest({ limits: [] })).toBeUndefined();
  });

  test('100 is shown only when the limit is out or the number really is 100', () => {
    expect(wholePercent(limit({ id: 'a', name: 'Week', percent: 99.6 }))).toBe(99);
    expect(wholePercent(limit({ id: 'a', name: 'Week', percent: 100 }))).toBe(100);
    expect(wholePercent(limit({ id: 'a', name: 'Week', percent: 97.2, out: true }))).toBe(100);
    expect(wholePercent(limit({ id: 'a', name: 'Week', percent: 88.4 }))).toBe(88);
  });
});

describe('refill and plan sentences', () => {
  test('today, this week, and later each have their own words', () => {
    const now = at(2026, 12, 24, 13);
    const today = limit({
      id: 'primary',
      name: '5 hours',
      percent: 40,
      resetsAt: at(2026, 12, 24, 15, 41).toISOString(),
    });
    const week = limit({
      id: 'secondary',
      name: 'Week',
      percent: 40,
      minutes: 10080,
      resetsAt: at(2026, 12, 26, 16, 58).toISOString(),
    });
    const month = limit({
      id: 'month',
      name: 'Month',
      percent: 73,
      resetsAt: at(2027, 1, 10, 9).toISOString(),
    });
    expect(refillWords(today, now, LOCALE)).toBe('Refills at 3:41 PM');
    expect(refillWords(week, now, LOCALE)).toBe('Refills Sat 4:58 PM');
    expect(refillWords(month, now, LOCALE)).toBe('Refills Jan 10');
    expect(refillWords(limit({ id: 'primary', name: '5 hours', percent: 0 }), now, LOCALE)).toBe(
      'Starts with your next message',
    );
    expect(refillWords(today, at(2026, 12, 24, 18), LOCALE)).toBe('');
  });

  test('a pace that ends this morning says so, beside the Saturday refill', () => {
    const now = at(2026, 12, 24, 8);
    const row = limit({
      id: 'secondary',
      name: 'Week',
      percent: 97,
      minutes: 10080,
      startsAt: at(2026, 12, 19, 16, 58).toISOString(),
      resetsAt: at(2026, 12, 26, 16, 58).toISOString(),
    });
    expect(refillWords(row, now, LOCALE)).toBe('Likely out by morning, refills Sat 4:58 PM');
    const plan: UsagePlan = { id: 'chatgpt', state: 'ok', plan: 'Plus', limits: [row] };
    expect(planSentence(plan, now, LOCALE)).toBe(
      'ChatGPT, 97 percent of this week used, likely out by morning, refills Saturday 4:58 PM',
    );
  });

  test('tonight, tomorrow, and a later date stay in that order', () => {
    const tonight = limit({
      id: 'primary',
      name: '5 hours',
      percent: 70,
      minutes: 300,
      startsAt: at(2026, 12, 24, 12).toISOString(),
      resetsAt: at(2026, 12, 24, 17).toISOString(),
    });
    expect(refillWords(tonight, at(2026, 12, 24, 13, 30), LOCALE)).toBe(
      'Likely out by tonight, refills at 5:00 PM',
    );

    const tomorrow = limit({
      id: 'secondary',
      name: 'Week',
      percent: 72,
      minutes: 10080,
      startsAt: at(2026, 12, 24, 0).toISOString(),
      resetsAt: at(2026, 12, 31, 0).toISOString(),
    });
    expect(refillWords(tomorrow, at(2026, 12, 25, 18), LOCALE)).toContain('Likely out by tomorrow');

    const dated = limit({
      id: 'month',
      name: 'Month',
      percent: 74,
      minutes: 43200,
      startsAt: at(2026, 12, 10, 0).toISOString(),
      resetsAt: at(2027, 1, 10, 0).toISOString(),
    });
    expect(refillWords(dated, at(2026, 12, 24, 12), LOCALE)).toContain('Likely out Dec 29');
  });

  test('a signed-out plan and an unreadable one say so without a percent', () => {
    const now = at(2026, 12, 24, 13);
    expect(planSentence({ id: 'claude', state: 'signed-out', limits: [] }, now, LOCALE)).toBe(
      'Claude is signed out on your PC',
    );
    expect(planSentence({ id: 'opencode-go', state: 'unavailable', limits: [] }, now, LOCALE)).toBe(
      'OpenCode Go could not be read',
    );
  });
});
