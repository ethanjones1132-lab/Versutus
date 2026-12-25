import type { GateRoutine } from '@/lib/routines/automation-types';
import type { RoutineItem } from '@/lib/routines/routine-list';
import { newestFirst } from '@/lib/routines/result-copy';
import { itemAsks, OLD_GATE, savePlan, saveRoutine, type SaveDeps } from '@/lib/routines/save-plan';

const CAN = { run: true, pause: true, edit: true, addSteps: true, remove: true };
const cron = { kind: 'cron' as const, cron: '0 8 * * *' };
const step = (over = {}) => ({ id: 'a', prompt: 'Write the note', botId: 'ada', backendId: 'hermes', ...over });
const draft = (over = {}) => ({ name: 'Morning note', steps: [step()], when: cron, notify: true, ...over });
const job: RoutineItem = {
  key: 'backend:hermes:job-1', source: 'backend', id: 'job-1', name: 'Morning note', paused: false,
  can: CAN, when: cron, backendId: 'hermes', botId: 'ada', scopeBotId: 'ada',
};
const gate: RoutineItem = { ...job, key: 'gate:r1', source: 'gate', id: 'r1', steps: [step()] };

describe('where a routine is saved', () => {
  test('a new one is the Gate’s', () => {
    expect(savePlan({ state: 'ready', draft: draft() })).toEqual({ kind: 'create' });
    expect(savePlan({ state: 'ready', draft: draft(), item: gate })).toEqual({ kind: 'update' });
  });

  test('an older Gate still takes one step on a schedule', () => {
    expect(savePlan({ state: 'old-gate', draft: draft() })).toEqual({
      kind: 'create-job',
      input: { name: 'Morning note', prompt: 'Write the note', schedule: '0 8 * * *' },
      scope: { backendId: 'hermes', botId: 'ada' },
    });
    expect(savePlan({ state: 'old-gate', draft: draft({ steps: [step({ botId: 'default' })] }) }))
      .toMatchObject({ scope: { botId: null } });
    expect(() => savePlan({ state: 'old-gate', draft: draft({ steps: [step(), step({ id: 'b' })] }) })).toThrow(OLD_GATE);
    expect(() => savePlan({ state: 'old-gate', draft: draft({ when: { kind: 'tap' } }) })).toThrow('Pick a time for it.');
  });

  test('the Bot keeps its own while it is one step, on a schedule, by that Bot', () => {
    expect(savePlan({ state: 'ready', draft: draft(), item: job })).toMatchObject({
      kind: 'update-job',
      input: { name: 'Morning note', schedule: '0 8 * * *' },
    });
    expect(savePlan({ state: 'ready', draft: draft(), item: job, taggedBotId: 'ada' }))
      .toMatchObject({ input: { name: '[bot:ada] Morning note' } });
    const unnamed = { ...job, botId: undefined, scopeBotId: null };
    expect(savePlan({ state: 'ready', draft: draft({ steps: [step({ botId: 'default' })] }), item: unnamed }).kind).toBe('update-job');
  });

  test.each([
    ['a second step', { steps: [step(), step({ id: 'b' })] }],
    ['another Bot', { steps: [step({ botId: 'scout' })] }],
    ['no schedule', { when: { kind: 'tap' } }],
  ])('the Gate takes it over for %s', (_name, over) => {
    expect(savePlan({ state: 'ready', draft: draft(over), item: job })).toEqual({ kind: 'move' });
    expect(() => savePlan({ state: 'old-gate', draft: draft(over), item: job })).toThrow(OLD_GATE);
    expect(() => savePlan({ state: 'ready', draft: draft(over), item: { ...job, can: { ...CAN, addSteps: false } } }))
      .toThrow('can’t be changed that way');
  });

  test('one that asks for something cannot run on its own', () => {
    const steps = [step({ prompt: 'Look up {{input}}' })];
    expect(() => savePlan({ state: 'ready', draft: draft({ steps }) })).toThrow('only run when you tap');
    expect(savePlan({ state: 'ready', draft: draft({ steps, when: { kind: 'tap' } }) })).toEqual({ kind: 'create' });
    expect(itemAsks({ ...gate, steps })).toBe(true);
    expect(itemAsks(gate)).toBe(false);
  });
});

describe('saving', () => {
  const made = { id: 'r2', name: 'Morning note', steps: [step()], when: cron, notify: true, paused: false, nextRunAt: null } as GateRoutine;
  function deps() {
    const calls: string[] = [];
    const note = (name: string) => async () => { calls.push(name); };
    const all: SaveDeps = {
      create: async () => { calls.push('create'); return made; },
      update: async () => { calls.push('update'); return made; },
      pauseGate: note('pause'), createJob: note('createJob'), updateJob: note('updateJob'), removeJob: note('removeJob'),
    };
    return { calls, all };
  }
  test.each([
    ['ready', undefined, {}, ['create'], 'gate:r2'],
    ['ready', gate, {}, ['update'], 'gate:r1'],
    ['old-gate', undefined, {}, ['createJob'], null],
    ['ready', job, {}, ['updateJob'], 'backend:hermes:job-1'],
    ['ready', job, { when: { kind: 'tap' } }, ['create', 'removeJob'], 'gate:r2'],
  ] as const)('%s %#', async (state, item, over, calls, key) => {
    const d = deps();
    expect(await saveRoutine({ state, item, draft: draft(over) }, d.all)).toEqual({ key });
    expect(d.calls).toEqual(calls);
  });
});

test('results are ordered by when they started, not by the step they reached', () => {
  const runs = [
    { id: 'old', at: 3, startedAt: '2026-12-20T08:00:00Z' },
    { id: 'new', at: 0, startedAt: '2026-12-24T08:00:00Z' },
  ];
  expect(newestFirst(runs).map((run) => run.id)).toEqual(['new', 'old']);
});
