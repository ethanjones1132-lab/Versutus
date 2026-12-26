import { dayRing } from '@/lib/routines/day-ring';

const now = new Date(2026, 5, 15, 9, 41, 0);

function item(hour: number, minute: number, name: string, extra?: { paused?: boolean; cron?: string }) {
  return {
    key: name,
    name,
    paused: extra?.paused ?? false,
    cron: extra?.cron ?? `${minute} ${hour} * * *`,
    botId: name,
  };
}

const ring = (items: ReturnType<typeof item>[], at = now) => dayRing({ now: at, items, results: [], hour12: true });
const states = (model: ReturnType<typeof dayRing>) => model.marks.map((mark) => [Math.round(mark.hour * 100) / 100, mark.state]);

describe('dayRing', () => {
  test('marks what has run, what is next and what is later, in the day\'s order', () => {
    const model = ring([item(8, 0, 'Briefing'), item(18, 0, 'Evening'), item(12, 30, 'Invoices')]);
    expect(states(model)).toEqual([[8, 'done'], [12.5, 'next'], [18, 'later']]);
    expect(model.nowHour).toBeCloseTo(9.683, 2);
    expect(model.next).toEqual({ key: 'Invoices', name: 'Invoices', botId: 'Invoices', at: new Date(2026, 5, 15, 12, 30).getTime() });
    expect(model.summary).toBe('Next: Invoices at 12:30 PM. 3 routines today.');
  });

  test('every routine follows once, and the next one comes round again', () => {
    const model = ring([item(8, 0, 'Briefing'), item(12, 30, 'Invoices'), item(0, 0, 'Tidy', { cron: '56 3,9,15,21 * * *' })]);
    expect(model.next?.name).toBe('Tidy');
    expect(model.after.map((fire) => [fire.name, new Date(fire.at).getDate(), new Date(fire.at).getHours()])).toEqual([
      ['Invoices', 15, 12],
      ['Tidy', 15, 15],
      ['Briefing', 16, 8],
    ]);
  });

  test('one that is next tomorrow keeps its place on the clock, in place of the run it made today', () => {
    const model = ring([item(8, 0, 'Briefing')]);
    expect(states(model)).toEqual([[8, 'next']]);
    expect(new Date(model.next!.at).getDate()).toBe(16);
    expect(ring([item(17, 0, 'Weekly', { cron: '0 17 * * 5' })]).marks).toEqual([]);
  });

  test('a paused one keeps what it ran and is never next', () => {
    const model = ring([item(8, 0, 'Done already', { paused: true }), item(18, 0, 'Later', { paused: true })]);
    expect(states(model)).toEqual([[8, 'done']]);
    expect(model.next).toBeNull();
    expect(model.after).toEqual([]);
    expect(model.summary).toBe('Nothing planned yet.');
  });

  test('one that ran on a tap today is marked where it ran, and yesterday\'s is not', () => {
    const tap = { key: 'tap', name: 'Release notes', paused: false, cron: null };
    const started = (at: Date) => dayRing({
      now,
      items: [tap],
      results: [{ id: 'run', routineKey: 'tap', name: tap.name, startedAt: at.toISOString() }],
      hour12: false,
    });
    expect(states(started(new Date(2026, 5, 15, 8)))).toEqual([[8, 'done']]);
    expect(started(new Date(2026, 5, 14, 8)).marks).toEqual([]);
  });

  test('a time that passed without a run is missed, and a late run makes it done', () => {
    const last = (hour: number | null) => dayRing({
      now,
      items: [{ ...item(8, 0, 'Briefing', { cron: '0 4,8,18 * * *' }), lastRunAt: hour === null ? null : new Date(2026, 5, 15, hour, 5).getTime() }],
      results: [],
      hour12: true,
    });
    expect(states(last(4))).toEqual([[4, 'done'], [8, 'missed'], [18, 'next']]);
    expect(states(last(9))).toEqual([[4, 'done'], [8, 'done'], [18, 'next']]);
    // One that has never run was made since, so it missed nothing.
    expect(states(last(null))).toEqual([[18, 'next']]);
    // One that was due a moment ago is still being started.
    expect(states(dayRing({
      now: new Date(2026, 5, 15, 8, 4),
      items: [{ ...item(8, 0, 'Briefing', { cron: '0 4,8,18 * * *' }), lastRunAt: new Date(2026, 5, 15, 4, 1).getTime() }],
      results: [],
    }))).toEqual([[4, 'done'], [8, 'later'], [18, 'next']]);
  });

  test('marks never touch, however often something runs, on a day of any length', () => {
    for (const day of [new Date(2026, 2, 8, 12), new Date(2026, 10, 1, 12), now]) {
      const { marks } = ring([item(0, 0, 'Watch', { cron: '* * * * *' })], day);
      expect(marks.length).toBeGreaterThan(20);
      expect(marks.filter((mark) => mark.state === 'next')).toHaveLength(1);
      marks.slice(1).forEach((mark, index) => expect(mark.hour - marks[index].hour).toBeGreaterThanOrEqual(0.28));
    }
  });
});
