import { GatewayHttpError } from '@/lib/gateway/errors';
import type { ActivityCoverage, RoutineEntry, RoutineScope } from '@/lib/gateway/activity-feed';
import { parseRoutineFeed } from '@/lib/gateway/activity-feed';
import {
  isOpenRun,
  type AutomationRun,
  type GateRoutine,
  type When,
} from '@/lib/routines/automation-types';
import { routineStatusWord } from '@/lib/routines/status';
import { createAutomationClient, type AutomationTransport, type RoutineDraft } from '@/lib/routines/automation-client';

export type RoutineCan = {
  run: boolean;
  pause: boolean;
  edit: boolean;
  addSteps: boolean;
  remove: boolean;
};

export type RoutineSource = 'gate' | 'backend';

export type RoutineItem = {
  key: string;
  source: RoutineSource;
  id: string;
  name: string;
  paused: boolean;
  can: RoutineCan;
  when: When;
  steps?: GateRoutine['steps'];
  notify?: boolean;
  backendId?: string;
  /** Who it is shown under. Not proof of which home keeps it. */
  botId?: string;
  /** The Bot home that keeps it. Null is the backend's own. */
  scopeBotId?: string | null;
  schedule?: string;
  nextRunAt?: string | null;
  /** When the Bot last ran it, and the word it left behind. */
  lastRunAt?: string;
  lastStatus?: string;
  clientId?: string;
  /** The Bot's own words, when the read declared them. Never filled in. */
  prompt?: string;
  /** True when the Gate asks this routine to open with a headline. */
  asks?: boolean;
  /** Gate routines: true unless the Gate turned the headline ask off. */
  headline?: boolean;
};

export type BackendDeclaration = {
  id: string;
  capabilities: readonly string[];
};

const NAME_MAX = 80;
const RUNNING_PAGE_MS = 2_000;
const OPEN_RUN_MS = 15_000;

const GATE_CAN: RoutineCan = {
  run: true,
  pause: true,
  edit: true,
  addSteps: true,
  remove: true,
};

export const ADD_STEP_KEPT_BOTH =
  'The new routine is paused. The one on the Bot is still there, so both would run.';

export const ADD_STEP_PAUSE_FAILED =
  'The new routine could not be paused, and the one on the Bot is still there.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function flag(value: unknown): boolean {
  return value === true;
}

/**
 * What a backend routine may do.
 *
 * A row that names `can` is used as written. Otherwise the only source is the
 * capability list the Gate already advertises: `cron` is the jobs route
 * (run, pause, remove) and `cron-edit` is the editor. Adding a step is the
 * Gate's own automations route, and only when that backend already declared
 * routines. Nothing else is filled in.
 */
export function canForBackend(
  capabilities: readonly string[],
  gateSteps: boolean,
  declared?: unknown,
): RoutineCan {
  if (isRecord(declared)) {
    return {
      run: flag(declared.run),
      pause: flag(declared.pause),
      edit: flag(declared.edit),
      addSteps: flag(declared.addSteps),
      remove: flag(declared.remove),
    };
  }
  const cron = capabilities.includes('cron');
  const edit = capabilities.includes('cron-edit');
  return {
    run: cron,
    pause: cron,
    edit,
    addSteps: gateSteps && cron,
    remove: cron,
  };
}

function whenFrom(schedule: string | undefined): When {
  const cron = schedule?.trim();
  return cron ? { kind: 'cron', cron } : { kind: 'tap' };
}

export function gateItem(routine: GateRoutine): RoutineItem {
  return {
    key: `gate:${routine.id}`,
    source: 'gate',
    id: routine.id,
    name: routine.name,
    paused: routine.paused,
    can: GATE_CAN,
    when: routine.when,
    steps: routine.steps,
    notify: routine.notify,
    nextRunAt: routine.nextRunAt,
    headline: routine.headline ?? true,
    ...(routine.clientId ? { clientId: routine.clientId } : {}),
  };
}

export function backendItem(
  routine: RoutineEntry & { can?: unknown; prompt?: unknown },
  declaration: BackendDeclaration | undefined,
  gateSteps: boolean,
): RoutineItem {
  const can = canForBackend(declaration?.capabilities ?? [], gateSteps, routine.can);
  const prompt = typeof routine.prompt === 'string' && routine.prompt.trim() ? routine.prompt.trim() : undefined;
  return {
    // Each Bot home numbers its own jobs, so the home is part of the key.
    key: `backend:${routine.backendId}:${routine.scopeBotId ? `${routine.scopeBotId}:` : ''}${routine.id}`,
    source: 'backend',
    id: routine.id,
    name: routine.name,
    paused: routine.paused,
    can,
    when: whenFrom(routine.schedule),
    backendId: routine.backendId,
    ...(routine.botId ? { botId: routine.botId } : {}),
    ...(routine.scopeBotId !== undefined ? { scopeBotId: routine.scopeBotId } : {}),
    ...(routine.schedule ? { schedule: routine.schedule } : {}),
    ...(routine.nextRunAt ? { nextRunAt: routine.nextRunAt } : {}),
    ...(routine.lastRunAt ? { lastRunAt: routine.lastRunAt } : {}),
    ...(routine.lastStatus ? { lastStatus: routine.lastStatus } : {}),
    ...(prompt ? { prompt } : {}),
    ...(typeof routine.asks === 'boolean' ? { asks: routine.asks } : {}),
  };
}

const DAY_MS = 86_400_000;

export type RoutineTrouble = {
  line: string;
  /** Nothing is running it any more, whatever its schedule says. */
  stalled: boolean;
};

/** What is wrong with a routine the Bot keeps, by its last run and the next one it was promised. */
export function routineTrouble(item: RoutineItem, now: number, missedDue?: number): RoutineTrouble | null {
  if (item.source !== 'backend' || item.paused) return null;
  if (missedDue !== undefined && Number.isFinite(missedDue)) {
    const date = new Date(missedDue);
    const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const day = date.toDateString() === new Date(now).toDateString() ? ''
      : date.toDateString() === yesterday.toDateString() ? 'yesterday '
        : `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} `;
    return { line: `Was due ${day}at ${time} and hasn’t run`, stalled: false };
  }
  const due = Date.parse(item.nextRunAt ?? '');
  if (due < now - DAY_MS) {
    const last = Date.parse(item.lastRunAt ?? '');
    const day = new Date(Number.isFinite(last) ? last : due).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return { line: Number.isFinite(last) ? `Hasn’t run since ${day}` : `Was due ${day} and hasn’t run`, stalled: true };
  }
  const word = routineStatusWord(item.lastStatus);
  if (word === 'Last run failed') return { line: 'Failed last time', stalled: false };
  if (word === 'Needs setup') return { line: 'Couldn’t start last time', stalled: false };
  return null;
}

/** Stands for the Gate itself where Activity names the backend that keeps a routine. */
export const GATE_KEEPER = 'versutus-gate';

/** A Gate routine the way Activity lists one, next to those the Bots keep. */
export function activityEntry(item: RoutineItem): RoutineEntry {
  const botId = item.steps?.find((step) => step.botId)?.botId;
  return {
    id: item.id,
    backendId: GATE_KEEPER,
    name: item.name,
    paused: item.paused,
    ...(botId ? { botId } : {}),
    ...(item.when.kind === 'cron' ? { schedule: item.when.cron } : {}),
    ...(item.nextRunAt ? { nextRunAt: item.nextRunAt } : {}),
  };
}

/** Where a call about this routine is aimed: the home that keeps it. */
export function backendScope(item: RoutineItem): RoutineScope {
  return { ...(item.backendId ? { backendId: item.backendId } : {}), botId: item.scopeBotId ?? null };
}

function rowKey(backendId: string, id: string, home: unknown): string {
  return `${backendId}\n${typeof home === 'string' ? home : ''}\n${id}`;
}

/**
 * `/v1/routines` rows do not have to carry a prompt. When one does, or when
 * it names `can`, those declarations ride along. They are never invented.
 */
export function backendRoutinesFromFeed(raw: unknown): (RoutineEntry & { can?: unknown; prompt?: unknown })[] {
  const feed = parseRoutineFeed(raw);
  const extras = new Map<string, { can?: unknown; prompt?: unknown }>();
  if (isRecord(raw) && Array.isArray(raw.routines)) {
    for (const row of raw.routines) {
      if (!isRecord(row) || typeof row.id !== 'string' || typeof row.backendId !== 'string') continue;
      const extra: { can?: unknown; prompt?: unknown } = {};
      if ('can' in row) extra.can = row.can;
      if ('prompt' in row) extra.prompt = row.prompt;
      extras.set(rowKey(row.backendId, row.id, row.scopeBotId), extra);
    }
  }
  return feed.routines.map((routine) => {
    const extra = extras.get(rowKey(routine.backendId, routine.id, routine.scopeBotId));
    return extra ? { ...routine, ...extra } : routine;
  });
}

export function mergeRoutines(input: {
  gate: readonly GateRoutine[];
  backend: readonly (RoutineEntry & { can?: unknown; prompt?: unknown })[];
  declarations: readonly BackendDeclaration[];
  gateSteps: boolean;
}): RoutineItem[] {
  const byId = new Map(input.declarations.map((row) => [row.id, row]));
  const gate = input.gate.map(gateItem);
  const backend = input.backend.map((routine) => backendItem(routine, byId.get(routine.backendId), input.gateSteps));
  return [...gate, ...backend];
}

export function duplicateName(name: string): string {
  const suffix = ' copy';
  const room = NAME_MAX - suffix.length;
  const base = name.trim().slice(0, room).trimEnd();
  return `${base}${suffix}`;
}

export function duplicateDraft(item: RoutineItem): RoutineDraft {
  if (item.source !== 'gate' || !item.steps?.length) {
    throw new Error('This one lives on the Bot, so copy it by adding a step.');
  }
  return {
    name: duplicateName(item.name),
    steps: item.steps.map((step) => ({
      prompt: step.prompt,
      ...(step.botId ? { botId: step.botId } : {}),
      ...(step.backendId ? { backendId: step.backendId } : {}),
    })),
    when: item.when,
    notify: item.notify !== false,
  };
}

export type MovedRoutine = {
  routine: GateRoutine;
  warning?: string;
};

/** The Bot a backend's own home belongs to. */
export const HOME_BOT = 'default';

/** Whose routine this is, when the read did not name anyone. */
export function homeBotId(item: Pick<RoutineItem, 'botId'>): string {
  return item.botId || HOME_BOT;
}

/**
 * The Gate takes over a routine the Bot keeps. The Gate copy is saved first,
 * and the Bot's own is removed only after that. If the removal fails, the new
 * one is paused so the two do not both run. A paused routine stays paused.
 */
export async function moveToGate(input: {
  item: RoutineItem;
  draft: RoutineDraft;
  create: (draft: RoutineDraft) => Promise<GateRoutine>;
  removeBackend: (item: RoutineItem) => Promise<void>;
  pauseGate: (id: string) => Promise<void>;
}): Promise<MovedRoutine> {
  const created = await input.create(input.draft);
  let paused = false;
  if (input.item.paused) {
    paused = await input.pauseGate(created.id).then(() => true, () => false);
    // The Bot's own is still there and still paused, so nothing runs twice.
    if (!paused) return { routine: created, warning: ADD_STEP_PAUSE_FAILED };
  }
  try {
    await input.removeBackend(input.item);
    return { routine: created };
  } catch {
    if (paused) return { routine: created, warning: ADD_STEP_KEPT_BOTH };
    try {
      await input.pauseGate(created.id);
      return { routine: created, warning: ADD_STEP_KEPT_BOTH };
    } catch {
      return { routine: created, warning: ADD_STEP_PAUSE_FAILED };
    }
  }
}

export function nextReadMs(input: {
  foreground: boolean;
  runningPage: boolean;
  somethingRunning: boolean;
  somethingDown?: boolean;
}): number | null {
  if (!input.foreground) return null;
  if (input.runningPage) return RUNNING_PAGE_MS;
  if (input.somethingRunning || input.somethingDown) return OPEN_RUN_MS;
  return null;
}

/** A paused result is waiting, not working. The clock follows work still in motion. */
export function openGateWork(runs: readonly AutomationRun[]): boolean {
  return runs.some((run) => run.status === 'running' || run.status === 'pausing' || run.status === 'stopping');
}

export function splitRuns(runs: readonly AutomationRun[]): { running: AutomationRun[]; results: AutomationRun[] } {
  const running: AutomationRun[] = [];
  const results: AutomationRun[] = [];
  for (const run of runs) {
    if (isOpenRun(run.status)) running.push(run);
    else results.push(run);
  }
  return { running, results };
}

export function sameRead(
  started: { gatewayId: string; token: number },
  current: { gatewayId: string; token: number },
): boolean {
  return started.gatewayId === current.gatewayId && started.token === current.token;
}

export function classifyFailure(error: unknown): 'offline' | 'error' {
  if (error instanceof TypeError) return 'offline';
  if (error instanceof GatewayHttpError) {
    if (error.status === 0 || error.status === 502 || error.status === 503 || error.status === 504) return 'offline';
    return 'error';
  }
  const message = error instanceof Error ? error.message : '';
  if (/network|fetch failed|timed out|ECONN|ENOTFOUND|Gateway not connected|The connected PC changed/i.test(message)) {
    return 'offline';
  }
  return 'error';
}

export function failureSentence(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return 'The routine list could not be read.';
}

/** A backend that did not answer, so nothing is known about its routines right now. */
export type DownBackend = Pick<ActivityCoverage, 'id' | 'label'>;

export type RoutineBoard = {
  state: 'ready' | 'old-gate';
  routines: RoutineItem[];
  running: AutomationRun[];
  results: AutomationRun[];
  unreadable: number;
  down?: DownBackend[];
};

export type HeldBoard = {
  gatewayId: string | null;
  state: 'loading' | 'ready' | 'old-gate' | 'offline' | 'error';
  error?: string;
  routines: RoutineItem[];
  running: AutomationRun[];
  results: AutomationRun[];
  unreadable: number;
  down?: DownBackend[];
};

export const EMPTY_HELD: HeldBoard = {
  gatewayId: null,
  state: 'loading',
  routines: [],
  running: [],
  results: [],
  unreadable: 0,
};

const MISSING_ROUTE = new Set([404, 405]);

async function readBackendOrEmpty(
  read: () => Promise<unknown>,
): Promise<{ rows: (RoutineEntry & { can?: unknown; prompt?: unknown })[]; down?: DownBackend[] }> {
  try {
    const raw = await read();
    const down = parseRoutineFeed(raw).backends
      .filter((backend) => backend.status === 'failed')
      .map(({ id, label }) => ({ id, label }));
    return { rows: backendRoutinesFromFeed(raw), ...(down.length ? { down } : {}) };
  } catch (error) {
    if (error instanceof GatewayHttpError && MISSING_ROUTE.has(error.status)) return { rows: [] };
    throw error;
  }
}

/**
 * One read of the routines a gateway can show.
 * An old Gate is asked only for the schedules it already has.
 */
export async function readRoutineBoard(input: {
  automations: boolean;
  transport: AutomationTransport;
  readBackendFeed: () => Promise<unknown>;
  declarations: readonly BackendDeclaration[];
}): Promise<RoutineBoard> {
  if (!input.automations) {
    const backend = await readBackendOrEmpty(input.readBackendFeed);
    return {
      state: 'old-gate',
      routines: mergeRoutines({
        gate: [],
        backend: backend.rows,
        declarations: input.declarations,
        gateSteps: false,
      }),
      running: [],
      results: [],
      unreadable: 0,
      ...(backend.down ? { down: backend.down } : {}),
    };
  }
  const client = createAutomationClient(input.transport);
  const [gate, listed, backend] = await Promise.all([
    client.list(),
    client.listRuns(),
    readBackendOrEmpty(input.readBackendFeed),
  ]);
  const split = splitRuns(listed.runs);
  return {
    state: 'ready',
    routines: mergeRoutines({
      gate,
      backend: backend.rows,
      declarations: input.declarations,
      gateSteps: true,
    }),
    running: split.running,
    results: split.results,
    unreadable: listed.unreadable,
    ...(backend.down ? { down: backend.down } : {}),
  };
}

/** Keep an answer only when it is still the read this gateway is waiting on. */
export function settleBoard(
  previous: HeldBoard,
  started: { gatewayId: string; token: number },
  current: { gatewayId: string; token: number },
  outcome: { ok: true; board: RoutineBoard } | { ok: false; error: unknown },
  offlineLine: string,
): HeldBoard {
  if (!sameRead(started, current)) return previous;
  if (outcome.ok) {
    const { down, routines } = outcome.board;
    // One that did not answer said nothing about its routines, so they stay as they were.
    const have = new Set(routines.map((item) => item.key));
    const kept = down && previous.gatewayId === current.gatewayId
      ? previous.routines.filter((item) => !have.has(item.key) && down.some((backend) => backend.id === item.backendId))
      : [];
    return {
      gatewayId: current.gatewayId,
      state: outcome.board.state,
      ...(down ? { down } : {}),
      routines: [...routines, ...kept],
      running: outcome.board.running,
      results: outcome.board.results,
      unreadable: outcome.board.unreadable,
    };
  }
  const kind = classifyFailure(outcome.error);
  const sameGateway = previous.gatewayId === current.gatewayId;
  return {
    gatewayId: current.gatewayId,
    state: kind,
    error: kind === 'offline' ? offlineLine : failureSentence(outcome.error),
    routines: sameGateway ? previous.routines : [],
    running: sameGateway ? previous.running : [],
    results: sameGateway ? previous.results : [],
    unreadable: sameGateway ? previous.unreadable : 0,
  };
}

/**
 * What this render may show. A list saved for another PC is not shown,
 * even for the frame before the next read replaces it.
 */
export function boardForGateway(
  board: HeldBoard,
  gatewayId: string | null,
  offlineLine: string,
  connected: boolean,
): HeldBoard {
  if (board.gatewayId === gatewayId) return board;
  if (!connected || gatewayId === null) return disconnectedBoard(board, gatewayId, offlineLine);
  return {
    gatewayId,
    state: 'loading',
    routines: [],
    running: [],
    results: [],
    unreadable: 0,
  };
}

/** A gateway that is not connected. Another PC's list is not kept. */
export function disconnectedBoard(previous: HeldBoard, gatewayId: string | null, offlineLine: string): HeldBoard {
  const same = previous.gatewayId !== null && previous.gatewayId === gatewayId;
  return {
    gatewayId,
    state: 'offline',
    error: offlineLine,
    routines: same ? previous.routines : [],
    running: same ? previous.running : [],
    results: same ? previous.results : [],
    unreadable: same ? previous.unreadable : 0,
  };
}
