import AsyncStorage from '@react-native-async-storage/async-storage';
import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ChatsPage } from '@/components/chat/chats-page';
import { BotRosterProvider } from '@/context/bot-roster-provider';
import type { PublicBot } from '@/lib/gateway/bots';

// The /chats page: every chat, found by word or by Bot. The real all-chats read
// runs under it; only the gateway is stood in for.

jest.mock('react-native-reanimated', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_target, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  const easing = new Proxy(
    { bezier: () => (value: number) => value },
    {
      get: (target, key) =>
        key in target
          ? (target as unknown as Record<string | symbol, unknown>)[key]
          : () => (value: number) => value,
    },
  ) as Record<string, unknown>;
  return {
    default: { View: 'Animated.View', createAnimatedComponent: (component: unknown) => component },
    Easing: easing,
    useSharedValue: (value: unknown) => ({ value, get: () => value, set: () => undefined }),
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => false,
    withSpring: (value: unknown) => value,
    withTiming: (value: unknown) => value,
    withRepeat: (value: unknown) => value,
    cancelAnimation: () => undefined,
    View: 'Animated.View',
    Text: 'Animated.Text',
    ScrollView: 'Animated.ScrollView',
    createAnimatedComponent: (component: unknown) => component,
    runOnJS: (fn: unknown) => fn,
    FadeIn: { duration: chain, easing: chain, delay: chain },
    FadeInDown: { duration: chain, easing: chain, delay: chain },
    FadeOut: { duration: chain, easing: chain },
    Layout: { duration: chain, easing: chain },
    LinearTransition: { duration: chain, easing: chain },
    Keyframe: class {
      duration() {
        return this;
      }

      easing() {
        return this;
      }
    },
  };
});
jest.mock('expo-router', () => ({
  useRouter: () => mockEnv.router,
  useLocalSearchParams: () => mockEnv.params,
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/ui/BaseSheet', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  return {
    BaseSheet: ({ visible = true, title, children, footer, onClose }: Record<string, any>) =>
      visible ? react.createElement('Sheet', { title, onClose }, children, footer) : null,
    useKeyboardHeight: () => 0,
  };
});
jest.mock('@/components/ui/TextField', () => ({ TextField: 'TextField' }));
jest.mock('@/lib/cache/swr-store', () => ({
  readCached: jest.fn(async () => null),
  writeCached: jest.fn(async () => undefined),
}));
jest.mock('@shopify/react-native-skia', () => ({
  Canvas: 'Canvas',
  Fill: 'Fill',
  Shader: 'Shader',
  Skia: { RuntimeEffect: { Make: () => null } },
  Group: 'Group',
  Circle: 'Circle',
  Path: 'Path',
  LinearGradient: 'LinearGradient',
  SweepGradient: 'SweepGradient',
  useClock: () => 0,
  usePathValue: () => ({ current: null }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: 'SafeAreaView',
}));
jest.mock('@/lib/haptics', () => ({
  haptics: {
    light: () => Promise.resolve(),
    selection: () => Promise.resolve(),
    success: () => Promise.resolve(),
    warning: () => Promise.resolve(),
  },
}));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockEnv.gateway }));

type Session = { id: string; title: string; last_active: number };

let mockEnv: {
  router: { dismissTo: jest.Mock; back: jest.Mock; replace: jest.Mock; canGoBack: () => boolean };
  params: { search?: string };
  gateway: Record<string, any>;
  sessions: Record<string, Session[] | Error>;
};
let gate = 0;
let renderer: ReactTestRenderer;
const NOW = new Date(2026, 11, 24, 15, 0, 0).getTime();
const DAY = 86_400_000;
const bot = (id: string, name: string) =>
  ({ id, displayName: name, routable: true, backendId: 'hermes' }) as unknown as PublicBot;

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  await AsyncStorage.clear();
  gate += 1;
  mockEnv = {
    router: { dismissTo: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
    params: {},
    sessions: {
      forge: [
        { id: 'f1', title: 'Keep the PC awake', last_active: NOW - 30_000 },
        { id: 'f2', title: 'Relay drops at night', last_active: NOW - 3 * DAY },
      ],
      muse: [{ id: 'm1', title: 'Launch post', last_active: NOW - DAY }],
    },
    gateway: {},
  };
  const env = mockEnv;
  env.gateway = {
    status: 'connected',
    activeGateway: { id: `gate-${gate}`, name: 'Studio' },
    backends: [],
    botGroups: { list: async () => [] },
    listBots: async () => [bot('forge', 'Forge'), bot('muse', 'Muse')],
    requestSurface: jest.fn(),
    selectSession: jest.fn(async () => true),
    currentSessionId: 'f1',
    selectedBotId: 'forge',
    pendingQuestions: [],
    activityFeed: { readTurns: async () => [] },
    readScopedSessions: jest.fn(async (_gatewayId: string, scope: { botId?: string }, limit = 20) => {
      const answer = env.sessions[scope.botId ?? ''] ?? [];
      if (answer instanceof Error) throw answer;
      return answer.slice(0, limit);
    }),
    rememberedSessions: async () => undefined,
    deleteSessionById: jest.fn(async () => ({ ok: true })),
  };
});

afterEach(async () => {
  await act(async () => renderer.unmount());
  jest.useRealTimers();
});

const element = () => createElement(BotRosterProvider, null, createElement(ChatsPage));
async function mount() {
  await act(async () => {
    renderer = create(element());
  });
  await settle();
}

async function settle() {
  for (let index = 0; index < 8; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}
function words(): string {
  const out: string[] = [];
  const walk = (node: any): void => {
    if (typeof node === 'string') out.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node?.children) walk(node.children);
  };
  walk(renderer.toJSON());
  return out.join(' | ');
}
const matches = (label: string | RegExp, value: unknown) =>
  typeof value === 'string' && (typeof label === 'string' ? value === label : label.test(value));
const labelled = (label: string | RegExp): ReactTestInstance[] =>
  renderer.root.findAll((node) => typeof node.type === 'string' && matches(label, node.props.accessibilityLabel));
const pressable = (label: string | RegExp): ReactTestInstance =>
  renderer.root.findAll(
    (node) => typeof node.props.onPress === 'function' && matches(label, node.props.accessibilityLabel ?? node.props.label),
  )[0];
async function press(label: string | RegExp) {
  const node = pressable(label);
  if (!node) throw new Error(`nothing to press called ${label}`);
  await act(async () => {
    await node.props.onPress();
  });
  await settle();
}
async function hold(label: RegExp) {
  const row = renderer.root.findAll(
    (node) => typeof node.props.onLongPress === 'function' && label.test(node.props.accessibilityLabel ?? ''),
  )[0];
  await act(async () => {
    await row.props.onLongPress();
  });
  await settle();
}
const field = (label: string) => renderer.root.findAll((node) => node.props.accessibilityLabel === label)[0];
async function type(label: string, text: string) {
  await act(async () => field(label).props.onChangeText(text));
  await settle();
}
const rows = (pattern: RegExp) => labelled(pattern).map((node) => node.props.accessibilityLabel.split(',')[0]);

test('pinned first, then by day; the search field takes the keyboard only from the search button', async () => {
  await mount();
  expect(field('Find a chat').props.autoFocus).toBe(false);
  await hold(/^Relay drops/);
  await press('Pin chat');
  expect(words()).toMatch(/Pinned.*Relay drops at night.*Today.*Keep the PC awake.*Yesterday.*Launch post/);
  await act(async () => renderer.unmount());
  mockEnv.params = { search: '1' };
  await mount();
  expect(field('Find a chat').props.autoFocus).toBe(true);
});

test('one gem filters at a time, All first', async () => {
  await mount();
  expect(rows(/^(Keep|Launch|Relay)/)).toHaveLength(3);
  expect(pressable('All chats').props.accessibilityState).toMatchObject({ selected: true });
  await press('Only Muse’s chats');
  expect(rows(/^(Keep|Launch|Relay)/)).toEqual(['Launch post']);
  expect(pressable('All chats').props.accessibilityState).toMatchObject({ selected: false });
  await press('All chats');
  expect(rows(/^(Keep|Launch|Relay)/)).toHaveLength(3);
});

test('by word, and nothing found says so with Clear', async () => {
  await mount();
  await type('Find a chat', 'relay');
  expect(rows(/^(Keep|Launch|Relay)/)).toEqual(['Relay drops at night']);
  await type('Find a chat', 'zzz');
  expect(words()).toContain('No chats match “zzz”.');
  await press('Clear');
  expect(rows(/^(Keep|Launch|Relay)/)).toHaveLength(3);
});

test('show older reads further into the chosen Bot only', async () => {
  mockEnv.sessions.forge = Array.from({ length: 25 }, (_, index) => ({
    id: `c${index}`,
    title: `Chat ${index}`,
    last_active: NOW - index * 60_000,
  }));
  await mount();
  expect(pressable('Show older')).toBeUndefined();
  await press('Only Forge’s chats');
  (mockEnv.gateway.readScopedSessions as jest.Mock).mockClear();
  await press('Show older');
  expect(mockEnv.gateway.readScopedSessions.mock.calls).toEqual([
    [`gate-${gate}`, { backendId: 'hermes', botId: 'forge' }, 40],
  ]);
  expect(pressable('Show older')).toBeUndefined();
});

test('a chat opens with its own scope, once, and the page gives way to it', async () => {
  let finish: (opened: boolean) => void = () => undefined;
  mockEnv.gateway.selectSession = jest.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
  await mount();
  const row = pressable(/^Launch post/);
  await act(async () => {
    void row.props.onPress();
    void row.props.onPress();
  });
  await settle();
  expect(mockEnv.gateway.selectSession.mock.calls).toEqual([['m1', { backendId: 'hermes', botId: 'muse' }]]);
  expect(mockEnv.router.dismissTo).not.toHaveBeenCalled();
  await act(async () => finish(true));
  await settle();
  expect(mockEnv.gateway.requestSurface).toHaveBeenCalledWith({ kind: 'bot', botId: 'muse' });
  expect(mockEnv.router.dismissTo).toHaveBeenCalledWith('/chat');
});

test('delete confirms and deletes where the chat lives', async () => {
  await mount();
  await hold(/^Launch post/);
  await press('Delete chat');
  expect(mockEnv.gateway.deleteSessionById).not.toHaveBeenCalled();
  await press('Delete');
  expect(mockEnv.gateway.deleteSessionById).toHaveBeenCalledWith('m1', {
    backendId: 'hermes',
    botId: 'muse',
    gatewayId: `gate-${gate}`,
  });
});

test('one Bot that cannot be read leaves the others, with one quiet line', async () => {
  mockEnv.sessions.muse = new Error('down');
  await mount();
  expect(rows(/^(Keep|Relay)/)).toHaveLength(2);
  expect(words()).toContain('Couldn’t reach Muse’s chats.');
});

test('200 chats are a windowed list', async () => {
  mockEnv.sessions.forge = Array.from({ length: 200 }, (_, index) => ({
    id: `c${index}`,
    title: `Chat ${index}`,
    last_active: NOW - index * 60_000,
  }));
  mockEnv.gateway.readScopedSessions = jest.fn(async (_g: string, scope: { botId?: string }) =>
    scope.botId === 'forge' ? mockEnv.sessions.forge : [],
  );
  await mount();
  expect(labelled(/^Chat \d+,/).length).toBeLessThan(60);
});

test('what is live at the desk is on top, once, and every PC chat says its folder', async () => {
  const folder = { id: 'x', name: 'orchard-shop' };
  mockEnv.gateway.readWork = jest.fn(async () => ({
    chats: [
      { id: 'f1', backendId: 'hermes', botId: 'forge', title: 'Keep the PC awake', last_active: NOW / 1000, folder, desk: 'working' },
      { id: 'c9', backendId: 'hermes', botId: 'muse', title: 'Speed up search', last_active: NOW / 1000, folder },
    ],
    folders: [],
    missing: [],
  }));
  await mount();
  expect(words()).toMatch(/On your PC now.*Keep the PC awake.*Working now, orchard-shop/);
  expect(words().match(/Keep the PC awake/g)).toHaveLength(1);
  expect(words()).toContain('Muse, orchard-shop');
  await press(/^Keep the PC awake\. Working now/);
  expect(mockEnv.gateway.requestSurface).toHaveBeenCalledWith({ kind: 'bot', botId: 'forge' });
  await type('Find a chat', 'speed');
  expect(words()).not.toContain('On your PC now');
});
