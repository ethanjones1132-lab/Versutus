import {
  SESSION_LIST_MAX,
  SESSION_LIST_PAGE_SIZE,
  nextSessionListLimit,
  sessionListMayHaveOlder,
  sessionListWindowCopy,
} from '@/lib/gateway/session-list';

declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(...parts: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

test('a partial window is the whole catalogue and needs no note', () => {
  expect(sessionListWindowCopy(0)).toBeUndefined();
  expect(sessionListWindowCopy(7)).toBeUndefined();
  expect(sessionListWindowCopy(SESSION_LIST_MAX - 1)).toBeUndefined();
});

test('a filled window names its bound instead of reading as the catalogue', () => {
  expect(sessionListWindowCopy(SESSION_LIST_MAX)).toBe(
    `Showing newest ${SESSION_LIST_MAX} chats`,
  );
  expect(sessionListWindowCopy(SESSION_LIST_MAX + 50)).toContain(
    `newest ${SESSION_LIST_MAX} chats`,
  );
});

test('an unreadable count never claims the bound', () => {
  expect(sessionListWindowCopy(Number.NaN)).toBeUndefined();
  expect(sessionListWindowCopy(-1)).toBeUndefined();
});

test('the chats sheet renders the window copy when the cap binds', () => {
  const src = readSource('src', 'components', 'chat', 'bot-chats-sheet.tsx');
  expect(src).toContain('sessionListWindowCopy(sessions.length)');
  // In the slot the Show-older row vacates.
  const olderIdx = src.indexOf("'Show older'}");
  const copyIdx = src.indexOf('{windowCopy}');
  expect(olderIdx).toBeGreaterThan(-1);
  expect(copyIdx).toBeGreaterThan(olderIdx);
});

test('page-widening below the cap is untouched', () => {
  const src = readSource('src', 'components', 'chat', 'bot-chats-sheet.tsx');
  expect(src).toContain('sessionListHasOlder');
  expect(src).toContain('loadOlderSessions');
  expect(nextSessionListLimit(20)).toBe(40);
  expect(nextSessionListLimit(200)).toBe(200);
  expect(SESSION_LIST_PAGE_SIZE).toBe(20);
  expect(SESSION_LIST_MAX).toBe(200);
  expect(sessionListMayHaveOlder(20, 20)).toBe(true);
  expect(sessionListMayHaveOlder(200, 200)).toBe(false);
});

test('delete from a list is still confirm-gated', () => {
  const src = readSource('src', 'components', 'chat', 'chat-actions.tsx');
  expect(src).toContain('<ConfirmSheet');
  expect(src).toContain('title="Delete chat?"');
  expect(src).toContain('confirmLabel="Delete"');
});
