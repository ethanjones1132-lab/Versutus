// A symbol is a letter to Android: the phone's text size grows it inside a box
// that does not grow, and the edges are cut off. An icon is its size, always.
import { createElement } from 'react';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Icon } from '@/components/ui/Icon';

let mockFontScale = 1;
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 360, height: 780, scale: 3, fontScale: mockFontScale }),
}));
jest.mock('@/constants/tokens', () => ({ Palette: { textPrimary: '#fff' } }));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));

const NAME = { ios: 'plus', android: 'add', web: 'add' } as const;

function drawn(os: 'ios' | 'android', fontScale: number) {
  (Platform as { OS: string }).OS = os;
  mockFontScale = fontScale;
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(Icon, { name: NAME, size: 20 }));
  });
  const { size, style } = renderer.root.findByType('SymbolView' as never).props;
  act(() => renderer.unmount());
  return { size, box: Object.assign({}, ...[style].flat(3).filter(Boolean)) };
}

test('large text does not grow an icon out of its box on Android', () => {
  const { size, box } = drawn('android', 2);
  expect(size * 2).toBe(20);
  expect(box).toMatchObject({ width: 20, height: 20 });
});

test('small text does not shrink it either', () => {
  expect(drawn('android', 0.8).size * 0.8).toBeCloseTo(20);
});

test('iOS draws a picture, which text size never touches', () => {
  expect(drawn('ios', 2).size).toBe(20);
});
