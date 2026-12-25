import {
  AutomationParseError,
  parseAutomationRun,
  parseGateRoutines,
  parseImportRows,
  parseRunList,
} from '@/lib/routines/automation-types';

const routine = {
  id: 'routine-1',
  name: 'Sort the invoices',
  steps: [{ id: 'step-1', prompt: 'File what arrived', botId: 'ada' }, { prompt: ' ' }, 'nope'],
  when: { kind: 'cron', cron: '0 * * * *' },
  notify: true,
  paused: false,
  createdAt: '2026-06-15T12:00:00.000Z',
  updatedAt: '2026-06-15T12:00:00.000Z',
  nextRunAt: '2026-06-15T13:00:00.000Z',
  clientId: 'phone-1',
};

describe('gate routine parsing', () => {
  it('keeps a real routine and drops a step that has no words', () => {
    const [parsed] = parseGateRoutines({
      routines: [routine, { id: 'broken', name: 'No steps', steps: [], when: { kind: 'tap' } }, null],
    });
    expect(parsed?.id).toBe('routine-1');
    expect(parsed?.steps).toEqual([{ id: 'step-1', prompt: 'File what arrived', botId: 'ada' }]);
    expect(parsed?.when).toEqual({ kind: 'cron', cron: '0 * * * *' });
    expect(parsed?.clientId).toBe('phone-1');
    expect(parseGateRoutines({ routines: [routine, { name: 'missing' }] })).toHaveLength(1);
  });

  it('refuses a body that is not a list, and does not invent a schedule', () => {
    expect(() => parseGateRoutines(null)).toThrow(AutomationParseError);
    expect(() => parseGateRoutines({ routines: 'no' })).toThrow('The routine list on this PC could not be read.');
    expect(parseGateRoutines({
      routines: [{ ...routine, when: { kind: 'cron' } }],
    })).toEqual([]);
  });
});

describe('result parsing', () => {
  it('counts unreadable results and keeps a damaged row out of the list', () => {
    const parsed = parseRunList({
      unreadable: 2,
      runs: [
        {
          id: 'run-1',
          routineId: 'routine-1',
          name: 'Sort the invoices',
          status: 'done',
          at: 0,
          steps: [{ id: 'step-1', status: 'done', text: 'Filed.' }],
          answer: 'Filed.',
        },
        { id: 'run-2', status: 'elsewhere' },
      ],
    });
    expect(parsed.unreadable).toBe(2);
    expect(parsed.runs).toHaveLength(1);
    expect(parsed.runs[0]?.answer).toBe('Filed.');
    expect(parseRunList({ runs: [] }).unreadable).toBe(0);
  });

  it('reads one result, including a run that is not tied to a saved routine', () => {
    const run = parseAutomationRun({
      id: 'run-9',
      routineId: null,
      name: 'Draft',
      status: 'running',
      at: 0,
      steps: [{ id: 'step-1', status: 'running', prompt: 'Say hello', text: 'Hel' }],
    });
    expect(run?.routineId).toBeNull();
    expect(run?.steps[0]?.text).toBe('Hel');
    expect(parseAutomationRun({ id: 'run-9', name: 'Draft', status: 'nope' })).toBeNull();
  });

  it('keeps only import rows the Gate confirmed', () => {
    expect(parseImportRows({
      results: [
        { clientId: 'phone-1', status: 'created', id: 'routine-1' },
        { clientId: 'phone-2', status: 'kept' },
        { clientId: 'phone-3', status: 'maybe' },
      ],
    })).toEqual([
      { clientId: 'phone-1', status: 'created', id: 'routine-1' },
      { clientId: 'phone-2', status: 'kept' },
    ]);
  });
});
