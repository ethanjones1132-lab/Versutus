import { CHAT_MODES, chatModeHeaderLine, chatModeName, parseChatMode } from '@/lib/chat/chat-mode';

test('three modes, named as Ethan named them, Ask first', () => {
  expect(CHAT_MODES.map((entry) => entry.name)).toEqual(['Ask', 'Auto', 'Planning']);
  expect(chatModeName('auto')).toBe('Auto');
});

test('only a mode the PC offers is read', () => {
  expect(parseChatMode('planning')).toBe('planning');
  expect(parseChatMode('everything')).toBeNull();
  expect(parseChatMode(undefined)).toBeNull();
});

test('a chat that is not on Ask says so in its header', () => {
  expect(chatModeHeaderLine('auto')).toBe('Auto: acts without asking');
  expect(chatModeHeaderLine('planning')).toBe('Planning: changes nothing');
  expect(chatModeHeaderLine('ask')).toBeUndefined();
  expect(chatModeHeaderLine(null)).toBeUndefined();
});
