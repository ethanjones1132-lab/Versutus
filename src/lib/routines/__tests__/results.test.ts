import headlineCases from '../../../../gate/__tests__/fixtures/headline-cases.json';
import { GatewayHttpError } from '@/lib/gateway/errors';
import { parseRoutineFeed } from '@/lib/gateway/activity-feed';
import { parseGateRoutines, type GateRoutine } from '@/lib/routines/automation-types';
import { createAutomationClient, type AutomationTransport } from '@/lib/routines/automation-client';
import { backendRoutinesFromFeed, mergeRoutines } from '@/lib/routines/routine-list';
import {
  parseResults,
  resultDays,
  resultWords,
  splitHeadline,
  type ResultRow,
} from '@/lib/routines/results';

const local = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute, 0, 0).getTime();
const NOW = local(26, 12);

function row(overrides: Partial<ResultRow> = {}): ResultRow {
  return {
    id: 'backend:hermes:aaa:record:1',
    routine: 'backend:hermes:aaa',
    name: 'Check inventory',
    backendId: 'hermes',
    botId: 'scout',
    startedAt: local(26, 10),
    endedAt: local(26, 10, 3),
    end: 'finished',
    headline: 'Two orders shipped.',
    open: { page: 'own', id: 'local-abc' },
    ...overrides,
  };
}

describe('parseResults', () => {
  it('reads a page, keeps the list shape, and leaves a damaged row out', () => {
    const page = parseResults({
      more: true,
      unreadable: 2,
      results: [
        row({ why: { text: 'It ended without an answer.', raw: 'empty response' }, end: 'failed' }),
        row({
          id: 'gate:r1:run:run-1',
          routine: 'gate:r1',
          backendId: undefined,
          scopeBotId: null,
          end: 'finished',
          open: { page: 'run', id: 'run-1' },
        }),
        { id: 'broken', name: 'No time or ending' },
      ],
    });
    expect(page.more).toBe(true);
    expect(page.unreadable).toBe(2);
    expect(page.results).toHaveLength(2);
    expect(page.results[0]).toMatchObject({
      id: 'backend:hermes:aaa:record:1',
      routine: 'backend:hermes:aaa',
      end: 'failed',
      why: { text: 'It ended without an answer.', raw: 'empty response' },
    });
    expect(page.results[1]?.open).toEqual({ page: 'run', id: 'run-1' });
    expect(page.results[1]?.routine).toBe('gate:r1');
    expect(page.results[1]?.scopeBotId).toBeNull();
  });

  it('defaults more and unreadable, and refuses a body that is not a result list', () => {
    expect(parseResults({ results: [row()] })).toMatchObject({ more: false, unreadable: 0 });
    expect(() => parseResults(null)).toThrow('The results on this PC could not be read.');
    expect(() => parseResults({ results: 'no' })).toThrow('The results on this PC could not be read.');
  });
});

describe('result client routes', () => {
  it('sends the page query and parses results', async () => {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const transport: AutomationTransport = {
      async request(method, path, body) {
        calls.push({ method, path, ...(body === undefined ? {} : { body }) });
        if (path.startsWith('/v1/results?')) {
          return { results: [row()], more: true, unreadable: 1 };
        }
        if (path === '/v1/results') return { results: [], more: false, unreadable: 0 };
        if (path === '/v1/results/ask') {
          return { changed: ['backend:hermes:aaa'], failed: [{ routine: 'backend:hermes:bbb', message: 'Refused' }] };
        }
        throw new Error(path);
      },
    };
    const client = createAutomationClient(transport);
    await expect(client.results({ limit: 20, before: 123, routine: 'backend:hermes:aaa' })).resolves.toMatchObject({
      results: [{ id: 'backend:hermes:aaa:record:1' }],
      more: true,
      unreadable: 1,
    });
    expect(calls[0]).toEqual({
      method: 'GET',
      path: '/v1/results?limit=20&before=123&routine=backend%3Ahermes%3Aaaa',
    });
    await expect(client.results({})).resolves.toMatchObject({ results: [], more: false, unreadable: 0 });
    expect(calls[1]).toEqual({ method: 'GET', path: '/v1/results' });
    await expect(client.askHeadlines(['backend:hermes:aaa'], true)).resolves.toEqual({
      changed: ['backend:hermes:aaa'],
      failed: [{ routine: 'backend:hermes:bbb', message: 'Refused' }],
    });
    expect(calls[2]).toEqual({
      method: 'PUT',
      path: '/v1/results/ask',
      body: { routines: ['backend:hermes:aaa'], on: true },
    });
  });

  it('leaves a 404 status for the provider to recognise as an old Gate', async () => {
    const transport: AutomationTransport = {
      async request() {
        throw new GatewayHttpError('Not Found', 404);
      },
    };
    const client = createAutomationClient(transport);
    await expect(client.results({})).rejects.toMatchObject({ status: 404 });
  });
});

describe('result days follow the phone clock', () => {
  it('names Today, Yesterday, then the date', () => {
    const days = resultDays([
      row({ id: 'a', routine: 'backend:hermes:a', startedAt: local(24, 8), botId: 'a' }),
      row({ id: 'b', routine: 'backend:hermes:b', startedAt: local(26, 9), botId: 'b' }),
      row({ id: 'c', routine: 'backend:hermes:c', startedAt: local(25, 9), botId: 'c' }),
    ], NOW);
    expect(days.map((day) => day.title)).toEqual(['Today', 'Yesterday', 'Thu, Dec 24']);
    expect(days.map((day) => day.key)).toEqual(['2026-12-26', '2026-12-25', '2026-12-24']);
    expect(days[0]?.rows.map((item) => item.id)).toEqual(['b']);
  });

  it('puts the same failure in one day on one row, even with a good run between, and not a different reason', () => {
    const rows = [
      row({ id: 'f-new', routine: 'backend:hermes:fleet', botId: 'fleet', end: 'failed', why: { text: 'Discord isn’t signed in, so it couldn’t start.' }, startedAt: local(26, 10) }),
      row({ id: 'good', routine: 'backend:hermes:store', botId: 'store', startedAt: local(26, 9) }),
      row({ id: 'f-old', routine: 'backend:hermes:fleet', botId: 'fleet', end: 'failed', why: { text: 'Discord isn’t signed in, so it couldn’t start.' }, startedAt: local(26, 8) }),
      row({ id: 'f-other', routine: 'backend:hermes:fleet', botId: 'fleet', end: 'failed', why: { text: 'Its plan ran out of usage.' }, startedAt: local(26, 7) }),
    ];
    const [today] = resultDays(rows, NOW);
    expect(today?.rows.map((item) => [item.id, item.times])).toEqual([['f-new', 2], ['good', 1], ['f-other', 1]]);
    expect(resultWords(today!.rows[0]!, NOW, true).line).toBe('2 times today');

    const otherDay = resultDays([
      row({ id: '1', routine: 'backend:hermes:fleet', botId: 'fleet', end: 'failed', why: { text: 'It failed.' }, startedAt: local(25, 10) }),
      row({ id: '2', routine: 'backend:hermes:fleet', botId: 'fleet', end: 'failed', why: { text: 'It failed.' }, startedAt: local(25, 9) }),
      row({ id: '3', routine: 'backend:hermes:fleet', botId: 'fleet', end: 'failed', why: { text: 'It failed.' }, startedAt: local(25, 8) }),
    ], NOW);
    expect(otherDay[0]?.title).toBe('Yesterday');
    expect(otherDay[0]?.rows[0]?.times).toBe(3);
    expect(resultWords(otherDay[0]!.rows[0]!, NOW, true).line).toBe('3 times');
  });

  it('sums runs and names the routines that did not work', () => {
    const failed = (n: number) => row({ id: `fail-${n}`, routine: 'backend:hermes:fleet', end: 'failed', why: { text: 'Discord isn’t signed in, so it couldn’t start.' }, startedAt: local(26, 11, n) });
    const good = (n: number) => row({ id: `good-${n}`, routine: `backend:hermes:r${n}`, botId: `bot-${n}`, startedAt: local(26, 9, n) });
    const seven = resultDays([
      failed(1), failed(2), failed(3),
      good(1), good(2), good(3), good(4),
    ], NOW);
    expect(seven[0]?.line).toBe('7 results. 1 routine didn’t work.');

    expect(resultDays([good(1)], NOW)[0]?.line).toBe('1 result.');
    expect(resultDays([good(1), good(2), good(3), good(4)], NOW)[0]?.line).toBe('4 results. All worked.');

    const couldNot = resultDays([
      row({ id: 'said', routine: 'backend:hermes:store', botId: 'store', headline: 'The store didn’t open.', says: 'could-not', startedAt: local(26, 10) }),
      row({ id: 'ok', routine: 'backend:hermes:other', botId: 'other', startedAt: local(26, 9) }),
    ], NOW);
    expect(couldNot[0]?.line).toBe('2 results. 1 routine didn’t work.');
  });

  it('places a gem only on each Bot’s newest finished row of the day', () => {
    const rows = [
      row({ id: 'a-failed', routine: 'backend:hermes:a', botId: 'a', end: 'failed', why: { text: 'It failed.' }, startedAt: local(26, 11) }),
      row({ id: 'a-said', routine: 'backend:hermes:a', botId: 'a', says: 'could-not', startedAt: local(26, 11, 30) }),
      row({ id: 'a-new', routine: 'backend:hermes:a', botId: 'a', startedAt: local(26, 10) }),
      row({ id: 'a-old', routine: 'backend:hermes:a', botId: 'a', startedAt: local(26, 9) }),
      row({ id: 'b-new', routine: 'backend:hermes:b', botId: 'b', startedAt: local(26, 10) }),
      row({ id: 'b-said', routine: 'backend:hermes:b', botId: 'b', says: 'could-not', startedAt: local(26, 8) }),
      row({ id: 'c-old-day', routine: 'backend:hermes:c', botId: 'c', startedAt: local(25, 10) }),
      row({ id: 'no-bot', routine: 'gate:r1', backendId: 'gate', botId: undefined, startedAt: local(26, 10) }),
    ];
    const [today] = resultDays(rows, NOW);
    expect(today?.rows.filter((item) => item.gem).map((item) => item.id)).toEqual(['a-new', 'b-new']);
    const yesterday = resultDays(rows, NOW)[1];
    expect(yesterday?.rows.find((item) => item.id === 'c-old-day')?.gem).toBe(true);
  });

  it('does not count a silent run as failed', () => {
    const [day] = resultDays([row({ says: 'nothing' }), row({ id: 'another', routine: 'backend:hermes:other' })], NOW);
    expect(day?.line).toBe('2 results. All worked.');
  });
});

describe('result words', () => {
  it('says a failure in amber with why.text', () => {
    const failed = row({
      end: 'failed',
      headline: undefined,
      why: { text: 'Discord isn’t signed in, so it couldn’t start.' },
      startedAt: local(26, 16, 15),
    });
    expect(resultWords(failed, NOW, true)).toEqual({
      title: 'Discord isn’t signed in, so it couldn’t start.',
      tone: 'amber',
      line: '4:15 PM',
    });
  });

  it('says what a run could not do in plain words with its note', () => {
    const said = row({
      headline: 'The store didn’t open, so nothing was checked.',
      says: 'could-not',
      startedAt: local(26, 14),
    });
    expect(resultWords(said, NOW, true)).toEqual({
      title: 'The store didn’t open, so nothing was checked.',
      tone: 'plain',
      note: 'It says it couldn’t do this.',
      line: '2:00 PM',
    });
  });

  it('keeps nothing to report quiet, and says a finished run without a headline in time words', () => {
    expect(resultWords(row({ headline: undefined, says: 'nothing', startedAt: local(26, 3, 30) }), NOW, true)).toEqual({
      title: 'Nothing to report',
      tone: 'quiet',
      line: '3:30 AM',
    });
    expect(resultWords(row({ headline: undefined, startedAt: local(26, 10), endedAt: local(26, 10, 3) }), NOW, true)).toEqual({
      title: 'Finished, took 3 min',
      tone: 'plain',
      line: '10:00 AM',
    });
  });

  it('uses the phone’s 12- or 24-hour clock', () => {
    const good = row({ startedAt: local(26, 16, 15) });
    expect(resultWords(good, NOW, true).line).toBe('4:15 PM');
    expect(resultWords(good, NOW, false).line).toBe('16:15');
  });
});

describe('splitHeadline', () => {
  for (const { name, answer, want } of headlineCases) {
    it(`matches the shared fixture: ${name}`, () => {
      const split = splitHeadline(answer);
      if (want.text) {
        expect(split.title).toBe(want.text);
        expect(Boolean(split.couldNot)).toBe(Boolean(want.couldNot));
        expect(split.couldNot).toBe(want.couldNot ? true : undefined);
        expect(split.body).not.toContain(want.text);
      } else {
        expect(split.title).toBeUndefined();
        expect(split.couldNot).toBeUndefined();
      }
    });
  }

  it('removes only the asked headline line and keeps the rest of the report', () => {
    expect(splitHeadline('Headline: Two orders shipped.\n\nThe rest of the report.')).toEqual({
      title: 'Two orders shipped.',
      body: 'The rest of the report.',
    });
    expect(splitHeadline('# Title\nHeadline: Two orders shipped.\nBody here.')).toEqual({
      title: 'Two orders shipped.',
      body: '# Title\nBody here.',
    });
    expect(splitHeadline('# Title\nHeadline: Two orders shipped.')).toEqual({
      title: 'Two orders shipped.',
      body: '# Title',
    });
    expect(splitHeadline('Could not do it: the store is closed.\nMore detail.')).toEqual({
      title: 'the store is closed.',
      couldNot: true,
      body: 'More detail.',
    });
    expect(splitHeadline('Headline: Two orders shipped. More detail follows.')).toEqual({
      title: 'Two orders shipped.', body: 'More detail follows.',
    });
    expect(splitHeadline('Summary: Two orders shipped. More detail follows.')).toEqual({
      title: 'Two orders shipped.', body: 'More detail follows.',
    });
  });

  it('keeps the rest of a report line and later list items', () => {
    expect(splitHeadline('12 pages checked. The old page failed to load.')).toEqual({
      title: '12 pages checked.',
      body: 'The old page failed to load.',
    });
    expect(splitHeadline('Now let me check the log.\nAll 12 pages load.')).toEqual({
      title: 'All 12 pages load.',
      body: 'Now let me check the log.',
    });
    const list = splitHeadline('# Title\n**Branch:** main\n- A shipment arrived.\n- Two parcels were scanned.\n- A crate was packed.\n- Later work stayed.');
    expect(list.title).toBe('A shipment arrived, Two parcels were scanned, A crate was packed');
    expect(list.body).toContain('# Title');
    expect(list.body).toContain('**Branch:** main');
    expect(list.body).toContain('- Later work stayed.');
    expect(list.body).not.toContain('A shipment arrived.');
    expect(list.body).not.toContain('Two parcels were scanned.');
    expect(list.body).not.toContain('A crate was packed.');
  });

  it('keeps headers and tables around a verdict, and removes a declared failure mark', () => {
    const verdict = splitHeadline('# Title\n**Branch:** main\n| Shop | Status |\n| --- | --- |\n| A | Yes |\n## Bottom line\nThree shops replied.');
    expect(verdict.title).toBe('Three shops replied.');
    expect(verdict.body).toContain('# Title');
    expect(verdict.body).toContain('| A | Yes |');
    expect(verdict.body).not.toContain('Three shops replied.');
    expect(splitHeadline('[CRON_FAILURE]\nThe feed is down.\nOther checks passed.')).toEqual({
      title: 'The feed is down.',
      couldNot: true,
      body: 'Other checks passed.',
    });
  });

  it('retains the rest of a long truncated source line', () => {
    const long = splitHeadline('The shipments arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived arrived today.');
    expect(long.title?.endsWith('…')).toBe(true);
    expect(long.body).toMatch(/^arrived.*today\.$/);
  });
});

describe('headline and ask flags from the Gate', () => {
  const base = {
    id: 'r1',
    name: 'Sort the invoices',
    steps: [{ id: 's1', prompt: 'File what arrived' }],
    when: { kind: 'tap' as const },
    notify: true,
    paused: false,
    nextRunAt: null,
  };

  it('defaults a Gate routine’s headline flag to true and keeps an explicit false', () => {
    const parsed = parseGateRoutines({
      routines: [
        base,
        { ...base, id: 'r2', headline: false },
        { ...base, id: 'r3', headline: true },
      ],
    }) as GateRoutine[];
    expect(parsed.map((routine) => [routine.id, routine.headline])).toEqual([['r1', true], ['r2', false], ['r3', true]]);
  });

  it('keeps asks from /v1/routines when the Gate declares it', () => {
    const feed = parseRoutineFeed({
      generatedAt: '2026-12-26T12:00:00.000Z',
      backends: [],
      routines: [
        { id: 'j1', backendId: 'hermes', name: 'Check inventory', paused: false, asks: true },
        { id: 'j2', backendId: 'hermes', name: 'Check weather', paused: false, asks: false },
        { id: 'j3', backendId: 'hermes', name: 'Check build', paused: false },
      ],
    });
    expect(feed.routines[0]?.asks).toBe(true);
    expect(feed.routines[1]?.asks).toBe(false);
    expect(feed.routines[2] && 'asks' in feed.routines[2] ? feed.routines[2].asks : undefined).toBeUndefined();

    const raw = {
      generatedAt: '2026-12-26T12:00:00.000Z',
      backends: [],
      routines: [{ id: 'j1', backendId: 'hermes', name: 'Check inventory', paused: false, asks: true }],
    };
    const fromFeed = backendRoutinesFromFeed(raw);
    expect(fromFeed[0]?.asks).toBe(true);
    const [item] = mergeRoutines({ gate: [], backend: fromFeed, declarations: [], gateSteps: true });
    expect(item?.asks).toBe(true);
  });
});
