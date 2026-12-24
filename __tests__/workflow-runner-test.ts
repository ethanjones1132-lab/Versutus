import { createWorkflowRunner, type WorkflowRun } from '@/lib/tools/workflow-runner';
import type { Workflow } from '@/lib/gateway/workflow-model';
import type { AskResult } from '@/lib/gateway/ask-bot';

function setup() {
  const workflow: Workflow = {
    id: 'w',
    name: 'Review',
    steps: [
      { id: 'a', prompt: 'Read {{input}}' },
      { id: 'b', prompt: 'Check', botId: 'critic' },
    ],
  };
  let saved: WorkflowRun[] = [];
  let now = 100;
  const send = jest.fn(async ({ turnId }: { turnId: string }) => {
    expect(saved.some((run) => run.turns.some((t) => t.turnId === turnId))).toBe(true);
    return { turnId, sessionId: 's' };
  });
  const answers = new Map<string, AskResult>();
  let foreground = true;
  // As the Gate does: the turn reads as cancelled once the cancel returns.
  const cancel = jest.fn(async (id: string) => {
    answers.set(id, { state: 'failed', error: 'Cancelled' });
  });
  const open = () =>
    createWorkflowRunner({
      initial: JSON.parse(JSON.stringify(saved)),
      foreground: () => foreground,
      persist: async (runs) => {
        saved = JSON.parse(JSON.stringify(runs));
      },
      send,
      read: async (id) => answers.get(id) ?? { state: 'running' },
      cancel,
      now: () => now,
      defaultBot: async () => 'front',
    });
  return {
    workflow,
    send,
    answers,
    cancel,
    open,
    run: () => saved[0],
    advance: (ms: number) => {
      now += ms;
    },
    focus: (value: boolean) => {
      foreground = value;
    },
  };
}

test('a locked phone waits to hand off until foreground, even if polling is still active', async () => {
  const { open, workflow, send, run, answers, focus } = setup();
  const runner = open();
  await runner.start(workflow, 'x');
  answers.set(run().turns[0].turnId, { state: 'answered', text: 'one', finishedAt: 80 });
  focus(false);
  await runner.check();
  expect(send).toHaveBeenCalledTimes(1);
  focus(true);
  await runner.check();
  expect(send).toHaveBeenCalledTimes(2);
});

test('copied steps go to their own Bots with full previous text, once across restart', async () => {
  const { workflow, send, answers, open, run } = setup();
  const first = open();
  await expect(first.start(workflow)).rejects.toThrow(/input/i);
  await first.start(workflow, 'notes');
  await expect(first.start(workflow, 'notes')).rejects.toThrow(/already/);
  workflow.steps[1].prompt = 'edited';
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ botId: 'front', text: 'Read notes' }));
  answers.set(run().turns[0].turnId, { state: 'answered', text: '  full\nanswer ', finishedAt: 80 });
  const second = open();
  await Promise.all([second.check(), second.check()]);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      botId: 'critic',
      text: 'Check\n\nThe step before this one answered:\n  full\nanswer ',
    }),
  );
  await open().check();
  expect(send).toHaveBeenCalledTimes(2);
  answers.set(run().turns[1].turnId, { state: 'answered', text: ' ', finishedAt: 90 });
  await second.check();
  expect(run()).toMatchObject({ status: 'failed', error: 'Step 2 gave no answer' });
});
test('the hour starts on the Gate and Continue hands off once', async () => {
  const { workflow, advance, answers, send, open, run, cancel } = setup();
  const runner = open();
  const id = await runner.start(workflow, 'x');
  advance(3600001);
  answers.set(run().turns[0].turnId, { state: 'answered', text: 'yes', finishedAt: 100 });
  await runner.check();
  expect(run().status).toBe('paused');
  expect(send).toHaveBeenCalledTimes(1);
  await runner.resume(id);
  expect(send).toHaveBeenCalledTimes(2);
  await runner.stop(id);
  expect(cancel).toHaveBeenCalledWith(run().turns[1].turnId);
  expect(run().error).toMatch(/step 2/i);
});
test('failure and loss stop the chain, a completed run tallies once', async () => {
  for (const state of ['failed', 'gone', 'answered'] as const) {
    const { workflow, answers, open, run, send } = setup();
    const runner = open();
    await runner.start(workflow, 'x');
    answers.set(run().turns[0].turnId, { state, text: 'first', finishedAt: 100, error: 'Oops' });
    await runner.check();
    if (state === 'answered') {
      answers.set(run().turns[1].turnId, { state, text: 'last', finishedAt: 100 });
      await runner.check();
      expect(run().status).toBe('done');
    } else {
      expect(run().error).toMatch(/step 1/i);
      expect(send).toHaveBeenCalledTimes(1);
    }
  }
});
