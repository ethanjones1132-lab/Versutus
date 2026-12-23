import type { PublicBot } from '@/lib/gateway/bots';
import { keepUnanswered, lastSeenLine, rosterGaps, withoutLastSeen } from '@/lib/gateway/roster-gaps';

const bot = (id: string, backendId?: string, patch: Partial<PublicBot> = {}): PublicBot => ({
  id,
  displayName: id,
  routable: true,
  ...(backendId ? { backendId } : {}),
  ...patch,
});

describe('rosterGaps', () => {
  test('names each backend that did not answer once', () => {
    const warning = (backendId: string) => ({ backendId, code: 'backend_unavailable', message: 'slow' });
    expect(rosterGaps({ data: [], warnings: [warning('h'), warning('o'), warning('h')] })).toEqual(['h', 'o']);
  });

  test('a clashing id is not a gap: that backend answered', () => {
    expect(rosterGaps({ data: [], warnings: [{ backendId: 'o', code: 'bot_id_conflict', message: 'x' }] })).toEqual([]);
  });

  test('malformed answers and rows are ignored', () => {
    expect(rosterGaps(null)).toEqual([]);
    expect(rosterGaps([bot('a')])).toEqual([]);
    expect(rosterGaps({ warnings: 'no' })).toEqual([]);
    expect(rosterGaps({ warnings: [null, 'x', {}, { backendId: 7 }, { backendId: '' }] })).toEqual([]);
  });
});

describe('keepUnanswered', () => {
  test('with no gaps the fresh list is returned as it is', () => {
    const fresh = [bot('a', 'h')];
    expect(keepUnanswered(fresh, [bot('b', 'h')], [])).toBe(fresh);
  });

  test('keeps the known order, marks the unanswered rows and appends what is new', () => {
    const known = [bot('a', 'h'), bot('x', 'o'), bot('b', 'h')];
    const fresh = [bot('new', 'o'), bot('x', 'o', { displayName: 'X2' })];
    expect(keepUnanswered(fresh, known, ['h'])).toEqual([
      bot('a', 'h', { lastSeen: true }),
      bot('x', 'o', { displayName: 'X2' }),
      bot('b', 'h', { lastSeen: true }),
      bot('new', 'o'),
    ]);
  });

  test('a Bot does not change owner because its backend was slow', () => {
    expect(keepUnanswered([bot('a', 'o')], [bot('a', 'h')], ['h'])).toEqual([bot('a', 'h', { lastSeen: true })]);
  });

  test('a Bot missing from a backend that answered is gone', () => {
    expect(keepUnanswered([], [bot('a', 'h'), bot('dead', 'o')], ['h'])).toEqual([bot('a', 'h', { lastSeen: true })]);
  });

  test('a known row with no backend is never guessed onto a gap', () => {
    expect(keepUnanswered([], [bot('a')], ['h'])).toEqual([]);
    expect(keepUnanswered([bot('a')], [bot('a')], ['h'])).toEqual([bot('a')]);
  });

  test('a mark does not outlive the answer', () => {
    expect(keepUnanswered([bot('a', 'h')], [bot('a', 'h', { lastSeen: true })], ['o'])).toEqual([bot('a', 'h')]);
    expect(withoutLastSeen([bot('a', 'h', { lastSeen: true })])).toEqual([bot('a', 'h')]);
  });
});

describe('lastSeenLine', () => {
  const marked = (id: string, runtime?: string) => bot(id, 'b', { lastSeen: true, ...(runtime ? { runtime } : {}) });

  test('says nothing when nothing is marked', () => {
    expect(lastSeenLine([bot('a', 'h')])).toBeNull();
  });

  test('names one backend, Hermes when the runtime has no label', () => {
    expect(lastSeenLine([marked('a'), marked('b', 'hermes'), bot('c', 'o', { runtime: 'opencode' })])).toBe(
      'Hermes did not answer, so its Bots are shown as last seen.',
    );
  });

  test('names two backends', () => {
    expect(lastSeenLine([marked('a'), marked('b', 'opencode')])).toBe(
      'Hermes and OpenCode did not answer, so their Bots are shown as last seen.',
    );
  });
});
