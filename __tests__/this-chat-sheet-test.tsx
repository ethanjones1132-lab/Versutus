jest.mock('react-native-reanimated', () => {
  const { View, Text, ScrollView, Pressable } = require('react-native');
  const createAnimatedComponent = (component: unknown) => component;
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_t, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  return {
    __esModule: true,
    default: { View, Text, ScrollView, Pressable, createAnimatedComponent },
    Easing: { bezier: () => (v: number) => v, elastic: () => (v: number) => v, out: (fn: (v: number) => number) => fn, inOut: (fn: (v: number) => number) => fn, cubic: (v: number) => v, ease: (v: number) => v },
    useSharedValue: (value: unknown) => ({ value, get: () => value, set: () => undefined }),
    useAnimatedStyle: () => ({}),
    withTiming: (value: unknown, _c?: unknown, cb?: (finished: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return value;
    },
    withSpring: (value: unknown) => value,
    withRepeat: (value: unknown) => value,
    runOnJS: (fn: unknown) => fn,
    cancelAnimation: () => undefined,
    FadeIn: { duration: chain, easing: chain, delay: chain },
    FadeOut: { duration: chain, easing: chain, delay: chain },
    FadeInDown: { duration: chain, easing: chain, delay: chain },
    createAnimatedComponent,
    View,
    Text,
    ScrollView,
  };
});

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
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn() }),
  useFocusEffect: () => undefined,
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('@/components/ui', () => {
  const { TextInput } = require('react-native');
  const actual = jest.requireActual('@/components/ui');
  return { ...actual, TextField: (props: Record<string, unknown>) => require('react').createElement(TextInput, props), Skeleton: () => null };
});

jest.mock('expo-haptics', () => ({
  selectionAsync: async () => undefined,
  impactAsync: async () => undefined,
  notificationAsync: async () => undefined,
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

jest.mock('@/components/chat/command-history-section', () => ({ CommandHistorySection: 'CommandHistory' }));
jest.mock('@/components/chat/session-analytics', () => ({ SessionAnalytics: 'SessionAnalytics' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/brand/versutus-mark', () => ({ VersutusMark: 'VersutusMark' }));

import { createElement, type ComponentProps } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatOverflowSheet } from '@/components/chat/chat-overflow-sheet';
import { BaseSheet } from '@/components/ui';

type Props = ComponentProps<typeof ChatOverflowSheet>;

const onClose = jest.fn();
const full = (): Props => ({
  visible: true,
  onClose,
  onReloadHistory: jest.fn(),
  onNewSession: jest.fn(),
  onDisconnect: jest.fn(),
  onSessionsPress: jest.fn(),
  onChangesPress: jest.fn(),
  onSpeakerPress: jest.fn(),
  speakerOn: false,
  onModelPress: jest.fn(),
  modelLabel: 'DeepSeek v4.1 Flash',
  onEditAgent: jest.fn(),
  onSettingsPress: jest.fn(),
  onStartRun: jest.fn(),
  runsSupported: true,
  status: 'connected',
  pcName: 'Ethanspc',
  sessionLabel: 'Keep the PC awake',
  session: { messageCount: 42 },
  bot: { id: 'forge', name: 'Forge' },
  rowCount: 0,
});

let view: ReactTestRenderer;
async function mount(over: Partial<Props> = {}) {
  const props = { ...full(), ...over };
  await act(async () => {
    view = create(createElement(ChatOverflowSheet, props));
  });
  return props;
}
beforeEach(() => onClose.mockClear());
afterEach(() => act(() => view?.unmount()));

const text = () =>
  view.root
    .findAll((n) => typeof n.type === 'string')
    .flatMap((n) => n.children.filter((c): c is string => typeof c === 'string'))
    .join('|');
const byLabel = (label: string) => view.root.findAll((n) => n.props.accessibilityLabel === label && !!n.props.onPress)[0];
const press = async (label: string) => {
  expect(byLabel(label)).toBeDefined();
  await act(async () => {
    await byLabel(label).props.onPress();
  });
};
const sheet = () => view.root.findAllByType(BaseSheet)[0].props;

test('is named after the chat, says who it is with, and the Bot leads it', async () => {
  await mount();
  expect(sheet().title).toBe('Keep the PC awake');
  expect(sheet().note).toBe('With Forge · 42 messages');
  expect(view.root.findByType('BotAvatar' as never).props).toMatchObject({ botId: 'forge', size: 96 });
});

test('a direct chat is led by the Versutus mark', async () => {
  await mount({ bot: undefined, directChat: true, backendLabel: 'OpenCode', sessionLabel: undefined, session: { messageCount: 1 } });
  expect(sheet().title).toBe('This chat');
  expect(sheet().note).toBe('With OpenCode · 1 message');
  expect(view.root.findAllByType('VersutusMark' as never)).toHaveLength(1);
  expect(view.root.findAllByType('BotAvatar' as never)).toHaveLength(0);
});

test.each([
  ['New chat', 'onNewSession'],
  ['Chats', 'onSessionsPress'],
  ['Changes', 'onChangesPress'],
] as const)('the %s key runs its handler and closes', async (label, handler) => {
  const props = await mount();
  await press(label);
  expect(props[handler]).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('a key with no handler is not drawn', async () => {
  await mount({ onSessionsPress: undefined, onChangesPress: undefined, onSpeakerPress: undefined });
  for (const label of ['Chats', 'Changes', 'Read aloud']) expect(byLabel(label)).toBeUndefined();
  expect(byLabel('New chat')).toBeDefined();
});

test('Read aloud is a switch that leaves the sheet open', async () => {
  const props = await mount({ speakerOn: true });
  expect(byLabel('Read aloud').props.accessibilityRole).toBe('switch');
  expect(byLabel('Read aloud').props.accessibilityState).toEqual({ checked: true });
  await press('Read aloud');
  expect(props.onSpeakerPress).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
});

test.each([
  ['Model, DeepSeek v4.1 Flash', 'onModelPress'],
  ['Edit Forge', 'onEditAgent'],
  ['PC, Ethanspc · Connected', 'onSettingsPress'],
  ['Reload', 'onReloadHistory'],
] as const)('%s runs its handler and closes', async (label, handler) => {
  const props = await mount();
  await press(label);
  expect(props[handler]).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Runs on and Memory used only appear when there is something true to say', async () => {
  await mount();
  expect(text()).not.toContain('Runs on');
  expect(text()).not.toContain('Memory used');
  act(() => view.unmount());
  const onRunsOnPress = jest.fn();
  await mount({ backendLabel: 'OpenCode', onRunsOnPress, memory: { used: 38, limit: 100 } });
  expect(text()).toContain('Memory used');
  expect(text()).toContain('38%');
  await press('Runs on, OpenCode');
  expect(onRunsOnPress).toHaveBeenCalledTimes(1);
});

test('a memory reading with no limit is not guessed', async () => {
  await mount({ memory: { used: 38, limit: 0 } });
  expect(text()).not.toContain('Memory used');
});

test('More opens in place with usage, Run a task, command history and Settings', async () => {
  const spendSession = { id: 's' } as never;
  const props = await mount({ spendSession });
  expect(view.root.findAllByType('CommandHistory' as never)).toHaveLength(0);
  expect(view.root.findAllByType('SessionAnalytics' as never)).toHaveLength(0);
  expect(byLabel('Settings')).toBeUndefined();
  await press('More');
  expect(onClose).not.toHaveBeenCalled();
  expect(view.root.findAllByType('CommandHistory' as never)).toHaveLength(1);
  expect(view.root.findAllByType('SessionAnalytics' as never)).toHaveLength(1);
  await press('Run a task');
  expect(props.onStartRun).toHaveBeenCalledTimes(1);
  await press('Settings');
  expect(props.onSettingsPress).toHaveBeenCalledTimes(1);
});

test('when the PC is not connected the state is said under the note', async () => {
  await mount({ status: 'reconnecting', statusDetail: 'trying again' });
  expect(view.root.findAll((n) => n.props.testID === 'chat-link-state').length).toBeGreaterThan(0);
  expect(text()).toContain('Reconnecting');
  expect(text()).toContain('trying again');
  act(() => view.unmount());
  await mount();
  expect(view.root.findAll((n) => n.props.testID === 'chat-link-state')).toHaveLength(0);
});

test('Disconnect only asks', async () => {
  const props = await mount();
  await press('Disconnect');
  expect(props.onDisconnect).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(text()).toContain('Disconnect gateway?');
});

test('the default title reads as a chat with the Bot, and the note is only the count', async () => {
  await mount({ sessionLabel: 'Bot Chat' });
  expect(sheet().title).toBe('Chat with Forge');
  expect(sheet().note).toBe('42 messages');
});

test('a count of nothing is not said', async () => {
  await mount({ session: { messageCount: 0 } });
  expect(sheet().note).toBe('With Forge');
  act(() => view.unmount());
  await mount({ sessionLabel: 'Bot Chat', session: { messageCount: 0 } });
  expect(sheet().note).toBeUndefined();
});
