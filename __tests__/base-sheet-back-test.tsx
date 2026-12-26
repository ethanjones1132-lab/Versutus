import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Keyboard, Modal, PanResponder, type PanResponderCallbacks } from 'react-native';
import { BaseSheet } from '@/components/ui/BaseSheet';
import { ConfirmSheet } from '@/components/ui/ConfirmSheet';

const mockMoves: number[] = [];
const mockTimings = jest.fn((value: number) => value);
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  Easing: { bezier: () => (v: number) => v, elastic: () => (v: number) => v, out: () => 0, cubic: 0 },
  runOnJS: (fn: unknown) => fn,
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ get value() { return value; }, set value(v: number) { mockMoves.push(v); } }),
  withTiming: (value: number) => mockTimings(value),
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

test('Back with the keyboard up puts the keyboard away and keeps the sheet', () => {
  jest.spyOn(Keyboard, 'metrics').mockReturnValue({ screenX: 0, screenY: 500, width: 384, height: 300 });
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  const close = jest.fn();
  const view = mount(<BaseSheet visible onClose={close}>{null}</BaseSheet>);
  act(() => view.root.findByType(Modal).props.onRequestClose());
  expect(dismiss).toHaveBeenCalled();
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
  // The sheet's content margin is the title's; the confirm adds none of its own.
  expect(body.props.style).not.toHaveProperty('paddingHorizontal');
  act(() => view.unmount());
});

test('a sheet that was never shown has no exit to finish, so nothing can close it after it opens', () => {
  // On web and device the exit callback lands late: a queued "unmount" from
  // before the sheet ever opened replayed over the opening and hid it.
  mockTimings.mockClear();
  const sheet = (visible: boolean) => <BaseSheet visible={visible} onClose={jest.fn()}>{null}</BaseSheet>;
  const view = mount(sheet(false));
  expect(mockTimings).not.toHaveBeenCalled();
  act(() => view.update(sheet(true)));
  expect(view.root.findAllByType(Modal)).toHaveLength(1);
  act(() => view.update(sheet(false)));
  expect(mockTimings).toHaveBeenCalled();
  act(() => view.unmount());
});
