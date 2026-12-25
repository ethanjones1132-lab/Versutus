import type { AutomationRun, GateRoutine } from '@/lib/routines/automation-types';
import type { Workflow } from '@/lib/gateway/workflow-model';
import {
  MOVED_LIST_COPY,
  importAndRemember,
  importChangedWorkflows,
  listedWorkflows,
  phoneRunInProgress,
  readMovedIds,
  runButtonView,
  runWorkflowOnGate,
  visibleWorkflows,
  workflowRunTarget,
  type TextStore,
} from '@/lib/routines/workflow-import';

const workflow: Workflow = {
  id: 'phone-1',
  name: 'Sort the invoices',
  steps: [{ id: 'step-1', prompt: 'File {{input}}', botId: 'ada' }],
};

function memoryStore(): TextStore & { saved: Record<string, string> } {
  const saved: Record<string, string> = {};
  return {
    saved,
    async getItem(key) {
      return saved[key] ?? null;
    },
    async setItem(key, value) {
      saved[key] = value;
    },
  };
}

function run(status: AutomationRun['status'], id = 'run-1'): AutomationRun {
  return {
    id,
    routineId: 'routine-1',
    name: workflow.name,
    status,
    at: 0,
    steps: [{ id: 'step-1', status: status === 'done' ? 'done' : 'running', text: status === 'done' ? 'Filed.' : '' }],
  };
}

const saved: GateRoutine = {
  id: 'routine-1',
  name: workflow.name,
  steps: [{ id: 'step-1', prompt: 'File {{input}}', botId: 'ada' }],
  when: { kind: 'tap' },
  notify: true,
  paused: false,
  nextRunAt: null,
  clientId: 'phone-1',
};

describe('moving a phone workflow', () => {
  it('shortens a long name, moves the rest, and says which one stayed', async () => {
    const store = memoryStore();
    const names: string[] = [];
    const moved = await importChangedWorkflows({
      gatewayId: 'pc-a',
      revision: 1,
      stamp: null,
      load: async () => [workflow, { ...workflow, id: 'phone-2', name: 'x'.repeat(120) }, { ...workflow, id: 'phone-3', name: 'Long one' }],
      store,
      send: async (drafts) => {
        names.push(...drafts.map((draft) => draft.name));
        return [
          { clientId: 'phone-1', status: 'created', id: 'routine-1' },
          { clientId: 'phone-2', status: 'created', id: 'routine-2' },
          { clientId: 'phone-3', status: 'refused', message: 'Keep a step to 20,000 characters.' },
        ];
      },
    });
    expect(names[1]).toHaveLength(80);
    expect(moved.movedIds).toEqual(['phone-1', 'phone-2']);
    expect(moved.refused).toBe('Long one could not move to your PC. Keep a step to 20,000 characters.');
  });

  it('remembers a workflow only after the PC confirms it, and never deletes the phone copy', async () => {
    const store = memoryStore();
    const sent: unknown[] = [];
    const confirmed = await importAndRemember({
      workflows: [workflow, { ...workflow, id: 'phone-2', name: 'Other' }],
      store,
      gatewayId: 'pc-a',
      send: async (drafts) => {
        sent.push(drafts);
        return [
          { clientId: 'phone-1', status: 'created', id: 'routine-1' },
          { clientId: 'phone-2', status: 'kept' },
        ];
      },
    });
    expect(confirmed).toEqual(['phone-1', 'phone-2']);
    expect(sent).toHaveLength(1);
    expect(await readMovedIds(store, 'pc-a')).toEqual(['phone-1', 'phone-2']);
    const again = await importAndRemember({
      workflows: [workflow],
      store,
      gatewayId: 'pc-a',
      send: async () => {
        throw new Error('should not send');
      },
    });
    expect(again).toEqual([]);
  });

  it('reads phone workflows once per PC connection and again only when one changes', async () => {
    const store = memoryStore();
    const loads: number[] = [];
    const sends: number[] = [];
    const load = async () => {
      loads.push(1);
      return [workflow];
    };
    const send = async () => {
      sends.push(1);
      return [{ clientId: 'phone-1', status: 'created' as const, id: 'routine-1' }];
    };
    const first = await importChangedWorkflows({
      gatewayId: 'pc-a',
      revision: 0,
      stamp: null,
      load,
      store,
      send,
    });
    expect(first.loaded).toBe(true);
    expect(loads).toHaveLength(1);
    expect(first.movedIds).toEqual(['phone-1']);
    const again = await importChangedWorkflows({
      gatewayId: 'pc-a',
      revision: 0,
      stamp: first.stamp,
      load,
      store,
      send,
    });
    expect(again.loaded).toBe(false);
    expect(loads).toHaveLength(1);
    expect(sends).toHaveLength(1);
    expect(again.movedIds).toBeNull();
    const changed = await importChangedWorkflows({
      gatewayId: 'pc-a',
      revision: 1,
      stamp: again.stamp,
      load,
      store,
      send: async () => [],
    });
    expect(changed.loaded).toBe(true);
    expect(loads).toHaveLength(2);
    const otherPc = await importChangedWorkflows({
      gatewayId: 'pc-b',
      revision: 1,
      stamp: changed.stamp,
      load: async () => {
        loads.push(1);
        return [];
      },
      store,
      send: async () => [],
    });
    expect(otherPc.loaded).toBe(true);
    expect(otherPc.stamp).toEqual({ gatewayId: 'pc-b', revision: 1 });
  });

  it('marks nothing when the send fails', async () => {
    const store = memoryStore();
    await expect(importAndRemember({
      workflows: [workflow],
      store,
      gatewayId: 'pc-a',
      send: async () => {
        throw new Error('The routine list on this PC could not be read.');
      },
    })).rejects.toThrow('could not be read');
    expect(await readMovedIds(store, 'pc-a')).toEqual([]);
  });

  it('hides a backup unless that phone run is still going', () => {
    const moved = new Set(['phone-1']);
    expect(visibleWorkflows([workflow], moved).map((item) => item.id)).toEqual([]);
    expect(visibleWorkflows([workflow], moved, new Set(['phone-1']))).toHaveLength(1);
    expect(listedWorkflows([workflow, { ...workflow, id: 'phone-2' }], moved).map((item) => item.id)).toEqual(['phone-2']);
    expect(listedWorkflows([workflow], moved)).toEqual([]);
    expect(MOVED_LIST_COPY).toContain('on your PC');
  });

  it('stays on the phone for an old Gate and for a run that already started there', () => {
    expect(workflowRunTarget({ automations: false, phoneRunInProgress: false })).toBe('phone');
    expect(workflowRunTarget({ automations: true, phoneRunInProgress: true })).toBe('phone');
    expect(workflowRunTarget({ automations: true, phoneRunInProgress: false })).toBe('gate');
    expect(phoneRunInProgress([{ workflowId: 'phone-1', status: 'stopping' }], 'phone-1')).toBe(true);
    expect(phoneRunInProgress([{ workflowId: 'phone-1', status: 'done' }], 'phone-1')).toBe(false);
  });
});

describe('starting the Gate copy', () => {
  it('does not wait when a button starts it, and does wait for a slash command', async () => {
    const store = memoryStore();
    const reads: string[] = [];
    const client = {
      list: async () => [saved],
      importMany: async () => {
        throw new Error('already there');
      },
      run: async (id: string, text?: string) => {
        expect(id).toBe('routine-1');
        expect(text).toBe('today');
        return run('running');
      },
      readRun: async () => {
        reads.push('read');
        return reads.length > 1 ? run('done') : run('running');
      },
      stopRun: async () => run('stopped'),
    };
    const button = await runWorkflowOnGate({
      workflow,
      text: ' today ',
      client,
      store,
      gatewayId: 'pc-a',
      follow: false,
    });
    expect(button.run.status).toBe('running');
    expect(button.reply).toBeUndefined();
    expect(reads).toEqual([]);

    const slash = await runWorkflowOnGate({
      workflow,
      text: 'today',
      client,
      store,
      gatewayId: 'pc-a',
      follow: true,
      intervalMs: 0,
    });
    expect(slash.reply).toBe('Filed.');
    expect(slash.run.status).toBe('done');
  });

  it('stops a followed run when the command is cancelled', async () => {
    const store = memoryStore();
    const stopped: string[] = [];
    const controller = new AbortController();
    controller.abort();
    const client = {
      list: async () => [saved],
      importMany: async () => [],
      run: async () => run('running'),
      readRun: async () => run('running'),
      stopRun: async (id: string) => {
        stopped.push(id);
        return run('stopped');
      },
    };
    const result = await runWorkflowOnGate({
      workflow,
      client,
      store,
      gatewayId: 'pc-a',
      signal: controller.signal,
      follow: true,
    });
    expect(stopped).toEqual(['run-1']);
    expect(result.run.status).toBe('stopped');
    expect(result.reply).toBe('The routine did not finish.');
  });

  it('maps a Gate result onto a button', () => {
    expect(runButtonView(run('running'))).toMatchObject({ state: 'running', finished: false, step: { at: 1, of: 1 } });
    expect(runButtonView(run('paused')).state).toBe('paused');
    expect(runButtonView({ ...run('interrupted'), error: undefined, steps: [] })).toMatchObject({
      state: 'failed',
      line: 'Interrupted',
      finished: true,
    });
    expect(runButtonView({ ...run('failed'), error: 'Step 1 took longer than 10 minutes.' }).line).toBe(
      'Step 1 took longer than 10 minutes.',
    );
  });
});
