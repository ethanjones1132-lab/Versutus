jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import AsyncStorage from '@react-native-async-storage/async-storage';

import { createFolderMemory } from '@/lib/work/folder-memory';

const row = (id: string | null, there = true) => ({ id, name: id ?? 'usual', path: '/x', there, chats: 0 });
const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(async () => { await AsyncStorage.clear(); });

test('a chat keeps its folder through a restart, per PC', async () => {
  const first = createFolderMemory();
  first.keepChat('pc', 's1', 'orchard');
  await settle();
  const next = createFolderMemory();
  await next.load();
  expect(next.ofChat('pc', 's1')).toBe('orchard');
  expect(next.ofChat('other', 's1')).toBeUndefined();
  next.keepChat('pc', 's1', null);
  expect(next.ofChat('pc', 's1')).toBeUndefined();
});

test('a new chat starts in the last folder used with that Bot, unless it is no longer allowed', () => {
  const memory = createFolderMemory();
  memory.keepBot('pc', 'bot:claude', 'orchard');
  expect(memory.forNew('pc', 'bot:claude')).toBe('orchard');
  expect(memory.forNew('pc', 'bot:codex')).toBeUndefined();
  memory.setFolders('pc', [row(null), row('orchard')]);
  expect(memory.forNew('pc', 'bot:claude')).toBe('orchard');
  memory.setFolders('pc', [row(null), row('orchard', false)]);
  expect(memory.forNew('pc', 'bot:claude')).toBeUndefined();
  memory.setFolders('pc', [row(null)]);
  expect(memory.forNew('pc', 'bot:claude')).toBeUndefined();
});

test('the client lookup names the Bot or backend, records what it makes, and tells subscribers', () => {
  const memory = createFolderMemory();
  const seen = jest.fn();
  memory.subscribe(seen);
  memory.keepBot('pc', 'backend:codex-local', 'orchard');
  const lookup = memory.lookup('pc');
  expect(lookup.forNew(undefined, 'codex-local')).toBe('orchard');
  expect(lookup.forNew('claude', 'codex-local')).toBeUndefined();
  lookup.created('s9', 'orchard');
  expect(lookup.ofChat('s9')).toBe('orchard');
  expect(lookup.anyway('s9')).toBe(false);
  memory.allowAnyway('pc', 's9');
  expect(lookup.anyway('s9')).toBe(true);
  expect(seen).toHaveBeenCalled();
});

test('only the newest chats are kept', () => {
  const memory = createFolderMemory();
  for (let i = 0; i < 205; i += 1) memory.keepChat('pc', `s${i}`, 'orchard');
  expect(memory.ofChat('pc', 's0')).toBeUndefined();
  expect(memory.ofChat('pc', 's204')).toBe('orchard');
});

test('ready reads the disk once, however many wait on it', async () => {
  const read = jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async () =>
    JSON.stringify({ pc: { chats: { c1: 'f1' }, bots: {} } }));
  // The storage mock is itself a jest.fn, so earlier tests' reads are on it.
  read.mockClear();
  const memory = createFolderMemory();
  await Promise.all([memory.ready(), memory.ready(), memory.ready()]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(memory.ofChat('pc', 'c1')).toBe('f1');
  read.mockRestore();
});
