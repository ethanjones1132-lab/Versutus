import { botPurpose } from '@/lib/gateway/bot-purpose';

const bot = (description?: string, routable = true) => ({ id: 'a', displayName: 'A', routable, description });

test('a Bot says what it is for in its first sentence', () => {
  expect(botPurpose(bot('Reviews every change. Then reports.'))).toBe('Reviews every change');
  expect(botPurpose(bot('Lost? Ask me.'))).toBe('Lost?');
});

test('dots inside a hostname are not sentence endings', () => {
  expect(botPurpose(bot('Watches api.example.com for errors. Pages you.'))).toBe('Watches api.example.com for errors');
});

test('without a description, or before setup, it says what it is', () => {
  expect(botPurpose(bot())).toBe('Bot');
  expect(botPurpose(bot('Reviews every change.', false))).toBe('Not set up yet');
});
