import { createElement, Fragment } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { VersutusMark } from '@/components/brand/versutus-mark';

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  Path: 'Path',
  Rect: 'Rect',
  Stop: 'Stop',
}));

test('each mark paints its tile from its own gradient', async () => {
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(createElement(Fragment, null, createElement(VersutusMark), createElement(VersutusMark)));
  });
  const ids: string[] = view.root.findAllByType('LinearGradient' as never).map((node) => node.props.id);
  const fills = view.root.findAllByType('Rect' as never).map((node) => node.props.fill);
  expect(new Set(ids).size).toBe(2);
  expect(fills).toEqual(ids.map((id) => `url(#${id})`));
  // Safe inside url(): no colon or other punctuation.
  for (const id of ids) expect(id).toMatch(/^[A-Za-z][\w-]*$/);
  await act(async () => view.unmount());
});
