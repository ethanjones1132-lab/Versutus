import { DAY_WINDOW, durationWords, foldDay, markCaption, markPlace, minutesToday, withFeedBots, type DayMark } from '@/lib/activity/day-spans';
import type { ActivityItem, RoutineEntry } from '@/lib/gateway/activity-feed';
import type { ActivityRun } from '@/lib/gateway/runs';
import type { TurnMeta } from '@/lib/gateway/turns';

const MIN = 60_000;
const HOUR = 60 * MIN;
const now = new Date(2026, 11, 23, 14, 0, 0).getTime();
const iso = (at: number) => new Date(at).toISOString();

const turn = (patch: Partial<TurnMeta> = {}): TurnMeta => ({
  turnId: 't1',
  botId: 'a',
  status: 'done',
  startedAt: now - 9 * MIN,
  finishedAt: now - 5 * MIN,
  ...patch,
});
const session = (patch: Partial<ActivityItem> = {}): ActivityItem => ({
  id: 'h:session:a:s1',
  backendId: 'h',
  botId: 'a',
  kind: 'session',
  sessionId: 's1',
  startedAt: iso(now - 5 * HOUR),
  lastActiveAt: iso(now - HOUR),
  status: 'active',
  title: 'Release notes',
  metrics: {},
  ...patch,
});
const runItem = (patch: Partial<ActivityItem> = {}): ActivityItem => ({
  id: 'h:run:r1',
  backendId: 'h',
  kind: 'run',
  startedAt: iso(now - 30 * MIN),
  finishedAt: iso(now - 20 * MIN),
  status: 'completed',
  title: 'Run',
  metrics: {},
  ...patch,
});
const run = (patch: Partial<ActivityRun> = {}): ActivityRun => ({
  id: 'r1',
  prompt: 'Tidy the\n  notes',
  status: 'complete',
  startedAt: now - 30 * MIN,
  finishedAt: now - 20 * MIN,
  events: [],
  botId: 'a',
  ...patch,
});
const routine = (patch: Partial<RoutineEntry> = {}): RoutineEntry => ({
  id: 'j1',
  backendId: 'h',
  botId: 'a',
  name: 'Inbox sweep',
  paused: false,
  nextRunAt: iso(now + HOUR),
  ...patch,
});

const fold = (input: Partial<Parameters<typeof foldDay>[0]>) =>
  foldDay({ now, turns: null, runs: [], items: [], routines: [], ...input });

describe('turns', () => {
  test('a finished turn is a bar with its real start and end', () => {
    expect(fold({ turns: [turn({ sessionId: 's9', backendId: 'h' })] })).toEqual([
      {
        id: 'turn:t1',
        lane: 'bot:a',
        shape: 'bar',
        from: now - 9 * MIN,
        to: now - 5 * MIN,
        live: false,
        title: 'Chat',
        kind: 'turn',
        sessionId: 's9',
        botId: 'a',
        backendId: 'h',
      },
    ]);
  });

  test('a turn takes its session title, unless the backends differ', () => {
    const titled = (backendId: string) =>
      fold({ turns: [turn({ sessionId: 's1', backendId })], items: [session({ lastActiveAt: iso(now - 5 * MIN) })] })[0].title;
    expect(titled('h')).toBe('Release notes');
    expect(titled('other')).toBe('Chat');
  });

  test('a running turn is a live bar up to now', () => {
    expect(fold({ turns: [turn({ status: 'running', finishedAt: null })] })[0]).toMatchObject({
      shape: 'bar',
      to: now,
      live: true,
    });
  });

  test('an interrupted turn with no end stops at its last update', () => {
    const cut = turn({ status: 'interrupted', finishedAt: null, updatedAt: now - 6 * MIN });
    expect(fold({ turns: [cut] })[0]).toMatchObject({ shape: 'bar', to: now - 6 * MIN, live: false });
  });

  test('an end before its start becomes a dot', () => {
    expect(fold({ turns: [turn({ startedAt: now - MIN, finishedAt: now - HOUR })] })[0]).toMatchObject({
      shape: 'dot',
      from: now - MIN,
      to: now - MIN,
    });
  });

  test('no usable time is no mark', () => {
    expect(fold({ turns: [turn({ startedAt: undefined })] })).toEqual([]);
    expect(fold({ items: [session({ lastActiveAt: undefined })] })).toEqual([]);
  });
});

describe('conversations and lanes', () => {
  test('a conversation from the PC is a dot, never a bar', () => {
    expect(fold({ items: [session()] })).toEqual([
      expect.objectContaining({ shape: 'dot', from: now - HOUR, to: now - HOUR, kind: 'session', sessionId: 's1' }),
    ]);
  });

  test('a conversation this phone already has bars for adds no dot', () => {
    const turns = [turn({ sessionId: 's1' })];
    expect(fold({ turns, items: [session({ lastActiveAt: iso(now - 3 * MIN) })] })).toHaveLength(1);
    // Used again later, somewhere else.
    expect(fold({ turns, items: [session({ lastActiveAt: iso(now - 2 * MIN) })] })).toHaveLength(2);
  });

  test('work with no Bot sits in its backend lane, and is never given one', () => {
    expect(fold({ items: [session({ botId: undefined, backendId: 'codex' })] })[0].lane).toBe('backend:codex');
    expect(fold({ turns: [turn({ botId: null, backendId: null })] })[0].lane).toBe('backend:unknown');
    expect(fold({ runs: [run({ botId: undefined })] })[0].lane).toBe('backend:unknown');
  });
});

describe('a chat with no Bot on record', () => {
  const chat = turn({ botId: null, backendId: 'h', sessionId: 's1' });

  test('takes the Bot the feed names for that conversation', () => {
    expect(fold({ turns: [chat], items: [session()] })[0]).toMatchObject({ lane: 'bot:a', botId: 'a' });
    expect(withFeedBots([chat], [session()])[0].botId).toBe('a');
  });

  test('stays in its backend lane when nothing names one', () => {
    expect(withFeedBots([chat], [session({ sessionId: 'other' })])[0].botId).toBeNull();
    expect(withFeedBots([chat], [session({ backendId: 'x' })])[0].botId).toBeNull();
    expect(fold({ turns: [chat], items: [session({ botId: undefined })] })[0].lane).toBe('backend:h');
  });

  test('never overrides a Bot the turn names', () => {
    expect(withFeedBots([turn({ botId: 'b', sessionId: 's1', backendId: 'h' })], [session()])[0].botId).toBe('b');
  });
});

describe('while the phone is not connected', () => {
  const chat = turn({ status: 'running', startedAt: now - 30 * MIN, finishedAt: undefined });
  const going = run({ status: 'running', startedAt: now - 40 * MIN, finishedAt: undefined, botId: 'b' });
  const away = { turns: now - 10 * MIN, runs: now - 20 * MIN };

  test('work in flight is drawn up to when it was last read, and no further', () => {
    const marks = fold({ turns: [chat], runs: [going], away });
    expect(marks.find((mark) => mark.id === 'turn:t1')).toMatchObject({ shape: 'bar', live: false, to: away.turns, lastSeen: true });
    expect(marks.find((mark) => mark.id === 'run:r1')).toMatchObject({ shape: 'bar', live: false, to: away.runs, lastSeen: true });
    expect(minutesToday(marks, 'bot:a', now)).toBe(20);
    expect(minutesToday(marks, 'bot:a', now + HOUR)).toBe(20);
    expect(markCaption(marks.find((mark) => mark.id === 'turn:t1')!, 'Writer', now).replace(/\u00a0/g, ' ')).toBe(
      'Writer, 1:30 PM, last seen 1:50 PM',
    );
  });

  test('a run the Gate listed as going stops at the feed’s read', () => {
    const items = [runItem({ status: 'running', finishedAt: undefined })];
    expect(fold({ items, away: { items: now - 15 * MIN } })[0]).toMatchObject({ live: false, to: now - 15 * MIN });
  });

  test('never read at all, it is only a dot', () => {
    expect(fold({ runs: [going], away: {} })[0]).toMatchObject({ shape: 'dot', live: false });
  });

  test('finished work is untouched', () => {
    expect(fold({ turns: [turn()], away })[0]).toEqual(fold({ turns: [turn()] })[0]);
  });
});

test('durations are said in hours from an hour up', () => {
  expect([0, 42, 59, 60, 240, 244].map(durationWords)).toEqual(['0 min', '42 min', '59 min', '1 h', '4 h', '4 h 4 min']);
});

describe('runs', () => {
  test('an app run is titled by its prompt on one line', () => {
    expect(fold({ runs: [run()] })[0]).toMatchObject({ id: 'run:r1', kind: 'run', runId: 'r1', title: 'Tidy the notes', shape: 'bar' });
  });

  test('a run both sides report is shown once, the app one winning', () => {
    const marks = fold({ runs: [run({ botId: undefined })], items: [runItem({ botId: 'b' })] });
    expect(marks).toEqual([expect.objectContaining({ id: 'run:r1', title: 'Tidy the notes', lane: 'bot:b', backendId: 'h' })]);
  });

  test('a Gate run is a bar, a live bar while it goes, and a dot with no end', () => {
    expect(fold({ items: [runItem()] })[0]).toMatchObject({ shape: 'bar', live: false, runId: 'r1' });
    expect(fold({ items: [runItem({ status: 'running', finishedAt: undefined })] })[0]).toMatchObject({ shape: 'bar', live: true, to: now });
    expect(fold({ items: [runItem({ status: 'unknown', finishedAt: undefined })] })[0]).toMatchObject({ shape: 'dot' });
  });
});

describe('the window', () => {
  test('is eight hours back and two ahead', () => {
    expect(DAY_WINDOW).toEqual({ backMs: 8 * HOUR, aheadMs: 2 * HOUR });
  });

  test('bars are clipped to the window and never run into the future', () => {
    const [mark] = fold({ turns: [turn({ startedAt: now - 9 * HOUR, finishedAt: now + 3 * MIN })] });
    expect(mark.from).toBe(now - 8 * HOUR);
    expect(mark.to).toBe(now);
    expect(markPlace(mark, now).width).toBeGreaterThan(0);
  });

  test('marks wholly outside it are left out', () => {
    expect(fold({ turns: [turn({ startedAt: now - 10 * HOUR, finishedAt: now - 9 * HOUR })] })).toEqual([]);
    expect(fold({ items: [session({ lastActiveAt: iso(now - 9 * HOUR) })] })).toEqual([]);
  });

  test('a dot from a PC clock running ahead lands on now', () => {
    expect(fold({ items: [session({ lastActiveAt: iso(now + 3 * MIN) })] })[0]).toMatchObject({ from: now, to: now });
  });

  test('an earlier start can be asked for', () => {
    const early = turn({ startedAt: now - 10 * HOUR, finishedAt: now - 9 * HOUR });
    expect(fold({ turns: [early], since: now - 14 * HOUR })[0]).toMatchObject({ from: now - 10 * HOUR });
  });

  test('a due routine is an outline; paused, past and too-far ones are left out', () => {
    const marks = fold({
      routines: [
        routine(),
        routine({ id: 'paused', paused: true }),
        routine({ id: 'far', nextRunAt: iso(now + 3 * HOUR) }),
        routine({ id: 'past', nextRunAt: iso(now - MIN) }),
        routine({ id: 'unset', nextRunAt: undefined }),
      ],
    });
    expect(marks).toEqual([
      expect.objectContaining({ shape: 'outline', kind: 'routine', routineId: 'j1', from: now + HOUR, to: now + HOUR, title: 'Inbox sweep' }),
    ]);
  });

  test('marks come by start then id, and ids do not clash across kinds', () => {
    const marks = fold({
      turns: [turn({ turnId: 'b', startedAt: now - MIN, finishedAt: now }), turn({ turnId: 'r1' })],
      runs: [run({ startedAt: now - 9 * MIN, finishedAt: now })],
    });
    expect(marks.map((mark) => mark.id)).toEqual(['run:r1', 'turn:r1', 'turn:b']);
  });
});

describe('minutes and places', () => {
  const bar = (from: number, to: number, patch: Partial<DayMark> = {}): DayMark => ({
    id: `${from}`,
    lane: 'bot:a',
    shape: 'bar',
    from,
    to,
    live: false,
    title: 'Chat',
    kind: 'turn',
    ...patch,
  });
  const midnight = new Date(2026, 11, 23).getTime();

  test('counts today only, overlaps once, bars only', () => {
    expect(minutesToday([bar(midnight - 10 * MIN, midnight + 20 * MIN)], 'bot:a', now)).toBe(20);
    expect(minutesToday([bar(now - 10 * MIN, now - 2 * MIN), bar(now - 8 * MIN, now)], 'bot:a', now)).toBe(10);
    expect(minutesToday([bar(now - HOUR, now - HOUR, { shape: 'dot' })], 'bot:a', now)).toBe(0);
    expect(minutesToday([bar(now - HOUR, now)], 'bot:b', now)).toBe(0);
  });

  test('a live bar counts to now', () => {
    expect(minutesToday([bar(now - 10 * MIN, now - 9 * MIN, { live: true })], 'bot:a', now)).toBe(10);
  });

  test('a place is a percent of the ten hours', () => {
    expect(markPlace(bar(now - 8 * HOUR, now - 7 * HOUR), now)).toEqual({ left: 0, width: 10 });
    expect(markPlace(bar(now + HOUR, now + HOUR, { shape: 'outline' }), now)).toEqual({ left: 90, width: 0 });
    expect(markPlace(bar(now - 20 * HOUR, now + 20 * HOUR), now)).toEqual({ left: 0, width: 100 });
  });
});

describe('an outcome nobody knows', () => {
  const unknown = (patch: Partial<ActivityRun> = {}) =>
    run({ status: 'unresolved', finishedAt: undefined, ...patch });

  test('is a dot at its start, never work up to now', () => {
    const [mark] = fold({ runs: [unknown()] });
    expect(mark).toMatchObject({ shape: 'dot', live: false, from: now - 30 * MIN, to: now - 30 * MIN });
    expect(minutesToday([mark], 'bot:a', now)).toBe(0);
  });

  test('is left out when it started before the window', () => {
    expect(fold({ runs: [unknown({ startedAt: now - 9 * HOUR })] })).toEqual([]);
  });
});

test('a chat nothing was ever said in draws no dot', () => {
  const opened = now - HOUR;
  const empty = { title: 'Session', startedAt: iso(opened), lastActiveAt: iso(opened + 400) };
  const ids = fold({
    items: [
      session({ ...empty, id: 'empty' }),
      session({ ...empty, id: 'counted', sessionId: 's2', metrics: { turns: 1 } }),
      session({ ...empty, id: 'used', sessionId: 's3', lastActiveAt: iso(opened + 5_000) }),
      session({ ...empty, id: 'named', sessionId: 's4', title: 'Notes' }),
    ],
  }).map((mark) => mark.id);
  expect(ids.sort()).toEqual(['session:counted', 'session:named', 'session:used']);
});

test('a run kept from before a half-read is drawn only as far as it was last seen', () => {
  const [mark] = fold({ items: [runItem({ status: 'running', finishedAt: undefined, seenAt: now - 10 * MIN })] });
  expect(mark).toMatchObject({ live: false, lastSeen: true, to: now - 10 * MIN });
});
