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

jest.mock('@/components/brand/backend-logo', () => ({ BackendLogo: 'BackendLogo' }));
jest.mock('@/lib/gateway/session-labels', () => ({
  ...jest.requireActual('@/lib/gateway/session-labels'),
  loadSessionLabels: jest.fn(async () => ({})),
  saveSessionLabels: jest.fn(async () => undefined),
}));

import { createElement, type ComponentProps } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ThreadConfigSheet } from '@/components/chat/thread-config-sheet';
import { BaseSheet } from '@/components/ui';

type Props = ComponentProps<typeof ThreadConfigSheet>;

const models = [
  { id: 'hy4', provider: 'go', context: 256000 },
  { id: 'ds', provider: 'go', context: 1000000 },
];
const backends = [
  { id: 'oc', label: 'OpenCode', kind: 'cli', adapterId: 'opencode', state: 'ready', cliVersion: '1.2.3', capabilities: ['chat', 'tools'] },
  { id: 'cc', label: 'Claude Code', kind: 'cli', adapterId: 'claude-code', state: 'not_installed' },
] as never;
const base: Props = { mode: null, onClose: () => undefined, sessions: [], sessionsLoaded: true, gatewayId: 'a', models, modelsLoaded: true, currentModel: 'ds', backends, selectedBackendId: 'oc' };

let view: ReactTestRenderer;
let props: Props;
async function mount(over: Partial<Props>) {
  props = { ...base, ...over };
  await act(async () => {
    view = create(createElement(ThreadConfigSheet, props));
  });
}
async function update(over: Partial<Props>) {
  props = { ...props, ...over };
  await act(async () => {
    view.update(createElement(ThreadConfigSheet, props));
  });
}
afterEach(() => act(() => view?.unmount()));

const text = () =>
  view.root
    .findAll((n) => typeof n.type === 'string')
    .flatMap((n) => n.children.filter((c): c is string => typeof c === 'string'))
    .join('|');
const byLabel = (label: string) => view.root.findAll((n) => n.props.accessibilityLabel === label)[0];
const sheet = () => view.root.findByType(BaseSheet).props;
const type = async (label: string, value: string) => {
  await act(async () => byLabel(label).props.onChangeText(value));
};

test('Model: titled, says who thinks with it, current model first, no switcher', async () => {
  await mount({ mode: 'models', bot: { id: 'forge', name: 'Forge' } });
  expect(sheet().title).toBe('Model');
  expect(sheet().note).toBe('What Forge thinks with in this chat');
  expect(text()).not.toContain('Backends');
  expect(text().indexOf('ds')).toBeLessThan(text().indexOf('hy4'));
  expect(view.root.findAll((n) => n.props.testID === 'current-tick').length).toBeGreaterThan(0);
  expect(view.root.findAll((n) => n.props.accessibilityLabel === 'Apply model ds' && typeof n.type === 'string')).toHaveLength(1);
  expect(text()).toContain('1M context');
});

test('the fallback and agent modes keep their own wording', async () => {
  await mount({ mode: 'models', modelMode: 'fallbacks' });
  expect(sheet().title).toBe('Fallback models');
  expect(sheet().note).toBeUndefined();
});

test('the chats sheet is named for the Bot', async () => {
  await mount({ mode: 'sessions', bot: { id: 'forge', name: 'Forge' } });
  expect(sheet().title).toBe('Chats with Forge');
  await update({ bot: undefined });
  expect(sheet().title).toBe('Your chats');
});

test('Back is offered only when it was opened from This chat', async () => {
  const onBack = jest.fn();
  await mount({ mode: 'models' });
  expect(sheet().onBack).toBeUndefined();
  await update({ onBack });
  expect(sheet().onBack).toBeDefined();
});

test('a search survives a hop back to This chat, and is gone after a real close', async () => {
  await mount({ mode: 'models' });
  await type('Find a model', 'hy');
  await update({ mode: null, keepDrafts: true });
  await update({ mode: 'models', keepDrafts: false });
  expect(byLabel('Find a model').props.value).toBe('hy');
  await update({ mode: null });
  await update({ mode: 'models' });
  expect(byLabel('Find a model').props.value).toBe('');
});

test('a chat name typed under one PC is gone under another', async () => {
  await mount({ mode: 'sessions', onNewSession: () => undefined });
  await type('Session name', 'for PC A');
  await update({ gatewayId: 'b' });
  expect(byLabel('Session name').props.value).toBe('');
});

test('Runs on: one state line each, version and capabilities only in the hint', async () => {
  await mount({ mode: 'backends' });
  expect(sheet().title).toBe('Runs on');
  expect(sheet().note).toBe('Switching starts a fresh chat');
  expect(text()).toContain('Ready');
  expect(text()).toContain('Not installed on this PC');
  expect(text()).not.toContain('1.2.3');
  expect(byLabel('OpenCode, Ready').props.accessibilityHint).toBe('opencode, version 1.2.3, chat, tools');
  expect(view.root.findAllByType('BackendLogo' as never)).toHaveLength(2);
});

test('picking the current backend only closes; two taps on another switch once', async () => {
  const onClose = jest.fn();
  const onSelectBackend = jest.fn();
  await mount({ mode: 'backends', onClose, onSelectBackend });
  await act(async () => byLabel('OpenCode, Ready').props.onPress());
  expect(onSelectBackend).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
  await update({ mode: null });
  await update({ mode: 'backends' });
  const other = byLabel('Claude Code, Not installed on this PC').props.onPress;
  await act(async () => {
    other();
    other();
  });
  expect(onSelectBackend).toHaveBeenCalledTimes(1);
  expect(onSelectBackend).toHaveBeenCalledWith('cc');
});

test('Model asks for new models in plain words, lit by the sheet, not a house button', async () => {
  const onRefresh = jest.fn();
  for (const over of [{}, { models: [] }]) {
    await mount({ mode: 'models', onRefreshModels: onRefresh, ...over });
    expect(text()).toContain('Look for new models');
    expect(text()).not.toContain('Refresh catalog');
    await act(async () => byLabel('Look for new models').props.onPress());
    act(() => view.unmount());
  }
  expect(onRefresh).toHaveBeenCalledTimes(2);
  await mount({ mode: 'models' });
});
