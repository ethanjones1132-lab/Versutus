jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import { atDesk, deskHeaderLine, deskWords, parseWork } from '@/lib/work/work';
import { readWork } from '@/lib/work/work-client';
import { mergeWorkChats, type AllChat } from '@/lib/gateway/all-chats';

const chat = (id: string, extra: Partial<AllChat> = {}): AllChat => ({
  id,
  scope: { backendId: 'claude-local' },
  title: id,
  lastActive: 1_800_000_000,
  pinned: false,
  ...extra,
});

test('parseWork drops a bad row and keeps the rest', () => {
  const work = parseWork({
    chats: [
      { id: 'good', backendId: 'claude-local', title: 'Fix the checkout total', last_active: 1_800_000_000, folder: { id: null, name: 'Versutus' }, desk: 'open' },
      { id: 'bad', backendId: 'claude-local', title: 'No folder' },
      null,
    ],
    folders: [
      { id: 'abc', name: 'orchard-shop', path: 'C:\\orchard', there: true, chats: 1 },
      { id: 'gone', name: 'recipes', path: 'C:\\recipes', there: false, chats: 0 },
    ],
    missing: ['Codex'],
  });
  expect(work.chats).toHaveLength(1);
  expect(work.chats[0].id).toBe('good');
  expect(work.folders).toHaveLength(2);
  expect(work.missing).toEqual(['Codex']);
});

test('readWork answers an empty work list when the Gate gives nothing usable', async () => {
  const read = jest.fn().mockResolvedValue({ chats: [], folders: [], missing: [] });
  expect(await readWork(read)).toEqual({ chats: [], folders: [], missing: [] });
  expect(read).toHaveBeenCalledWith('GET', '/v1/work');
});

test('atDesk puts working first, then open, newest first, and never includes maybe', () => {
  const rows = [
    chat('maybe', { desk: 'maybe', lastActive: 9 }),
    chat('open-old', { desk: 'open', lastActive: 2 }),
    chat('work-old', { desk: 'working', lastActive: 1 }),
    chat('work-new', { desk: 'working', lastActive: 3 }),
    chat('open-new', { desk: 'open', lastActive: 4 }),
  ];
  expect(atDesk(rows).map((row) => row.id)).toEqual(['work-new', 'work-old', 'open-new', 'open-old']);
});

test('deskWords says what is happening and the folder', () => {
  expect(deskWords('working', 'orchard-shop')).toBe('Working now, orchard-shop');
  expect(deskWords('open', 'field-notes')).toBe('Open, field-notes');
  expect(deskWords('working')).toBe('Working now');
  expect(deskWords('open')).toBe('Open');
});

test('one chat from a Bot list and /v1/work is one row, keeping its label and pin', () => {
  const labels = { 'gate:fix': { label: 'Checkout', pinned: true } };
  const existing = [chat('fix', { scope: { backendId: 'claude-local', botId: 'claude' }, title: 'Old title', pinned: true })];
  const work = [{
    id: 'fix', backendId: 'claude-local', title: 'Fix the checkout total', last_active: 1_800_000_000,
    folder: { id: null, name: 'Versutus' }, desk: 'open' as const,
  }, {
    id: 'other', backendId: 'codex-local', title: 'Sort the seed list', last_active: 1_799_999_000,
    folder: { id: 'abc', name: 'field-notes' },
  }];
  const merged = mergeWorkChats(existing, work, labels, 'gate');
  expect(merged).toHaveLength(2);
  expect(merged[0].id).toBe('fix');
  expect(merged[0].title).toBe('Checkout');
  expect(merged[0].pinned).toBe(true);
  expect(merged[0].scope.botId).toBe('claude');
  expect(merged[0].folder).toEqual({ id: null, name: 'Versutus' });
  expect(merged[0].desk).toBe('open');
  expect(merged[1].scope.folderId).toBe('abc');
});

test('the chat header says when the desk is working in the chat, or has it open', () => {
  expect(deskHeaderLine('working')).toBe('Working at your desk');
  expect(deskHeaderLine('open')).toBe('Open at your desk');
  // "Maybe" is said on the held card, not as a fact in the header.
  expect(deskHeaderLine('maybe')).toBeUndefined();
  expect(deskHeaderLine(undefined)).toBeUndefined();
});
