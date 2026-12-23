import { Profiler } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { StoneStage, clockActive, stoneLift } from '@/components/avatar/stone-stage';
import { stoneTick } from '@/lib/avatar/stone-motion';
import { resetStoneFields } from '@/lib/avatar/use-stone-fields';
import { resetStageSignals, signalMoving } from '@/lib/stage/signals';
import type { BotLook } from '@/lib/avatar/look';
import { BOT_CREST_TONES } from '@/lib/bot-avatar';

const mockMake = jest.fn();
const mockLoad = jest.fn();
const mockSetActive = jest.fn();
let mockFrame: (info: { timeSincePreviousFrame: number | null }) => void;
const mockShared: { get: () => unknown }[] = [];

jest.mock('@shopify/react-native-skia', () => ({
  Canvas: 'Canvas',
  Fill: 'Fill',
  Group: 'Group',
  Path: 'Path',
  Shader: 'Shader',
  ImageShader: 'ImageShader',
  FilterMode: { Linear: 1 },
  MipmapMode: { None: 0 },
  loadData: () => mockLoad(),
  Skia: { RuntimeEffect: { Make: (source: string) => mockMake(source) }, Image: { MakeImageFromEncoded: jest.fn() } },
}));
jest.mock('react-native-reanimated', () => {
  const box = (initial: unknown) => {
    let value = initial;
    const shared = { get: () => value, set: (next: unknown) => (value = next) };
    mockShared.push(shared);
    return shared;
  };
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    useAnimatedStyle: (make: () => unknown) => make(),
    useDerivedValue: (make: () => unknown) => box(make()),
    useFrameCallback: (callback: typeof mockFrame) => {
      mockFrame = callback;
      return { setActive: mockSetActive };
    },
    useReducedMotion: () => false,
    useSharedValue: box,
  };
});
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => true }));

const value = (v: number) => ({ get: () => v }) as never;
const look: BotLook = { form: 'petal', face: 'calm', tone: BOT_CREST_TONES[0], initial: 'V' } as BotLook;
const props = { look, size: 88, active: true, on: value(1), joy: value(0), tiltX: value(0), tiltY: value(0) };

async function show(extra: Partial<Parameters<typeof StoneStage>[0]> = {}): Promise<ReactTestRenderer> {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<StoneStage {...props} {...extra} />);
  });
  return tree;
}
const fallbacks = (tree: ReactTestRenderer) =>
  tree.root.findAll((node) => typeof node.type === 'string' && node.props.testID === 'stone-fallback');

beforeEach(() => {
  resetStoneFields();
  mockSetActive.mockClear();
  mockShared.length = 0;
  resetStageSignals();
  mockMake.mockReset().mockReturnValue({ effect: true });
  mockLoad.mockReset().mockResolvedValue({ image: true });
});

test('the clock runs only while active, in the foreground, with motion allowed', () => {
  expect(clockActive({ active: true, foreground: true, reduced: false, fps: 24 })).toBe(true);
  expect(clockActive({ active: false, foreground: true, reduced: false, fps: 24 })).toBe(false);
  expect(clockActive({ active: true, foreground: false, reduced: false, fps: 24 })).toBe(false);
  expect(clockActive({ active: true, foreground: true, reduced: true, fps: 24 })).toBe(false);
  expect(clockActive({ active: true, foreground: true, reduced: false, fps: 0 })).toBe(false);
});

test('a shader that will not compile shows the SVG figure', async () => {
  mockMake.mockReturnValue(null);
  const tree = await show();
  expect(fallbacks(tree)).toHaveLength(1);
  expect(tree.root.findAllByType('Canvas' as never)).toHaveLength(0);
});

test('the SVG figure stands in until the measured forms have loaded, and for good if they cannot', async () => {
  let finish: (image: unknown) => void = () => {};
  mockLoad.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const tree = await show();
  expect(fallbacks(tree)).toHaveLength(1);
  await act(async () => finish({ image: true }));
  expect(fallbacks(tree)).toHaveLength(0);
  expect(tree.root.findAllByType('Canvas' as never).length).toBeGreaterThan(0);

  resetStoneFields();
  mockLoad.mockRejectedValue(new Error('no such asset'));
  expect(fallbacks(await show())).toHaveLength(1);
});

test('fps 0 holds the stone still; the default follows the measured choice', async () => {
  await show({ fps: 0 });
  expect(mockSetActive).toHaveBeenLastCalledWith(false);
  await show({ fps: 24 });
  expect(mockSetActive).toHaveBeenLastCalledWith(true);
});

test('the stone never drifts far enough to touch what is under it', () => {
  for (let t = 0; t < 20; t += 0.1) {
    expect(Math.abs(stoneLift(t, 0))).toBeLessThan(0.03);
    expect(stoneLift(t, 1)).toBeLessThan(0.01);
  }
});

test('the stone redraws 24 times a second, its light 12, and never both in one frame', () => {
  for (const hz of [60, 120]) {
    let [waited, owed] = [0, 0];
    const drawn = { stone: 0, light: 0 };
    for (let frame = 0; frame < hz * 10; frame += 1) {
      const tick = stoneTick(waited, owed, 1000 / hz, 24);
      ({ waited, owed } = tick);
      if (tick.draw) drawn[tick.draw] += 1;
    }
    expect(drawn.stone / 10).toBeGreaterThanOrEqual(19);
    expect(drawn.stone / 10).toBeLessThanOrEqual(24);
    expect(drawn.light / drawn.stone).toBeCloseTo(0.5, 1);
  }
});

test('a moving list stops the stone, which goes on from the same moment', async () => {
  const commits = jest.fn();
  await act(async () => {
    create(
      <Profiler id="stone" onRender={commits}>
        <StoneStage {...props} />
      </Profiler>,
    );
  });
  // The last render's boxes: the stone's own air, then its light's copy.
  const time = () => {
    const boxes = mockShared.map((shared) => shared.get() as { time?: number }).filter((v) => typeof v?.time === 'number');
    return boxes[boxes.length - 2].time!;
  };
  for (let frame = 0; frame < 30; frame += 1) mockFrame({ timeSincePreviousFrame: 16 });
  const before = time();
  commits.mockClear();
  act(() => signalMoving(true));
  expect(mockSetActive).toHaveBeenLastCalledWith(false);
  act(() => signalMoving(false));
  expect(mockSetActive).toHaveBeenLastCalledWith(true);
  expect(commits).not.toHaveBeenCalled();
  // Reanimated hands a clock that starts again no gap at all.
  mockFrame({ timeSincePreviousFrame: null });
  expect(time()).toBe(before);
  for (let frame = 0; frame < 4; frame += 1) mockFrame({ timeSincePreviousFrame: 16 });
  expect(time() - before).toBeGreaterThan(0);
  expect(time() - before).toBeLessThanOrEqual(0.1);
});
