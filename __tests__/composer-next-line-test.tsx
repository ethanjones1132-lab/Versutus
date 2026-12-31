// While a reply runs you can still write: Send takes the button, Stop moves to
// the line above, and the waiting message has its own line there.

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
import { BackHandler, StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ChatComposer } from '@/components/chat/chat-composer';
import { BOT_CREST_TONES } from '@/lib/bot-avatar';
import { contrastRatio, hexToLinear, luminance } from '@/lib/stage/lamp';

const spies = () => ({
  onSend: jest.fn(),
  onStop: jest.fn(),
  onLineUp: jest.fn(),
  onSendWaiting: jest.fn(),
  onRemoveWaiting: jest.fn(),
});

async function mount(props: Record<string, unknown>) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      createElement(ChatComposer, { canSend: true, status: 'connected', isStreaming: true, ...props } as never),
    );
  });
  return renderer;
}

const labelled = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function');
const field = (renderer: ReactTestRenderer) => renderer.root.findAll((n) => n.props.placeholder !== undefined && typeof n.type === 'string')[0];
const press = async (renderer: ReactTestRenderer, label: string) => {
  await act(async () => {
    await labelled(renderer, label)[0].props.onPress();
  });
};

test('while a reply runs the field stays open and Stop holds the button', async () => {
  const on = spies();
  const renderer = await mount({ ...on, draft: '', onChangeText: jest.fn() });
  expect(field(renderer).props.editable).toBe(true);
  expect(field(renderer).props.placeholder).toBe('Say what’s next');
  await press(renderer, 'Stop streaming');
  expect(on.onStop).toHaveBeenCalledTimes(1);
  expect(on.onLineUp).not.toHaveBeenCalled();
});

test('with words, Send lines them up and Stop moves to the line above', async () => {
  const on = spies();
  const renderer = await mount({ ...on, draft: 'and by week', onChangeText: jest.fn() });
  await press(renderer, 'Send next');
  expect(on.onLineUp).toHaveBeenCalledTimes(1);
  expect(on.onStop).not.toHaveBeenCalled();
  expect(on.onSend).not.toHaveBeenCalled();
  await press(renderer, 'Stop streaming');
  expect(on.onStop).toHaveBeenCalledTimes(1);
});

test('the waiting message has Send now and remove', async () => {
  const on = spies();
  const renderer = await mount({ ...on, draft: '', onChangeText: jest.fn(), waiting: 'put it in the sheet' });
  expect(JSON.stringify(renderer.toJSON())).toContain('put it in the sheet');
  await press(renderer, 'Send now');
  expect(on.onSendWaiting).toHaveBeenCalledTimes(1);
  await press(renderer, 'Remove waiting message');
  expect(on.onRemoveWaiting).toHaveBeenCalledTimes(1);
});

test('after the reply, a held message keeps its line, with Send', async () => {
  const on = spies();
  const renderer = await mount({ ...on, isStreaming: false, draft: '', onChangeText: jest.fn(), waiting: 'held' });
  expect(labelled(renderer, 'Send now')).toHaveLength(0);
  await press(renderer, 'Send waiting message');
  expect(on.onSendWaiting).toHaveBeenCalledTimes(1);
});

test('one cleared to go says it sends when you are back', async () => {
  const renderer = await mount({ ...spies(), isStreaming: false, status: 'disconnected', draft: '', onChangeText: jest.fn(), waiting: 'held', waitingSends: true });
  expect(JSON.stringify(renderer.toJSON())).toContain('Sends when you’re back');
});

test.each([...BOT_CREST_TONES, { from: '#2A2A55', to: '#101020' }])(
  'Send now reads on the page in the light of $from',
  async (tone) => {
    const renderer = await mount({ ...spies(), tone, draft: '', onChangeText: jest.fn(), waiting: 'put it in' });
    const send = renderer.root.findAll((n) => n.props.children === 'Send now' && typeof n.type === 'string')[0];
    const { color } = StyleSheet.flatten(send.props.style) as { color: string };
    const page = luminance(hexToLinear('#0A0A0B'));
    expect(contrastRatio(luminance(hexToLinear(color)), page)).toBeGreaterThanOrEqual(4.5);
    // The Bot's light tone as it is, wherever that already reads.
    if (contrastRatio(luminance(hexToLinear(tone.from)), page) >= 4.5) expect(color).toBe(tone.from);
  },
);

test.each([
  [false, true],
  [true, false],
])('with the loss already said (%s) the voice hint shows: %s', async (lossSaid, shows) => {
  const renderer = await mount({ ...spies(), status: 'disconnected', isStreaming: false, draft: '', onChangeText: jest.fn(), lossSaid });
  await act(async () => undefined);
  const written = renderer.root.findAll((n) => n.props.children === 'Connect a gateway to talk with your voice.');
  expect(written.length > 0).toBe(shows);
});

test('the opening’s model is a key that opens the choice of it', async () => {
  const onModelPress = jest.fn();
  const renderer = await mount({ ...spies(), isStreaming: false, draft: '', onChangeText: jest.fn(), modelLabel: 'hy4-flash', onModelPress });
  await press(renderer, 'Model: hy4-flash. Change model.');
  expect(onModelPress).toHaveBeenCalledTimes(1);
});

const openMenu = async (renderer: ReactTestRenderer) => press(renderer, 'Add image or command');
const menuShown = (renderer: ReactTestRenderer) => labelled(renderer, 'Attach an image').length > 0;
const menuProps = { isStreaming: false, draft: '', onChangeText: jest.fn(), onAttach: jest.fn() };

test('Back closes the + menu, and the press goes no further', async () => {
  const listeners = new Set<Parameters<typeof BackHandler.addEventListener>[1]>();
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, listener) => {
    listeners.add(listener);
    return { remove: () => void listeners.delete(listener) };
  });
  const renderer = await mount({ ...spies(), ...menuProps });
  expect(listeners.size).toBe(0);
  await openMenu(renderer);
  expect(menuShown(renderer)).toBe(true);
  let taken: boolean | null | undefined;
  await act(async () => {
    taken = [...listeners].at(-1)?.({} as never);
  });
  expect(taken).toBe(true);
  expect(menuShown(renderer)).toBe(false);
  // Nothing left to catch, so the screen's own Back works again.
  expect(listeners.size).toBe(0);
  spy.mockRestore();
});

test('the + menu does not follow you into another chat', async () => {
  const props = { canSend: true, status: 'connected', ...spies(), ...menuProps, recipientName: 'Grok Build' };
  const renderer = await mount(props);
  await openMenu(renderer);
  await act(async () => {
    renderer.update(createElement(ChatComposer, { ...props, recipientName: 'default' } as never));
  });
  expect(menuShown(renderer)).toBe(false);
});
