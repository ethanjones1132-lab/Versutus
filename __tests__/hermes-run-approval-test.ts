import { HermesGatewayClient } from '@/lib/gateway/client';
import { ManifestClient } from '@/lib/gateway/manifest-client';
import { GatewayHttpError } from '@/lib/gateway/errors';
import { executeRun, readRunEventFrame, runEventPreview, runNeedsApproval, type RunCapableClient } from '@/lib/gateway/runs';
import { installStreamingFetch, resetStreamingFetchForTests } from '@/lib/net/streaming-fetch';
import type { GatewayIdentity } from '@/lib/portal/identify';
import type { GatewayProfile, RunEvent, RunStatus } from '@/lib/gateway/types';

// The shapes the installed Hermes writes (api_server_runs.py): the event name is
// `event`, never `type`, and everything else sits beside it.
const request = (id: string, extra: Record<string, unknown> = {}) => ({
  event: 'approval.request',
  run_id: 'run-1',
  timestamp: 1766600000.5,
  request_id: id,
  execution_generation: 3,
  command: `rm ${id}`,
  description: `delete ${id}`,
  choices: ['once', 'session', 'always', 'deny'],
  seq: id === 'a' ? 1 : 2,
  ...extra,
});

const frame = (value: unknown) => readRunEventFrame(value) as RunEvent;

/** A fake run: each status read takes the next entry, the last one repeats. */
function fake(options: {
  statuses: (string | Partial<RunStatus>)[];
  /** Frames for each stream attempt; `open: true` keeps the socket up after them. */
  streams?: { frames: unknown[]; open?: boolean }[];
  answer?: (call: number) => void;
}) {
  let read = 0;
  let stream = 0;
  const answers: unknown[][] = [];
  const client: RunCapableClient = {
    startRun: async () => ({ run_id: 'run-1', status: 'queued' }),
    getRunStatus: async () => {
      const next = options.statuses[Math.min(read++, options.statuses.length - 1)];
      return typeof next === 'string' ? { run_id: 'run-1', status: next } : ({ run_id: 'run-1', ...next } as RunStatus);
    },
    streamRunEvents: async (_id, onEvent) => {
      const current = options.streams?.[Math.min(stream++, (options.streams?.length ?? 1) - 1)];
      for (const value of current?.frames ?? []) onEvent(frame(value));
      if (current?.open) await new Promise(() => {});
    },
    resolveApproval: async (...args) => {
      answers.push(args);
      options.answer?.(answers.length);
    },
    stopRun: async () => undefined,
  };
  return { client, answers };
}

const sleep = async () => undefined;

describe('Hermes run event frames', () => {
  test('a string event and no type is read as the type, the rest as data', () => {
    expect(readRunEventFrame(request('a'))).toEqual({
      type: 'approval.request',
      data: expect.objectContaining({ request_id: 'a', execution_generation: 3, command: 'rm a' }),
      timestamp: 1766600000500,
      sequence: 1,
    });
    const typed = { type: 'run.delta', data: { text: 'x' } };
    expect(readRunEventFrame(typed)).toBe(typed);
    for (const bad of [null, 'x', [], {}, { event: 4 }, { data: { type: 'x' } }]) {
      expect(readRunEventFrame(bad)).toBeNull();
    }
  });

  test('a request needs approval, an answer to one does not', () => {
    expect(runNeedsApproval('approval.request')).toBe(true);
    expect(runNeedsApproval('approval.responded')).toBe(false);
    expect(runNeedsApproval('approval.settled')).toBe(false);
  });

  test('a preview reads Hermes words, not JSON', () => {
    expect(runEventPreview(frame({ event: 'message.delta', delta: 'Hel' }))).toBe('Hel');
    expect(runEventPreview(frame({ event: 'run.completed', output: 'All done', completed: true }))).toBe('All done');
    expect(runEventPreview(frame({ event: 'tool.started', tool: 'terminal', preview: 'ls -la' }))).toBe('ls -la');
    expect(runEventPreview(frame(request('a')))).toBe('rm a');
  });
});

describe('both clients', () => {
  const profile: GatewayProfile = { id: 'g1', name: 'G', url: 'http://gate.test:8760', kind: 'custom', token: 'k', createdAt: 0 };
  const identity = {
    kind: 'custom', kindLabel: 'Gate',
    auth: { schemes: ['bearer'], requiresToken: true },
    manifest: { endpoints: { runs: '/v1/runs' } },
  } as unknown as GatewayIdentity;
  const hermes = () => new HermesGatewayClient(profile);
  const manifest = () => new ManifestClient(profile, identity);

  afterEach(() => resetStreamingFetchForTests());

  test.each([['hermes', hermes], ['manifest', manifest]] as const)('%s delivers a Hermes frame', async (_n, make) => {
    installStreamingFetch(async () => new Response(`data: ${JSON.stringify(request('a'))}\n\n`, { status: 200 }));
    const seen: RunEvent[] = [];
    await make().streamRunEvents('run-1', (event) => seen.push(event));
    expect(seen.map((event) => event.type)).toEqual(['approval.request']);
  });

  async function posted(client: HermesGatewayClient | ManifestClient, ...args: Parameters<HermesGatewayClient['resolveApproval']>) {
    const fetchMock = jest.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const real = global.fetch;
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      await client.resolveApproval(...args);
    } finally {
      global.fetch = real;
    }
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    return JSON.parse(init.body) as Record<string, unknown>;
  }
  const identityA = { requestId: 'a', executionGeneration: 3 };

  test('the Gate is sent approved, choice and the identity that was seen', async () => {
    expect(await posted(manifest(), 'run-1', true, undefined, identityA)).toEqual({
      approved: true, choice: 'once', request_id: 'a', execution_generation: 3,
    });
    expect(await posted(manifest(), 'run-1', false)).toEqual({ approved: false, choice: 'deny' });
  });

  test('a direct Hermes with an execution generation gets exactly the three fields it accepts', async () => {
    expect(await posted(hermes(), 'run-1', true, 'ok', identityA)).toEqual({
      choice: 'once', request_id: 'a', execution_generation: 3,
    });
    expect(await posted(hermes(), 'run-1', false, undefined, { requestId: 'b' })).toEqual({
      approved: false, choice: 'deny', request_id: 'b',
    });
  });
});

describe('driving a Hermes approval', () => {
  test('a request on a stream that stays open is asked, and answered with its own identity', async () => {
    const { client, answers } = fake({
      statuses: ['running', { status: 'waiting_for_approval', approval: request('a') }, 'completed'],
      streams: [{ frames: [request('a')], open: true }],
    });
    const asked = jest.fn(async () => ({ approved: true }));
    const outcome = await executeRun(client, 'p', { onApprovalRequired: asked, sleep, maxWallClockMs: 2000 });
    expect(asked).toHaveBeenCalledWith('run-1', 'p', undefined, { command: 'rm a', summary: 'delete a' }, { requestKey: 'a|3' });
    expect(answers).toEqual([['run-1', true, undefined, { requestId: 'a', executionGeneration: 3 }]]);
    expect(outcome.status).toBe('completed');
  });

  test('the authority status lists the request as pending_controls, by prompt_id', async () => {
    const { client, answers } = fake({
      statuses: [
        { status: 'waiting_for_approval', pending_controls: [{ kind: 'approval', prompt_id: 'p1', execution_generation: 7, command: 'ls' }] },
        'completed',
      ],
    });
    await executeRun(client, 'p', { onApprovalRequired: async () => ({ approved: false }), sleep });
    expect(answers[0]?.[3]).toEqual({ requestId: 'p1', executionGeneration: 7 });
  });

  test('two requests in one run are asked one at a time, each with its own identity', async () => {
    const { client, answers } = fake({
      // Hermes pops the status back to running after any answer, even with one still waiting.
      statuses: ['running', { status: 'waiting_for_approval', approval: request('a') }, 'running', 'running', 'completed'],
      streams: [
        { frames: [request('a')], open: true },
        { frames: [request('a'), { event: 'approval.responded', run_id: 'run-1', request_id: 'a', seq: 3 }, request('b')], open: true },
      ],
    });
    const keys: unknown[] = [];
    await executeRun(client, 'p', {
      onApprovalRequired: async (_r, _p, _c, _d, ask) => { keys.push(ask?.requestKey); return { approved: true }; },
      sleep, maxWallClockMs: 2000,
    });
    expect(keys).toEqual(['a|3', 'b|3']);
    expect(answers.map((args) => args[3])).toEqual([
      { requestId: 'a', executionGeneration: 3 },
      { requestId: 'b', executionGeneration: 3 },
    ]);
  });

  test('409 says nothing is waiting: the status is read and the run goes on', async () => {
    const { client, answers } = fake({
      statuses: [{ status: 'waiting_for_approval', approval: request('a') }, { status: 'waiting_for_approval', approval: request('a') }, 'completed'],
      answer: () => { throw new GatewayHttpError('hermes: Run has no pending approval', 409); },
    });
    const asked = jest.fn(async () => ({ approved: true }));
    const outcome = await executeRun(client, 'p', { onApprovalRequired: asked, sleep });
    expect(asked).toHaveBeenCalledTimes(1);
    expect(answers).toHaveLength(1);
    expect(outcome.status).toBe('completed');
  });

  test('any other refusal is asked again with the reason, once per decision', async () => {
    const { client, answers } = fake({
      statuses: [{ status: 'waiting_for_approval', approval: request('a') }, 'completed'],
      answer: (call) => { if (call === 1) throw new GatewayHttpError('hermes: invalid_params', 400); },
    });
    const asks: unknown[] = [];
    await executeRun(client, 'p', {
      onApprovalRequired: async (_r, _p, _c, _d, ask) => { asks.push(ask?.refusal); return { approved: true }; },
      sleep,
    });
    expect(asks).toEqual([undefined, { reason: 'invalid_params', approved: true, feedback: undefined }]);
    expect(answers).toHaveLength(2);
  });

  test('leaving a refused request stops asking and reports the run unconfirmed', async () => {
    const { client, answers } = fake({
      statuses: [{ status: 'waiting_for_approval', approval: request('a') }],
      answer: () => { throw new GatewayHttpError('hermes: no', 400); },
    });
    let count = 0;
    const outcome = await executeRun(client, 'p', {
      onApprovalRequired: async () => (++count === 1 ? { approved: true } : { approved: false, leave: true }),
      sleep,
    });
    expect(answers).toHaveLength(1);
    expect(outcome.unresolved).toBe(true);
    expect(outcome.error).toContain('Hermes didn’t take your answer');
  });

  test('a lost request keeps today’s behaviour: read the status, ask again if it still waits', async () => {
    const { client, answers } = fake({
      statuses: [{ status: 'waiting_for_approval', approval: request('a') }, { status: 'waiting_for_approval', approval: request('a') }, 'completed'],
      answer: (call) => { if (call === 1) throw new TypeError('Network request failed'); },
    });
    const asks: unknown[] = [];
    await executeRun(client, 'p', {
      onApprovalRequired: async (_r, _p, _c, _d, ask) => { asks.push(ask?.refusal); return { approved: true }; },
      sleep,
    });
    expect(asks).toEqual([undefined, undefined]);
    expect(answers).toHaveLength(2);
  });

  test('token deltas are not handed on to the Activity preview', async () => {
    const { client } = fake({
      statuses: ['running', 'completed'],
      streams: [{ frames: [{ event: 'message.delta', run_id: 'run-1', delta: 'a' }, { event: 'tool.started', run_id: 'run-1', tool: 'x' }] }],
    });
    const types: string[] = [];
    await executeRun(client, 'p', {
      onApprovalRequired: async () => ({ approved: true }),
      onEvent: (event) => types.push(event.type),
      sleep,
    });
    expect(types).toEqual(['tool.started']);
  });
});
