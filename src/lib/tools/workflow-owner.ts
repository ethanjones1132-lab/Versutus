import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { cancelAsk, readAsk, startAsk, type GateFetch } from '@/lib/gateway/ask-bot';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { ensureBotHomeLoaded, readBotHome } from '@/lib/gateway/bot-home-store';
import type { PublicBot } from '@/lib/gateway/bots';
import {
  deleteWorkflow,
  recordWorkflowRun,
  saveWorkflows,
  updateWorkflow,
  type Workflow,
} from '@/lib/gateway/workflows';
import { createWorkflowRunner, inProgress, type WorkflowRun } from './workflow-runner';
import { loadRuns, openDefinitions, saveRuns } from './workflow-run-store';

type Options = {
  scope?: string;
  gatewayId?: string;
  fetch: GateFetch;
  listBots: () => Promise<PublicBot[]>;
  foreground?: () => boolean;
};
type Snapshot = { ready: boolean; error?: string; workflows: Workflow[]; runs: WorkflowRun[] };

const NOT_SAVED = 'Could not save workflow progress.';

export function createWorkflowOwner({ scope, gatewayId, fetch, listBots, foreground }: Options) {
  const listeners = new Set<() => void>();
  let snapshot: Snapshot = { ready: false, workflows: [], runs: [] };
  let runner: ReturnType<typeof createWorkflowRunner> | undefined;
  let online = false;
  let freshSessions = false;
  let loading: Promise<void> | undefined;
  let writes = Promise.resolve();
  function publish(next: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...next };
    listeners.forEach((fn) => fn());
  }
  function change(transform: (workflows: Workflow[]) => Workflow[]) {
    const result = writes.then(async () => {
      if (!snapshot.ready || !scope) throw new Error('Could not read workflows.');
      const workflows = transform(snapshot.workflows);
      if (workflows === snapshot.workflows) throw new Error('Check the name and steps.');
      await saveWorkflows(scope, workflows);
      publish({ workflows });
    });
    writes = result.catch(() => {});
    return result;
  }
  async function init() {
    if (!scope || !gatewayId) return;
    const [initial, workflows] = await Promise.all([loadRuns(scope), openDefinitions(scope, gatewayId)]);
    runner = createWorkflowRunner({
      initial,
      online: () => online,
      foreground,
      send: (request) => startAsk(fetch, { ...request, freshSessions }),
      read: (id) => readAsk(fetch, id),
      cancel: (id) => cancelAsk(fetch, id),
      defaultBot: async () => {
        await ensureBotHomeLoaded();
        const bot = resolveDefaultBot(readBotHome(gatewayId).defaultId, await listBots());
        if (!bot) throw new Error('Set up a default Bot first.');
        return bot.id;
      },
      persist: async (runs) => {
        try {
          await saveRuns(scope, runs);
          publish(snapshot.error === NOT_SAVED ? { runs, error: undefined } : { runs });
        } catch (error) {
          publish({ error: NOT_SAVED });
          throw error;
        }
      },
      completed: async (run) => {
        try {
          await change((rows) => recordWorkflowRun(rows, run.workflowId));
        } catch {
          publish({ error: 'The run finished but its count could not be saved.' });
        }
      },
    });
    publish({ ready: true, runs: initial, workflows });
  }
  function load() {
    return (loading ??= init().catch(() =>
      publish({ error: 'Could not read saved workflows. Nothing was changed.' }),
    ));
  }
  async function start(id: string, input?: string, runId?: string) {
    if (!online) throw new Error('Connect to a Gate that supports Bot turns.');
    await load();
    if (!snapshot.ready || !runner) throw new Error('Could not read saved workflows.');
    const workflow = snapshot.workflows.find((w) => w.id === id);
    if (!workflow) throw new Error('Workflow not found');
    return runner.start(workflow, input, runId);
  }
  async function stop(id: string) {
    await runner?.stop(id);
  }
  function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }
  async function chat(workflow: Workflow, input: string, signal: AbortSignal) {
    if (signal.aborted) throw new Error('Cancelled');
    const id = await start(workflow.id, input);
    return new Promise<string>((resolve, reject) => {
      const cancel = () => {
        void stop(id).catch(reject);
      };
      const finish = () => {
        const run = snapshot.runs.find((r) => r.runId === id);
        // A Stop that is still on its way is waited for, unless it failed or
        // this chat was the one that asked and has nothing more to say.
        const settled = run?.status === 'paused' || (run?.status === 'stopping' && (signal.aborted || !!run.error));
        // Unsaved progress is never published, so there is nothing more to wait for.
        const unsaved = snapshot.error === NOT_SAVED;
        if (online && snapshot.ready && !unsaved && run && inProgress(run) && !settled) return;
        unsubscribe();
        signal.removeEventListener('abort', cancel);
        if (signal.aborted) {
          const error = new Error('Cancelled');
          error.name = 'AbortError';
          reject(error);
          return;
        }
        const lines =
          run?.turns.flatMap((turn, i) => (turn.text ? [`Step ${i + 1}: ${turn.text}`] : [])) ?? [];
        if (!online || !run || !snapshot.ready || unsaved) lines.push('Check this run in Tools when connected.');
        else if (run.status === 'paused') lines.push(`Paused after step ${run.at + 1}. Continue in Tools.`);
        else if (run.error) lines.push(run.error);
        if (workflow.runCount)
          lines.push(`Run ${workflow.runCount} time${workflow.runCount === 1 ? '' : 's'} before this run.`);
        resolve(lines.join('\n\n'));
      };
      const unsubscribe = subscribe(finish);
      signal.addEventListener('abort', cancel);
      if (signal.aborted) cancel();
      finish();
    });
  }
  return {
    load,
    subscribe,
    snapshot: () => snapshot,
    start,
    stop,
    chat,
    resume: async (id: string) => {
      await runner?.resume(id);
    },
    save: (workflow: Workflow) => change((rows) => updateWorkflow(rows, workflow)),
    remove: (id: string) => change((rows) => deleteWorkflow(rows, id)),
    replace: (expected: Workflow[], next: Workflow[]) =>
      change((rows) => {
        if (expected !== rows) throw new Error('Workflows changed. Try again.');
        return next;
      }),
    connect(connected: boolean, fresh: boolean) {
      online = connected;
      freshSessions = fresh;
      if (!connected) listeners.forEach((fn) => fn());
    },
    async check() {
      await load();
      if (online && snapshot.ready) await runner?.check();
    },
  };
}

export function useWorkflowOwner(options: Options, connected: boolean, fresh: boolean) {
  const { scope, gatewayId, fetch, listBots } = options;
  const owner = useMemo(
    () =>
      createWorkflowOwner({
        scope,
        gatewayId,
        fetch,
        listBots,
        foreground: () => AppState.currentState === 'active',
      }),
    [scope, gatewayId, fetch, listBots],
  );
  const state = useSyncExternalStore(owner.subscribe, owner.snapshot, owner.snapshot);
  const foreground = useAppForeground();
  const pending = state.runs.some((run) => inProgress(run) && run.status !== 'paused');
  useEffect(() => {
    owner.connect(connected, fresh);
    void owner.load();
    return () => owner.connect(false, false);
  }, [owner, connected, fresh]);
  useEffect(() => {
    if (!connected || !foreground || !pending) return;
    const check = () => {
      void owner.check().catch(() => {});
    };
    check();
    const timer = setInterval(check, 2200);
    return () => clearInterval(timer);
  }, [owner, connected, foreground, pending]);
  return useMemo(() => ({ ...owner, ...state }), [owner, state]);
}
