import { createElement, type ReactNode } from 'react';
import { Text as RNText } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/components/ui', () => {
  const React = require('react') as typeof import('react');
  const Native = require('react-native') as typeof import('react-native');
  return {
    BaseSheet: ({ children, title, note }: { children: ReactNode; title: string; note?: string }) =>
      React.createElement(Native.View, null, React.createElement(Native.Text, null, title), note ? React.createElement(Native.Text, null, note) : null, children),
    ListRow: ({ title, subtitle, subtitleLines, onPress, selected }: { title: string; subtitle?: string; subtitleLines?: number; onPress?: () => void; selected?: boolean }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: title, onPress, accessibilityState: { selected }, ...({ subtitleLines } as object) },
        React.createElement(Native.Text, null, title), React.createElement(Native.Text, null, subtitle)),
    Text: ({ children }: { children: ReactNode }) => React.createElement(Native.Text, null, children),
  };
});

import { ChatModeSheet } from '@/components/chat/chat-mode-sheet';
import { parseModeChoices } from '@/lib/chat/chat-mode';

let renderer: ReactTestRenderer;
const row = (name: string) => renderer.root.findAll((node) => node.props.accessibilityLabel === name && 'accessibilityState' in node.props)[0];

test('the three modes, with what each lets the agent do; the chosen one cannot be chosen again', async () => {
  const onChoose = jest.fn();
  await act(async () => {
    renderer = create(createElement(ChatModeSheet, { visible: true, mode: 'ask', onChoose, onClose: jest.fn() }));
  });
  const words = renderer.root.findAllByType(RNText).map((node) => String(node.props.children)).join('\n');
  expect(words).toContain('New chats always start on Ask');
  expect(words).toContain('Edits files in this chat’s folder and runs commands without asking.');
  expect(words).toContain('Reads and plans. Changes nothing.');
  // Read whole: a cut line hides what Auto runs.
  for (const name of ['Ask', 'Auto', 'Planning']) expect(row(name).props.subtitleLines).toBe(3);
  expect(row('Ask').props.onPress).toBeUndefined();
  expect(row('Ask').props.accessibilityState.selected).toBe(true);
  await act(async () => { row('Auto').props.onPress(); });
  expect(onChoose).toHaveBeenCalledWith('auto');
});

test('while the PC is changing it, nothing else can be chosen, and a refusal is said', async () => {
  await act(async () => {
    renderer = create(createElement(ChatModeSheet, {
      visible: true, mode: 'auto', busy: true, error: 'The PC didn’t change the mode.', onChoose: jest.fn(), onClose: jest.fn(),
    }));
  });
  expect(row('Planning').props.onPress).toBeUndefined();
  expect(renderer.root.findAllByType(RNText).map((node) => String(node.props.children))).toContain('The PC didn’t change the mode.');
});

test('a tool with no Ask offers only its own modes, and says where a chat starts', async () => {
  await act(async () => {
    renderer = create(createElement(ChatModeSheet, {
      visible: true, mode: 'planning', modes: ['planning', 'auto'], start: 'planning', onChoose: jest.fn(), onClose: jest.fn(),
    }));
  });
  expect(row('Ask')).toBeUndefined();
  expect(row('Auto')).toBeDefined();
  expect(row('Planning').props.accessibilityState.selected).toBe(true);
  const words = renderer.root.findAllByType(RNText).map((node) => String(node.props.children)).join('\n');
  expect(words).toContain('New chats start on Planning');
  expect(words).not.toContain('always start on Ask');
});

test('what the PC offers is read, and an older PC’s answer means all three', () => {
  expect(parseModeChoices({ modes: ['planning', 'auto', 'everything'], start: 'planning' }))
    .toEqual({ modes: ['auto', 'planning'], start: 'planning' });
  expect(parseModeChoices({})).toEqual({ modes: ['ask', 'auto', 'planning'], start: 'ask' });
});
