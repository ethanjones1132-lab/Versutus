import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { StepChain } from '@/components/routines/step-chain';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => true,
  useSharedValue: (value: unknown) => ({ value }),
}));
jest.mock('@/components/ui', () => ({ Text: 'Text' }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ textPrimary: '#fff', textTertiary: '#8A8F98' }) }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/chat/markdown/markdown-text', () => ({ MarkdownText: 'MarkdownText' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#ff88cc', to: '#772255' } }) }));

function draw(prompt: string): ReactTestRenderer {
  let made!: ReactTestRenderer;
  act(() => {
    made = create(<StepChain steps={[{ id: 's', botId: 'b', botName: 'Forge', prompt }]} />);
  });
  return made;
}

const folded = (made: ReactTestRenderer, prompt: string) =>
  made.root.findAll((node) => node.props.children === prompt && 'numberOfLines' in node.props)[0].props.numberOfLines;
const button = (made: ReactTestRenderer) =>
  made.root.findAll((node) => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function');

test('a long prompt opens folded and unfolds in place', () => {
  const prompt = 'Check every market. '.repeat(40).trim();
  const made = draw(prompt);
  expect(folded(made, prompt)).toBe(6);
  act(() => button(made)[0].props.onPress());
  expect(folded(made, prompt)).toBeUndefined();
  act(() => button(made)[0].props.onPress());
  expect(folded(made, prompt)).toBe(6);
});

test('a short prompt is whole, with nothing to press', () => {
  const made = draw('Write the brief.');
  expect(folded(made, 'Write the brief.')).toBeUndefined();
  expect(button(made)).toHaveLength(0);
});
