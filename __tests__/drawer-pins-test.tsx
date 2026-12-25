import AsyncStorage from '@react-native-async-storage/async-storage';
import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet } from 'react-native';

import { SideDrawerContent } from '@/components/nav/side-drawer-content';
import { BotRosterProvider } from '@/context/bot-roster-provider';
import { BOT_HOME_KEY, resetBotHomeForTests } from '@/lib/gateway/bot-home-store';
import type { PublicBot } from '@/lib/gateway/bots';

// The drawer keeps your people: up to four pinned Bots across the top. These mount the real drawer over the real roster and pin store.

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
jest.mock('expo-router', () => ({ useRouter: () => ({ push: (...args: unknown[]) => mockEnv.push(...args) }) }));
jest.mock('expo-router/drawer', () => ({ DrawerContentScrollView: 'DrawerContentScrollView', useDrawerStatus: () => mockEnv.drawerStatus }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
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
jest.mock('@/lib/haptics', () => ({ haptics: { selection: () => Promise.resolve() } }));


let mockEnv: {
  drawerStatus: 'open' | 'closed';
  push: jest.Mock;
  gateway: Record<string, unknown>;
};
// The drawer's chats are read too; these tests are about the Bots above them.
const mockChats = {
  backends: [],
  selectSession: async () => true,
  readScopedSessions: async () => [],
  rememberedSessions: async () => undefined,
  deleteSessionById: async () => ({ ok: true }),
};
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => ({ ...mockChats, ...mockEnv.gateway }) }));

const bot = (id: string, routable = true) =>
  ({ id, displayName: id[0].toUpperCase() + id.slice(1), routable }) as unknown as PublicBot;
const BOTS = [bot('closer'), bot('coder'), bot('writer'), bot('fifth'), bot('sixth')];

let renderer: ReactTestRenderer | null = null;
const openBot = jest.fn();
const requestSurface = jest.fn();
const closeDrawer = jest.fn();

async function settle(rounds = 8) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const tree = () =>
  createElement(
    BotRosterProvider,
    null,
    createElement(SideDrawerContent, {
      navigation: { closeDrawer },
      state: { routes: [{ name: 'chat', key: 'chat' }], index: 0, key: 'drawer', routeNames: ['chat'] },
      descriptors: {},
    } as never),
  );

async function mount(input: { pins?: string[]; recents?: string[]; gateway?: Record<string, unknown> } = {}) {
  await AsyncStorage.setItem(BOT_HOME_KEY, JSON.stringify({ 'gate-1': { pins: input.pins ?? [] } }));
  await AsyncStorage.setItem(
    'versutus:recent-bot-shortcuts',
    JSON.stringify({ gateways: { 'gate-1': input.recents ?? [] } }),
  );
  mockEnv.gateway = { ...mockEnv.gateway, ...input.gateway };
  await act(async () => {
    renderer = create(tree());
  });
  await settle();
}

async function redraw(patch: Record<string, unknown> = {}, drawerStatus: 'open' | 'closed' = mockEnv.drawerStatus) {
  mockEnv.drawerStatus = drawerStatus;
  mockEnv.gateway = { ...mockEnv.gateway, ...patch };
  await act(async () => {
    renderer!.update(tree());
  });
  await settle();
}

const avatars = (root: ReactTestInstance) =>
  root.findAllByType('BotAvatar' as never).map((node) => node.props.name as string);
/** Every Bot drawn, but for the small ones in Council's picture. */
const names = () =>
  renderer!.root
    .findAllByType('BotAvatar' as never)
    .filter((node) => node.props.size >= 40)
    .map((node) => node.props.name as string);
const section = (title: string) => avatars(renderer!.root.findAll((node) => node.props.testID === `drawer-${title}`)[0]);

function said(): string {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') out.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') walk((node as { children?: unknown }).children);
  };
  walk(renderer!.toJSON());
  return out.join(' | ');
}

/** The pressable itself, which is the outermost node that carries the label. */
function control(label: string): ReactTestInstance {
  const found = renderer!.root.findAll(
    (node) => typeof node.props.accessibilityLabel === 'string' && node.props.accessibilityLabel.startsWith(label),
  )[0];
  if (!found) throw new Error(`nothing labelled "${label}"`);
  return found;
}

async function tap(label: string) {
  await act(async () => {
    await control(label).props.onPress();
  });
  await settle();
}

async function hold(name: string) {
  await act(async () => {
    await control(`Chat with ${name}`).props.onLongPress();
  });
  await settle();
}

beforeEach(async () => {
  await AsyncStorage.clear();
  resetBotHomeForTests();
  openBot.mockReset().mockResolvedValue(true);
  requestSurface.mockReset();
  closeDrawer.mockReset();
  mockEnv = {
    drawerStatus: 'open',
    push: jest.fn(),
    gateway: {
      status: 'connected',
      statusDetail: undefined,
      activeGateway: { id: 'gate-1', name: 'Studio' },
      gateways: [{ id: 'gate-1', name: 'Studio' }],
      settings: {},
      listBots: async () => BOTS,
      botGroups: { list: async () => [] },
      openBot,
      requestSurface,
      clearBot: jest.fn(),
      pendingApprovals: [],
      pendingQuestions: [],
      activityRunsForActiveGateway: [],
    },
  };
});

afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
  });
  renderer = null;
});

test('only the pinned Bots sit across the top; the ones last written to are chats now', async () => {
  await mount({ pins: ['writer'], recents: ['coder', 'writer', 'closer'] });
  expect(names()).toEqual(['Writer']);
  expect(section('Pinned')).toEqual(['Writer']);
});

test('with nothing pinned, the first four Bots stand in and the drawer says how to pin', async () => {
  await mount({ recents: ['sixth', 'closer'] });
  expect(names()).toEqual(['Closer', 'Coder', 'Writer', 'Fifth']);
  expect(said()).toContain('Hold a Bot to pin it');
  expect(said()).not.toContain('Pinned');
});

test('holding a Bot pins it, and holding it again unpins it', async () => {
  await mount();
  await hold('Writer');
  expect(section('Pinned')).toEqual(['Writer']);
  await hold('Writer');
  expect(section('Your team')).toEqual(['Closer', 'Coder', 'Writer', 'Fifth']);
  expect(openBot).not.toHaveBeenCalled();
});

test('a screen reader can pin without holding', async () => {
  await mount();
  const row = control('Chat with Coder');
  expect(row.props.accessibilityActions).toEqual([{ name: 'longpress', label: 'Pin' }]);
  await act(async () => {
    row.props.onAccessibilityAction({ nativeEvent: { actionName: 'longpress' } });
  });
  await settle();
  expect(section('Pinned')).toEqual(['Coder']);
  expect(control('Chat with Coder').props.accessibilityActions).toEqual([{ name: 'longpress', label: 'Unpin' }]);
});

test('a pinned Bot reopens its last conversation, not a new one', async () => {
  await mount({ pins: ['coder'] });
  await tap('Chat with Coder');
  expect(openBot).toHaveBeenCalledTimes(1);
  expect(openBot.mock.calls[0]).toEqual(['coder']);
  expect(requestSurface).toHaveBeenCalledWith({ kind: 'bot', botId: 'coder' });
  expect(closeDrawer).toHaveBeenCalled();
});

test('each Bot says what it is doing, and a question counts as waiting on you', async () => {
  await mount({
    pins: ['writer', 'coder', 'closer'],
    gateway: {
      pendingQuestions: [{ questionId: 'q', sessionId: 's', backendId: 'b', botId: 'coder', title: '', prompts: [] }],
      activityRunsForActiveGateway: [
        { id: 'r', botId: 'writer', status: 'running', prompt: 'x', startedAt: 1, events: [] },
      ],
    },
  });
  expect(control('Chat with Coder').props.accessibilityLabel).toBe('Chat with Coder, waiting on you');
  expect(control('Chat with Writer').props.accessibilityLabel).toBe('Chat with Writer, working');
  expect(control('Chat with Closer').props.accessibilityLabel).toBe('Chat with Closer');
});

test('the tabs hold Chat, Activity and Tools; the drawer holds the rest', async () => {
  await mount();
  for (const gone of ['Chats', 'Activity', 'Tools']) {
    expect(renderer!.root.findAll((node) => node.props.accessibilityLabel === gone)).toHaveLength(0);
  }
  for (const [label, href] of [
    ['Council', '/council'],
    ['Routines', '/routines'],
    ['Usage', '/usage'],
    ['Settings', '/gateway/settings'],
    ['Gate status', '/gateway/setup'],
  ]) {
    await tap(label);
    expect(mockEnv.push).toHaveBeenLastCalledWith(href);
  }
});

test('a Bot that is replying reads Working, and nothing does on a Gate that is not connected', async () => {
  const activityFeed = {
    readTurns: jest.fn(async () => [{ turnId: 't', botId: 'closer', status: 'running', startedAt: Date.now() }]),
  };
  await mount({ pins: ['closer'], gateway: { activityFeed } });
  expect(control('Chat with Closer').props.accessibilityLabel).toBe('Chat with Closer, working');
  await redraw({ status: 'disconnected' });
  expect(control('Chat with Closer').props.accessibilityLabel).toBe('Chat with Closer');
});

test('the drawer names the connected PC, not a saved address', async () => {
  await mount({ gateway: { settings: { pcName: 'Ethanspc' } } });
  expect(said()).toContain('Studio');
  expect(said()).not.toContain('Ethanspc');
});

test('the pin hint sits under the names and goes for good once a Bot has been pinned', async () => {
  await mount();
  const hint = renderer!.root.findAll((node) => node.props.children === 'Hold a Bot to pin it' && node.props.style)[0];
  expect(StyleSheet.flatten(hint.props.style)).toMatchObject({ marginTop: 10 });
  await hold('Writer');
  await hold('Writer');
  expect(section('Your team')).toHaveLength(4);
  expect(said()).not.toContain('Hold a Bot to pin it');
});
