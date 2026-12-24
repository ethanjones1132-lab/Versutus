// The live reply's words are paced. Whenever it ends, or the page is left, the
// whole text is there, once.

let mockReduced = false;
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    useReducedMotion: () => mockReduced,
    Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
  };
});
jest.mock('@/lib/motion/presets', () => ({ entering: { rise: {} } }));
jest.mock('@/components/chat/markdown/markdown-text', () => ({ MarkdownText: 'MarkdownText' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/chat/turn-change-row', () => ({ TurnChangeRow: 'TurnChangeRow' }));
jest.mock('@/components/brand/versutus-mark', () => ({ VersutusMark: 'VersutusMark' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#DDA0E2', to: '#4E205E' } }) }));
jest.mock('@/components/ui', () => ({ Badge: 'Badge', Icon: 'Icon', PressableScale: 'PressableScale', Text: 'Text', BaseSheet: 'BaseSheet' }));
jest.mock('@/lib/haptics', () => ({ haptics: { light: jest.fn(), medium: jest.fn() } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/lib/voice/speech', () => ({
  speechAvailable: jest.fn(async () => true),
  isSpeaking: () => false,
  subscribeSpeech: () => () => undefined,
}));

import { createElement } from 'react';
import { AccessibilityInfo } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ReplyView } from '@/components/chat/reply/reply-view';
import type { ChatMessage } from '@/lib/gateway/types';

jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);

const ANSWER = 'The relay closed the line at 2:14 because the PC went to sleep. '.repeat(5).trim();
const reply = (text: string, streaming: boolean): ChatMessage[] => [
  { id: 'run-1', role: 'assistant', text, streaming, timestamp: Date.now() },
];

let renderer: ReactTestRenderer;
const view = (messages: ChatMessage[]) => createElement(ReplyView, { botId: 'echo', botName: 'Echo', messages });
const words = () => renderer.root.findAll((node) => (node.type as unknown) === 'MarkdownText').map((node) => node.props);
const tick = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};
const set = async (messages: ChatMessage[]) => {
  await act(async () => renderer.update(view(messages)));
};

beforeEach(async () => {
  jest.useFakeTimers({ now: 1_000_000 });
  mockReduced = false;
  await act(async () => {
    renderer = create(view(reply('', true)));
  });
  await set(reply(ANSWER, true));
});
afterEach(async () => {
  await act(async () => renderer.unmount());
  jest.useRealTimers();
});

test('words are held back and released a few at a time, cut at words', async () => {
  await tick(100);
  const [first] = words();
  expect(first.text.length).toBeGreaterThan(0);
  expect(first.text.length).toBeLessThan(ANSWER.length);
  expect(ANSWER.startsWith(first.text)).toBe(true);
  expect(ANSWER[first.text.length - 1] === ' ' || ANSWER[first.text.length] === ' ').toBe(true);
  expect(first.fade).toBe(true);
});

test('a reply that ends while words are held shows the whole text at once, once', async () => {
  await tick(100);
  await set(reply(ANSWER, false));
  expect(words().map((p) => p.text)).toEqual([ANSWER]);
  expect(words()[0].fade).toBeFalsy();
  await tick(1000);
  expect(words().map((p) => p.text)).toEqual([ANSWER]);
});

test('a row mounted again mid-reply starts from what it has, not from nothing', async () => {
  await act(async () => renderer.unmount());
  await act(async () => {
    renderer = create(view(reply(ANSWER, true)));
  });
  expect(words()[0].text).toBe(ANSWER);
});

test('no words wait longer than 0.8 s', async () => {
  await tick(850);
  expect(words()[0].text).toBe(ANSWER);
});

test('under reduced motion the last words do not fade', async () => {
  mockReduced = true;
  await set(reply(`${ANSWER} More.`, true));
  await tick(100);
  expect(words()[0].fade).toBeFalsy();
});

test('screen updates come at most 20 times a second', async () => {
  let updates = 0;
  let last = words()[0]?.text;
  for (let ms = 0; ms < 1000; ms += 10) {
    await tick(10);
    if (words()[0].text !== last) updates += 1;
    last = words()[0].text;
  }
  expect(updates).toBeLessThanOrEqual(20);
});
