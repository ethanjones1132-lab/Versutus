import { createWorkflowRunner, type WorkflowRun } from '@/lib/tools/workflow-runner';
import { loadRuns, saveRuns } from '@/lib/tools/workflow-run-store';
import type { Workflow } from '@/lib/gateway/workflow-model';
import type { AskResult } from '@/lib/gateway/ask-bot';

const mockStore = new Map<string, string>();
jest.mock('@/lib/gateway/workflows', () => ({
  workflowStorage: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => { mockStore.set(key, value); },
    removeItem: async (key: string) => { mockStore.delete(key); },
  },
}));

const workflow: Workflow = { id: 'w', name: 'Review', steps: [
  { id: 'a', prompt: 'Read', botId: 'b' }, { id: 'b', prompt: 'Check', botId: 'b' },
] };

function setup() {
  let saved: WorkflowRun[] = [];
  const answers = new Map<string, AskResult>();
  const send = jest.fn(async ({ turnId }: { turnId: string }) => ({ turnId, sessionId: 's' }));
  const cancel = jest.fn(async (_turnId: string) => {});
  const persist = jest.fn(async (runs: WorkflowRun[]) => { saved = JSON.parse(JSON.stringify(runs)); });
  const open = () => createWorkflowRunner({
    initial: JSON.parse(JSON.stringify(saved)),
    persist, send, cancel,
    read: async (id) => answers.get(id) ?? { state: 'running' },
    now: () => 100,
    defaultBot: async () => 'b',
  });
  return { open, send, cancel, persist, answers, run: () => saved[0] };
}

test('Stopped waits for the cancel; a failed one says so, survives a restart and sends nothing', async () => {
  const { open, send, cancel, run, answers } = setup();
  const runner = open();
  await runner.start(workflow);
  const turnId = run().turns[0].turnId;
  cancel.mockRejectedValueOnce(new Error('offline'));
  await runner.stop(run().runId);
  expect(run()).toMatchObject({ status: 'stopping', error: 'Couldn’t stop it. Try again.' });

  const again = open();
  await again.check();
  // Even an answer for this step starts nothing once Stop was asked for.
  expect(run().status).toBe('stopping');
  await expect(again.start(workflow)).rejects.toThrow('already running');
  answers.set(turnId, { state: 'failed', error: 'Cancelled' });
  await again.stop(run().runId);
  expect(run()).toMatchObject({ status: 'stopped', error: 'Stopped at step 1.' });
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(1);
});

test('a turn that already ended is Stopped with its answer kept, and no next step', async () => {
  const { open, send, run, answers } = setup();
  const runner = open();
  await runner.start(workflow);
  answers.set(run().turns[0].turnId, { state: 'answered', text: 'done already', finishedAt: 100 });
  await runner.stop(run().runId);
  expect(run().status).toBe('stopped');
  expect(run().turns[0].text).toBe('done already');
  await runner.check();
  expect(send).toHaveBeenCalledTimes(1);
});

test('a cancel the Bot ignores is not called Stopped', async () => {
  const { open, run, answers } = setup();
  const runner = open();
  await runner.start(workflow);
  await runner.stop(run().runId);
  expect(run()).toMatchObject({ status: 'stopping', error: 'Couldn’t stop it. Try again.' });
  answers.set(run().turns[0].turnId, { state: 'gone' });
  await runner.check();
  expect(run().status).toBe('stopped');
});

test('one failed save does not block later saves, and its caller still hears it', async () => {
  const { open, persist, run } = setup();
  const runner = open();
  persist.mockRejectedValueOnce(new Error('disk full'));
  await expect(runner.start(workflow)).rejects.toThrow('disk full');
  await runner.start({ ...workflow, id: 'w2' });
  expect(run().workflowId).toBe('w2');
});

test('old answers are cut and the oldest finished runs dropped; runs in progress are whole', async () => {
  const make = (i: number, status: WorkflowRun['status'], size: number): WorkflowRun => ({
    runId: status + i, workflowId: 'w', name: 'n', steps: workflow.steps, at: 0, status,
    turns: [{ turnId: 't' + i, createdAt: 1, text: 'é'.repeat(size) }],
  });
  const finished = Array.from({ length: 8 }, (_, i) => make(i, 'done', 3000));
  await saveRuns('s', [make(0, 'running', 5000), ...finished]);
  let runs = await loadRuns('s');
  expect(runs.map((r) => r.turns[0].text!.length)).toEqual([5000, 3000, 3000, 3000, 3000, 3000, 2001, 2001, 2001]);
  expect(runs[8].turns[0].text!.endsWith('…')).toBe(true);

  const big = Array.from({ length: 6 }, (_, i) => make(i, 'done', 150_000));
  await saveRuns('s', [...big, make(9, 'stopping', 300_000)]);
  runs = await loadRuns('s');
  expect(runs.map((r) => r.runId)).toEqual(['done0', 'stopping9']);
  expect(runs[1].turns[0].text).toHaveLength(300_000);
});

test('a start whose first save fails is gone for good, even from a save that was waiting behind it', async () => {
  const { open, send, persist, run } = setup();
  const runner = open();
  let fail!: (error: Error) => void;
  persist.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
  const first = runner.start(workflow, undefined, 'one');
  const second = runner.start({ ...workflow, id: 'w2' }, undefined, 'two');
  await new Promise((resolve) => setTimeout(resolve, 0));
  fail(new Error('disk full'));
  await expect(first).rejects.toThrow('disk full');
  await second;
  expect(runner.list().map((r) => r.runId)).toEqual(['two']);
  expect(persist.mock.calls[persist.mock.calls.length - 1][0].map((r) => r.runId)).toEqual(['two']);
  expect(run().runId).toBe('two');
  await open().check();
  expect(send).toHaveBeenCalledTimes(1);
});
