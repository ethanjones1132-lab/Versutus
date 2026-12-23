import { createElement, Fragment, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useGatewayTurns } from '@/hooks/use-gateway-turns';
import type { TurnMeta } from '@/lib/gateway/turns';

const mockGateway = {
  status: 'connected',
  activeGateway: { id: 'g1' } as { id: string },
  activityFeed: undefined as { readTurns(): Promise<TurnMeta[] | null> } | undefined,
};
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));

const turn = (patch: Partial<TurnMeta> = {}): TurnMeta => ({ turnId: 't1', botId: 'a', status: 'done', ...patch });
const feed = (read: () => Promise<TurnMeta[] | null>) => ({ readTurns: jest.fn(read) });

let result: ReturnType<typeof useGatewayTurns>;
let renderer: ReactTestRenderer;

function Probe({ active }: { active: boolean }) {
  const value = useGatewayTurns(active);
  useEffect(() => {
    result = value;
  });
  return null;
}
const render = (active = true) =>
  act(async () => {
    renderer = create(createElement(Probe, { active }));
  });
const update = (active = true) =>
  act(async () => {
    renderer.update(createElement(Probe, { active }));
  });
const wait = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  jest.useFakeTimers();
  mockGateway.status = 'connected';
  mockGateway.activeGateway = { id: 'g1' };
});
afterEach(() => {
  act(() => renderer.unmount());
  jest.useRealTimers();
});

test('reads on becoming active and connected, not before', async () => {
  const gate = feed(async () => [turn()]);
  mockGateway.activityFeed = gate;
  mockGateway.status = 'connecting';
  await render(false);
  await wait(0);
  expect(result).toMatchObject({ turns: [], loaded: false, failed: false });

  await update(true);
  await wait(0);
  expect(gate.readTurns).not.toHaveBeenCalled();

  mockGateway.status = 'connected';
  await update(true);
  await wait(0);
  expect(result).toMatchObject({ turns: [turn()], loaded: true, failed: false });
});

test('null says this Gate keeps no journal', async () => {
  mockGateway.activityFeed = feed(async () => null);
  await render();
  await wait(0);
  expect(result).toMatchObject({ turns: null, loaded: true, failed: false });
});

test('an answer for a Gate that was left is dropped', async () => {
  let answer: (turns: TurnMeta[]) => void = () => {};
  mockGateway.activityFeed = feed(() => new Promise((resolve) => (answer = resolve)));
  await render();
  await wait(0);
  const late = answer;

  mockGateway.activeGateway = { id: 'g2' };
  mockGateway.activityFeed = feed(async () => [turn({ turnId: 'new' })]);
  await update();
  await wait(0);
  await act(async () => late([turn({ turnId: 'old' })]));

  expect(result.turns).toEqual([turn({ turnId: 'new' })]);
});

test('reads again every 20 s while a turn runs, and stops when nothing does', async () => {
  let status: TurnMeta['status'] = 'running';
  const gate = feed(async () => [turn({ status })]);
  mockGateway.activityFeed = gate;
  await render();
  await wait(0);
  expect(gate.readTurns).toHaveBeenCalledTimes(1);

  await wait(20_000);
  expect(gate.readTurns).toHaveBeenCalledTimes(2);

  status = 'done';
  await wait(20_000);
  expect(gate.readTurns).toHaveBeenCalledTimes(3);
  await wait(60_000);
  expect(gate.readTurns).toHaveBeenCalledTimes(3);
});

test('does not re-read behind a page that is not in front', async () => {
  const gate = feed(async () => [turn({ status: 'running' })]);
  mockGateway.activityFeed = gate;
  await render();
  await wait(0);
  await update(false);
  await wait(60_000);
  expect(gate.readTurns).toHaveBeenCalledTimes(1);
});

test('a failed re-read keeps the rows and says it failed', async () => {
  let fail = false;
  mockGateway.activityFeed = feed(async () => {
    if (fail) throw new Error('refused');
    return [turn({ status: 'running' })];
  });
  await render();
  await wait(0);
  fail = true;
  await act(() => result.refresh());

  expect(result).toMatchObject({ turns: [turn({ status: 'running' })], loaded: true, failed: true });
});

test('two pages in front share one read and one poll', async () => {
  const gate = feed(async () => [turn({ status: 'running' })]);
  mockGateway.activityFeed = gate;
  await act(async () => {
    renderer = create(
      createElement(Fragment, null, createElement(Probe, { active: true }), createElement(Probe, { active: true })),
    );
  });
  await wait(0);
  expect(gate.readTurns).toHaveBeenCalledTimes(1);
  await wait(20_000);
  expect(gate.readTurns).toHaveBeenCalledTimes(2);
});
