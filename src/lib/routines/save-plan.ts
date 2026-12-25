import type { GateRoutine } from '@/lib/routines/automation-types';
import type { RoutineDraft } from '@/lib/routines/automation-client';
import { routineName } from '@/lib/gateway/routine-name';
import {
  gateItem,
  HOME_BOT,
  homeBotId,
  moveToGate,
  type HeldBoard,
  type RoutineItem,
} from '@/lib/routines/routine-list';

export const OLD_GATE = 'Update the Gate to build routines with steps.';

/** A step that leaves a gap to fill in each time the routine runs. */
export function asksForInput(steps: readonly { prompt: string }[] | undefined): boolean {
  return (steps ?? []).some((step) => step.prompt.includes('{{input}}'));
}

/** What the routine's own words are, wherever it is kept. */
export function itemAsks(item: RoutineItem): boolean {
  return item.source === 'gate' && asksForInput(item.steps);
}

type JobInput = { name: string; prompt: string; schedule: string };

export type SavePlan =
  | { kind: 'create' }
  | { kind: 'update' }
  /** One step on a schedule, kept by the Bot itself. All an older Gate can do. */
  | { kind: 'create-job'; input: JobInput; scope: { backendId?: string; botId: string | null } }
  | { kind: 'update-job'; input: JobInput }
  /** The Gate keeps it from now on, and the Bot's own copy goes. */
  | { kind: 'move' };

type SaveInput = {
  state: HeldBoard['state'];
  draft: RoutineDraft;
  item?: RoutineItem;
  /** The owner's tag in the name the Bot keeps, when it has one. */
  taggedBotId?: string | null;
};

/**
 * Where a draft is saved. A Bot's own routine is one step, on a schedule, by
 * that Bot. Anything more is the Gate's.
 */
export function savePlan({ draft, item, state, taggedBotId }: SaveInput): SavePlan {
  const cron = draft.when.kind === 'cron' ? draft.when.cron : '';
  if (cron && asksForInput(draft.steps)) {
    throw new Error('A step asks for something each time, so this one can only run when you tap.');
  }
  const only = draft.steps.length === 1 ? draft.steps[0] : undefined;
  if (!item) {
    if (state !== 'old-gate') return { kind: 'create' };
    if (!only) throw new Error(OLD_GATE);
    if (!cron) throw new Error('Pick a time for it. Running when you tap needs a newer Gate.');
    return {
      kind: 'create-job',
      input: { name: draft.name, prompt: only.prompt, schedule: cron },
      scope: {
        ...(only.backendId ? { backendId: only.backendId } : {}),
        botId: only.botId && only.botId !== HOME_BOT ? only.botId : null,
      },
    };
  }
  if (item.source === 'gate') {
    if (state === 'old-gate') throw new Error(OLD_GATE);
    return { kind: 'update' };
  }
  if (only && cron && (only.botId || HOME_BOT) === homeBotId(item)) {
    if (!item.can.edit) throw new Error('This routine can’t be edited from here.');
    return {
      kind: 'update-job',
      input: {
        name: taggedBotId ? routineName(taggedBotId, draft.name) : draft.name,
        prompt: only.prompt,
        schedule: cron,
      },
    };
  }
  if (state === 'old-gate') throw new Error(OLD_GATE);
  if (!item.can.addSteps) throw new Error('This routine can’t be changed that way from here.');
  return { kind: 'move' };
}

export type SaveDeps = {
  create: (draft: RoutineDraft) => Promise<GateRoutine>;
  update: (id: string, draft: RoutineDraft) => Promise<GateRoutine>;
  pauseGate: (id: string) => Promise<void>;
  createJob: (input: JobInput, scope: { backendId?: string; botId: string | null }) => Promise<unknown>;
  updateJob: (item: RoutineItem, input: JobInput) => Promise<void>;
  removeJob: (item: RoutineItem) => Promise<void>;
};

/** The saved routine's key. Null when the Bot keeps it and the list must find it. */
export type Saved = { key: string | null; warning?: string };

export async function saveRoutine(input: SaveInput, deps: SaveDeps): Promise<Saved> {
  const plan = savePlan(input);
  const { draft, item } = input;
  if (plan.kind === 'create' || !item) {
    if (plan.kind === 'create-job') {
      await deps.createJob(plan.input, plan.scope);
      return { key: null };
    }
    return { key: gateItem(await deps.create(draft)).key };
  }
  if (plan.kind === 'update') {
    await deps.update(item.id, draft);
    return { key: item.key };
  }
  if (plan.kind === 'update-job') {
    await deps.updateJob(item, plan.input);
    return { key: item.key };
  }
  const moved = await moveToGate({
    item,
    draft,
    create: deps.create,
    removeBackend: deps.removeJob,
    pauseGate: deps.pauseGate,
  });
  return { key: gateItem(moved.routine).key, ...(moved.warning ? { warning: moved.warning } : {}) };
}
