// A held message: nothing behind it competes with its keys, and its time reads
// like every other time in the chat.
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

jest.mock('expo-haptics', () => ({
  selectionAsync: async () => undefined,
  impactAsync: async () => undefined,
  notificationAsync: async () => undefined,
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { StyleSheet, Text as NativeText, View } from 'react-native';

import { MessageActionsSheet } from '@/components/chat/message-actions-sheet';
import { Palette } from '@/constants/tokens';
import { formatClockTime } from '@/lib/format';
import { contrastRatio, hexToLinear, luminance } from '@/lib/stage/lamp';

const at = new Date().setHours(15, 0, 0, 0);

async function hold() {
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      createElement(MessageActionsSheet, {
        visible: true,
        message: { id: 'm1', role: 'user', text: 'hi', timestamp: at },
        onClose: () => undefined,
        onDelete: () => undefined,
      }),
    );
  });
  return renderer;
}

test('the page behind is dark enough that the labels read over anything on it', async () => {
  const renderer = await hold();
  const backdrop = renderer.root.findAll((n) => n.type === View && n.props.accessibilityViewIsModal)[0];
  const colour = (StyleSheet.flatten(backdrop.props.style) as { backgroundColor: string }).backgroundColor;
  const alpha = Number(colour.match(/^rgba\(0, 0, 0, ([\d.]+)\)$/)![1]);
  expect(alpha).toBeGreaterThanOrEqual(0.93);
  // White words behind, at their brightest, once darkened.
  const behind = Math.round(255 * (1 - alpha)).toString(16).padStart(2, '0');
  const ratio = contrastRatio(
    luminance(hexToLinear(Palette.textSecondary)),
    luminance(hexToLinear(`#${behind}${behind}${behind}`)),
  );
  expect(ratio).toBeGreaterThanOrEqual(4.5);
  renderer.unmount();
});

test('its time is written as the reply foot writes one', async () => {
  const renderer = await hold();
  const words = renderer.root.findAllByType(NativeText).map((n) => [n.props.children].flat().join(''));
  expect(words).toContain(`Today at ${formatClockTime(at, 'numeric')}`);
  renderer.unmount();
});
