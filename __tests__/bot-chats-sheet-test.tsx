import AsyncStorage from '@react-native-async-storage/async-storage';
import { createElement, type ElementType } from 'react';
import { Platform } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { BotChatsSheet } from '@/components/chat/bot-chats-sheet';
import { deleteWords } from '@/components/chat/chat-actions';
import type { SessionItem } from '@/lib/gateway/session-list';

// The chats of the Bot on screen, or your own: what the old sessions list did.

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

let mockEnv: { gateway: Record<string, any> };
let renderer: ReactTestRenderer;
const NOW = new Date(2026, 11, 24, 15, 0, 0).getTime();
const DAY = 86_400_000;
const SESSIONS: SessionItem[] = [
  { id: 's1', title: 'Keep the PC awake', updatedAt: NOW - 30_000, numMessages: 42 },
  {
    id: 's2',
    title: 'Relay drops at night',
    updatedAt: NOW - 3 * DAY,
    numMessages: 18,
    preview: 'The router sleeps',
    totalTokens: 1200,
    costUsd: 0.5,
  },
];
let onClose: jest.Mock;
let onOpenById: jest.Mock;
let props: Record<string, unknown>;

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  await AsyncStorage.clear();
  onClose = jest.fn();
  onOpenById = jest.fn(async () => ({ ok: true }));
  props = { visible: true, bot: { id: 'forge', name: 'Forge' }, sessions: SESSIONS };
  mockEnv = {
    gateway: {
      status: 'connected',
      activeGateway: { id: 'gate-1', name: 'Studio' },
      selectedBotId: 'forge',
      selectedBackendId: 'hermes',
      currentSessionId: 's1',
      sessionListLoaded: true,
      sessionListError: undefined,
      sessionListHasOlder: false,
      loadingOlderSessions: false,
      pendingQuestions: [],
      activityFeed: { readTurns: async () => [] },
      selectSession: jest.fn(async () => true),
      createNewSession: jest.fn(async () => undefined),
      deleteSessionById: jest.fn(async () => ({ ok: true })),
      openSessionSelector: jest.fn(),
      loadOlderSessions: jest.fn(),
    },
  };
});

afterEach(async () => {
  await act(async () => renderer.unmount());
  jest.useRealTimers();
});

const element = () => createElement(BotChatsSheet, { ...props, onClose, onOpenById } as never);
async function mount() {
  await act(async () => {
    renderer = create(element());
  });
  await settle();
}
async function redraw(patch: Record<string, unknown> = {}, gateway: Record<string, unknown> = {}) {
  props = { ...props, ...patch };
  mockEnv.gateway = { ...mockEnv.gateway, ...gateway };
  await act(async () => renderer.update(element()));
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

const sheetTitle = () => renderer.root.findAll((node) => (node.type as unknown) === 'Sheet')[0].props.title;

test('named for the Bot, or yours; grouped, the open one lit, counts under the titles', async () => {
  await mount();
  expect(sheetTitle()).toBe('Chats with Forge');
  expect(words()).toMatch(/Today.*Keep the PC awake.*42 messages.*This week.*Relay drops at night.*18 messages/);
  expect(labelled(/^Keep the PC awake/)[0].props.accessibilityState).toMatchObject({ selected: true });
  await redraw({ bot: undefined });
  expect(sheetTitle()).toBe('Your chats');
});

test('before its read it says it is reading; a refusal is named and can be tried again', async () => {
  props.sessions = [];
  mockEnv.gateway.sessionListLoaded = false;
  await mount();
  expect(field('Reading your chats')).toBeDefined();
  await redraw({}, { sessionListError: 'Chats could not be read.' });
  expect(words()).toContain('Chats could not be read.');
  await press('Try again');
  expect(mockEnv.gateway.openSessionSelector).toHaveBeenCalledTimes(1);
  await redraw({}, { sessionListError: undefined, sessionListLoaded: true });
  expect(words()).toContain('No chats yet');
});

test('search finds by title, preview and id, and nothing found can be cleared', async () => {
  await mount();
  await type('Find a chat', 'router');
  expect(rows(/^(Keep|Relay)/)).toEqual(['Relay drops at night']);
  await type('Find a chat', 's1');
  expect(rows(/^(Keep|Relay)/)).toEqual(['Keep the PC awake']);
  await type('Find a chat', 'zzz');
  expect(words()).toContain('No chats match “zzz”.');
  await press('Clear');
  expect(rows(/^(Keep|Relay)/)).toHaveLength(2);
});

test('a tap opens the chat, once', async () => {
  await mount();
  const row = pressable(/^Relay drops/);
  await act(async () => {
    void row.props.onPress();
    void row.props.onPress();
  });
  await settle();
  expect(mockEnv.gateway.selectSession.mock.calls).toEqual([['s2']]);
});

test('New chat is the one main action; a name is optional, behind Name it', async () => {
  await mount();
  expect(field('Chat name')).toBeUndefined();
  await press('New chat');
  expect(mockEnv.gateway.createNewSession.mock.calls).toEqual([[undefined]]);
  await redraw({ visible: false });
  await redraw({ visible: true });
  await press('More');
  await press('Name it');
  await type('Chat name', '  Trip  ');
  await press('New chat');
  expect(mockEnv.gateway.createNewSession).toHaveBeenLastCalledWith('Trip');
});

test('two quick taps make one chat', async () => {
  mockEnv.gateway.createNewSession = jest.fn(() => new Promise(() => undefined));
  await mount();
  const button = pressable('New chat');
  await act(async () => {
    void button.props.onPress();
    void button.props.onPress();
  });
  await settle();
  expect(mockEnv.gateway.createNewSession).toHaveBeenCalledTimes(1);
});

test('held: preview and spend show, and delete confirms in the chat’s own scope', async () => {
  await mount();
  await hold(/^Relay drops/);
  expect(words()).toContain('The router sleeps');
  expect(words()).toMatch(/1\.2k tok · \$0\.50/);
  await press('Delete chat');
  expect(mockEnv.gateway.deleteSessionById).not.toHaveBeenCalled();
  await press('Delete');
  expect(mockEnv.gateway.deleteSessionById).toHaveBeenCalledWith('s2', {
    backendId: 'hermes',
    botId: 'forge',
    gatewayId: 'gate-1',
  });
});

test('pin and rename are kept on this phone', async () => {
  await mount();
  await hold(/^Relay drops/);
  await press('Pin chat');
  expect(words()).toMatch(/Pinned.*Relay drops at night.*Today/);
  await hold(/^Relay drops/);
  await press('Rename chat');
  await type('Name for this chat', 'Router naps');
  await press('Save');
  expect(labelled(/^Router naps/)).not.toHaveLength(0);
});

test('show older and the window’s own end', async () => {
  mockEnv.gateway.sessionListHasOlder = true;
  await mount();
  await press('Show older');
  expect(mockEnv.gateway.loadOlderSessions).toHaveBeenCalledTimes(1);
  await redraw({}, { loadingOlderSessions: true });
  expect(pressable('Loading older…').props.accessibilityState).toMatchObject({ busy: true, disabled: true });
});

test('open by id and refresh wait under More', async () => {
  await mount();
  expect(field('Chat id')).toBeUndefined();
  await press('More');
  await press('Refresh chats');
  expect(mockEnv.gateway.openSessionSelector).toHaveBeenCalledTimes(1);
  onOpenById.mockResolvedValueOnce({ ok: false, error: 'not found' });
  await type('Chat id', 'ses_9');
  await press('Open');
  expect(words()).toContain('Chat ses_9 could not be opened: not found');
  expect(mockEnv.gateway.selectSession).not.toHaveBeenCalled();
  await press('Open');
  expect(mockEnv.gateway.selectSession).toHaveBeenCalledWith('ses_9');
});

test('a read by id that rejects names the failure and opens nothing', async () => {
  await mount();
  await press('More');
  onOpenById.mockRejectedValueOnce(new Error('offline'));
  await type('Chat id', 'ses_9');
  await press('Open');
  expect(words()).toContain('Chat ses_9 could not be opened: offline');
  expect(mockEnv.gateway.selectSession).not.toHaveBeenCalled();
});

test('what was typed waits while This chat is up, and goes with a real close', async () => {
  await mount();
  await type('Find a chat', 'relay');
  await redraw({ visible: false, keepDrafts: true });
  await redraw({ visible: true, keepDrafts: false });
  expect(field('Find a chat').props.value).toBe('relay');
  await redraw({ visible: false });
  await redraw({ visible: true });
  expect(field('Find a chat').props.value).toBe('');
});

test('a switch of PC closes the sheet and offers nothing of the last one', async () => {
  await mount();
  await hold(/^Relay drops/);
  await redraw({}, { activeGateway: { id: 'gate-2', name: 'Laptop' } });
  expect(onClose).toHaveBeenCalled();
  expect(labelled(/^(Keep|Relay)/)).toHaveLength(0);
  expect(pressable('Delete chat')).toBeUndefined();
});

test('closing leaves the sheet mounted, so it can slide away', async () => {
  const { BaseSheet } = jest.requireMock('@/components/ui/BaseSheet') as { BaseSheet: ElementType };
  await mount();
  await redraw({ visible: false });
  expect(renderer.root.findByType(BaseSheet).props.visible).toBe(false);
});

const background = (node: ReactTestInstance) =>
  Object.assign({}, ...[node.props.style].flat(9).filter(Boolean)).backgroundColor as string;

test('a held row, its keys and the rename sheet take the Bot’s light', async () => {
  const { Palette } = jest.requireActual<typeof import('@/constants/tokens')>('@/constants/tokens');
  const { hexAlpha } = jest.requireActual<typeof import('@/lib/stage/composer-light')>('@/lib/stage/composer-light');
  const violet = hexAlpha(Palette.accentDeep, 0.24);
  await mount();
  await hold(/^Relay drops/);
  const row = renderer.root.findAll((node) => node.props.held === true && node.props.chat)[0];
  const light = row.props.tone as string;
  expect(light).toBeTruthy();
  expect(background(pressable(/^Relay drops/))).toBe(hexAlpha(light, 0.24));
  for (const key of ['Pin chat', 'Rename chat', 'Delete chat']) {
    expect(background(pressable(key))).toBe(hexAlpha(light, 0.24));
    expect(background(pressable(key))).not.toBe(violet);
  }
  await press('Rename chat');
  const { BaseSheet } = jest.requireMock('@/components/ui/BaseSheet') as { BaseSheet: ElementType };
  const rename = renderer.root.findAllByType(BaseSheet).find((node) => node.props.title === 'Rename chat')!;
  expect(rename.props.tone.from).toBe(light);
});

test('the rows have as much room on the right as on the left', async () => {
  await mount();
  const list = renderer.root.findAll((node) => node.props.sections && node.props.contentContainerStyle)[0];
  const room = Object.assign({}, ...[list.props.contentContainerStyle].flat(9));
  expect(room.paddingHorizontal).toBe(12);
});

test('Name it waits under More with the rest', async () => {
  await mount();
  expect(pressable('Name it')).toBeUndefined();
  await press('More');
  await press('Name it');
  expect(field('Chat name')).toBeDefined();
  expect(pressable('Name it')).toBeUndefined();
});

test('the search pill shows focus on its own edge, without the browser’s ring', async () => {
  const os = Platform.OS;
  await mount();
  const edge = () => {
    let node = field('Find a chat').parent!;
    while (typeof node.type !== 'string') node = node.parent!;
    return Object.assign({}, ...[node.props.style].flat(9).filter(Boolean)).borderColor;
  };
  expect(edge()).toBe('transparent');
  await act(async () => field('Find a chat').props.onFocus());
  expect(edge()).not.toBe('transparent');
  await act(async () => field('Find a chat').props.onBlur());
  expect(edge()).toBe('transparent');
  expect(os).not.toBe('web');
});

test('New chat says which folder it will work in before it starts, and the folder can be changed', async () => {
  const { folderBotKey, folderMemory } = require('@/lib/work/folder-memory') as typeof import('@/lib/work/folder-memory');
  const folders = [
    { id: null, name: 'home', path: '/home', there: true, chats: 1 },
    { id: 'f1', name: 'orchard', path: '/orchard', there: true, chats: 1 },
  ];
  // A Bot on a tool whose chats can't work in another folder shows no line.
  await mount();
  expect(words()).not.toMatch(/Works in/);

  await act(async () => {
    folderMemory.setFolders('gate-1', folders);
    folderMemory.keepBot('gate-1', folderBotKey('forge', 'hermes'), 'f1');
  });
  await redraw({}, { backends: [{ id: 'hermes', adapterId: 'claude-code' }] });
  expect(words()).toMatch(/Works in orchard\. Change folder/);
  await press(/Works in orchard/);
  // The chooser takes the sheet's place: both folders, orchard ticked.
  expect(words()).toMatch(/home \| \/home \| ▣ \| orchard \| \/orchard \| ✓/);
  expect(words()).toMatch(/Add a folder/);
  expect(words()).not.toMatch(/Works in orchard/);
});

test('delete says what happens: Grok and Antigravity keep their copy', () => {
  const chat = (botId: string) => ({ id: 'c', title: 'Beds', lastActive: 0, pinned: false, scope: { backendId: 'b', botId } });
  expect(deleteWords(chat('acp:grok-local'))).toBe('“Beds” will leave your lists. Its copy on your PC is kept.');
  expect(deleteWords(chat('forge'))).toBe('“Beds” will be deleted from your PC.');
});
