// Your own message: the Bot's colour as glass, photos above it. A failure
// notice still shows the work that came before it.

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
  };
});
jest.mock('@/lib/motion/presets', () => ({ entering: { rise: {} } }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/components/chat/markdown/markdown-text', () => ({ MarkdownText: 'MarkdownText' }));
jest.mock('@/components/chat/streaming-indicator', () => ({ StreamingIndicator: 'StreamingIndicator' }));
jest.mock('@/components/chat/reply/work-thread', () => ({ ThreadWithSteps: 'ThreadWithSteps' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#70D0CD', to: '#0C4448' } }) }));
jest.mock('@/components/ui', () => ({ Badge: 'Badge', Icon: 'Icon', PressableScale: 'PressableScale', Text: 'Text' }));
jest.mock('@/lib/haptics', () => ({
  haptics: { light: jest.fn(async () => undefined), medium: jest.fn(async () => undefined) },
}));

import { createElement } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessageBubble } from '@/components/chat/message-bubble';
import type { ChatMessage } from '@/lib/gateway/types';
import { BRAND_TONE } from '@/lib/stage/lamp';

function render(message: ChatMessage, botId?: string): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(MessageBubble, { message, botId }));
  });
  return renderer;
}
const bubbleStyle = (renderer: ReactTestRenderer) =>
  StyleSheet.flatten(renderer.root.findAll((n) => n.props.testID === 'yours' && typeof n.type === 'string')[0].props.style);
const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ');

test('yours is glass in the Bot’s colour with one tight corner', () => {
  const style = bubbleStyle(render({ id: 'u', role: 'user', text: 'hi' }, 'forge'));
  expect(style).toMatchObject({ borderTopLeftRadius: 24, borderTopRightRadius: 24, borderBottomRightRadius: 7, borderBottomLeftRadius: 24, maxWidth: 292 });
  expect(style.experimental_backgroundImage).toContain(rgb('#70D0CD'));
});

test('a direct chat wears the house violet', () => {
  expect(bubbleStyle(render({ id: 'u', role: 'user', text: 'hi' })).experimental_backgroundImage).toContain(rgb(BRAND_TONE.from));
});

test('photos sit above the words, the rest counted', () => {
  const attachments = [1, 2, 3, 4, 5, 6].map((n) => ({ kind: 'image' as const, uri: `file:///${n}.jpg`, mimeType: 'image/jpeg' }));
  const tree = JSON.stringify(render({ id: 'u', role: 'user', text: 'these', attachments }).toJSON());
  expect(tree.match(/"type":"Image"/g)).toHaveLength(2);
  expect(tree).toContain('+4');
  expect(tree.indexOf('"type":"Image"')).toBeLessThan(tree.indexOf('these'));
});

test('a failure notice keeps the thread of the work before it', () => {
  const renderer = render({ id: 'a', role: 'assistant', text: 'Error: nope', synthetic: 'error', toolCalls: [{ name: 'shell', status: 'error' }] });
  expect(renderer.root.findAll((n) => (n.type as unknown) === 'ThreadWithSteps')).toHaveLength(1);
});

test('one waiting for the signal is dimmed and says when it goes', () => {
  const tree = JSON.stringify(render({ id: 'q', role: 'user', text: 'Skip the stairs', queued: true }).toJSON());
  expect(tree).toContain('Sends when you’re back');
  expect(tree).toContain('"opacity":0.72');
});
