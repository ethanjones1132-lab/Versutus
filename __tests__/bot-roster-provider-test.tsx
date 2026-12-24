// The Chat and Bots tabs draw one roster, read once. These are the rules that
// decide whose answer it is, checked on the provider itself.
import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BotRosterProvider, ROSTER_REVALIDATE_MS, useBotRoster, type BotRoster } from '@/context/bot-roster-provider';
import { crestFleetSnapshot, registerCrestFleet } from '@/lib/bot-avatar';
import type { PublicBot } from '@/lib/gateway/bots';
import { markPartialRoster } from '@/lib/gateway/roster-gaps';

const mockCache = new Map<string, unknown>();
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/lib/cache/swr-store', () => ({
  readCached: jest.fn(async (ns: string, gateway: string, key: string) => mockCache.get(`${ns}:${gateway}:${key}`) ?? null),
  writeCached: jest.fn(async (ns: string, gateway: string, key: string, value: unknown) => {
    mockCache.set(`${ns}:${gateway}:${key}`, { value, savedAt: Date.now() });
  }),
}));

const mockEnv: { gateway: Record<string, unknown> } = { gateway: {} };
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockEnv.gateway }));

const bot = (id: string): PublicBot => ({ id, displayName: id, routable: true });
const [a, b] = [bot('a'), bot('b')];
const listBots = jest.fn<Promise<PublicBot[]>, []>();
const listGroups = jest.fn();
const botGroups = { list: listGroups };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let seen: BotRoster[] = [];
const record = (slot: number, value: BotRoster) => {
  seen[slot] = value;
};
function Probe({ slot }: { slot: number }) {
  record(slot, useBotRoster());
  return null;
}

let renderer: ReactTestRenderer | null = null;
const tree = (): ReactNode =>
  createElement(BotRosterProvider, null, createElement(Probe, { slot: 0 }), createElement(Probe, { slot: 1 }));

async function settle() {
  for (let index = 0; index < 4; index += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
  }
}

async function mount() {
  mockEnv.gateway = { activeGateway: { id: 'g1' }, status: 'connected', listBots, botGroups };
  await act(async () => {
    renderer = create(tree() as never);
  });
  await settle();
}

async function patch(next: Record<string, unknown>) {
  mockEnv.gateway = { ...mockEnv.gateway, ...next };
  await act(async () => {
    renderer?.update(tree() as never);
  });
  await settle();
}

const roster = () => seen[0];
const ids = () => roster().bots.map((entry) => entry.id);

beforeEach(() => {
  jest.useFakeTimers();
  mockCache.clear();
  seen = [];
  listBots.mockReset().mockResolvedValue([a, b]);
  listGroups.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  act(() => renderer?.unmount());
  jest.useRealTimers();
});

test('Chat and Bots share one read', async () => {
  await mount();
  expect(listBots).toHaveBeenCalledTimes(1);
  expect(listGroups).toHaveBeenCalledTimes(1);
  expect(seen[0].bots).toBe(seen[1].bots);
  expect(ids()).toEqual(['a', 'b']);
});

test('an answer from the Gate just left is dropped', async () => {
  const slow = deferred<PublicBot[]>();
  listBots.mockReturnValueOnce(slow.promise);
  await mount();
  await patch({ activeGateway: { id: 'g2' } });
  slow.resolve([bot('from-g1')]);
  await settle();
  expect(ids()).toEqual(['a', 'b']);
});

test('the Bots of the Gate just left go at once, not when the next answer lands', async () => {
  await mount();
  listBots.mockReturnValueOnce(new Promise(() => undefined));
  await patch({ activeGateway: { id: 'g2' } });
  expect(ids()).toEqual([]);
  expect(roster().loading).toBe(true);
});

test('a failed re-read keeps the last good list and says so', async () => {
  await mount();
  listBots.mockRejectedValueOnce(new Error('The Gate did not answer'));
  await act(async () => {
    expect(await roster().refresh()).toBe(false);
  });
  expect(ids()).toEqual(['a', 'b']);
  expect(roster().error).toBe('The Gate did not answer');
  await act(async () => {
    expect(await roster().refresh()).toBe(true);
  });
  expect(roster().error).toBeUndefined();
});

test('coming back to the list re-reads it only once it is old', async () => {
  await mount();
  await act(async () => roster().revalidate());
  await settle();
  expect(listBots).toHaveBeenCalledTimes(1);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ROSTER_REVALIDATE_MS + 1);
  });
  await act(async () => roster().revalidate());
  await settle();
  expect(listBots).toHaveBeenCalledTimes(2);
});

test('nothing is asked of a Gate that is not connected, but its remembered Bots show', async () => {
  mockCache.set('roster:g1:bots', { value: [b], savedAt: 1 });
  mockEnv.gateway = { activeGateway: { id: 'g1' }, status: 'disconnected', listBots, botGroups };
  await act(async () => {
    renderer = create(tree() as never);
  });
  await settle();
  expect(listBots).not.toHaveBeenCalled();
  expect(ids()).toEqual(['b']);
});

test('remembered Bots wear their own shapes at once, before the Gate answers', async () => {
  // Shapes are dealt across the whole team, so a Bot drawn alone wears another.
  registerCrestFleet([]);
  mockCache.set('roster:g1:bots', { value: [a, b], savedAt: Date.now() });
  listBots.mockReturnValue(new Promise(() => undefined));
  await mount();
  expect(ids()).toEqual(['a', 'b']);
  expect([...crestFleetSnapshot().keys()]).toEqual(['a', 'b']);
});

test('a room just made is known before the rooms are read again', async () => {
  await mount();
  listGroups.mockRejectedValue(new Error('lost'));
  await act(async () => roster().applyRoom({ id: 'r1', name: 'Desk', memberIds: ['a', 'b'] }));
  await act(async () => {
    await roster().refreshGroups();
  });
  expect(roster().groups.rooms.map((room) => room.id)).toEqual(['r1']);
});

test('a Gate counts as read in full only after a whole answer of its own', async () => {
  mockCache.set('roster:g1:bots', { value: [a], savedAt: Date.now() });
  const slow = deferred<PublicBot[]>();
  listBots.mockReturnValueOnce(slow.promise);
  await mount();
  expect(ids()).toEqual(['a']);
  expect(roster().fullRead).toBe(false);
  const half = [a];
  markPartialRoster(half);
  slow.resolve(half);
  await settle();
  expect(roster().fullRead).toBe(false);
  await act(async () => {
    await roster().refresh();
  });
  expect(roster().fullRead).toBe(true);
  listBots.mockReturnValueOnce(new Promise(() => undefined));
  await patch({ activeGateway: { id: 'g2' } });
  expect(roster().fullRead).toBe(false);
});

test('a read that timed out is tried again on its own', async () => {
  listBots.mockRejectedValueOnce(new Error('Request timed out: GET /v1/bots'));
  await mount();
  expect(roster().error).toContain('timed out');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(3_000);
  });
  expect(listBots).toHaveBeenCalledTimes(2);
  expect(roster().error).toBeUndefined();
  expect(ids()).toEqual(['a', 'b']);
});

test('it stops after three more tries, and never repeats a refusal', async () => {
  const minutes = async () => {
    for (let index = 0; index < 12; index += 1) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30_000);
      });
    }
  };
  listBots.mockRejectedValue(new Error('Request timed out: GET /v1/bots'));
  await mount();
  await minutes();
  expect(listBots).toHaveBeenCalledTimes(4);
  act(() => renderer?.unmount());
  listBots.mockReset().mockRejectedValue(new Error('Not allowed'));
  await mount();
  await minutes();
  expect(listBots).toHaveBeenCalledTimes(1);
});
