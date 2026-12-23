import { AskUnconfirmed, type AskResult, type startAsk } from '@/lib/gateway/ask-bot';
import { createMessageId } from '@/lib/gateway/messages';
import {
  applyWorkflowInput,
  MAX_STEPS,
  workflowNeedsInput,
  type Workflow,
  type WorkflowStep,
} from '@/lib/gateway/workflow-model';

type StepTurn = { turnId: string; sessionId?: string; text?: string; prepared?: boolean; createdAt: number };
export type WorkflowRun = {
  runId: string;
  workflowId: string;
  name: string;
  steps: WorkflowStep[];
  input?: string;
  at: number;
  status: 'running' | 'waiting' | 'paused' | 'done' | 'failed' | 'stopped' | 'unknown';
  turns: StepTurn[];
  stepEndedAt?: number;
  error?: string;
};

export function stepMessage(step: WorkflowStep, input = '', previous?: string) {
  const text = applyWorkflowInput(step.prompt, input);
  return previous === undefined ? text : text + '\n\nThe step before this one answered:\n' + previous;
}

type Dependencies = {
  initial: WorkflowRun[];
  persist: (runs: WorkflowRun[]) => Promise<void>;
  send: (request: Parameters<typeof startAsk>[1]) => ReturnType<typeof startAsk>;
  read: (turnId: string) => Promise<AskResult>;
  cancel: (turnId: string) => Promise<void>;
  defaultBot: () => Promise<string>;
  now?: () => number;
  online?: () => boolean;
  foreground?: () => boolean;
  completed?: (run: WorkflowRun) => Promise<void>;
};

export const inProgress = (run: WorkflowRun) => ['running', 'waiting', 'paused'].includes(run.status);
const hour = 3600000;

export function createWorkflowRunner(deps: Dependencies) {
  const now = deps.now ?? Date.now;
  const online = deps.online ?? (() => true);
  const foreground = deps.foreground ?? (() => true);
  const listeners = new Set<() => void>();
  const checking = new Set<string>();
  let runs = deps.initial;
  let tail = Promise.resolve();
  const get = (id: string) => runs.find((r) => r.runId === id);
  const prepared = (): StepTurn => ({ turnId: createMessageId('turn'), prepared: true, createdAt: now() });
  function save(run: WorkflowRun) {
    runs = [run, ...runs.filter((r) => r.runId !== run.runId)];
    // Keep active work and a bounded history of recent completed runs.
    runs = runs.filter((r, i) => i < 40 || inProgress(r));
    const snapshot = runs;
    tail = tail.then(async () => {
      await deps.persist(snapshot);
      listeners.forEach((notify) => notify());
    });
    return tail;
  }
  function end(run: WorkflowRun, status: WorkflowRun['status'], error: string) {
    return save({ ...run, status, error, stepEndedAt: now() });
  }
  async function send(run: WorkflowRun) {
    const { runId, at, steps, turns } = run;
    const step = steps[at];
    const turn = turns[at];
    if (!online() || !foreground() || get(runId) !== run) return;
    try {
      const result = await deps.send({
        botId: step.botId!,
        title: run.name + ' · Step ' + (at + 1),
        turnId: turn.turnId,
        text: stepMessage(step, run.input, turns[at - 1]?.text),
      });
      if (get(runId) !== run) {
        if (get(runId)?.status === 'stopped') await deps.cancel(turn.turnId);
        return;
      }
      const accepted = { ...turn, prepared: false, sessionId: result.sessionId };
      await save({ ...run, status: 'running', turns: [...turns.slice(0, at), accepted] });
    } catch (e) {
      if (get(runId) !== run) return;
      if (e instanceof AskUnconfirmed || !online()) {
        await save({
          ...run,
          status: 'waiting',
          turns: [
            ...turns.slice(0, at),
            {
              ...turn,
              prepared: false,
              sessionId: e instanceof AskUnconfirmed ? e.sessionId : turn.sessionId,
            },
          ],
        });
        return;
      }
      await end(run, 'failed', `Step ${at + 1}: ${e instanceof Error ? e.message : 'Could not start'}`);
    }
  }
  async function start(workflow: Workflow, input?: string, runId = createMessageId('workflow')) {
    if (!online()) throw new Error('Connect to the Gate first.');
    if (get(runId)) return runId;
    if (workflowNeedsInput(workflow) && !input?.trim()) throw new Error('Enter the workflow input first.');
    if (!workflow.steps.length || workflow.steps.length > MAX_STEPS)
      throw new Error('Choose one to eight steps.');
    const steps = workflow.steps.map((step) => ({ ...step }));
    if (steps.some((step) => !step.botId)) {
      const bot = await deps.defaultBot();
      for (const step of steps) step.botId ||= bot;
    }
    if (!online()) throw new Error('Connect to the Gate first.');
    if (runs.some((r) => r.workflowId === workflow.id && inProgress(r)))
      throw new Error('This workflow is already running.');
    const run: WorkflowRun = {
      runId,
      workflowId: workflow.id,
      name: workflow.name,
      steps,
      input,
      at: 0,
      status: 'running',
      turns: [prepared()],
    };
    checking.add(runId);
    try {
      await save(run);
      await send(run);
      return runId;
    } finally {
      checking.delete(runId);
    }
  }
  async function advance(run: WorkflowRun) {
    const next: WorkflowRun = {
      ...run,
      at: run.at + 1,
      status: 'running',
      turns: [...run.turns, prepared()],
    };
    await save(next);
    await send(next);
  }
  async function checkOne(run: WorkflowRun) {
    const { at, turns, runId } = run;
    if (!online() || !foreground() || !inProgress(run) || run.status === 'paused' || checking.has(runId))
      return;
    checking.add(runId);
    try {
      const turn = turns[at];
      const answer = await deps.read(turn.turnId).catch(() => null);
      if (get(runId) !== run || !online() || !foreground()) return;
      if (!answer) {
        if (run.status !== 'waiting') await save({ ...run, status: 'waiting' });
        return;
      }
      if (answer.state === 'gone') {
        // Recovery in the save/send gap: only an unacknowledged, recent intent
        // can be sent, using its original Gate id for journal deduplication.
        if (turn.prepared && now() - turn.createdAt < hour) await send(run);
        else await end(run, 'unknown', `Step ${at + 1}: the Gate could not find the turn.`);
        return;
      }
      if (answer.state === 'running') {
        if (run.status === 'waiting' || turn.prepared || (answer.sessionId && !turn.sessionId)) {
          await save({
            ...run,
            status: 'running',
            turns: [
              ...turns.slice(0, at),
              {
                ...turn,
                prepared: false,
                sessionId: answer.sessionId ?? turn.sessionId,
              },
            ],
          });
        }
        return;
      }
      if (answer.state === 'failed' || !answer.text?.trim()) {
        await end(
          run,
          'failed',
          answer.state === 'failed'
            ? `Step ${at + 1}: ${answer.error ?? 'Failed'}`
            : `Step ${at + 1} gave no answer`,
        );
        return;
      }
      const finished: WorkflowRun = {
        ...run,
        stepEndedAt: answer.finishedAt,
        turns: [
          ...turns.slice(0, at),
          { ...turn, prepared: false, sessionId: answer.sessionId ?? turn.sessionId, text: answer.text },
        ],
      };
      if (at === run.steps.length - 1) {
        finished.status = 'done';
        await save(finished);
        await deps.completed?.(finished);
      } else if (answer.finishedAt === undefined || now() - answer.finishedAt > hour) {
        await save({ ...finished, status: 'paused' });
      } else {
        await advance(finished);
      }
    } finally {
      checking.delete(runId);
    }
  }
  async function resume(id: string) {
    const run = get(id);
    if (!online()) throw new Error('Connect to the Gate first.');
    if (run?.status !== 'paused' || checking.has(id)) return;
    checking.add(id);
    try {
      await advance(run);
    } finally {
      checking.delete(id);
    }
  }
  async function stop(id: string) {
    const run = get(id);
    if (!run || !inProgress(run)) return;
    await end(run, 'stopped', `Stopped at step ${run.at + 1}.`);
    if (run.status !== 'paused') await deps.cancel(run.turns[run.at].turnId);
  }
  return {
    start,
    resume,
    stop,
    get,
    list: () => runs,
    check: async () => {
      await Promise.all(runs.map(checkOne));
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
