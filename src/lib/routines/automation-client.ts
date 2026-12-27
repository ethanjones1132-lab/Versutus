import { messageFromHttpErrorBody } from '@/lib/gateway/http-error-body';
import { GatewayHttpError } from '@/lib/gateway/errors';
import {
  parseAutomationRun,
  parseGateRoutine,
  parseGateRoutines,
  parseImportRows,
  parseRunList,
  type AutomationRun,
  type AutomationStep,
  type GateRoutine,
  type ImportRow,
  type RunList,
  type When,
} from '@/lib/routines/automation-types';
import {
  parseHeadlineAsk,
  parseResults,
  type HeadlineAsk,
  type ResultPage,
} from '@/lib/routines/results';

export class AutomationRequestError extends GatewayHttpError {
  constructor(
    message: string,
    status: number,
    readonly runId: string | undefined,
    code?: string,
  ) {
    super(message, status, code);
    this.name = 'AutomationRequestError';
  }
}

export type RoutineDraft = {
  name: string;
  steps: { prompt: string; botId?: string; backendId?: string }[];
  when: When;
  notify?: boolean;
  paused?: boolean;
  clientId?: string;
};

export type AutomationTransport = {
  request(method: string, path: string, body?: unknown): Promise<unknown>;
};

/** A fetch that returns the HTTP response, the shape `gatewayFetch` already has. */
export type ResponseFetch = (path: string, init?: RequestInit) => Promise<Response>;

function pathId(id: string): string {
  return encodeURIComponent(id);
}

function errorRunId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const error = 'error' in value ? value.error : undefined;
  if (!error || typeof error !== 'object' || !('runId' in error)) return undefined;
  return typeof error.runId === 'string' && error.runId ? error.runId : undefined;
}

function errorCode(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || !('error' in value)) return undefined;
  const error = value.error;
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

export function transportFromFetch(fetch: ResponseFetch): AutomationTransport {
  return {
    async request(method, path, body) {
      let response: Response;
      try {
        response = await fetch(path, {
          method,
          headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (error) {
        throw error;
      }
      const text = await response.text();
      let parsed: unknown = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
      }
      if (!response.ok) {
        throw new AutomationRequestError(
          messageFromHttpErrorBody(text, response.status),
          response.status,
          errorRunId(parsed),
          errorCode(parsed),
        );
      }
      return parsed ?? {};
    },
  };
}

export function createAutomationClient(transport: AutomationTransport) {
  async function one(path: string): Promise<AutomationRun> {
    const run = parseAutomationRun(await transport.request('GET', path));
    if (!run) throw new AutomationRequestError('That result is not on this PC.', 404, undefined);
    return run;
  }

  return {
    async list(): Promise<GateRoutine[]> {
      return parseGateRoutines(await transport.request('GET', '/v1/automations'));
    },
    async get(id: string): Promise<GateRoutine> {
      const routine = parseGateRoutine(await transport.request('GET', `/v1/automations/${pathId(id)}`));
      if (!routine) throw new AutomationRequestError('That routine is not on this PC.', 404, undefined);
      return routine;
    },
    async create(draft: RoutineDraft): Promise<GateRoutine> {
      const routine = parseGateRoutine(await transport.request('POST', '/v1/automations', draft));
      if (!routine) throw new AutomationRequestError('The routine could not be saved.', 500, undefined);
      return routine;
    },
    async update(id: string, patch: Partial<RoutineDraft>): Promise<GateRoutine> {
      const routine = parseGateRoutine(await transport.request('PATCH', `/v1/automations/${pathId(id)}`, patch));
      if (!routine) throw new AutomationRequestError('The routine could not be saved.', 500, undefined);
      return routine;
    },
    async remove(id: string): Promise<{ removed: true }> {
      await transport.request('DELETE', `/v1/automations/${pathId(id)}`);
      return { removed: true };
    },
    async importMany(routines: RoutineDraft[]): Promise<ImportRow[]> {
      return parseImportRows(await transport.request('POST', '/v1/automations/import', { routines }));
    },
    async run(id: string, input?: string): Promise<AutomationRun> {
      const body = input === undefined ? {} : { input };
      const run = parseAutomationRun(await transport.request('POST', `/v1/automations/${pathId(id)}/run`, body));
      if (!run) throw new AutomationRequestError('The routine could not be started.', 500, undefined);
      return run;
    },
    async pause(id: string): Promise<GateRoutine> {
      const routine = parseGateRoutine(await transport.request('POST', `/v1/automations/${pathId(id)}/pause`, {}));
      if (!routine) throw new AutomationRequestError('The routine could not be paused.', 500, undefined);
      return routine;
    },
    async resume(id: string): Promise<GateRoutine> {
      const routine = parseGateRoutine(await transport.request('POST', `/v1/automations/${pathId(id)}/resume`, {}));
      if (!routine) throw new AutomationRequestError('The routine could not be resumed.', 500, undefined);
      return routine;
    },
    async runsFor(id: string, limit?: number): Promise<AutomationRun[]> {
      const query = limit === undefined ? '' : `?limit=${encodeURIComponent(String(limit))}`;
      return parseRunList(await transport.request('GET', `/v1/automations/${pathId(id)}/runs${query}`)).runs;
    },
    async listRuns(limit?: number): Promise<RunList> {
      const query = limit === undefined ? '' : `?limit=${encodeURIComponent(String(limit))}`;
      return parseRunList(await transport.request('GET', `/v1/automation-runs${query}`));
    },
    async results(input: { limit?: number; before?: number; beforeId?: string; routine?: string } = {}): Promise<ResultPage> {
      const query: string[] = [];
      if (input.limit !== undefined) query.push(`limit=${encodeURIComponent(String(input.limit))}`);
      if (input.before !== undefined) query.push(`before=${encodeURIComponent(String(input.before))}`);
      if (input.beforeId !== undefined) query.push(`beforeId=${encodeURIComponent(input.beforeId)}`);
      if (input.routine !== undefined) query.push(`routine=${encodeURIComponent(input.routine)}`);
      const suffix = query.length ? `?${query.join('&')}` : '';
      return parseResults(await transport.request('GET', `/v1/results${suffix}`));
    },
    async askHeadlines(keys: readonly string[], on: boolean): Promise<HeadlineAsk> {
      return parseHeadlineAsk(await transport.request('PUT', '/v1/results/ask', {
        routines: [...keys],
        on,
      }));
    },
    async tryIt(draft: { name: string; steps: AutomationStep[]; input?: string }): Promise<AutomationRun> {
      const run = parseAutomationRun(await transport.request('POST', '/v1/automation-runs', draft));
      if (!run) throw new AutomationRequestError('The routine could not be started.', 500, undefined);
      return run;
    },
    readRun(id: string): Promise<AutomationRun> {
      return one(`/v1/automation-runs/${pathId(id)}`);
    },
    async pauseRun(id: string): Promise<AutomationRun> {
      const run = parseAutomationRun(await transport.request('POST', `/v1/automation-runs/${pathId(id)}/pause`, {}));
      if (!run) throw new AutomationRequestError('The routine could not be paused.', 500, undefined);
      return run;
    },
    async resumeRun(id: string): Promise<AutomationRun> {
      const run = parseAutomationRun(await transport.request('POST', `/v1/automation-runs/${pathId(id)}/resume`, {}));
      if (!run) throw new AutomationRequestError('The routine could not be resumed.', 500, undefined);
      return run;
    },
    async stopRun(id: string): Promise<AutomationRun> {
      const run = parseAutomationRun(await transport.request('POST', `/v1/automation-runs/${pathId(id)}/stop`, {}));
      if (!run) throw new AutomationRequestError('The routine could not be stopped.', 500, undefined);
      return run;
    },
    async retryRun(id: string): Promise<AutomationRun> {
      const run = parseAutomationRun(await transport.request('POST', `/v1/automation-runs/${pathId(id)}/retry`, {}));
      if (!run) throw new AutomationRequestError('The routine could not be continued.', 500, undefined);
      return run;
    },
  };
}

export type AutomationClient = ReturnType<typeof createAutomationClient>;
