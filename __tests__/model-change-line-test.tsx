// The model-change line, rendered: one sentence, read aloud as one, cut with
// … when a long model name will not fit — never a pressable, so the line can
// be neither copied nor shared from here.

import { createElement } from 'react';
import { StyleSheet } from 'react-native';
import { act, create } from 'react-test-renderer';

import { ModelChangeLine } from '@/components/chat/model-change-line';

jest.mock('@/components/ui', () => ({
  Text: 'Text',
}));

jest.mock('@/constants/tokens', () => ({
  Spacing: { one: 4, half: 2, two: 8, three: 12, four: 16 },
}));

jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({ backgroundInset: '#111111' }),
}));

function renderLine(model: string) {
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(createElement(ModelChangeLine, { model }));
  });
  return renderer;
}

test('the line names the model picked and reads as one sentence', () => {
  const renderer = renderLine('moonshot/kimi-k3');
  const words = renderer.root.findAllByType('Text' as never);
  expect(words.map((text) => text.props.children).join(' ')).toBe('kimi-k3 from here');
  for (const text of words) {
    expect(StyleSheet.flatten(text.props.style)).toEqual(expect.objectContaining({ fontSize: 13, color: '#8A8F98' }));
  }

  const labelled = renderer.root.findAll((node) => node.props.accessibilityLabel === 'kimi-k3 from here');
  expect(labelled.length).toBeGreaterThan(0);
  act(() => renderer.unmount());
});

test('a long model name stays on one line, cut with …', () => {
  const renderer = renderLine('nous/poolside/laguna-xs-2.1:free-and-then-some');
  const [name, rest] = renderer.root.findAllByType('Text' as never);
  expect(name.props.numberOfLines).toBe(1);
  expect(StyleSheet.flatten(name.props.style).flexShrink).toBe(1);
  // Only the name gives way: 'from here' is never cut.
  expect(rest.props.children).toBe('from here');
  expect(StyleSheet.flatten(rest.props.style).flexShrink).toBe(0);
  act(() => renderer.unmount());
});
