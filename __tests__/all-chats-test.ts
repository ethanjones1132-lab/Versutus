jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import { chatScopes, findChats, groupChats, mergeChats, type AllChat } from '@/lib/gateway/all-chats';
import { underBot } from '@/lib/gateway/bots';
import { sessionLabelKey } from '@/lib/gateway/session-labels';
import type { HermesSession } from '@/lib/gateway/types';

const session = (id: string, over: Partial<HermesSession> = {}) =>
  ({ id, title: id, last_active: 100, message_count: 2, ...over }) as HermesSession;
const forge = { backendId: 'h', botId: 'forge' };
const codex = { backendId: 'cx' };

describe('mergeChats', () => {
  test('one list, newest first, with seconds and milliseconds alike', () => {
    const chats = mergeChats(
      [
        { scope: forge, sessions: [session('old', { last_active: 1_700_000_000 })] },
        { scope: codex, sessions: [session('new', { last_active: 1_800_000_000_000 })] },
      ],
      {},
      'gw',
    );
    expect(chats.map((chat) => [chat.id, chat.lastActive])).toEqual([
      ['new', 1_800_000_000_000],
      ['old', 1_700_000_000_000],
    ]);
    expect(chats[1]).toMatchObject({ scope: forge, messageCount: 2, pinned: false });
  });

  test('the same id in two scopes is two chats', () => {
    const chats = mergeChats([{ scope: forge, sessions: [session('x')] }, { scope: codex, sessions: [session('x')] }], {}, 'gw');
    expect(chats.map((chat) => chat.scope)).toEqual([forge, codex]);
  });

  test('this device’s name and pin, and Untitled with neither', () => {
    const labels = { [sessionLabelKey('gw', 'a')]: { label: 'Mine', pinned: true }, [sessionLabelKey('other', 'b')]: { label: 'Not here' } };
    const chats = mergeChats([{ scope: forge, sessions: [session('a'), session('b', { title: ' ' })] }], labels, 'gw');
    expect(chats.map((chat) => [chat.title, chat.pinned])).toEqual([['Mine', true], ['Untitled', false]]);
  });

  test('a scheduled run that never said anything is not a chat', () => {
    const cron = (id: string, over: Partial<HermesSession> = {}) => session(id, { source: 'cron', title: null, message_count: 0, ...over });
    const chats = mergeChats(
      [{ scope: forge, sessions: [
        cron('empty'),
        cron('named', { title: 'Morning brief' }),
        cron('spoke', { message_count: 4 }),
        // Some agents report no count, and one just started has none yet.
        session('mine', { source: 'app', title: null, message_count: 0 }),
      ] }],
      {},
      'gw',
    );
    expect(chats.map((chat) => chat.id)).toEqual(['named', 'spoke', 'mine']);
  });

  test('a bad or missing time sorts last', () => {
    const chats = mergeChats(
      [{ scope: forge, sessions: [session('none', { last_active: undefined }), session('nan', { last_active: NaN }), session('ok')] }],
      {},
      'gw',
    );
    expect(chats.map((chat) => [chat.id, chat.lastActive])).toEqual([['ok', 100_000], ['none', 0], ['nan', 0]]);
  });
});

const chat = (id: string, lastActive: number, over: Partial<AllChat> = {}): AllChat => ({
  id, scope: forge, title: id, lastActive, pinned: false, ...over,
});

test('groupChats goes by local calendar days and leaves empty groups out', () => {
  const now = new Date(2026, 11, 24, 0, 30).getTime();
  const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime();
  const groups = groupChats(
    [chat('today', at(24, 0)), chat('yesterday', at(23, 23)), chat('week', at(18, 1)), chat('old', at(17, 23)), chat('never', 0)],
    now,
  );
  expect(groups.map((group) => [group.title, group.chats.map((item) => item.id)])).toEqual([
    ['Today', ['today']],
    ['Yesterday', ['yesterday']],
    ['This week', ['week']],
    ['Earlier', ['old', 'never']],
  ]);
  expect(groupChats([chat('a', now)], now)).toHaveLength(1);
});

test('findChats searches names, filters by Bot and puts pinned chats first', () => {
  const list = [chat('Fix build', 3), chat('Notes', 2, { pinned: true }), chat('Build two', 1, { scope: codex })];
  expect(findChats(list, ' BUILD ').map((item) => item.id)).toEqual(['Fix build', 'Build two']);
  expect(findChats(list, '', 'forge').map((item) => item.id)).toEqual(['Notes', 'Fix build']);
  expect(findChats(list, 'build', 'forge').map((item) => item.id)).toEqual(['Fix build']);
});

describe('chatScopes', () => {
  const backends = [
    { id: 'h', label: 'Hermes', kind: 'environment' as const, adapterId: 'hermes', capabilities: ['chat'], state: 'ready' },
    { id: 'cx', label: 'Codex', kind: 'environment' as const, adapterId: 'codex', capabilities: ['chat'], state: 'busy' },
    { id: 'off', label: 'Off', kind: 'environment' as const, adapterId: 'acp', capabilities: ['chat'], state: 'stopped' },
    { id: 'term', label: 'Term', kind: 'environment' as const, adapterId: 'acp', capabilities: ['run'], state: 'ready' },
  ];

  test('every Bot on its own backend, then each ready chat backend with no Bot', () => {
    expect(chatScopes([{ id: 'forge', displayName: 'Forge', backendId: 'h' }], backends, 'PC')).toEqual([
      { scope: { backendId: 'h', botId: 'forge' }, name: 'Forge' },
      { scope: { backendId: 'cx' }, name: 'Codex' },
    ]);
  });

  test('a Bot with no backend named is a Hermes profile', () => {
    expect(chatScopes([{ id: 'forge', displayName: 'Forge' }], backends, 'PC')).toEqual([
      { scope: { backendId: 'h', botId: 'forge' }, name: 'Forge' },
      { scope: { backendId: 'cx' }, name: 'Codex' },
    ]);
  });

  test('a direct gateway or an old Gate has one unscoped list', () => {
    expect(chatScopes([], [], 'PC')).toEqual([{ scope: { backendId: '' }, name: 'PC' }]);
  });
});

test('a chat no Bot claims goes under its tool’s own Bot, never one of yours', () => {
  const bots = [
    { id: 'claude-code', backendId: 'cc', runtime: 'claude-code' },
    { id: 'claude-code:scout', backendId: 'cc', runtime: 'claude-code' },
    { id: 'opencode', backendId: 'oc', runtime: 'opencode' },
    { id: 'disk', backendId: 'oc', runtime: 'opencode' },
    { id: 'default', backendId: 'h' },
    { id: 'muse', backendId: 'h' },
    { id: 'acp:grok', backendId: 'g', runtime: 'acp:grok' },
  ];
  const home = (botId: string | undefined, backendId: string) => underBot({ botId, backendId }, bots).botId;
  expect(home(undefined, 'cc')).toBe('claude-code');
  expect(home('build', 'oc')).toBe('opencode');
  expect(home('disk', 'oc')).toBe('disk');
  expect(home(undefined, 'h')).toBe('default');
  expect(home(undefined, 'g')).toBe('acp:grok');
  expect(home(undefined, 'elsewhere')).toBeUndefined();
});
