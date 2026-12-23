import { executeGatewaySlashCommand } from '@/lib/gateway/slash-commands';
import { keyValueStorage } from '@/lib/storage/key-value';
import {
  applyWorkflowInput,
  createWorkflow,
  deleteWorkflow,
  findWorkflow,
  loadWorkflows,
  readWorkflowsForWrite,
  recordWorkflowRun,
  renameWorkflow,
  saveWorkflows,
  workflowSummaryCopy,
  workflowsFromUnknown,
  type Workflow,
} from '@/lib/gateway/workflows';

jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

const mockGet = keyValueStorage.getItem as jest.Mock;
const mockSet = keyValueStorage.setItem as jest.Mock;

let counter = 0;
const makeId = () => `id-${(counter += 1)}`;

describe('a workflow is a named ordered list of steps', () => {
  test('createWorkflow trims, drops empty steps, and mints unique ids', () => {
    const workflows = createWorkflow(
      [],
      { name: '  Digest  ', steps: [' read mail ', '', 'summarize'] },
      makeId,
    );
    expect(workflows).toHaveLength(1);
    expect(workflows[0].name).toBe('Digest');
    expect(workflows[0].steps.map((step) => step.prompt)).toEqual(['read mail', 'summarize']);
    expect(new Set(workflows[0].steps.map((step) => step.id)).size).toBe(2);
  });

  test('an empty name or no steps is a no-op', () => {
    expect(createWorkflow([], { name: '  ', steps: ['x'] }, makeId)).toEqual([]);
    expect(createWorkflow([], { name: 'A', steps: ['', '  '] }, makeId)).toEqual([]);
  });

  test('a name another workflow holds, trimmed and case-insensitively, is a no-op', () => {
    const workflows = createWorkflow([], { name: 'Digest', steps: ['x'] }, makeId);
    // The same list back, not a copy: nothing was added and nothing should be saved.
    expect(createWorkflow(workflows, { name: '  digest ', steps: ['y'] }, makeId)).toBe(workflows);
    expect(workflows).toHaveLength(1);
  });

  test('findWorkflow matches a trimmed, case-insensitive name', () => {
    const workflows = createWorkflow([], { name: 'Digest', steps: ['x'] }, makeId);
    expect(findWorkflow(workflows, '  digest ')?.name).toBe('Digest');
    expect(findWorkflow(workflows, 'nope')).toBeUndefined();
  });

  test('applyWorkflowInput substitutes the placeholder only when there is input', () => {
    expect(applyWorkflowInput('Summarize {{input}} now', 'the mail')).toBe('Summarize the mail now');
    expect(applyWorkflowInput('Summarize {{input}} now', '   ')).toBe('Summarize {{input}} now');
    expect(applyWorkflowInput('No placeholder', 'x')).toBe('No placeholder');
  });

  test('rename and delete fold by id, and a junk store reads as none', () => {
    let workflows = createWorkflow([], { name: 'A', steps: ['x'] }, makeId);
    const id = workflows[0].id;
    workflows = renameWorkflow(workflows, id, ' B ');
    expect(workflows[0].name).toBe('B');
    expect(deleteWorkflow(workflows, id)).toEqual([]);

    expect(
      workflowsFromUnknown([
        { id: '1', name: 'empty', steps: [] },
        { id: '2', name: 'ok', steps: [{ id: 's', prompt: 'p' }] },
        'junk',
      ]),
    ).toHaveLength(1);
    expect(workflowsFromUnknown('nope')).toEqual([]);
    expect(workflowsFromUnknown(null)).toEqual([]);
  });

  test('load and save round-trip per gateway, best-effort', async () => {
    mockGet.mockResolvedValue(
      JSON.stringify([{ id: '1', name: 'A', steps: [{ id: 's', prompt: 'p' }] }]),
    );
    expect(await loadWorkflows('gw-1')).toHaveLength(1);

    await saveWorkflows('gw-1', []);
    expect(mockSet).toHaveBeenCalledWith('versutus:workflows:gw-1', '[]');

    mockGet.mockRejectedValue(new Error('offline'));
    expect(await loadWorkflows('gw-1')).toEqual([]);
  });

  test('the write read tells a missing store from one it cannot read', async () => {
    mockGet.mockResolvedValueOnce(null);
    expect(await readWorkflowsForWrite('gw-1')).toEqual({ ok: true, workflows: [] });

    mockGet.mockResolvedValueOnce(
      JSON.stringify([{ id: '1', name: 'A', steps: [{ id: 's', prompt: 'p' }] }]),
    );
    expect(await readWorkflowsForWrite('gw-1')).toEqual({
      ok: true,
      workflows: [{ id: '1', name: 'A', steps: [{ id: 's', prompt: 'p' }] }],
    });

    mockGet.mockRejectedValueOnce(new Error('offline'));
    expect(await readWorkflowsForWrite('gw-1')).toEqual({ ok: false, error: 'offline' });

    // A store that is not the list the app wrote must not be overwritten by one.
    mockGet.mockResolvedValueOnce('{not json');
    expect((await readWorkflowsForWrite('gw-1')).ok).toBe(false);
    mockGet.mockResolvedValueOnce(JSON.stringify({ version: 2, workflows: [] }));
    expect((await readWorkflowsForWrite('gw-1')).ok).toBe(false);
  });

  test('a save the store refuses rejects, so the caller can say so', async () => {
    mockSet.mockRejectedValueOnce(new Error('quota exceeded'));
    await expect(saveWorkflows('gw-1', [])).rejects.toThrow('quota exceeded');
  });

  test('the summary names the workflow and counts its steps', () => {
    expect(workflowSummaryCopy({ id: '1', name: 'A', steps: [{ id: 's', prompt: 'p' }] })).toBe(
      'A: 1 step',
    );
    expect(
      workflowSummaryCopy({
        id: '1',
        name: 'A',
        steps: [
          { id: 's1', prompt: 'p' },
          { id: 's2', prompt: 'q' },
        ],
      }),
    ).toBe('A: 2 steps');
  });
});

const ranAt = 1758000000000;
const tallyWorkflow = (): Workflow[] => [
  { id: 'w1', name: 'Digest', steps: [{ id: 's1', prompt: 'p' }] },
];

describe('a run is tallied on the workflow', () => {
  test('recordWorkflowRun counts a first run and stamps it, and only the named workflow', () => {
    const next = recordWorkflowRun(tallyWorkflow(), 'w1', ranAt);
    expect(next[0].runCount).toBe(1);
    expect(next[0].lastRunAt).toBe(ranAt);
    expect(next[0].name).toBe('Digest');

    const again = recordWorkflowRun(next, 'w1', ranAt + 1);
    expect(again[0].runCount).toBe(2);
    expect(again[0].lastRunAt).toBe(ranAt + 1);

    const untouched = recordWorkflowRun(next, 'other', ranAt);
    expect(untouched).toEqual(next);
  });

  test('a stored workflow without the tally loads as never-run, and junk fields are dropped', () => {
    const loaded = workflowsFromUnknown([
      { id: 'w1', name: 'Digest', steps: [{ id: 's1', prompt: 'p' }] },
      { id: 'w2', name: 'Bad', steps: [{ id: 's1', prompt: 'p' }], runCount: -2, lastRunAt: 'junk' },
      { id: 'w3', name: 'Good', steps: [{ id: 's1', prompt: 'p' }], runCount: 3, lastRunAt: ranAt },
    ]);
    // A stored shape older than the tally reads as never-run, not zero, and a
    // negative or non-numeric count is junk rather than a run.
    expect(loaded[0]).toEqual({ id: 'w1', name: 'Digest', steps: [{ id: 's1', prompt: 'p' }] });
    expect(loaded[1]).toEqual({ id: 'w2', name: 'Bad', steps: [{ id: 's1', prompt: 'p' }] });
    expect(loaded[2].runCount).toBe(3);
    expect(loaded[2].lastRunAt).toBe(ranAt);
  });
});

test('the chat workflow command uses the shared Bot runner and shows every answer', async () => {
  const runWorkflow = jest.fn().mockResolvedValue('Step 1: first\nStep 2: second');
  const workflow = {id:'w',name:'Check',steps:[{id:'a',prompt:'Read {{input}}'},{id:'b',prompt:'Check'}]};
  const result = await executeGatewaySlashCommand('/workflow Check notes',{hello:null,gatewayRequest:jest.fn(),runAgentCommand:jest.fn(),workflows:[workflow],runWorkflow});
  expect(runWorkflow).toHaveBeenCalledWith(workflow,'notes');
  expect(result.text).toContain('Step 1: first\nStep 2: second');
});
