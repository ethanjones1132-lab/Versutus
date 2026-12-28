jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockMotion = { reduced: false, repeat: jest.fn((value: unknown) => value) };
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
  useSharedValue: (value: unknown) => ({ value, get: () => value, set: () => undefined }),
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => mockMotion.reduced,
  withRepeat: (value: unknown) => mockMotion.repeat(value),
  withTiming: (value: unknown) => value,
  runOnJS: (fn: unknown) => fn,
  __esModule: true,
  default: { View: 'AnimatedView', Text: 'AnimatedText' },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/components/ui', () => ({
  PressableScale: ({ children, ...props }: any) => {
    const { View } = require('react-native');
    return <View {...props}>{children}</View>;
  },
  Text: ({ children }: any) => {
    const { Text } = require('react-native');
    return <Text>{children}</Text>;
  },
  Button: ({ label, onPress }: any) => {
    const { Pressable, Text } = require('react-native');
    return <Pressable accessibilityLabel={label} onPress={onPress}><Text>{label}</Text></Pressable>;
  },
}));

import React from 'react';
import renderer, { act } from 'react-test-renderer';

import { returnCommand, shortId, DeskReturn } from '@/components/work/desk-return';
import { DeskCard } from '@/components/work/desk-card';
import { HeldCard } from '@/components/work/held-card';
import type { AllChat } from '@/lib/gateway/all-chats';

const chat = (over: Partial<AllChat> = {}): AllChat => ({
  id: '5f1cb20e-1111-4111-8111-111111111111',
  scope: { backendId: 'claude-local', botId: 'claude' },
  title: 'Fix the checkout total',
  lastActive: 1_800_000_000_000,
  pinned: false,
  folder: { id: null, name: 'garden-site' },
  desk: 'working',
  ...over,
});

const words = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((node) => String(node.type) === 'Text').flatMap((node) => [node.props.children].flat()).join(' ');

test('returnCommand matches each tool and DeskReturn copies the whole id while showing it shortened', () => {
  expect(returnCommand('claude-code', 'abc')).toBe('claude --resume abc');
  expect(returnCommand('codex', 'abc')).toBe('codex resume abc');
  expect(returnCommand('opencode', 'abc')).toBe('opencode --session abc');
  expect(returnCommand('hermes', 'abc')).toBeNull();
  expect(shortId('5f1cb20e-1111-4111-8111-111111111111')).toBe('5f1cb20e…11111111');
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<DeskReturn chat={chat()} adapterId="claude-code" />); });
  expect(words(tree)).toContain('claude --resume 5f1cb20e…11111111');
  expect(words(tree)).toContain('garden-site');
  const copy = tree.root.findAll((node) => node.props.accessibilityLabel === 'Copy command')[0];
  act(() => copy.props.onPress());
  expect(jest.requireMock('expo-clipboard').setStringAsync).toHaveBeenCalledWith(
    'claude --resume 5f1cb20e-1111-4111-8111-111111111111',
  );
  expect(words(tree)).toContain('Copied');
  expect(returnCommand('hermes', 'abc')).toBeNull();
});

test('DeskCard shows the live chat and an extra count that opens All chats', () => {
  const onOpen = jest.fn();
  const onMore = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<DeskCard chat={chat()} onOpen={onOpen} more={1} onMore={onMore} />);
  });
  expect(words(tree)).toContain('Working now, garden-site');
  expect(words(tree)).toContain('and 1 more at your desk');
  const card = tree.root.findAll((node) => node.props.accessibilityRole === 'button')[0];
  act(() => card.props.onPress());
  expect(onOpen).toHaveBeenCalledTimes(1);
  const more = tree.root.findAll((node) => node.props.accessibilityLabel === 'Open all chats')[0];
  act(() => more.props.onPress());
  expect(onMore).toHaveBeenCalledTimes(1);
});

test('the live dot breathes while the chat is working, and holds still with reduced motion', () => {
  mockMotion.repeat.mockClear();
  act(() => { renderer.create(<DeskCard chat={chat()} onOpen={jest.fn()} />); });
  expect(mockMotion.repeat).toHaveBeenCalled();
  mockMotion.repeat.mockClear();
  mockMotion.reduced = true;
  act(() => { renderer.create(<DeskCard chat={chat()} onOpen={jest.fn()} />); });
  act(() => { renderer.create(<DeskCard chat={chat({ desk: 'open' })} onOpen={jest.fn()} />); });
  expect(mockMotion.repeat).not.toHaveBeenCalled();
  mockMotion.reduced = false;
});

test('HeldCard offers a copy for open and both actions for maybe', () => {
  const onCopy = jest.fn();
  const onAnyway = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<HeldCard state="open" botName="Claude Code" onCopy={onCopy} />);
  });
  expect(words(tree)).toContain('This one is open at your desk');
  expect(words(tree)).toContain('Carry on in a copy');
  expect(words(tree)).not.toContain('Continue anyway');
  act(() => {
    tree = renderer.create(<HeldCard state="maybe" botName="Claude Code" onCopy={onCopy} onAnyway={onAnyway} />);
  });
  expect(words(tree)).toContain('The Gate can’t tell if this is open at your desk');
  const copy = tree.root.findAll((node) => node.props.accessibilityLabel === 'Carry on in a copy')[0];
  const anyway = tree.root.findAll((node) => node.props.accessibilityLabel === 'Continue anyway')[0];
  act(() => copy.props.onPress());
  act(() => anyway.props.onPress());
  expect(onCopy).toHaveBeenCalledTimes(1);
  expect(onAnyway).toHaveBeenCalledTimes(1);
});
