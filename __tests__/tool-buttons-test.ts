import { looksDestructive, stopsTheGate, buttonLine, keyText, buttonIssue, type ToolButton } from '@/lib/tools/buttons';
import { updateToolButtons, readToolButtons, clearToolButtonsForGateway } from '@/lib/tools/button-store';
import { keyValueStorage as storage } from '@/lib/storage/key-value';
jest.mock('@/lib/storage/key-value', () => {
  const memory = new Map();
  return {
    keyValueStorage: {
      getAllKeys: async () => [...memory.keys()],
      getItem: async (k: string) => memory.get(k) ?? null,
      setItem: async (k: string, v: string) => memory.set(k, v),
      removeItem: async (k: string) => memory.delete(k),
    },
  };
});
const button: ToolButton = {
  id: 'one',
  name: 'Test',
  kind: 'command',
  command: 'npm test',
  location: { root: 0, environmentId: 'dev', label: 'Here' },
  symbol: 'terminal',
  askFirst: false,
  showLastLine: false,
};
test('risk defaults are conservative', () => {
  for (const text of [
    'rm -rf x',
    'Remove-Item x',
    'del x',
    'git push --force',
    'git push -f',
    'git reset --hard',
    'git clean -fd',
    'taskkill',
    'Stop-Process',
    'shutdown',
    'format C:',
    'DROP TABLE',
  ])
    expect(looksDestructive(text)).toBe(true);
  for (const text of ['npm test', 'git status', 'npm run format', 'git push'])
    expect(looksDestructive(text)).toBe(false);
  expect(stopsTheGate('node gate/cli.mjs service restart')).toBe(true);
  expect(buttonIssue({ ...button, name: '' })).toBeTruthy();
});
test('unknown is never done', () => {
  expect(buttonLine({ ...button, last: { runId: 'a', startedAt: 2, state: 'unknown' } }, 3, {})?.text).toBe(
    'Not known',
  );
});
test('a malformed folder or confirmation setting cannot be silently rewritten', async () => {
  for (const bad of [{ ...button, location: {} }, { ...button, askFirst: null }]) {
    const raw = JSON.stringify([bad]);
    await storage.setItem('versutus:tool-buttons:broken', raw);
    expect((await readToolButtons('broken')).unreadable).toBe(true);
    expect(await updateToolButtons('broken', () => [])).toBe(false);
    expect(await storage.getItem('versutus:tool-buttons:broken')).toBe(raw);
  }
});
test('serialized per Gate, preserves new kinds, refuses unreadable data', async () => {
  const key = 'versutus:tool-buttons:a';
  await storage.setItem(key, JSON.stringify([{ id: 'future', kind: 'future' }]));
  const add = (id: string) => updateToolButtons('a', (list) => list.concat({ ...button, id }));
  expect(await Promise.all([add('a'), add('b')])).toEqual([true, true]);
  expect((await readToolButtons('a')).buttons.map((b) => b.id)).toEqual(['a', 'b']);
  expect(await storage.getItem(key)).toContain('future');
  expect((await readToolButtons('b')).buttons).toHaveLength(0);
  await storage.setItem('versutus:workflows:a', '[]');
  await storage.setItem('versutus:workflow-migration:a', 'a:one');
  await clearToolButtonsForGateway('a');
  expect(await storage.getItem(key)).toBeNull();
  expect(await storage.getItem('versutus:workflows:a')).toBeNull();
  expect(await storage.getItem('versutus:workflow-migration:a')).toBeNull();
  await storage.setItem('versutus:tool-buttons:c', '{bad');
  expect(await updateToolButtons('c', () => [button])).toBe(false);
  expect(await storage.getItem('versutus:tool-buttons:c')).toBe('{bad');
});

test('a key says Done in one short line and the rest keeps the full wording', () => {
  const done = (finishedAt: number, extra = {}) =>
    ({
      id: 'k',
      name: 'Count',
      symbol: 'terminal',
      kind: 'command',
      command: 'ls',
      location: { environmentId: 'e', root: 0, label: 'E' },
      askFirst: false,
      showLastLine: false,
      last: { runId: 'r', startedAt: 0, finishedAt, state: 'done', line: 'All passed' },
      ...extra,
    }) as ToolButton;
  const min = 60_000;
  const now = 10_000 * min;
  const both = (button: ToolButton) => {
    const line = buttonLine(button, now, {});
    return [keyText(button, line, now), line?.text];
  };
  expect(both(done(now - 20_000))).toEqual(['Done', 'Done · just now']);
  expect(both(done(now - 5 * min))).toEqual(['Done 5m', 'Done · 5m ago']);
  expect(both(done(now - 3 * 60 * min))).toEqual(['Done 3h', 'Done · 3h ago']);
  expect(both(done(now - 2 * 1440 * min))).toEqual(['Done 2d', 'Done · 2d ago']);
  expect(both(done(now, { showLastLine: true }))).toEqual(['All passed', 'All passed']);
});
test('a stopped result is still readable after a restart', async () => {
  const last = { runId: 'r', startedAt: 1, finishedAt: 2, state: 'stopped' as const, line: 'Stopped' };
  await updateToolButtons('stopped-gate', () => [{ ...button, last }]);
  await clearToolButtonsForGateway('nobody');
  const saved = await readToolButtons('stopped-gate');
  expect(saved.unreadable).toBe(false);
  expect(saved.buttons[0].last?.state).toBe('stopped');
});
