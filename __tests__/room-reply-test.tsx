// A reply in a group chat: the Bot's name in its own colour, its words, and the
// same foot as anywhere else.

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/components/chat/markdown/markdown-text', () => ({ MarkdownText: 'MarkdownText' }));
jest.mock('@/components/chat/reply/reply-foot', () => ({ ReplyFoot: 'ReplyFoot' }));
jest.mock('@/hooks/use-crest-fleet', () => ({
  useBotCrest: (id: string) => ({ tone: { from: id === 'muse' ? '#BE92F6' : '#70D0CD', to: '#000000' } }),
}));
jest.mock('@/components/ui', () => ({ Text: 'Text' }));

import { createElement, type ElementType } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { RoomReply } from '@/components/chat/room-reply';

test('carries its name in the Bot’s colour, with time, Copy and Listen below', async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(createElement(RoomReply, { id: 'e1', botId: 'muse', name: 'Muse', text: 'The harbor.', at: 5, latest: true }));
  });
  const name = renderer.root.findAllByType('Text' as ElementType)[0];
  expect(name.props.children).toBe('Muse');
  expect(StyleSheet.flatten(name.props.style).color).toBe('#BE92F6');
  expect(renderer.root.findByType('MarkdownText' as ElementType).props).toMatchObject({ text: 'The harbor.', reply: true, lit: '#BE92F6' });
  expect(renderer.root.findByType('ReplyFoot' as ElementType).props).toMatchObject({ id: 'e1', text: 'The harbor.', botId: 'muse', at: 5, open: true });
});
