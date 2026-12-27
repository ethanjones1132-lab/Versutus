/**
 * The Gate's routine records, parsed at the boundary.
 * One bad row is left out. A body that is not a list at all is refused.
 */

export type When =
  | { kind: 'tap' }
  | { kind: 'cron'; cron: string };

export type StepStatus = 'waiting' | 'running' | 'done' | 'failed' | 'stopped';

export type RunStatus =
  | 'running'
  | 'pausing'
  | 'paused'
  | 'stopping'
  | 'done'
  | 'failed'
  | 'stopped'
  | 'interrupted';

export type AutomationStep = {
  id: string;
  prompt: string;
  botId?: string;
  backendId?: string;
};

export type GateRoutine = {
  id: string;
  name: string;
  steps: AutomationStep[];
  when: When;
  notify: boolean;
  paused: boolean;
  createdAt?: string;
  updatedAt?: string;
  nextRunAt: string | null;
  lastRunId?: string;
  clientId?: string;
  /** True when a new run is asked to open with a headline. Absent on an older Gate means true. */
  headline?: boolean;
};

export type RunStep = {
  id: string;
  prompt?: string;
  botId?: string;
  backendId?: string;
  status: StepStatus;
  turnId?: string;
  sessionId?: string;
  text?: string;
  startedAt?: string;
  endedAt?: string;
  error?: string;
};

export type AutomationRun = {
  id: string;
  routineId: string | null;
  name: string;
  status: RunStatus;
  startedAt?: string;
  endedAt?: string | null;
  late?: boolean;
  input?: string;
  error?: string;
  at: number;
  steps: RunStep[];
  /** The list keeps only the end of the last answer. A single result omits this. */
  answer?: string;
};

export type RunList = {
  runs: AutomationRun[];
  unreadable: number;
};

export type ImportRow = {
  clientId: string;
  status: 'created' | 'kept' | 'removed' | 'refused';
  id?: string;
  /** Why the PC could not keep it, in its words. */
  message?: string;
};

export class AutomationParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AutomationParseError';
  }
}

const LIST_UNREADABLE = 'The routine list on this PC could not be read.';
const RESULTS_UNREADABLE = 'The results on this PC could not be read.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function isStepStatus(value: unknown): value is StepStatus {
  return value === 'waiting' || value === 'running' || value === 'done' || value === 'failed' || value === 'stopped';
}

function isRunStatus(value: unknown): value is RunStatus {
  return value === 'running'
    || value === 'pausing'
    || value === 'paused'
    || value === 'stopping'
    || value === 'done'
    || value === 'failed'
    || value === 'stopped'
    || value === 'interrupted';
}

function isImportStatus(value: unknown): value is ImportRow['status'] {
  return value === 'created' || value === 'kept' || value === 'removed' || value === 'refused';
}

export function isOpenRun(status: RunStatus): boolean {
  return status === 'running' || status === 'pausing' || status === 'paused' || status === 'stopping';
}

function optionalId(value: unknown): string | undefined {
  return text(value);
}

function parseWhen(value: unknown): When | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'tap') return { kind: 'tap' };
  const cron = text(value.cron);
  if (value.kind === 'cron' && cron) return { kind: 'cron', cron };
  return null;
}

function parseStep(value: unknown): AutomationStep | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const prompt = text(value.prompt);
  if (!id || !prompt) return null;
  const step: AutomationStep = { id, prompt };
  const botId = optionalId(value.botId);
  const backendId = optionalId(value.backendId);
  if (botId) step.botId = botId;
  if (backendId) step.backendId = backendId;
  return step;
}

export function parseGateRoutine(value: unknown): GateRoutine | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const name = text(value.name);
  const when = parseWhen(value.when);
  if (!id || !name || !when || !Array.isArray(value.steps)) return null;
  const steps: AutomationStep[] = [];
  for (const raw of value.steps) {
    const step = parseStep(raw);
    if (step) steps.push(step);
  }
  if (steps.length === 0) return null;
  const routine: GateRoutine = {
    id,
    name,
    steps,
    when,
    notify: value.notify !== false,
    paused: value.paused === true,
    nextRunAt: text(value.nextRunAt) ?? null,
  };
  const createdAt = text(value.createdAt);
  const updatedAt = text(value.updatedAt);
  const lastRunId = optionalId(value.lastRunId);
  const clientId = optionalId(value.clientId);
  if (createdAt) routine.createdAt = createdAt;
  if (updatedAt) routine.updatedAt = updatedAt;
  if (lastRunId) routine.lastRunId = lastRunId;
  if (clientId) routine.clientId = clientId;
  routine.headline = typeof value.headline === 'boolean' ? value.headline : true;
  return routine;
}

export function parseGateRoutines(value: unknown): GateRoutine[] {
  if (!isRecord(value) || !Array.isArray(value.routines)) {
    throw new AutomationParseError(LIST_UNREADABLE);
  }
  const routines: GateRoutine[] = [];
  for (const raw of value.routines) {
    const routine = parseGateRoutine(raw);
    if (routine) routines.push(routine);
  }
  return routines;
}

function parseRunStep(value: unknown): RunStep | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  if (!id || !isStepStatus(value.status)) return null;
  const step: RunStep = { id, status: value.status };
  const prompt = text(value.prompt);
  const botId = optionalId(value.botId);
  const backendId = optionalId(value.backendId);
  const turnId = optionalId(value.turnId);
  const sessionId = optionalId(value.sessionId);
  const body = typeof value.text === 'string' ? value.text : undefined;
  const startedAt = text(value.startedAt);
  const endedAt = text(value.endedAt);
  const error = text(value.error);
  if (prompt) step.prompt = prompt;
  if (botId) step.botId = botId;
  if (backendId) step.backendId = backendId;
  if (turnId) step.turnId = turnId;
  if (sessionId) step.sessionId = sessionId;
  if (body !== undefined) step.text = body;
  if (startedAt) step.startedAt = startedAt;
  if (endedAt) step.endedAt = endedAt;
  if (error) step.error = error;
  return step;
}

export function parseAutomationRun(value: unknown): AutomationRun | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const name = text(value.name);
  if (!id || !name || !isRunStatus(value.status)) return null;
  const steps: RunStep[] = [];
  if (Array.isArray(value.steps)) {
    for (const raw of value.steps) {
      const step = parseRunStep(raw);
      if (step) steps.push(step);
    }
  }
  const at = typeof value.at === 'number' && Number.isInteger(value.at) && value.at >= 0 ? value.at : 0;
  const routineId = value.routineId === null ? null : text(value.routineId) ?? null;
  const run: AutomationRun = { id, routineId, name, status: value.status, at, steps };
  const startedAt = text(value.startedAt);
  const endedAt = value.endedAt === null ? null : text(value.endedAt);
  const input = typeof value.input === 'string' ? value.input : undefined;
  const error = text(value.error);
  const answer = typeof value.answer === 'string' ? value.answer : undefined;
  if (startedAt) run.startedAt = startedAt;
  if (endedAt !== undefined) run.endedAt = endedAt;
  if (value.late === true) run.late = true;
  if (input !== undefined) run.input = input;
  if (error) run.error = error;
  if (answer !== undefined) run.answer = answer;
  return run;
}

export function parseRunList(value: unknown): RunList {
  if (!isRecord(value) || !Array.isArray(value.runs)) {
    throw new AutomationParseError(RESULTS_UNREADABLE);
  }
  const runs: AutomationRun[] = [];
  for (const raw of value.runs) {
    const run = parseAutomationRun(raw);
    if (run) runs.push(run);
  }
  const unreadable = typeof value.unreadable === 'number'
    && Number.isInteger(value.unreadable)
    && value.unreadable >= 0
    ? value.unreadable
    : 0;
  return { runs, unreadable };
}

export function parseImportRows(value: unknown): ImportRow[] {
  if (!isRecord(value) || !Array.isArray(value.results)) {
    throw new AutomationParseError(LIST_UNREADABLE);
  }
  const rows: ImportRow[] = [];
  for (const raw of value.results) {
    if (!isRecord(raw) || !isImportStatus(raw.status)) continue;
    const clientId = text(raw.clientId);
    if (!clientId) continue;
    const row: ImportRow = { clientId, status: raw.status };
    const id = optionalId(raw.id);
    if (id) row.id = id;
    const message = text(raw.message);
    if (message) row.message = message;
    rows.push(row);
  }
  return rows;
}
