import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Modal, PanResponder, type PanResponderCallbacks } from 'react-native';
import { BaseSheet } from '@/components/ui/BaseSheet';
import { ConfirmSheet } from '@/components/ui/ConfirmSheet';

const mockMoves: number[] = [];
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  Easing: { bezier: () => (v: number) => v, elastic: () => (v: number) => v, out: () => 0, cubic: 0 },
  runOnJS: (fn: unknown) => fn,
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ get value() { return value; }, set value(v: number) { mockMoves.push(v); } }),
  withTiming: (value: number) => value,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@/components/ui/GlassSurface', () => ({ GlassSurface: 'Surface' }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/PressableScale', () => ({ PressableScale: 'Press' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/lib/haptics', () => ({ haptics: { light: jest.fn(async () => {}), warning: jest.fn(), success: jest.fn() } }));

let gesture: PanResponderCallbacks;
beforeEach(() => {
  mockMoves.length = 0;
  jest.spyOn(PanResponder, 'create').mockImplementation((config) => {
    gesture = config;
    return { panHandlers: {} } as ReturnType<typeof PanResponder.create>;
  });
});
afterEach(() => jest.restoreAllMocks());

function mount(node: React.ReactElement) {
  let view!: ReactTestRenderer;
  act(() => { view = create(node); });
  return view;
}

test('Android Back goes back inside the sheet before it closes it', () => {
  const close = jest.fn();
  const back = jest.fn();
  const view = mount(<BaseSheet visible onClose={close} onBack={back}>{null}</BaseSheet>);
  act(() => view.root.findByType(Modal).props.onRequestClose());
  expect(back).toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  act(() => view.unmount());
});

test('a swipe on a sheet with a draft settles back and asks', () => {
  const close = jest.fn();
  const view = mount(<BaseSheet visible holdsDraft onClose={close}>{null}</BaseSheet>);
  mockMoves.length = 0;
  act(() => gesture.onPanResponderRelease!({} as never, { vy: 9 } as never));
  expect(close).toHaveBeenCalled();
  expect(mockMoves).toEqual([0]);
  act(() => view.unmount());
});

test('a confirm names both ways out, and its parts share their edges', () => {
  const view = mount(<ConfirmSheet visible title="Discard changes?" message="m" confirmLabel="Discard"
    cancelLabel="Keep editing" onCancel={jest.fn()} onConfirm={jest.fn()} />);
  const buttons = view.root.findAll((n) => String(n.type) === 'Button');
  expect(buttons.map((b) => b.props.label)).toEqual(['Keep editing', 'Discard']);
  expect(buttons.map((b) => b.props.style)).toEqual([{ flex: 1 }, { flex: 1 }]);
  const body = view.root.findAll((n) => n.props.testID === 'confirm-body')[0];
  // The title sits 16 in; the sheet's own content padding is the other 8.
  expect(body.props.style).toMatchObject({ paddingHorizontal: 8 });
  act(() => view.unmount());
});
