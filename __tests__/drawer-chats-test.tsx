import AsyncStorage from '@react-native-async-storage/async-storage';
import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { BackHandler, Dimensions, StyleSheet } from 'react-native';

import { SideDrawerContent } from '@/components/nav/side-drawer-content';
import { BotRosterProvider } from '@/context/bot-roster-provider';
import type { PublicBot } from '@/lib/gateway/bots';

// The drawer's chats: every Bot's, newest first. These mount the real drawer over
// the real all-chats read, and stand in only for the gateway.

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
    useSharedValue: (value: unknown) => ({ value }),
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
jest.mock('expo-router', () => ({ useRouter: () => mockEnv.router }));
jest.mock('expo-router/drawer', () => ({
  DrawerContentScrollView: 'DrawerContentScrollView',
  useDrawerStatus: () => mockEnv.drawerStatus,
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/ui/BaseSheet', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  return {
    BaseSheet: ({ visible = true, title, children }: { visible?: boolean; title?: string; children?: never }) =>
      visible ? react.createElement('Sheet', { title }, children) : null,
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
  Skia: {},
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
}));
jest.mock('@/lib/haptics', () => ({
  haptics: {
    selection: () => Promise.resolve(),
    success: () => Promise.resolve(),
    warning: () => Promise.resolve(),
  },
}));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockEnv.gateway }));

type Session = { id: string; title: string; last_active: number };

let mockEnv: {
  router: { push: jest.Mock };
  drawerStatus: 'open' | 'closed';
  closeDrawer: jest.Mock;
  gateway: Record<string, any>;
  sessions: Record<string, Session[] | Error>;
  turns: unknown[];
};
let gate = 0;
let renderer: ReactTestRenderer;

const NOW = new Date(2026, 11, 24, 15, 0, 0).getTime();
const bot = (id: string, name: string) =>
  ({ id, displayName: name, routable: true, backendId: 'hermes' }) as unknown as PublicBot;

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  await AsyncStorage.clear();
  gate += 1;
  mockEnv = {
    router: { push: jest.fn() },
    drawerStatus: 'open',
    closeDrawer: jest.fn(),
    turns: [],
    sessions: {
      forge: [
        { id: 'f1', title: 'Keep the PC awake', last_active: NOW - 30_000 },
        { id: 'f2', title: 'Relay drops at night', last_active: NOW - 86_400_000 },
      ],
      muse: [{ id: 'm1', title: 'Launch post', last_active: NOW - 3_600_000 }],
    },
    gateway: {},
  };
  const env = mockEnv;
  env.gateway = {
    status: 'connected',
    activeGateway: { id: `gate-${gate}`, name: 'Studio' },
    gateways: [{ id: `gate-${gate}` }],
    backends: [],
    botGroups: { list: async () => [] },
    settings: {},
    sessionList: [],
    listBots: async () => [bot('forge', 'Forge'), bot('muse', 'Muse')],
    openBot: jest.fn(),
    requestSurface: jest.fn(),
    clearBot: jest.fn(),
    selectSession: jest.fn(async () => true),
    currentSessionId: 'f1',
    selectedBotId: 'forge',
    pendingApprovals: [],
    pendingQuestions: [],
    activityRunsForActiveGateway: [],
    activityFeed: { readTurns: async () => env.turns },
    readScopedSessions: jest.fn(async (_gatewayId: string, scope: { botId?: string }) => {
      const answer = env.sessions[scope.botId ?? ''] ?? [];
      if (answer instanceof Error) throw answer;
      return answer;
    }),
    rememberedSessions: async () => undefined,
    deleteSessionById: jest.fn(async () => ({ ok: true })),
  };
});

afterEach(async () => {
  await act(async () => renderer.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const element = () =>
  createElement(
    BotRosterProvider,
    null,
    createElement(SideDrawerContent, {
      navigation: { closeDrawer: mockEnv.closeDrawer },
      state: {},
      descriptors: {},
    } as never),
  );

async function settle() {
  for (let index = 0; index < 8; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}
async function mount() {
  await act(async () => {
    renderer = create(element());
  });
  await settle();
}
async function redraw(patch: Record<string, unknown> = {}) {
  mockEnv.gateway = { ...mockEnv.gateway, ...patch };
  await act(async () => renderer.update(element()));
  await settle();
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
const labelled = (label: string | RegExp): ReactTestInstance[] =>
  renderer.root.findAll(
    (node) =>
      typeof node.type === 'string' &&
      typeof node.props.accessibilityLabel === 'string' &&
      (typeof label === 'string' ? node.props.accessibilityLabel === label : label.test(node.props.accessibilityLabel)),
  );
const pressable = (label: string | RegExp): ReactTestInstance =>
  renderer.root.findAll(
    (node) =>
      typeof node.props.onPress === 'function' &&
      typeof node.props.accessibilityLabel === 'string' &&
      (typeof label === 'string' ? node.props.accessibilityLabel === label : label.test(node.props.accessibilityLabel)),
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

test('each Bot heads its own chats, newest first, the open one lit', async () => {
  await mount();
  const rows = labelled(/^(Keep|Launch|Relay)/).map((node) => node.props.accessibilityLabel);
  expect(rows.map((label: string) => label.split(',')[0])).toEqual([
    'Keep the PC awake',
    'Relay drops at night',
    'Launch post',
  ]);
  expect(words()).toMatch(/Forge.*Keep the PC awake.*Relay drops.*Muse.*Launch post/);
  expect(words()).not.toMatch(/Today|Yesterday/);
  expect(labelled(/^Keep the PC awake/)[0].props.accessibilityState).toMatchObject({ selected: true });
  expect(labelled(/^Launch post/)[0].props.accessibilityState).toMatchObject({ selected: false });
});

test('a chat with a question says so, and a running turn says Working', async () => {
  mockEnv.turns = [{ turnId: 't1', sessionId: 'f2', botId: 'forge', status: 'running', startedAt: NOW }];
  mockEnv.gateway.pendingQuestions = [{ questionId: 'q', sessionId: 'm1', botId: 'muse', title: 'Which?', prompts: [] }];
  await mount();
  expect(labelled(/^Launch post, Needs your answer/)).not.toHaveLength(0);
  expect(labelled(/^Relay drops at night, Working/)).not.toHaveLength(0);
});

test('a chat opens with its own scope and the drawer lets go only once it has', async () => {
  let finish: (opened: boolean) => void = () => undefined;
  mockEnv.gateway.selectSession = jest.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
  await mount();
  const row = pressable(/^Launch post/);
  await act(async () => {
    void row.props.onPress();
    void row.props.onPress();
  });
  await settle();
  expect(mockEnv.gateway.selectSession).toHaveBeenCalledTimes(1);
  expect(mockEnv.gateway.selectSession).toHaveBeenCalledWith('m1', { backendId: 'hermes', botId: 'muse' });
  expect(mockEnv.closeDrawer).not.toHaveBeenCalled();

  await act(async () => finish(true));
  await settle();
  expect(mockEnv.gateway.requestSurface).toHaveBeenCalledWith({ kind: 'bot', botId: 'muse' });
  expect(mockEnv.closeDrawer).toHaveBeenCalledTimes(1);
  expect(mockEnv.router.push).toHaveBeenCalledWith('/chat');
});

test('a chat that will not open says so where it is, and the drawer stays', async () => {
  mockEnv.gateway.selectSession = jest.fn(async () => false);
  await mount();
  await press(/^Launch post/);
  expect(words()).toContain('Couldn’t open that chat.');
  expect(mockEnv.closeDrawer).not.toHaveBeenCalled();
});

test('holding a chat offers pin, rename and delete; back lets go', async () => {
  const back: (() => boolean)[] = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_name: string, handler: () => boolean) => {
    back.push(handler);
    return { remove: () => undefined };
  }) as never);
  await mount();
  await hold(/^Launch post/);
  expect(pressable('Pin chat')).toBeDefined();
  expect(pressable('Rename chat')).toBeDefined();
  expect(pressable('Delete chat')).toBeDefined();

  await act(async () => {
    expect(back[back.length - 1]()).toBe(true);
  });
  await settle();
  expect(pressable('Delete chat')).toBeUndefined();
});

test('the same three are accessibility actions on the row', async () => {
  await mount();
  const row = labelled(/^Launch post/)[0];
  expect(row.props.accessibilityActions.map((action: { label: string }) => action.label)).toEqual([
    'Pin',
    'Rename',
    'Delete',
  ]);
});

test('delete confirms, deletes where the chat lives, and says why when it cannot', async () => {
  mockEnv.gateway.deleteSessionById = jest.fn(async () => ({ ok: false, reason: 'This PC cannot delete chats.' }));
  await mount();
  await hold(/^Launch post/);
  await press('Delete chat');
  expect(mockEnv.gateway.deleteSessionById).not.toHaveBeenCalled();
  const confirm = renderer.root.findAll((node) => node.props.label === 'Delete' && node.props.onPress)[0];
  await act(async () => confirm.props.onPress());
  await settle();
  expect(mockEnv.gateway.deleteSessionById).toHaveBeenCalledWith('m1', {
    backendId: 'hermes',
    botId: 'muse',
    gatewayId: `gate-${gate}`,
  });
  expect(words()).toContain('This PC cannot delete chats.');
});

test('rename saves the new name on this phone', async () => {
  await mount();
  await hold(/^Launch post/);
  await press('Rename chat');
  const field = renderer.root.findAll((node) => node.props.accessibilityLabel === 'Name for this chat')[0];
  await act(async () => field.props.onChangeText('Three launch posts'));
  const save = renderer.root.findAll((node) => node.props.label === 'Save' && node.props.onPress)[0];
  await act(async () => save.props.onPress());
  await settle();
  expect(labelled(/^Three launch posts/)).not.toHaveLength(0);
});

test('pinning puts the chat first, under Pinned', async () => {
  await mount();
  await hold(/^Relay drops/);
  await press('Pin chat');
  expect(words()).toMatch(/Pinned.*Relay drops at night.*Keep the PC awake/);
});

test('a switch of PC drops the held chat and the other PC’s list', async () => {
  await mount();
  await hold(/^Launch post/);
  mockEnv.sessions = {};
  await redraw({ activeGateway: { id: `other-${gate}`, name: 'Laptop' } });
  expect(pressable('Delete chat')).toBeUndefined();
  expect(labelled(/^Launch post/)).toHaveLength(0);
});

test('three a Bot, then its own page, or All chats; search opens the same page', async () => {
  mockEnv.sessions = {
    forge: Array.from({ length: 40 }, (_, index) => ({
      id: `c${index}`,
      title: `Chat ${index}`,
      last_active: NOW - index * 60_000,
    })),
  };
  await mount();
  expect(labelled(/^Chat \d+,/)).toHaveLength(3);
  expect(labelled(/^Chat [012],/)).toHaveLength(3);
  await press('All of Forge’s chats');
  expect(mockEnv.router.push).toHaveBeenLastCalledWith('/chats?bot=forge');
  await press('All chats');
  expect(mockEnv.router.push).toHaveBeenLastCalledWith('/chats');
  await press('Find a chat');
  expect(mockEnv.router.push).toHaveBeenLastCalledWith('/chats?search=1');
});

test('nothing yet has its own line', async () => {
  mockEnv.sessions = {};
  await mount();
  expect(words()).toContain('Your chats will show up here.');
  expect(labelled('All chats')).toHaveLength(0);
});

test('one Bot that cannot be read never hides the others, and can be tried again', async () => {
  mockEnv.sessions.muse = new Error('down');
  await mount();
  expect(labelled(/^Keep the PC awake/)).not.toHaveLength(0);
  expect(words()).toContain('Couldn’t reach Muse’s chats.');

  mockEnv.sessions.muse = [{ id: 'm1', title: 'Launch post', last_active: NOW }];
  await press('Couldn’t reach Muse’s chats. Try again');
  expect(labelled(/^Launch post/)).not.toHaveLength(0);
  expect(words()).not.toContain('Couldn’t reach');
});

test('a direct chat on a gateway with no backends opens as it always did, with no empty scope', async () => {
  mockEnv.gateway.listBots = async () => [];
  mockEnv.gateway.selectedBotId = undefined;
  mockEnv.sessions = { '': [{ id: 'd1', title: 'Plain question', last_active: NOW }] };
  await mount();
  await press(/^Plain question, Direct chat/);
  expect(mockEnv.gateway.selectSession).toHaveBeenCalledWith('d1', undefined);
  expect(mockEnv.gateway.requestSurface).toHaveBeenCalledWith({ kind: 'configurable' });
});

const scrollView = () => renderer.root.findAll((node) => (node.type as unknown) === 'DrawerContentScrollView')[0];

test('the list has room for a row’s overhang, and fades over its last 40 above the foot', async () => {
  // Jest's window is at 200% text, where the foot scrolls with the list.
  act(() => Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 } }));
  await mount();
  const { style, contentContainerStyle, fadingEdgeLength } = scrollView().props;
  expect(StyleSheet.flatten(style)).toMatchObject({ marginLeft: -12 });
  expect(StyleSheet.flatten(contentContainerStyle)).toMatchObject({ paddingStart: 12 });
  expect(fadingEdgeLength).toEqual({ start: 24, end: 40 });
});
