import { noteRecentFile, readRecentFiles, forgetRecentFile, visibleEntries } from '@/lib/files/recents';
jest.mock('@/lib/storage/key-value', () => {
  const db = new Map();
  return {
    keyValueStorage: {
      getItem: async (k: string) => db.get(k) ?? null,
      setItem: async (k: string, v: string) => db.set(k, v),
    },
  };
});
test('recents stay local to the Gate, newest first once, retaining ten', async () => {
  const item = (i: number) => ({
    location: { environmentId: 'dev', root: 0, path: 'file' + i },
    name: 'file' + i,
    folder: 'root',
    at: i,
  });
  for (let i = 0; i < 13; i++) await noteRecentFile('a', item(i));
  await noteRecentFile('a', item(7));
  const list = await readRecentFiles('a');
  expect(list).toHaveLength(10);
  expect(list[0].name).toBe('file7');
  expect(await readRecentFiles('b')).toEqual([]);
  await forgetRecentFile('a', item(7).location);
  expect(await readRecentFiles('a')).toHaveLength(9);
});
test('filters case-insensitively and puts hidden entries last', () => {
  const rows = [{ name: '.git' }, { name: 'Gate' }, { name: 'Game' }];
  expect(visibleEntries(rows, 'G').map((x) => x.name)).toEqual(['Gate', 'Game', '.git']);
  expect(visibleEntries(rows, 'zzz')).toEqual([]);
});
