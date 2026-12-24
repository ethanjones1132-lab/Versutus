import { createAllChatsStore, scopeKey, type ScopeRead } from '@/lib/gateway/all-chats-store';
import type { HermesSession } from '@/lib/gateway/types';

const rows = (...ids: string[]) => ids.map((id) => ({ id }) as HermesSession);
const scope = (botId: string): ScopeRead => ({ scope: { backendId: 'h', botId }, name: botId.toUpperCase() });
const flush = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

function deferredReads() {
  const calls: { botId: string; resolve: (value: HermesSession[]) => void; reject: (error: Error) => void }[] = [];
  const read = jest.fn(
    (target: { botId?: string }) =>
      new Promise<HermesSession[]>((resolve, reject) => calls.push({ botId: target.botId!, resolve, reject })),
  );
  return { calls, read };
}
const ids = (store: ReturnType<typeof createAllChatsStore>) =>
  store.getSnapshot().reads.map((entry) => [entry.scope.botId, entry.sessions.map((s) => s.id)]);

afterEach(() => jest.useRealTimers());

test('reads two at a time', async () => {
  const store = createAllChatsStore();
  const { calls, read } = deferredReads();
  store.load({ gatewayId: 'a', scopes: ['a', 'b', 'c', 'd'].map(scope), read });
  await flush();
  expect(read).toHaveBeenCalledTimes(2);
  expect(store.getSnapshot()).toMatchObject({ reading: true, loaded: false });
  calls[0].resolve(rows('1'));
  await flush();
  expect(read).toHaveBeenCalledTimes(3);
  for (let i = 1; i < 4; i += 1) {
    calls[i].resolve([]);
    await flush();
  }
  expect(store.getSnapshot()).toMatchObject({ reading: false, loaded: true, missing: [] });
});

test('a read is kept for 30 seconds; refresh and a new scope read sooner', async () => {
  const store = createAllChatsStore();
  const read = jest.fn(async () => rows('1'));
  let now = 1000;
  const load = (scopes = [scope('a')], force = false) => store.load({ gatewayId: 'a', scopes, read, now: () => now, force });
  load();
  await flush();
  now += 29_000;
  load();
  await flush();
  expect(read).toHaveBeenCalledTimes(1);
  load([scope('a'), scope('b')]);
  await flush();
  expect(read).toHaveBeenCalledTimes(2);
  load([scope('a')], true);
  await flush();
  expect(read).toHaveBeenCalledTimes(3);
  now += 31_000;
  load();
  await flush();
  expect(read).toHaveBeenCalledTimes(4);
});

test('a scope that is read once while in flight is not asked again', async () => {
  const store = createAllChatsStore();
  const { read } = deferredReads();
  store.load({ gatewayId: 'a', scopes: [scope('a')], read });
  store.load({ gatewayId: 'a', scopes: [scope('a')], read, force: true });
  await flush();
  expect(read).toHaveBeenCalledTimes(1);
});

test('remembered chats paint first, survive a failed read, and the Bot is named', async () => {
  const store = createAllChatsStore();
  const { calls, read } = deferredReads();
  const remembered = async (target: { botId?: string }) => rows(`old-${target.botId}`);
  store.load({ gatewayId: 'a', scopes: [scope('a'), scope('b')], read, remembered });
  await flush();
  expect(ids(store)).toEqual([['a', ['old-a']], ['b', ['old-b']]]);
  calls[0].reject(new Error('no'));
  calls[1].resolve(rows('new-b'));
  await flush();
  expect(ids(store)).toEqual([['a', ['old-a']], ['b', ['new-b']]]);
  expect(store.getSnapshot()).toMatchObject({ missing: ['A'], loaded: true, reading: false });
});

test('a remembered page that arrives late never replaces a read', async () => {
  const store = createAllChatsStore();
  let paint!: (value: HermesSession[]) => void;
  store.load({
    gatewayId: 'a',
    scopes: [scope('a')],
    read: async () => rows('new'),
    remembered: () => new Promise((resolve) => (paint = resolve)),
  });
  await flush();
  paint(rows('old'));
  await flush();
  expect(ids(store)).toEqual([['a', ['new']]]);
});

test('a read that hangs gives up after 10 seconds', async () => {
  jest.useFakeTimers();
  const store = createAllChatsStore();
  store.load({ gatewayId: 'a', scopes: [scope('a')], read: () => new Promise(() => undefined) });
  await jest.advanceTimersByTimeAsync(10_000);
  expect(store.getSnapshot()).toMatchObject({ reading: false, missing: ['A'] });
  expect(jest.getTimerCount()).toBe(0);
});

test('nothing from the last gateway reaches the next one', async () => {
  const store = createAllChatsStore();
  const first = deferredReads();
  store.load({ gatewayId: 'a', scopes: ['a', 'b', 'c'].map(scope), read: first.read });
  await flush();
  const second = deferredReads();
  store.load({ gatewayId: 'b', scopes: [scope('z')], read: second.read });
  expect(store.getSnapshot()).toMatchObject({ gatewayId: 'b', reads: [], missing: [] });
  first.calls[0].resolve(rows('leak'));
  first.calls[1].reject(new Error('no'));
  await flush();
  expect(store.getSnapshot()).toMatchObject({ reads: [], missing: [] });
  expect(first.read).toHaveBeenCalledTimes(2);
  expect(second.read).toHaveBeenCalledTimes(1);
});

test('drop takes one chat out of one scope only', async () => {
  const store = createAllChatsStore();
  store.load({ gatewayId: 'a', scopes: [scope('a'), scope('b')], read: async () => rows('x') });
  await flush();
  store.drop('other', 'x', scope('a').scope);
  store.drop('a', 'x', scope('a').scope);
  expect(ids(store)).toEqual([['a', []], ['b', ['x']]]);
  expect(scopeKey(scope('a').scope)).not.toBe(scopeKey(scope('b').scope));
});

test('two removals of one chat send one request', async () => {
  const store = createAllChatsStore();
  let finish!: (value: { ok: boolean }) => void;
  const send = jest.fn(() => new Promise<{ ok: boolean }>((resolve) => (finish = resolve)));
  const one = store.once('k', send);
  const two = store.once('k', send);
  finish({ ok: true });
  expect(await one).toEqual({ ok: true });
  expect(await two).toEqual({ ok: true });
  expect(send).toHaveBeenCalledTimes(1);
});
