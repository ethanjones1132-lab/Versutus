import type { Workflow } from '@/lib/gateway/workflow-model';
import type { AutomationRun, GateRoutine, ImportRow } from '@/lib/routines/automation-types';
import { isOpenRun } from '@/lib/routines/automation-types';
import type { RoutineDraft } from '@/lib/routines/automation-client';

export const MOVED_PREFIX = 'versutus:workflows-moved:';

export type TextStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

export function movedStorageKey(gatewayId: string): string {
  return `${MOVED_PREFIX}${gatewayId}`;
}

export async function readMovedIds(store: TextStore, gatewayId: string): Promise<string[]> {
  let raw: string | null;
  try {
    raw = await store.getItem(movedStorageKey(gatewayId));
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0);
  } catch {
    return [];
  }
}

/** Remember ids the Gate has already answered for. The phone copy stays where it is. */
export async function rememberMoved(store: TextStore, gatewayId: string, ids: readonly string[]): Promise<void> {
  const current = await readMovedIds(store, gatewayId);
  const next = current.slice();
  for (const id of ids) {
    if (id && !next.includes(id)) next.push(id);
  }
  if (next.length === current.length) return;
  await store.setItem(movedStorageKey(gatewayId), JSON.stringify(next));
}

/** The longest name the PC keeps. The phone never had a limit. */
const NAME_MAX = 80;

export function workflowImportDraft(workflow: Workflow): RoutineDraft {
  return {
    clientId: workflow.id,
    name: workflow.name.trim().slice(0, NAME_MAX).trim(),
    steps: workflow.steps.map((step) => ({
      prompt: step.prompt,
      ...(step.botId ? { botId: step.botId } : {}),
    })),
    when: { kind: 'tap' },
    notify: true,
  };
}

export function confirmedClientIds(rows: readonly ImportRow[]): string[] {
  return rows
    .filter((row) => row.status === 'created' || row.status === 'kept' || row.status === 'removed')
    .map((row) => row.clientId);
}

/**
 * Send each phone workflow once. An id is remembered only after the Gate
 * confirms that one. The stored phone copy is not deleted. An edit on the
 * phone after that confirm does not change the copy on the PC.
 */
export async function importNewWorkflows(input: {
  workflows: readonly Workflow[];
  moved: ReadonlySet<string>;
  send: (drafts: RoutineDraft[]) => Promise<ImportRow[]>;
}): Promise<string[]> {
  const fresh = input.workflows.filter((workflow) => !input.moved.has(workflow.id));
  if (fresh.length === 0) return [];
  const rows = await input.send(fresh.map(workflowImportDraft));
  return confirmedClientIds(rows);
}

/** One line about what stayed on the phone, or none. */
export function refusedCopy(workflows: readonly Workflow[], rows: readonly ImportRow[]): string | undefined {
  const refused = rows.filter((row) => row.status === 'refused');
  if (refused.length === 0) return undefined;
  if (refused.length > 1) return `${refused.length} routines on this phone could not move to your PC.`;
  const name = workflows.find((workflow) => workflow.id === refused[0].clientId)?.name.trim() || 'A routine';
  return [`${name} could not move to your PC.`, refused[0].message].filter(Boolean).join(' ');
}

export type ImportStamp = { gatewayId: string; revision: number };

/**
 * Copy phone workflows once per PC connection, and again only when one of
 * them has changed. A later read with the same stamp does not touch storage.
 */
export async function importChangedWorkflows(input: {
  gatewayId: string;
  revision: number;
  stamp: ImportStamp | null;
  load: () => Promise<Workflow[]>;
  store: TextStore;
  send: (drafts: RoutineDraft[]) => Promise<ImportRow[]>;
}): Promise<{ stamp: ImportStamp; loaded: boolean; movedIds: string[] | null; refused?: string }> {
  if (
    input.stamp
    && input.stamp.gatewayId === input.gatewayId
    && input.stamp.revision === input.revision
  ) {
    return { stamp: input.stamp, loaded: false, movedIds: null };
  }
  const workflows = await input.load();
  let refused: string | undefined;
  await importAndRemember({
    workflows,
    store: input.store,
    gatewayId: input.gatewayId,
    send: async (drafts) => {
      const rows = await input.send(drafts);
      refused = refusedCopy(workflows, rows);
      return rows;
    },
  });
  return {
    stamp: { gatewayId: input.gatewayId, revision: input.revision },
    loaded: true,
    movedIds: await readMovedIds(input.store, input.gatewayId),
    ...(refused ? { refused } : {}),
  };
}

/** Mark moved ids only after each confirm. A failed send marks nothing. */
export async function importAndRemember(input: {
  workflows: readonly Workflow[];
  store: TextStore;
  gatewayId: string;
  send: (drafts: RoutineDraft[]) => Promise<ImportRow[]>;
}): Promise<string[]> {
  const moved = new Set(await readMovedIds(input.store, input.gatewayId));
  const confirmed = await importNewWorkflows({
    workflows: input.workflows,
    moved,
    send: input.send,
  });
  if (confirmed.length > 0) await rememberMoved(input.store, input.gatewayId, confirmed);
  return confirmed;
}

export const MOVED_LIST_COPY = 'These routines are on your PC now. Open Routines to run them.';

/** The empty list hides a backup. A named run still searches the full list. */
export function listedWorkflows<T extends { id: string }>(
  workflows: readonly T[],
  hidden?: ReadonlySet<string>,
): T[] {
  if (!hidden || hidden.size === 0) return workflows.slice();
  return workflows.filter((workflow) => !hidden.has(workflow.id));
}

/**
 * A moved workflow stays on the phone as a backup. It stays visible only
 * while a phone run of it is still going.
 */
export function visibleWorkflows(
  workflows: readonly Workflow[],
  moved: ReadonlySet<string>,
  phoneRunning: ReadonlySet<string> = new Set(),
): Workflow[] {
  return workflows.filter((workflow) => !moved.has(workflow.id) || phoneRunning.has(workflow.id));
}

/** An old Gate, or a phone run already going, stays on the phone. */
export function workflowRunTarget(input: {
  automations: boolean;
  phoneRunInProgress: boolean;
}): 'phone' | 'gate' {
  if (!input.automations || input.phoneRunInProgress) return 'phone';
  return 'gate';
}

export function phoneRunInProgress(
  runs: readonly { workflowId: string; status: string }[],
  workflowId: string,
): boolean {
  return runs.some((run) => run.workflowId === workflowId && (
    run.status === 'running' || run.status === 'waiting' || run.status === 'paused' || run.status === 'stopping'
  ));
}

async function ensureRoutine(input: {
  workflow: Workflow;
  list: () => Promise<GateRoutine[]>;
  send: (drafts: RoutineDraft[]) => Promise<ImportRow[]>;
  moved: ReadonlySet<string>;
  remember: (ids: readonly string[]) => Promise<void>;
}): Promise<GateRoutine> {
  const found = async () => (await input.list()).find((routine) => routine.clientId === input.workflow.id);
  const existing = await found();
  if (existing) return existing;
  const rows = await input.send([workflowImportDraft(input.workflow)]);
  const confirmed = confirmedClientIds(rows);
  if (confirmed.length > 0) await input.remember(confirmed);
  const removed = rows.some((row) => row.clientId === input.workflow.id && row.status === 'removed');
  if (removed) throw new Error('This routine was removed on your PC.');
  const refused = refusedCopy([input.workflow], rows);
  if (refused) throw new Error(refused);
  const created = await found();
  if (!created) throw new Error('This routine is not on this PC.');
  return created;
}

export async function beginGateWorkflow(input: {
  workflow: Workflow;
  text?: string;
  list: () => Promise<GateRoutine[]>;
  send: (drafts: RoutineDraft[]) => Promise<ImportRow[]>;
  run: (id: string, text?: string) => Promise<AutomationRun>;
  moved: ReadonlySet<string>;
  remember: (ids: readonly string[]) => Promise<void>;
}): Promise<AutomationRun> {
  const routine = await ensureRoutine(input);
  const text = input.text?.trim();
  return input.run(routine.id, text ? text : undefined);
}

const TERMINAL = new Set<AutomationRun['status']>(['done', 'failed', 'stopped', 'interrupted']);

export function workflowReply(run: AutomationRun): string {
  if (run.status === 'done') {
    const answered = [...run.steps].reverse().find((step) => typeof step.text === 'string' && step.text.trim());
    return answered?.text?.trim() || run.answer?.trim() || 'Done.';
  }
  return run.error?.trim() || 'The routine did not finish.';
}

/** Wait until the Gate run ends. A cancel stops it and returns what it became. */
export async function followGateRun(input: {
  read: () => Promise<AutomationRun>;
  stop: () => Promise<AutomationRun | void>;
  signal?: AbortSignal;
  wait?: (ms: number) => Promise<void>;
  intervalMs?: number;
}): Promise<AutomationRun> {
  const wait = input.wait ?? ((ms: number) => new Promise((done) => {
    setTimeout(done, ms);
  }));
  const intervalMs = input.intervalMs ?? 1_000;
  for (;;) {
    if (input.signal?.aborted) {
      try {
        const stopped = await input.stop();
        if (stopped && !isOpenRun(stopped.status)) return stopped;
      } catch {
        // The read below says what the run is now.
      }
    }
    const run = await input.read();
    if (TERMINAL.has(run.status) || (input.signal?.aborted && !isOpenRun(run.status))) return run;
    if (input.signal?.aborted) {
      await wait(intervalMs);
      continue;
    }
    await wait(intervalMs);
  }
}

export type RunButtonView = {
  state: 'running' | 'paused' | 'done' | 'failed' | 'stopped';
  line?: string;
  step?: { at: number; of: number };
  finished: boolean;
};

export type GateWorkflowClient = {
  list: () => Promise<GateRoutine[]>;
  importMany: (drafts: RoutineDraft[]) => Promise<ImportRow[]>;
  run: (id: string, text?: string) => Promise<AutomationRun>;
  readRun: (id: string) => Promise<AutomationRun>;
  stopRun: (id: string) => Promise<AutomationRun>;
};

/**
 * Start the Gate copy of a phone workflow. `follow` waits until it ends,
 * which a slash command needs and a button must not do.
 */
export async function runWorkflowOnGate(input: {
  workflow: Workflow;
  text?: string;
  client: GateWorkflowClient;
  store: TextStore;
  gatewayId: string;
  signal?: AbortSignal;
  follow?: boolean;
  intervalMs?: number;
}): Promise<{ run: AutomationRun; reply?: string }> {
  const moved = new Set(await readMovedIds(input.store, input.gatewayId));
  const run = await beginGateWorkflow({
    workflow: input.workflow,
    text: input.text,
    list: input.client.list,
    send: input.client.importMany,
    run: input.client.run,
    moved,
    remember: (ids) => rememberMoved(input.store, input.gatewayId, ids),
  });
  if (!input.follow) return { run };
  const finished = await followGateRun({
    read: () => input.client.readRun(run.id),
    stop: () => input.client.stopRun(run.id),
    signal: input.signal,
    intervalMs: input.intervalMs,
  });
  return { run: finished, reply: workflowReply(finished) };
}

export function runButtonView(run: AutomationRun): RunButtonView {
  const step = run.steps.length > 0
    ? { at: Math.min(run.steps.length, run.at + 1), of: run.steps.length }
    : undefined;
  if (run.status === 'paused') return { state: 'paused', line: run.error, step, finished: false };
  if (run.status === 'done') return { state: 'done', step, finished: true };
  if (run.status === 'stopped') return { state: 'stopped', line: run.error, step, finished: true };
  if (run.status === 'failed' || run.status === 'interrupted') {
    return { state: 'failed', line: run.error || 'Interrupted', step, finished: true };
  }
  return { state: 'running', line: run.error, step, finished: false };
}
