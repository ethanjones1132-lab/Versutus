import { type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { BaseSheet } from '@/components/ui/BaseSheet';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  Easing: { bezier: () => (v: number) => v, elastic: () => (v: number) => v, out: () => 0, cubic: 0 },
  runOnJS: (fn: unknown) => fn,
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ value }),
  withTiming: (value: number) => value,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/components/ui/GlassSurface', () => ({ GlassSurface: 'Surface' }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/PressableScale', () => ({ PressableScale: 'Press' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/lib/haptics', () => ({ haptics: { light: jest.fn(async () => {}) } }));

let view: ReactTestRenderer;
const words = () =>
  view.root.findAllByType('Text' as ElementType).map((t) => String(t.props.children));
afterEach(async () => {
  await act(async () => view.unmount());
});

test('a toned sheet is lit, has its title and note, no eyebrow, and one close', async () => {
  const close = jest.fn();
  await act(async () => {
    view = create(
      <BaseSheet visible title="Council" note="One question" tone={{ from: '#ffffff', to: '#880000' }} onClose={close}>
        {null}
      </BaseSheet>,
    );
  });
  expect(words()).toEqual(['Council', 'One question']);
  expect(view.root.findAll((n) => n.props.testID === 'sheet-light').length).toBeGreaterThan(0);
  const closes = view.root.findAllByType('Press' as ElementType);
  expect(closes.map((c) => c.props.accessibilityLabel)).toEqual(['Close']);
  await act(async () => closes[0].props.onPress());
  expect(close).toHaveBeenCalled();
});

test('a sheet without a tone keeps its eyebrow and has no light', async () => {
  await act(async () => {
    view = create(
      <BaseSheet visible title="Rename" onClose={() => {}}>
        {null}
      </BaseSheet>,
    );
  });
  expect(words()).toEqual(['Action', 'Rename']);
  expect(view.root.findAll((n) => n.props.testID === 'sheet-light')).toHaveLength(0);
});
