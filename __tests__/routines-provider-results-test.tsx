import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { RoutinesProvider, useRoutines, type RoutinesValue } from '@/context/routines-provider';
import type { HeadlineAsk, ResultRow } from '@/lib/routines/results';

type Handler = (path: string, init?: RequestInit) => Response | Promise<Response>;

let handler: Handler = () => json({});

const gatewayFetch = jest.fn((path: string, init?: RequestInit) => Promise.resolve().then(() => handler(path, init)));

const mockGateway = {
  activeGateway: { id: 'pc-a', name: 'Alpha', token: 'a' } as { id: string; name: string; token: string } | null,
  status: 'connected' as 'connected' | 'connecting' | 'offline',
  activeManifest: {
    endpoints: { automations: '/v1/automations' },
    backends: [],
  } as { endpoints?: Record<string, string>; backends?: unknown[] } | null,
  gatewayFetch,
  botJobs: {},
};

jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => true }));
jest.mock('@/lib/notifications/routine-sync', () => ({
  cancelRoutineNotification: jest.fn(),
  syncRoutineNotification: jest.fn(),
}));
jest.mock('@/lib/gateway/workflows', () => ({
  loadWorkflows: async () => [],
  workflowRevision: () => 0,
  workflowStorage: { getItem: async () => null, setItem: async () => undefined },
}));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function board(path: string, init?: RequestInit): Response | null {
  const route = path.split('?')[0];
  if (route === '/v1/automations') return json({ routines: [] });
  if (route === '/v1/automation-runs') return json({ runs: [], unreadable: 0 });
  if (route === '/v1/routines') return json({ generatedAt: '2026-12-26T12:00:00.000Z', backends: [], routines: [] });
  if (route === '/v1/results/ask' && init?.method === 'PUT') return json({ changed: [], failed: [] });
  return null;
}

function resultRow(id: string, at: number): ResultRow {
  return {
    id,
    routine: `backend:hermes:${id}`,
    name: 'Check inventory',
    backendId: 'hermes',
    startedAt: at,
    endedAt: at + 60_000,
    end: 'finished',
    headline: `Result ${id}.`,
    open: { page: 'own', id: `session-${id}` },
  };
}

let seen: RoutinesValue;
let tree: ReactTestRenderer | null = null;

function Probe() {
  const value = useRoutines();
  useEffect(() => {
    seen = value;
  }, [value]);
  return null;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(): Promise<void> {
  await act(async () => {
    tree = create(
      <RoutinesProvider>
        <Probe />
      </RoutinesProvider>,
    );
  });
  await flush();
}

async function rerender(): Promise<void> {
  await act(async () => {
    tree?.update(
      <RoutinesProvider>
        <Probe />
      </RoutinesProvider>,
    );
  });
}

beforeEach(() => {
  mockGateway.activeGateway = { id: 'pc-a', name: 'Alpha', token: 'a' };
  mockGateway.status = 'connected';
  mockGateway.activeManifest = { endpoints: { automations: '/v1/automations' }, backends: [] };
  gatewayFetch.mockClear();
  handler = (path, init) => board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
});

afterEach(async () => {
  if (tree) {
    await act(async () => {
      tree?.unmount();
    });
    tree = null;
  }
});

describe('routines provider results', () => {
  it('a 404 on results gives null for an old Gate', async () => {
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) return json({ error: 'Not Found' }, 404);
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();
    expect(seen.state).toBe('ready');
    expect(seen.everyResult).toBeNull();
  });

  it('says whether the PC has answered, and keeps rows when a later read fails', async () => {
    let answer!: (response: Response) => void;
    let refuse = false;
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) {
        return refuse ? json({ error: 'busy' }, 500) : new Promise((resolve) => { answer = resolve; });
      }
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();
    expect(seen.resultsRead).toBe('loading');
    await act(async () => { answer(json({ error: 'busy' }, 500)); });
    await flush();
    expect(seen.resultsRead).toBe('failed');
    await act(async () => { void seen.refresh(); });
    await flush();
    await act(async () => { answer(json({ results: [resultRow('a', 1000)], more: false, unreadable: 0 })); });
    await flush();
    expect(seen.resultsRead).toBe('ready');
    refuse = true;
    await act(async () => { await seen.refresh(); });
    expect(seen.resultsRead).toBe('ready');
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['a']);
  });

  it('a connecting or new PC is empty, never the old Gate or an old PC’s rows', async () => {
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) return json({ results: [resultRow('a', 1000)], more: false, unreadable: 0 });
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['a']);

    mockGateway.activeGateway = { id: 'pc-b', name: 'Beta', token: 'b' };
    mockGateway.status = 'connecting';
    await rerender();
    await flush();
    expect(seen.everyResult).toEqual([]);
  });

  it('changing PC clears the rows at once, before the next PC answers', async () => {
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) return json({ results: [resultRow('a', 1000)], more: false, unreadable: 0 });
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['a']);

    let answerB!: (response: Response) => void;
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) return new Promise((resolve) => { answerB = resolve; });
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    mockGateway.activeGateway = { id: 'pc-b', name: 'Beta', token: 'b' };
    await rerender();
    expect(seen.everyResult).toEqual([]);

    await act(async () => {
      answerB(json({ results: [resultRow('b', 2000)], more: false, unreadable: 0 }));
    });
    await flush();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['b']);
  });

  it('drops an old PC’s in-flight result and its late 404', async () => {
    let answerA!: (response: Response) => void;
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) return new Promise((resolve) => { answerA = resolve; });
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();

    handler = (path, init) => {
      if (path.startsWith('/v1/results')) return json({ results: [resultRow('b', 2000)], more: false, unreadable: 0 });
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    mockGateway.activeGateway = { id: 'pc-b', name: 'Beta', token: 'b' };
    await rerender();
    await flush();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['b']);

    await act(async () => {
      answerA(json({ results: [resultRow('a', 1000)], more: false, unreadable: 0 }));
    });
    await flush();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['b']);
  });

  it('drops a late 404 from the old PC instead of making the new PC look like an old Gate', async () => {
    let answerA!: (response: Response) => void;
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) return new Promise((resolve) => { answerA = resolve; });
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();

    handler = (path, init) => {
      if (path.startsWith('/v1/results')) return json({ results: [resultRow('b', 2000)], more: false, unreadable: 0 });
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    mockGateway.activeGateway = { id: 'pc-b', name: 'Beta', token: 'b' };
    await rerender();
    await flush();

    await act(async () => {
      answerA(json({ error: 'Not Found' }, 404));
    });
    await flush();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['b']);
  });

  it('loads the next page and stops when the Gate says there is no more', async () => {
    const requests: string[] = [];
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) {
        requests.push(path);
        if (path.includes('before=')) {
          return json({ results: [resultRow('2', 500)], more: false, unreadable: 0 });
        }
        return json({ results: [resultRow('1', 1000)], more: true, unreadable: 0 });
      }
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['1']);

    let loaded = false;
    await act(async () => {
      loaded = await seen.moreResults();
    });
    await flush();
    expect(loaded).toBe(true);
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['1', '2']);
    expect(requests[1]).toBe('/v1/results?limit=60&before=1000&beforeId=1');

    const count = requests.length;
    let again = true;
    await act(async () => {
      again = await seen.moreResults();
    });
    expect(again).toBe(false);
    expect(requests).toHaveLength(count);
  });

  it('keeps loaded older rows when the same PC refreshes its first page', async () => {
    let latest = [resultRow('a', 2000), resultRow('b', 1000)];
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) {
        if (path.includes('before=')) return json({ results: [resultRow('c', 500)], more: false, unreadable: 0 });
        return json({ results: latest, more: true, unreadable: 0 });
      }
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();
    await act(async () => { await seen.moreResults(); });
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['a', 'b', 'c']);
    latest = [resultRow('new', 3000), resultRow('a', 2000)];
    await act(async () => { await seen.refresh(); });
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['new', 'a', 'b', 'c']);
  });

  it('drops a pagination answer from the PC the rows moved away from', async () => {
    let answerMore!: (response: Response) => void;
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) {
        if (path.includes('before=')) return new Promise((resolve) => { answerMore = resolve; });
        return json({ results: [resultRow('a1', 2000)], more: true, unreadable: 0 });
      }
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['a1']);

    let more!: Promise<boolean>;
    await act(async () => {
      more = seen.moreResults();
      for (let i = 0; i < 10 && !answerMore; i += 1) await Promise.resolve();
    });
    expect(answerMore).toBeDefined();
    handler = (path, init) => {
      if (path.startsWith('/v1/results')) return json({ results: [resultRow('b1', 1000)], more: false, unreadable: 0 });
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    mockGateway.activeGateway = { id: 'pc-b', name: 'Beta', token: 'b' };
    await rerender();
    await flush();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['b1']);

    await act(async () => {
      answerMore(json({ results: [resultRow('a2', 1000)], more: false, unreadable: 0 }));
      await expect(more).resolves.toBe(false);
    });
    await flush();
    expect(seen.everyResult?.map((row) => row.id)).toEqual(['b1']);
  });

  it('asks the Gate for headlines with the chosen keys and refreshes the lists', async () => {
    const bodies: unknown[] = [];
    let boardReads = 0;
    handler = (path, init) => {
      if (path.startsWith('/v1/results/ask')) {
        bodies.push(JSON.parse(String(init?.body ?? '{}')));
        return json({ changed: ['backend:hermes:aaa'], failed: [{ routine: 'backend:hermes:bbb', message: 'Refused' }] });
      }
      if (path === '/v1/automations') boardReads += 1;
      return board(path, init) ?? json({ results: [], more: false, unreadable: 0 });
    };
    await mount();
    const before = boardReads;

    let answer!: HeadlineAsk;
    await act(async () => {
      answer = await seen.askHeadlines(['backend:hermes:aaa', 'backend:hermes:bbb'], true);
    });
    await flush();
    expect(answer).toEqual({
      changed: ['backend:hermes:aaa'],
      failed: [{ routine: 'backend:hermes:bbb', message: 'Refused' }],
    });
    expect(bodies).toEqual([{ routines: ['backend:hermes:aaa', 'backend:hermes:bbb'], on: true }]);
    expect(boardReads).toBeGreaterThan(before);
  });
});
