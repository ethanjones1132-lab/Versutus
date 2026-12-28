// The folder a new chat works in, beside the model on the message box.

jest.mock('react-native-reanimated', () => {
  const { View, Text, ScrollView, Pressable } = require('react-native');
  const easing = new Proxy(
    {
      bezier: () => (value: number) => value,
      elastic: () => (value: number) => value,
      ease: () => (value: number) => value,
      out: (fn: (value: number) => number) => fn,
      inOut: (fn: (value: number) => number) => fn,
      cubic: (value: number) => value,
      sin: (value: number) => value,
      quad: (value: number) => value,
    },
    { get: (target, key) => (key in target ? target[key as keyof typeof target] : () => (value: number) => value) },
  );
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_t, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  const createAnimatedComponent = (component: unknown) => component;
  return {
    __esModule: true,
    default: { View, Text, ScrollView, Pressable, createAnimatedComponent },
    Easing: easing,
    useSharedValue: (value: unknown) => ({ value, get: () => value, set: () => undefined }),
    useAnimatedStyle: () => ({}),
    useAnimatedKeyboard: () => ({ height: { value: 0 } }),
    useReducedMotion: () => true,
    withTiming: (value: unknown, _cfg?: unknown, cb?: (finished: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return value;
    },
    withSpring: (value: unknown) => value,
    withRepeat: (value: unknown) => value,
    withSequence: (value: unknown) => value,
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

jest.mock('react-native-svg', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: View,
    Defs: View,
    LinearGradient: View,
    RadialGradient: View,
    Rect: View,
    Stop: View,
    Circle: View,
  };
});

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

jest.mock('@/components/chat/composer-lens', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    ComposerBezel: ({ children }: { children: unknown }) => React.createElement(View, null, children),
    LaunchRing: () => null,
    SendOrb: () => null,
  };
});

jest.mock('@/components/layout/ComposerKeyboardLift', () => ({
  ComposerKeyboardLift: ({ children }: { children: unknown }) => children,
}));

jest.mock('expo-haptics', () => ({
  selectionAsync: async () => undefined,
  impactAsync: async () => undefined,
  notificationAsync: async () => undefined,
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('@/lib/voice/speech-recognition', () => ({
  speechRecognitionAvailable: jest.fn(async () => true),
  speechRecognitionPermissionAskable: jest.fn(async () => true),
  startSpeechRecognition: jest.fn(),
  stopSpeechRecognition: jest.fn(async () => undefined),
  cancelSpeechRecognition: jest.fn(async () => undefined),
}));

// The operator's agreement to the app's own microphone disclosure (VS-225).
// The composer's first hold reads it before it starts anything; the record's
// own storage is pinned in `voice-mic-disclosure-test.ts`.
const mockDisclosure = { acknowledged: true };

jest.mock('@/lib/voice/mic-disclosure', () => ({
  speechRecognitionDisclosureAcknowledged: jest.fn(async () => mockDisclosure.acknowledged),
  acknowledgeSpeechRecognitionDisclosure: jest.fn(async () => true),
}));

// The sheet itself is contracted in `voice-mic-disclosure-test.ts`; here it is
// one labelled control so a case can agree the way an operator would.
jest.mock('@/components/chat/mic-disclosure-sheet', () => {
  const React = require('react');
  const { Pressable } = require('react-native');
  return {
    MicDisclosureSheet: (props: { visible: boolean; onAgree: () => void; onCancel: () => void }) =>
      props.visible
        ? React.createElement(Pressable, {
            accessibilityLabel: 'I agree to voice input',
            onPress: props.onAgree,
          })
        : null,
  };
});

import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatComposer } from '@/components/chat/chat-composer';

async function mount(props: Record<string, unknown>) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(createElement(ChatComposer, {
      canSend: true, status: 'connected', draft: '', onChangeText: jest.fn(), onSend: jest.fn(), onStop: jest.fn(), ...props,
    } as never));
  });
  return renderer;
}

const labelled = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');

test('the folder sits beside the model and opens the choice', async () => {
  const onFolderPress = jest.fn();
  const renderer = await mount({ modelLabel: 'opus', onModelPress: jest.fn(), folderLabel: 'garden-site', onFolderPress });
  const [key] = labelled(renderer, 'Works in garden-site. Change folder.');
  act(() => key.props.onPress());
  expect(onFolderPress).toHaveBeenCalled();
  expect(labelled(renderer, 'Model: opus. Change model.').length).toBeGreaterThan(0);
});

test('a folder alone still shows, and nothing shows without one', async () => {
  const alone = await mount({ folderLabel: 'garden-site', onFolderPress: jest.fn() });
  expect(labelled(alone, 'Works in garden-site. Change folder.').length).toBeGreaterThan(0);
  const none = await mount({ modelLabel: 'opus' });
  expect(none.root.findAll((n) => String(n.props.accessibilityLabel ?? '').startsWith('Works in'))).toHaveLength(0);
});
