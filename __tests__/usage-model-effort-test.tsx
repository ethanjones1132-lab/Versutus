/** The Model sheet shows the effort row for the model the chat is on. */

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
    useAnimatedKeyboard: () => ({ height: { value: 0 } }),
    withTiming: (value: unknown, _c?: unknown, cb?: (finished: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return value;
    },
    withSpring: (value: unknown) => value,
    withRepeat: (value: unknown) => value,
    runOnJS: (fn: unknown) => fn,
    FadeIn: { duration: chain, easing: chain, delay: chain },
    FadeOut: { duration: chain, easing: chain, delay: chain },
    FadeInDown: { duration: chain, easing: chain, delay: chain },
    createAnimatedComponent,
    View,
    Text,
    ScrollView,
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
  const React = require('react');
  const { TextInput } = require('react-native');
  const actual = jest.requireActual('@/components/ui');
  return {
    ...actual,
    TextField: (props: Record<string, unknown>) => React.createElement(TextInput, props),
    Skeleton: () => null,
  };
});

jest.mock('expo-haptics', () => ({
  selectionAsync: async () => undefined,
  impactAsync: async () => undefined,
  notificationAsync: async () => undefined,
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

jest.mock('@/lib/gateway/session-labels', () => {
  const actual =
    jest.requireActual('@/lib/gateway/session-labels') as typeof import('@/lib/gateway/session-labels');
  return {
    ...actual,
    loadSessionLabels: jest.fn(async () => ({})),
    saveSessionLabels: jest.fn(async () => undefined),
  };
});

import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ThreadConfigSheet } from '@/components/chat/thread-config-sheet';

const MODELS = [
  { id: 'opus', efforts: ['low', 'high'], defaultEffort: 'high' },
  { id: 'haiku' },
];

async function mount(currentModel: string, onEffortChange = jest.fn(), effort?: string) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(createElement(ThreadConfigSheet, {
      mode: 'models', onClose: () => undefined, models: MODELS, currentModel, effort, onEffortChange,
    }));
  });
  return renderer;
}

const rows = (r: ReactTestRenderer) =>
  r.root.findAll((node) => typeof node.type === 'string' && node.props.accessibilityRole === 'adjustable');

test('the chosen model has the row, at its default until you choose', async () => {
  const onEffortChange = jest.fn();
  const r = await mount('opus', onEffortChange);
  expect(rows(r)[0]?.props.accessibilityLabel).toBe('Effort, High');
  act(() => rows(r)[0]!.props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
  expect(onEffortChange).toHaveBeenCalledWith('low');
  const kept = await mount('opus', jest.fn(), 'low');
  expect(rows(kept)[0]?.props.accessibilityLabel).toBe('Effort, Low');
});

test('a model that lists no efforts has no row', async () => {
  expect(rows(await mount('haiku'))).toHaveLength(0);
});
