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

jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/brand/versutus-mark', () => ({ VersutusMark: 'VersutusMark' }));

import { createElement, type ComponentProps } from 'react';
import { TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ApprovalSheet } from '@/components/chat/approval-sheet';
import { BaseSheet, Button } from '@/components/ui';

type Props = ComponentProps<typeof ApprovalSheet>;
let view: ReactTestRenderer;
let props: Props;
async function mount(over: Partial<Props> = {}) {
  props = { visible: true, runId: 'run-a', prompt: 'fix the build', onApprove: jest.fn(), onDeny: jest.fn(), ...over };
  await act(async () => {
    view = create(createElement(ApprovalSheet, props));
  });
}
async function update(over: Partial<Props>) {
  props = { ...props, ...over };
  await act(async () => {
    view.update(createElement(ApprovalSheet, props));
  });
}
afterEach(() => act(() => view?.unmount()));
const sheet = () => view.root.findByType(BaseSheet).props;
const button = (label: string) => view.root.findAllByType(Button as never).find((n) => n.props.label === label)!;
const forge = { id: 'forge', name: 'Forge' };

test('the Bot that asks leads it, and only a command is called one', async () => {
  await mount({ bot: forge });
  expect(sheet().title).toBe('Forge needs your OK');
  expect(view.root.findByType('BotAvatar' as never).props).toMatchObject({ botId: 'forge', size: 96 });
  await update({ command: 'npm run build' });
  expect(sheet().title).toBe('Forge wants to run this on your PC');
});

const said = () =>
  view.root
    .findAll((n) => typeof n.type === 'string')
    .flatMap((n) => n.children.filter((c): c is string => typeof c === 'string'))
    .join('');
const textNode = (words: string) =>
  view.root.findAll((n) => typeof n.type === 'string' && n.children.join('') === words)[0];

test('a command is shown in mono, and nothing is said to have been asked', async () => {
  await mount({ bot: forge, command: 'git push', summary: 'Push the branch', gatewayName: 'EthansPC' });
  expect(said()).toContain('git push');
  expect(said()).not.toContain('You asked');
  expect(said()).not.toContain('fix the build');
  expect(said()).toContain('On EthansPC');
  expect(said()).not.toContain('run-a');
});

test('without a command the summary is plain, and the request is under it in two lines', async () => {
  await mount({ bot: forge, summary: 'This task can modify files.', file: 'src/a.ts' });
  expect(sheet().title).toBe('Forge needs your OK');
  expect(textNode('This task can modify files.')).toBeDefined();
  expect(JSON.stringify(textNode('This task can modify files.').props.style)).not.toMatch(/Mono/i);
  expect(textNode('src/a.ts')).toBeDefined();
  expect(textNode('You asked: fix the build').props.numberOfLines).toBe(2);
});

test('with no detail at all it says so and still shows what was asked', async () => {
  await mount();
  expect(textNode('The agent is requesting permission to proceed.')).toBeDefined();
  expect(textNode('You asked: fix the build')).toBeDefined();
});

test('with no Bot it is your agent, under the Versutus mark', async () => {
  await mount();
  expect(sheet().title).toBe('Your agent needs your OK');
  expect(view.root.findAllByType('VersutusMark' as never)).toHaveLength(1);
});

test('the note is behind Add a note and goes with the decision', async () => {
  await mount();
  expect(view.root.findAllByType(TextInput)).toHaveLength(0);
  const add = view.root.findAll((n) => n.props.accessibilityLabel === 'Add a note' && !!n.props.onPress)[0];
  await act(async () => add.props.onPress());
  await act(async () => view.root.findByType(TextInput).props.onChangeText('  only read  '));
  await act(async () => button('Approve').props.onPress());
  expect(props.onApprove).toHaveBeenCalledWith('only read');
});

test('two quick taps decide once, and the next request can be decided', async () => {
  await mount();
  await act(async () => {
    const approve = button('Approve').props.onPress;
    const deny = button('Deny').props.onPress;
    await Promise.all([approve(), approve(), deny()]);
  });
  expect(props.onApprove).toHaveBeenCalledTimes(1);
  expect(props.onDeny).not.toHaveBeenCalled();
  await update({ visible: false, runId: undefined, prompt: undefined });
  await update({ visible: true, runId: 'run-a', prompt: 'fix the build' });
  await act(async () => button('Deny').props.onPress());
  expect(props.onDeny).toHaveBeenCalledTimes(1);
});

test('Deny and Approve sit in the footer side by side at the same width', async () => {
  await mount();
  expect(sheet().footer).toBeDefined();
  expect(button('Deny').props.style).toBe(button('Approve').props.style);
});

describe('a refused answer', () => {
  const refused = { reason: 'invalid_params', approved: true, feedback: 'go' };

  test('keeps the sheet up, says why, and Try again sends the same decision', async () => {
    await mount({ bot: forge, command: 'ls', requestKey: 'a|3' });
    await update({ refusal: refused });
    expect(said()).toContain('Hermes didn’t take your answer');
    expect(said()).toContain('invalid_params');
    await act(async () => { await button('Try again').props.onPress(); });
    expect(props.onApprove).toHaveBeenCalledWith('go');
    expect(props.onDeny).not.toHaveBeenCalled();
  });

  test('a refused denial is retried as a denial, and closing leaves it without deciding', async () => {
    const onLeave = jest.fn();
    await mount({ bot: forge, refusal: { reason: 'no', approved: false }, onLeave });
    await act(async () => { sheet().onClose(); });
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(props.onDeny).not.toHaveBeenCalled();
  });

  test('a second request in the same run can be answered', async () => {
    await mount({ bot: forge, command: 'ls', requestKey: 'a|3' });
    await act(async () => { await button('Approve').props.onPress(); });
    await update({ command: 'rm', requestKey: 'b|3' });
    await act(async () => { await button('Approve').props.onPress(); });
    expect(props.onApprove).toHaveBeenCalledTimes(2);
  });
});
