/** Switch Bot claims nothing about a Gate that is not connected. */
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import { SwitchBotSheet } from '@/components/opening/switch-bot-sheet';
import type { BotState } from '@/lib/activity/bot-state';

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/components/ui', () => ({ BaseSheet: 'BaseSheet', PressableScale: 'PressableScale', Text: 'Text' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#8b7cff', to: '#4a3fb0' } }) }));
jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({ textSecondary: 'secondary', statusConnecting: 'amber' }),
}));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: () => Promise.resolve() } }));

const bots = ['writer', 'coder', 'closer'].map((id) => ({ id, displayName: id, routable: true }));
const states = new Map<string, BotState>([
  ['writer', { kind: 'finished', at: 0 }],
  ['coder', { kind: 'offline' }],
  ['closer', { kind: 'waiting' }],
]);

test('Offline stands in for Ready and Default, and Waiting stays', () => {
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(
      createElement(SwitchBotSheet, {
        visible: true,
        bots,
        states,
        defaultId: 'writer',
        offline: true,
        onPick: jest.fn(),
        onClose: jest.fn(),
      }),
    );
  });
  const labels = renderer.root.findAllByType('PressableScale' as never).map((node) => node.props.accessibilityLabel);
  expect(labels).toEqual(['writer, Offline', 'coder, Offline', 'closer, Waiting']);
  const word = renderer.root.findAll((node) => String(node.type) === 'Text' && node.props.children === 'Offline')[0];
  expect(word.props.style).toEqual({ color: 'secondary' });
  act(() => renderer.unmount());
});
