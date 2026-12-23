import type { PublicBot } from '@/lib/gateway/bots';
import { MAX_PINS, drawerBots, resolveDefaultBot } from '@/lib/gateway/bot-home';
import {
  BOT_HOME_KEY,
  clearBotHomeForGateway,
  parseBotHome,
  readBotHome,
  resetBotHomeForTests,
  saveDefaultBot,
  togglePin,
} from '@/lib/gateway/bot-home-store';
import { RECENT_BOT_SHORTCUTS_KEY, readRecentBots } from '@/lib/gateway/shortcut-donation';

const mockStore = new Map<string, string>();
let mockRefuse = false;

jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (mockRefuse) throw new Error('storage full');
      mockStore.set(key, value);
    },
    removeItem: async (key: string) => {
      mockStore.delete(key);
    },
  },
}));
jest.mock('@/lib/gateway/shortcut-donation-native', () => ({ applyRecentBotShortcutsNative: jest.fn() }));

const bot = (id: string, routable = true): PublicBot => ({ id, displayName: id, routable });
const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map((id) => bot(id));
const hermesDefault = bot('default');
const unset = bot('unset', false);
const stored = () => JSON.parse(mockStore.get(BOT_HOME_KEY) ?? '{}');

beforeEach(() => {
  mockStore.clear();
  mockRefuse = false;
  resetBotHomeForTests();
});

describe('which Bot the opening shows', () => {
  test('the saved default wins while it is set up', () => {
    expect(resolveDefaultBot('b', [a, b])?.id).toBe('b');
  });

  test('a deleted or unset default falls to `default`, then to the first set-up Bot', () => {
    expect(resolveDefaultBot('gone', [a, hermesDefault])?.id).toBe('default');
    expect(resolveDefaultBot('gone', [unset, a])?.id).toBe('a');
    expect(resolveDefaultBot('unset', [unset, a])?.id).toBe('a');
    expect(resolveDefaultBot('gone', [unset])).toBeUndefined();
  });

  test('a `default` Bot that is not set up is passed over', () => {
    expect(resolveDefaultBot(undefined, [bot('default', false), a])?.id).toBe('a');
  });

  test('falling back never overwrites the saved choice', async () => {
    await saveDefaultBot('g1', 'b');
    resolveDefaultBot('b', [a]);
    expect(stored().g1.defaultId).toBe('b');
  });
});

describe('what is kept', () => {
  test('each Gate keeps its own default and pins', async () => {
    await saveDefaultBot('g1', 'b');
    await togglePin('g2', 'a');
    expect(readBotHome('g2')).toEqual({ defaultId: undefined, pins: ['a'] });
    expect(readBotHome('g1')).toEqual({ defaultId: 'b', pins: [] });
  });

  test('a fifth pin is refused', async () => {
    for (const id of ['a', 'b', 'c', 'd']) expect(await togglePin('g1', id)).toBe('pinned');
    expect(MAX_PINS).toBe(4);
    expect(await togglePin('g1', 'e')).toBe('full');
    expect(readBotHome('g1').pins).toEqual(['a', 'b', 'c', 'd']);
    expect(await togglePin('g1', 'a')).toBe('unpinned');
    expect(await togglePin('g1', 'e')).toBe('pinned');
  });

  test('pins of deleted Bots do not fill the four places', async () => {
    for (const id of ['a', 'b', 'c', 'gone']) await togglePin('g1', id);
    expect(await togglePin('g1', 'e', ['a', 'b', 'c', 'e'])).toBe('pinned');
    expect(readBotHome('g1').pins).toEqual(['a', 'b', 'c', 'e']);
  });

  test('a refused write says so', async () => {
    await saveDefaultBot('g1', 'a');
    mockRefuse = true;
    expect(await saveDefaultBot('g1', 'b')).toBe(false);
    expect(await togglePin('g1', 'b')).toBe('failed');
  });

  test('two pins at once both land', async () => {
    await Promise.all([togglePin('g1', 'a'), togglePin('g1', 'b')]);
    expect(stored().g1.pins).toEqual(['a', 'b']);
  });

  test('a removed Gate takes its choices with it', async () => {
    await saveDefaultBot('g1', 'a');
    await saveDefaultBot('g2', 'b');
    await clearBotHomeForGateway('g1');
    expect(stored()).toEqual({ g2: { defaultId: 'b', pins: [] } });
  });

  test('unreadable storage reads as empty', () => {
    expect(parseBotHome('{oops')).toEqual({});
    expect(parseBotHome(null)).toEqual({});
    expect(parseBotHome('{"g1":{"defaultId":7,"pins":["a","a",3,"","b"]},"g2":[]}')).toEqual({
      g1: { defaultId: undefined, pins: ['a', 'b'] },
    });
  });
});

describe('the drawer', () => {
  test('recent leaves out pinned and deleted Bots', () => {
    const { recent } = drawerBots({ pins: ['a'], recents: ['a', 'gone', 'b'], bots: [a, b] });
    expect(recent.map((x) => x.id)).toEqual(['b']);
  });

  test('with no pins the first four Bots show, with the hint', () => {
    expect(drawerBots({ pins: [], recents: [], bots: [a, b, c, d, e] })).toMatchObject({
      hint: true,
      pinned: [a, b, c, d],
    });
  });

  test('a Bot standing in for a pin is not repeated under Recent', () => {
    const { pinned, recent } = drawerBots({ pins: [], recents: ['e', 'a'], bots: [a, b, c, d, e] });
    expect(pinned).toEqual([a, b, c, d]);
    expect(recent).toEqual([e]);
  });

  test('recent Bots are read from the ledger a send already keeps, per Gate', async () => {
    mockStore.set(
      RECENT_BOT_SHORTCUTS_KEY,
      JSON.stringify({ gateways: { g1: ['b', 'a'], g2: ['c'] }, publishedGatewayId: 'g1' }),
    );
    expect(await readRecentBots('g1')).toEqual(['b', 'a']);
    expect(await readRecentBots('g3')).toEqual([]);
  });
});
