import {
  clockFace,
  dayArc,
  deviceHour12,
  relativeUntil,
  resultSubtitle,
  resultWhen,
  scheduleLine,
} from '@/lib/routines/day-arc';

/** The prototype's circle, copied from routines.js. This file does not call the implementation's own point helper. */
function prototypePoint(hour: number, offset = 0, width = 390): { x: number; y: number } {
  const scale = width / 390;
  const radius = 258 * scale;
  const cx = width / 2;
  const top = 64 * scale;
  const angle = ((-41.2 + (2 * 41.2 * hour) / 24) * Math.PI) / 180;
  return {
    x: cx + (radius + offset) * Math.sin(angle),
    y: top + radius - (radius + offset) * Math.cos(angle),
  };
}

function figureOffset(hour: number, width = 390): number {
  const scale = width / 390;
  const size = 42 * scale;
  const out = Math.abs(hour - 12) / 12;
  return size / 2 + (5 + out * 9) * scale;
}

const day = new Date(2026, 5, 15, 9, 41, 0);

function item(hour: number, minute: number, name: string, extra?: { paused?: boolean; cron?: string }) {
  return {
    key: name,
    name,
    paused: extra?.paused ?? false,
    cron: extra?.cron ?? `${minute} ${hour} * * *`,
    botId: name,
  };
}

describe('dayArc', () => {
  test('noon sits on the top of the circle the prototype draws', () => {
    const arc = dayArc({
      now: new Date(2026, 5, 15, 12, 0, 0),
      items: [],
      results: [],
      width: 390,
      hour12: true,
    });
    const top = prototypePoint(12, 0, 390);
    expect(arc.now.x).toBeCloseTo(top.x, 4);
    expect(arc.now.y).toBeCloseTo(top.y, 4);
    expect(arc.now.x).toBeCloseTo(195, 4);
    expect(arc.now.y).toBeCloseTo(64, 4);
  });

  test('a Bot stands outside the arc at its hour', () => {
    const now = new Date(2026, 5, 15, 15, 0, 0);
    const arc = dayArc({
      now,
      items: [item(12, 0, 'Sort the invoices')],
      results: [],
      width: 390,
      hour12: true,
    });
    expect(arc.bots).toHaveLength(1);
    const bot = arc.bots[0];
    const stood = prototypePoint(12, figureOffset(12), 390);
    expect(bot.x).toBeCloseTo(stood.x, 3);
    expect(bot.y).toBeCloseTo(stood.y, 3);
    expect(bot.size).toBe(42);
    expect(bot.past).toBe(true);
  });

  test('the circle scales with the width and a narrow phone keeps the same shape', () => {
    const arc = dayArc({
      now: new Date(2026, 5, 15, 12, 0, 0),
      items: [],
      results: [],
      width: 320,
      hour12: false,
    });
    const top = prototypePoint(12, 0, 320);
    expect(arc.now.x).toBeCloseTo(top.x, 4);
    expect(arc.now.y).toBeCloseTo(top.y, 4);
    expect(arc.now.x).toBeCloseTo(160, 4);
  });

  test('figures closer than 40 dp slide apart and stay on the day', () => {
    const arc = dayArc({
      now: new Date(2026, 5, 15, 15, 0, 0),
      items: [item(12, 0, 'One'), item(12, 0, 'Two')],
      results: [],
      width: 390,
      hour12: false,
    });
    expect(arc.bots).toHaveLength(2);
    const [a, b] = arc.bots;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(40);
    for (const bot of arc.bots) {
      expect(bot.x).toBeGreaterThan(0);
      expect(bot.x).toBeLessThan(390);
    }
  });

  test('the next six stand and the one already past becomes a dot', () => {
    const now = new Date(2026, 5, 15, 9, 30, 0);
    const hours = [8, 9, 10, 11, 12, 13, 14];
    const arc = dayArc({
      now,
      items: hours.map((hour) => item(hour, 0, `At ${hour}`)),
      results: [],
      width: 390,
      hour12: false,
    });
    expect(arc.bots.map((bot) => bot.name).sort()).toEqual(['At 10', 'At 11', 'At 12', 'At 13', 'At 14', 'At 9']);
    expect(arc.dots.map((dot) => dot.key)).toEqual(['At 8@' + new Date(2026, 5, 15, 8, 0, 0).getTime()]);
    expect(arc.bots.find((bot) => bot.name === 'At 9')?.past).toBe(true);
    expect(arc.bots.find((bot) => bot.name === 'At 10')?.past).toBe(false);
  });

  test('a routine that fires four or more times is only dots', () => {
    const arc = dayArc({
      now: day,
      items: [item(0, 0, 'Watch', { cron: '0 8,12,16,20 * * *' })],
      results: [],
      width: 390,
      hour12: true,
    });
    expect(arc.bots).toHaveLength(0);
    expect(arc.dots).toHaveLength(4);
    expect(arc.todayCount).toBe(1);
    expect(arc.summary).toBe('Next: Watch at 12:00 PM. 1 routine today.');
  });

  test('the summary names the next routine in the phone’s clock', () => {
    const arc = dayArc({
      now: day,
      items: [
        item(12, 30, 'Sort the invoices'),
        item(8, 0, 'Morning briefing'),
        item(17, 0, 'Weekly code review', { cron: '0 17 * * 5' }),
        item(21, 0, 'Plan tomorrow’s post'),
      ],
      results: [],
      width: 390,
      hour12: true,
    });
    expect(arc.summary).toBe('Next: Sort the invoices at 12:30 PM. 3 routines today.');
    expect(arc.next?.name).toBe('Sort the invoices');
    const twentyFour = dayArc({
      now: day,
      items: [item(9, 5, 'Early')],
      results: [],
      width: 390,
      hour12: false,
    });
    expect(twentyFour.summary).toBe('Next: Early at 9:05. 1 routine today.');
  });

  test('a paused routine keeps a fire that already passed and drops one still ahead', () => {
    const now = new Date(2026, 5, 15, 9, 0, 0);
    const arc = dayArc({
      now,
      items: [
        item(8, 0, 'Done already', { paused: true }),
        item(18, 0, 'Later', { paused: true }),
      ],
      results: [],
      width: 390,
      hour12: false,
    });
    expect(arc.bots.map((bot) => bot.name)).toEqual(['Done already']);
    expect(arc.bots[0].past).toBe(true);
    expect(arc.next).toBeNull();
    expect(arc.summary).toBe('Nothing planned yet.');
  });

  test('a tap that already ran today stands where it ran', () => {
    const started = new Date(2026, 5, 15, 8, 0, 0).toISOString();
    const arc = dayArc({
      now: day,
      items: [{ key: 'tap', name: 'Release notes', paused: false, cron: null, botId: 'juno' }],
      results: [{ id: 'run-1', routineKey: 'tap', name: 'Release notes', startedAt: started, botId: 'juno' }],
      width: 390,
      hour12: false,
    });
    expect(arc.bots).toHaveLength(1);
    expect(arc.bots[0].past).toBe(true);
    expect(arc.bots[0].botId).toBe('juno');
    const yesterday = dayArc({
      now: day,
      items: [{ key: 'tap', name: 'Release notes', paused: false, cron: null }],
      results: [{ id: 'run-old', routineKey: 'tap', name: 'Release notes', startedAt: '2026-06-14T08:00:00.000Z' }],
      width: 390,
      hour12: false,
    });
    expect(yesterday.bots).toHaveLength(0);
  });

  test('a 23-hour day and a 25-hour day do not throw', () => {
    const cron = '* * * * *';
    for (const now of [new Date(2026, 2, 8, 12, 0, 0), new Date(2026, 10, 1, 12, 0, 0)]) {
      const arc = dayArc({
        now,
        items: [{ key: 'watch', name: 'Watch', paused: false, cron }],
        results: [],
        width: 390,
        hour12: false,
      });
      expect(Number.isFinite(arc.now.x)).toBe(true);
      expect(Number.isFinite(arc.now.y)).toBe(true);
      expect(arc.bots).toHaveLength(0);
      expect(arc.dots.length).toBeGreaterThan(4);
    }
  });
});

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
