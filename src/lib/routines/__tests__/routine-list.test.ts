import healthCases from '../../../../gate/__tests__/fixtures/routine-health-cases.json';
import { GatewayHttpError } from '@/lib/gateway/errors';
import type { GateRoutine } from '@/lib/routines/automation-types';
import {
  ADD_STEP_KEPT_BOTH,
  ADD_STEP_PAUSE_FAILED,
  backendRoutinesFromFeed,
  backendScope,
  canForBackend,
  boardForGateway,
  disconnectedBoard,
  duplicateDraft,
  duplicateName,
  EMPTY_HELD,
  mergeRoutines,
  moveToGate,
  nextReadMs,
  openGateWork,
  readRoutineBoard,
  routineTrouble,
  settleBoard,
  type HeldBoard,
  type RoutineItem,
} from '@/lib/routines/routine-list';

const gateRoutine: GateRoutine = {
  id: 'routine-1',
  name: 'Sort the invoices',
  steps: [{ id: 'step-1', prompt: 'File what arrived', botId: 'ada' }],
  when: { kind: 'cron', cron: '30 12 * * *' },
  notify: true,
  paused: false,
  nextRunAt: '2026-06-15T12:30:00.000Z',
  clientId: 'phone-1',
};

const backendRow = {
  id: 'job-1',
  backendId: 'hermes',
  botId: 'ada',
  name: 'Morning note',
  schedule: '0 8 * * *',
  paused: false,
  prompt: 'Write the note',
};

function board(overrides: Partial<HeldBoard> = {}): HeldBoard {
  return {
    ...EMPTY_HELD,
    gatewayId: 'pc-a',
    state: 'ready',
    routines: [{ key: 'gate:routine-1', source: 'gate', id: 'routine-1', name: 'Sort the invoices', paused: false, can: canForBackend([], false), when: { kind: 'tap' } }],
    ...overrides,
  };
}

describe('what a routine is allowed to do', () => {
  it('uses only the capabilities the backend declared', () => {
    expect(canForBackend([], false)).toEqual({ run: false, pause: false, edit: false, addSteps: false, remove: false });
    expect(canForBackend(['cron'], true)).toEqual({
      run: true,
      pause: true,
      edit: false,
      addSteps: true,
      remove: true,
    });
    expect(canForBackend(['cron', 'cron-edit'], false).edit).toBe(true);
    expect(canForBackend(['cron'], false).addSteps).toBe(false);
    expect(canForBackend(['cron'], true, { run: true, pause: false, edit: true, addSteps: false, remove: false })).toEqual({
      run: true,
      pause: false,
      edit: true,
      addSteps: false,
      remove: false,
    });
  });

  it('puts Gate routines first and keeps a declared prompt', () => {
    const items = mergeRoutines({
      gate: [gateRoutine],
      backend: [backendRow],
      declarations: [{ id: 'hermes', capabilities: ['cron'] }],
      gateSteps: true,
    });
    expect(items.map((item) => item.key)).toEqual(['gate:routine-1', 'backend:hermes:job-1']);
    expect(items[0]?.can).toEqual({ run: true, pause: true, edit: true, addSteps: true, remove: true });
    expect(items[1]?.prompt).toBe('Write the note');
    expect(items[1]?.can.addSteps).toBe(true);
    expect(items[1]?.when).toEqual({ kind: 'cron', cron: '0 8 * * *' });
  });
});

describe('a routine the Gate takes over from the Bot', () => {
  const item: RoutineItem = {
    key: 'backend:hermes:job-1',
    source: 'backend',
    id: 'job-1',
    name: 'Morning note',
    paused: false,
    can: { run: true, pause: true, edit: false, addSteps: true, remove: true },
    when: { kind: 'cron', cron: '0 8 * * *' },
    backendId: 'hermes',
    botId: 'ada',
  };
  const draft = {
    name: 'Morning note',
    steps: [{ id: 'a', prompt: 'Write the note', botId: 'ada' }, { id: 'b', prompt: 'Then file it', botId: 'ada' }],
    when: item.when,
    notify: true,
  };
  const created = { ...gateRoutine, id: 'routine-2' };

  async function move(over: { paused?: boolean; removeFails?: boolean; pauseFails?: boolean }) {
    const order: string[] = [];
    const result = await moveToGate({
      item: { ...item, paused: over.paused === true },
      draft,
      create: async (given) => {
        expect(given).toEqual(draft);
        order.push('create');
        return created;
      },
      removeBackend: async () => {
        order.push('remove');
        if (over.removeFails) throw new Error('no');
      },
      pauseGate: async (id) => {
        order.push(`pause ${id}`);
        if (over.pauseFails) throw new Error('no');
      },
    });
    return { order, warning: result.warning };
  }

  it('saves the Gate copy before it removes the one on the Bot', async () => {
    expect(await move({})).toEqual({ order: ['create', 'remove'], warning: undefined });
  });

  it('pauses the new routine when the old one is still there', async () => {
    expect(await move({ removeFails: true })).toEqual({
      order: ['create', 'remove', 'pause routine-2'],
      warning: ADD_STEP_KEPT_BOTH,
    });
    expect((await move({ removeFails: true, pauseFails: true })).warning).toBe(ADD_STEP_PAUSE_FAILED);
  });

  it('keeps a paused routine paused', async () => {
    expect(await move({ paused: true })).toEqual({ order: ['create', 'pause routine-2', 'remove'], warning: undefined });
    expect(await move({ paused: true, pauseFails: true })).toEqual({
      order: ['create', 'pause routine-2'],
      warning: ADD_STEP_PAUSE_FAILED,
    });
  });

  it('is not copied by Duplicate', () => {
    expect(() => duplicateDraft(item)).toThrow('copy it by adding a step');
  });
});

describe('whose home a backend routine is kept in', () => {
  const rows = (list: object[]) => mergeRoutines({
    gate: [],
    backend: backendRoutinesFromFeed({ generatedAt: '2026-06-15T12:00:00.000Z', backends: [], routines: list }),
    declarations: [{ id: 'hermes', capabilities: ['cron'] }],
    gateSteps: true,
  });

  it('is the home that answered, never the Bot it is shown under', () => {
    const [root, scout, unsaid] = rows([
      { ...backendRow, botId: 'scout', scopeBotId: null },
      { ...backendRow, botId: 'scout', scopeBotId: 'scout', prompt: 'Scout’s own' },
      { ...backendRow, id: 'job-2' },
    ]);
    expect(backendScope(root)).toEqual({ backendId: 'hermes', botId: null });
    expect(backendScope(scout)).toEqual({ backendId: 'hermes', botId: 'scout' });
    expect(backendScope(unsaid)).toEqual({ backendId: 'hermes', botId: null });
    // Two homes can each have a job-1.
    expect(root.key).not.toBe(scout.key);
    expect(scout.prompt).toBe('Scout’s own');
    expect(root.prompt).toBe('Write the note');
  });
});

describe('names, the clock, and a read for another PC', () => {
  it('keeps a copy inside 80 characters', () => {
    expect(duplicateName('Sort the invoices')).toBe('Sort the invoices copy');
    expect(duplicateName('x'.repeat(80))).toHaveLength(80);
    expect(duplicateName('x'.repeat(80)).endsWith(' copy')).toBe(true);
  });

  it('reads quickly only while a running page is in front', () => {
    expect(nextReadMs({ foreground: true, runningPage: true, somethingRunning: false })).toBe(2000);
    expect(nextReadMs({ foreground: true, runningPage: false, somethingRunning: true })).toBe(15000);
    expect(nextReadMs({ foreground: true, runningPage: false, somethingRunning: false })).toBeNull();
    expect(nextReadMs({ foreground: false, runningPage: true, somethingRunning: true })).toBeNull();
    // A backend that is down is asked again until it answers.
    expect(nextReadMs({ foreground: true, runningPage: false, somethingRunning: false, somethingDown: true })).toBe(15000);
    expect(nextReadMs({ foreground: false, runningPage: false, somethingRunning: false, somethingDown: true })).toBeNull();
    expect(openGateWork([{ ...gateRun('paused') }, { ...gateRun('running') }])).toBe(true);
    expect(openGateWork([gateRun('paused')])).toBe(false);
  });

  it('drops an answer that belongs to another PC and keeps the last list when the read fails', () => {
    const previous = board();
    const started = { gatewayId: 'pc-a', token: 1 };
    const foreign = settleBoard(
      previous,
      started,
      { gatewayId: 'pc-b', token: 2 },
      { ok: true, board: { state: 'ready', routines: [], running: [], results: [], unreadable: 0 } },
      'Can’t reach Other',
    );
    expect(foreign).toBe(previous);
    const offline = settleBoard(
      previous,
      started,
      started,
      { ok: false, error: new TypeError('failed to fetch') },
      'Can’t reach Ethanspc',
    );
    expect(offline.state).toBe('offline');
    expect(offline.error).toBe('Can’t reach Ethanspc');
    expect(offline.routines).toEqual(previous.routines);
    const refused = settleBoard(
      previous,
      started,
      started,
      { ok: false, error: new GatewayHttpError('Stop it first.', 409) },
      'Can’t reach Ethanspc',
    );
    expect(refused.state).toBe('error');
    expect(refused.error).toBe('Stop it first.');
    expect(disconnectedBoard(previous, 'pc-b', 'Can’t reach Other').routines).toEqual([]);
    expect(disconnectedBoard(previous, 'pc-a', 'Can’t reach Ethanspc').routines).toEqual(previous.routines);
  });

  it('does not show one PC’s list while the phone is on another', () => {
    const previous = board();
    const switched = boardForGateway(previous, 'pc-b', 'Can’t reach Other', true);
    expect(switched.gatewayId).toBe('pc-b');
    expect(switched.state).toBe('loading');
    expect(switched.routines).toEqual([]);
    expect(switched.running).toEqual([]);
    const away = boardForGateway(previous, 'pc-b', 'Can’t reach Other', false);
    expect(away.state).toBe('offline');
    expect(away.routines).toEqual([]);
    expect(away.error).toBe('Can’t reach Other');
    expect(boardForGateway(previous, 'pc-a', 'Can’t reach Ethanspc', true)).toBe(previous);
  });
});

describe('a backend that does not answer', () => {
  const coverage = (status: string, error?: string) => ({ id: 'hermes', label: 'Hermes', status, ...(error ? { error } : {}) });
  const read = (backends: object[], routines: object[] = []) => readRoutineBoard({
    automations: true,
    transport: {
      async request(_method, path) {
        return path === '/v1/automations' ? { routines: [gateRoutine] } : { runs: [], unreadable: 0 };
      },
    },
    readBackendFeed: async () => ({ generatedAt: '2026-06-15T12:00:00.000Z', backends, routines }),
    declarations: [{ id: 'hermes', capabilities: ['cron'] }],
  });
  const at = { gatewayId: 'pc-a', token: 1 };
  const settle = (previous: HeldBoard, next: Awaited<ReturnType<typeof read>>) =>
    settleBoard(previous, at, at, { ok: true, board: next }, 'Can’t reach Ethanspc');

  it('keeps its routines and says it is down, until it answers again', async () => {
    const up = settle(EMPTY_HELD, await read([coverage('complete')], [backendRow]));
    expect(up.down).toBeUndefined();
    const down = settle({ ...up, gatewayId: 'pc-a' }, await read([coverage('failed', 'Default Bot could not be read')]));
    expect(down.down).toEqual([{ id: 'hermes', label: 'Hermes' }]);
    expect(down.routines.map((item) => item.key)).toEqual(['gate:routine-1', 'backend:hermes:job-1']);
    const back = settle(down, await read([coverage('complete')]));
    expect(back.down).toBeUndefined();
    expect(back.routines.map((item) => item.key)).toEqual(['gate:routine-1']);
  });

  it('does not bring over another PC’s routines, and a backend without routines is not down', async () => {
    const other = { ...board(), gatewayId: 'pc-b', routines: mergeRoutines({ gate: [], backend: [backendRow], declarations: [], gateSteps: true }) };
    const down = settle(other, await read([coverage('failed')]));
    expect(down.down).toHaveLength(1);
    expect(down.routines.map((item) => item.key)).toEqual(['gate:routine-1']);
    expect((await read([coverage('unavailable'), coverage('partial', 'Bot relay could not be read')])).down).toBeUndefined();
  });

  it('is still known to be down once the phone loses the PC', async () => {
    const down = settle(EMPTY_HELD, await read([coverage('failed')]));
    expect(disconnectedBoard(down, 'pc-a', 'Can’t reach Ethanspc').down).toBeUndefined();
  });
});

describe('how the last run went', () => {
  const row = (extra: object) => mergeRoutines({
    gate: [],
    backend: backendRoutinesFromFeed({ generatedAt: '2026-06-15T12:00:00.000Z', backends: [], routines: [{ ...backendRow, ...extra }] }),
    declarations: [],
    gateSteps: true,
  })[0];

  it('every shared case gives the same verdict', () => {
    for (const item of healthCases) {
      const result = routineTrouble(row({ lastStatus: item.lastStatus, paused: item.paused }), Date.parse('2026-06-15T12:00:00Z'));
      expect({ name: item.name, failed: result !== null }).toEqual({ name: item.name, failed: item.failed });
    }
  });

  it('travels with a routine the Bot keeps', () => {
    expect(row({ lastRunAt: '2026-06-15T08:00:00.000Z', lastStatus: 'error' })).toMatchObject({ lastRunAt: '2026-06-15T08:00:00.000Z', lastStatus: 'error' });
    expect(row({}).lastRunAt).toBeUndefined();
  });

  it('is said when it went wrong, and not when it went well', () => {
    const now = Date.parse('2026-06-15T12:00:00.000Z');
    const said = (extra: object) => routineTrouble(row({ nextRunAt: '2026-06-16T08:00:00.000Z', ...extra }), now);
    expect(said({ lastStatus: 'ok' })).toBeNull();
    expect(said({})).toBeNull();
    expect(said({ lastStatus: 'error' })).toEqual({ line: 'Failed last time', stalled: false });
    expect(said({ lastStatus: 'blocked_config' })).toEqual({ line: 'Couldn’t start last time', stalled: false });
    expect(said({ lastStatus: 'error', paused: true })).toBeNull();
  });

  it('is not running when its next time went by more than a day ago', () => {
    const now = new Date(2026, 5, 15, 12).getTime();
    const due = (at: Date, extra: object = {}) =>
      routineTrouble(row({ nextRunAt: at.toISOString(), lastRunAt: new Date(2026, 5, 3, 8).toISOString(), ...extra }), now);
    expect(due(new Date(2026, 5, 3, 14), { lastStatus: 'error' })).toEqual({ line: 'Hasn’t run since Jun 3', stalled: true });
    expect(due(new Date(2026, 5, 15, 8))).toBeNull();
    expect(due(new Date(2026, 5, 3, 14), { paused: true })).toBeNull();
  });
});

describe('reading the board', () => {
  it('does not ask an old Gate for steps', async () => {
    const calls: string[] = [];
    const boardRead = await readRoutineBoard({
      automations: false,
      transport: {
        async request(method, path) {
          calls.push(`${method} ${path}`);
          throw new Error('automations');
        },
      },
      readBackendFeed: async () => ({
        generatedAt: '2026-06-15T12:00:00.000Z',
        routines: [{ ...backendRow, can: { run: true } }],
      }),
      declarations: [{ id: 'hermes', capabilities: [] }],
    });
    expect(calls).toEqual([]);
    expect(boardRead.state).toBe('old-gate');
    expect(boardRead.routines).toHaveLength(1);
    expect(boardRead.routines[0]?.can.run).toBe(true);
    expect(boardRead.routines[0]?.can.pause).toBe(false);
  });

  it('counts unreadable results and treats a missing schedule list as none', async () => {
    const boardRead = await readRoutineBoard({
      automations: true,
      transport: {
        async request(_method, path) {
          if (path === '/v1/automations') return { routines: [gateRoutine] };
          if (path === '/v1/automation-runs') {
            return {
              unreadable: 3,
              runs: [
                { id: 'run-1', routineId: 'routine-1', name: 'Sort the invoices', status: 'running', at: 0, steps: [] },
                { id: 'run-2', routineId: 'routine-1', name: 'Sort the invoices', status: 'done', at: 0, steps: [] },
              ],
            };
          }
          if (path === '/v1/routines') throw new GatewayHttpError('missing', 404);
          throw new Error(path);
        },
      },
      readBackendFeed: async () => {
        throw new GatewayHttpError('missing', 404);
      },
      declarations: [],
    });
    expect(boardRead.state).toBe('ready');
    expect(boardRead.unreadable).toBe(3);
    expect(boardRead.running.map((run) => run.id)).toEqual(['run-1']);
    expect(boardRead.results.map((run) => run.id)).toEqual(['run-2']);
    expect(boardRead.routines.map((item) => item.source)).toEqual(['gate']);
  });
});

function gateRun(status: 'running' | 'paused') {
  return {
    id: 'run-1',
    routineId: 'routine-1',
    name: 'Sort the invoices',
    status,
    at: 0,
    steps: [],
  };
}

test('a missed time from the Gate shows on the card and the page', () => {
  const due = new Date(2026, 11, 26, 12, 15).getTime();
  const item = { ...board().routines[0], source: 'backend' as const, nextRunAt: new Date(due + 86400000).toISOString() };
  expect(routineTrouble(item, due + 1800000, due)).toEqual({ line: 'Was due at 12:15 PM and hasn\u2019t run', stalled: false });
  expect(routineTrouble(item, due + 86400000, due)?.line).toBe('Was due yesterday at 12:15 PM and hasn\u2019t run');
  expect(routineTrouble(item, due + 3 * 86400000, due)?.line).toMatch(/^Was due [A-Z][a-z]{2} \d+ at 12:15 PM and hasn\u2019t run$/);
});
