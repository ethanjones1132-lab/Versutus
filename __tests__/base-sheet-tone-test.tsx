import { type ElementType } from 'react';
import { Keyboard, Platform, StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { BaseSheet } from '@/components/ui/BaseSheet';
import { Text } from '@/components/ui/Text';
import { edgeSheetFrame } from '@/lib/motion/sheet-height';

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
  useSafeAreaInsets: () => ({ top: 0, bottom: mockBar, left: 0, right: 0 }),
}));
jest.mock('@/components/ui/GlassSurface', () => ({ GlassSurface: 'Surface' }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/PressableScale', () => ({ PressableScale: 'Press' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/lib/haptics', () => ({ haptics: { light: jest.fn(async () => {}) } }));

let view: ReactTestRenderer;
let mockBar = 0;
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

test('a toned sheet can go back and holds its footer under the content', async () => {
  const back = jest.fn();
  await act(async () => {
    view = create(
      <BaseSheet visible title="Ship" tone={{ from: '#ffffff', to: '#880000' }} onClose={() => {}} onBack={back} footer={<Text>Run it</Text>}>
        <Text>Steps</Text>
      </BaseSheet>,
    );
  });
  expect(words()).toEqual(['Ship', 'Steps', 'Run it']);
  const buttons = view.root.findAllByType('Press' as ElementType);
  expect(buttons.map((b) => b.props.accessibilityLabel)).toEqual(['Back', 'Close']);
  await act(async () => buttons[0].props.onPress());
  expect(back).toHaveBeenCalled();
});

test('the edge sheet spans the window up to the column and stands on the keyboard', () => {
  expect(edgeSheetFrame({ windowWidth: 390, windowHeight: 844, insetTop: 24 })).toEqual({
    width: 390,
    marginBottom: 0,
    maxHeight: 812,
  });
  expect(edgeSheetFrame({ windowWidth: 1200, windowHeight: 844, keyboardHeight: 300 })).toEqual({
    width: 560,
    marginBottom: 300,
    maxHeight: 536,
  });
});

// Android measures the keyboard from above the system bar; a sheet stands at the
// window's bottom edge, under that bar. Seen on the A54: "Ask 2 Bots" was hidden.
test.each([
  ['android', 348],
  ['ios', 300],
] as const)('a sheet on %s stands clear of the keyboard', async (os, bottom) => {
  const was = Platform.OS;
  Platform.OS = os;
  mockBar = 48;
  const metrics = jest.spyOn(Keyboard, 'metrics').mockReturnValue({ screenX: 0, screenY: 0, width: 400, height: 300 });
  const margin = () => StyleSheet.flatten(view.root.findByType('AnimatedView' as ElementType).props.style).marginBottom;
  await act(async () => {
    view = create(<BaseSheet visible title="Council" tone={{ from: '#ffffff', to: '#880000' }} onClose={() => {}}>{null}</BaseSheet>);
  });
  expect(margin()).toBe(bottom);
  await act(async () => view.unmount());
  await act(async () => {
    view = create(<BaseSheet visible title="Rename" onClose={() => {}}>{null}</BaseSheet>);
  });
  expect(margin()).toBe(bottom + 24);
  metrics.mockRestore();
  mockBar = 0;
  Platform.OS = was;
});
