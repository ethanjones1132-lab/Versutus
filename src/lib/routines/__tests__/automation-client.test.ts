import { GatewayHttpError } from '@/lib/gateway/errors';
import {
  AutomationRequestError,
  createAutomationClient,
  transportFromFetch,
  type AutomationTransport,
} from '@/lib/routines/automation-client';

const routine = {
  id: 'routine-1',
  name: 'Sort the invoices',
  steps: [{ id: 'step-1', prompt: 'File what arrived' }],
  when: { kind: 'tap' },
  notify: true,
  paused: false,
  nextRunAt: null,
};

const run = {
  id: 'run-1',
  routineId: 'routine-1',
  name: 'Sort the invoices',
  status: 'running',
  at: 0,
  steps: [{ id: 'step-1', status: 'running', text: 'Filing' }],
};

function scripted(answer: (method: string, path: string, body: unknown) => unknown): {
  transport: AutomationTransport;
  calls: { method: string; path: string; body: unknown }[];
} {
  const calls: { method: string; path: string; body: unknown }[] = [];
  return {
    calls,
    transport: {
      async request(method, path, body) {
        calls.push({ method, path, body });
        return answer(method, path, body);
      },
    },
  };
}

describe('automation client', () => {
  it('reads the list, starts a routine, and keeps a refused run id', async () => {
    const { transport, calls } = scripted((method, path) => {
      if (method === 'GET' && path === '/v1/automations') return { routines: [routine, { id: 'bad' }] };
      if (method === 'POST' && path === '/v1/automations/routine-1/run') return run;
      if (method === 'POST' && path === '/v1/automations/routine%201/run') {
        throw new AutomationRequestError('This routine is already running.', 409, 'run-9');
      }
      throw new Error(`${method} ${path}`);
    });
    const client = createAutomationClient(transport);
    const listed = await client.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe('routine-1');
    await client.run('routine-1');
    expect(calls[1]).toEqual({ method: 'POST', path: '/v1/automations/routine-1/run', body: {} });
    await client.run('routine-1', 'today');
    expect(calls[2]?.body).toEqual({ input: 'today' });
    await expect(client.run('routine 1')).rejects.toMatchObject({ status: 409, runId: 'run-9' });
  });

  it('counts unreadable results and deletes by repeating the removal', async () => {
    const { transport, calls } = scripted((_method, path) => {
      if (path === '/v1/automation-runs?limit=10') return { runs: [run], unreadable: 2 };
      if (path === '/v1/automations/routine-1/runs') return { runs: [run] };
      if (path === '/v1/automations/routine-1') return { removed: true };
      throw new Error(path);
    });
    const client = createAutomationClient(transport);
    await expect(client.listRuns(10)).resolves.toMatchObject({ unreadable: 2, runs: [{ id: 'run-1' }] });
    await expect(client.runsFor('routine-1')).resolves.toHaveLength(1);
    await expect(client.remove('routine-1')).resolves.toEqual({ removed: true });
    expect(calls.map((call) => call.method)).toEqual(['GET', 'GET', 'DELETE']);
  });

  it('refuses a result the PC did not actually return', async () => {
    const client = createAutomationClient({
      async request() {
        return { id: 'run-1', name: 'Draft', status: 'nope' };
      },
    });
    await expect(client.readRun('run-1')).rejects.toThrow('That result is not on this PC.');
  });
});

describe('fetch transport', () => {
  it('sends JSON and keeps a network failure as a network failure', async () => {
    const bodies: string[] = [];
    const transport = transportFromFetch(async (_path, init) => {
      bodies.push(String(init?.body));
      return new Response(JSON.stringify(routine), { status: 200 });
    });
    await expect(transport.request('POST', '/v1/automations', { name: 'Sort the invoices' })).resolves.toMatchObject({
      id: 'routine-1',
    });
    expect(bodies[0]).toContain('Sort the invoices');

    const down = transportFromFetch(async () => {
      throw new TypeError('network down');
    });
    await expect(down.request('GET', '/v1/automations')).rejects.toBeInstanceOf(TypeError);
  });

  it('reads the run id from a refusal', async () => {
    const transport = transportFromFetch(async () => new Response(JSON.stringify({
      error: { message: 'This routine is already running.', runId: 'run-4' },
    }), { status: 409 }));
    await expect(transport.request('POST', '/v1/automations/routine-1/run', {})).rejects.toMatchObject({
      name: 'AutomationRequestError',
      status: 409,
      runId: 'run-4',
      message: 'This routine is already running.',
    });
    await expect(transport.request('POST', '/v1/automations/routine-1/run', {})).rejects.toBeInstanceOf(GatewayHttpError);
  });
});
