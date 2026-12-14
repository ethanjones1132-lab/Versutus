import { createElement } from 'react';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ColourWheel, wheelRings } from '@/components/avatar/colour-wheel';
import { haptics } from '@/lib/haptics';
import { openHue, toneName, wheelColour, wrapHue } from '@/lib/avatar/wheel';

// The wheel's rings are 240 segment paths and a handful of etched rims, all of
// which depend only on the wheel's SIZE. A drag changes two hues, so every move
// used to throw that geometry away and build it again mid-gesture — the primary
// interaction on mid-range Android. These count what actually renders: a hue
// change repaints the thumbs and leaves the rings standing, while a new size
// still rebuilds them.

type Art = { paths: number; circles: number };

let mockArt: Art;

jest.mock('react-native-reanimated', () => {
  // `Easing.out(Easing.cubic)` and `new Keyframe({...}).duration(...)`: the wheel
  // only needs its entrance declared, not run, so each returns something inert.
  const identity = (value: number) => value;
  const easing = new Proxy({}, { get: () => identity });
  return {
    __esModule: true,
    default: { View: 'Animated.View' },
    Easing: easing,
    Keyframe: class {
      duration() {
        return this;
      }
    },
  };
});

jest.mock('react-native-svg', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const counted = (name: string, bump: () => void) => {
    const Node = ({ children, ...props }: { children?: unknown }) => {
      bump();
      return react.createElement(name, props, children as never);
    };
    return Node;
  };
  return {
    __esModule: true,
    default: counted('Svg', () => undefined),
    Circle: counted('Circle', () => {
      mockArt.circles += 1;
    }),
    Line: counted('Line', () => undefined),
    Path: counted('Path', () => {
      mockArt.paths += 1;
    }),
  };
});

jest.mock('@/lib/haptics', () => ({
  haptics: { selection: jest.fn(async () => undefined), light: jest.fn(), success: jest.fn() },
}));

type WheelProps = React.ComponentProps<typeof ColourWheel>;

/** The wheel's own cut, so the probes land on the ring bands themselves. */
const SIZE = 300;
const RINGS = wheelRings(SIZE);
/** One segment per 3° of each ring, on both rings. */
const RING_PATHS = (360 / 3) * 2;
/** Two dark beds, four etched rims and the three seam dots. */
const RING_CIRCLES = 2 + 4 + 3;

let renderer: ReactTestRenderer | null = null;

function wheelProps(overrides: Partial<WheelProps> = {}): WheelProps {
  return {
    size: SIZE,
    lit: 45,
    shade: 230,
    linked: false,
    onChange: jest.fn(),
    onDragChange: jest.fn(),
    ...overrides,
  };
}

function mount(overrides: Partial<WheelProps> = {}): WheelProps {
  const props = wheelProps(overrides);
  act(() => {
    renderer = create(createElement(ColourWheel, props));
  });
  return props;
}

/** Re-render the same mounted wheel, as the studio does when a hue is chosen. */
function redraw(props: WheelProps) {
  act(() => {
    renderer?.update(createElement(ColourWheel, props));
  });
}

function wheel(): { props: Record<string, any> } {
  return renderer!.root.find((node) => node.props.accessibilityRole === 'adjustable') as unknown as {
    props: Record<string, any>;
  };
}

/** A point on one of the two rings at a hue, in the wheel's own coordinates. */
function onRing(radius: number, hue: number): { x: number; y: number } {
  const a = (hue * Math.PI) / 180;
  return { x: RINGS.c + radius * Math.cos(a), y: RINGS.c + radius * Math.sin(a) };
}

function touch(x: number, y: number) {
  return { nativeEvent: { locationX: x, locationY: y, pageX: x, pageY: y } };
}

/** The hue the wheel reads off a point, exactly as a move reads it. */
function hueOf(point: { x: number; y: number }): number {
  return wrapHue((Math.atan2(point.y - RINGS.c, point.x - RINGS.c) * 180) / Math.PI);
}

/** The two thumbs, in draw order: the lit hue's then the shade's. */
function thumbs(root: ReactTestRenderer): { left: number; top: number; colour: string }[] {
  const glowing: Record<string, unknown>[] = [];
  for (const node of root.root.findAllByType(View)) {
    const style: unknown = node.props.style;
    if (!Array.isArray(style)) continue;
    const flat: Record<string, unknown> = {};
    for (const entry of style) {
      if (entry && typeof entry === 'object') Object.assign(flat, entry as Record<string, unknown>);
    }
    // Only the thumbs carry a glow (`boxShadow`).
    if (typeof flat.boxShadow === 'string') glowing.push(flat);
  }
  return glowing.map((style) => ({
    left: style.left as number,
    top: style.top as number,
    colour: style.backgroundColor as string,
  }));
}

beforeEach(() => {
  mockArt = { paths: 0, circles: 0 };
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

describe('a hue change does not rebuild the ring art', () => {
  test('dragging a hue repaints the thumbs and leaves the geometry standing', () => {
    const props = mount();
    expect(mockArt.paths).toBe(RING_PATHS);
    expect(mockArt.circles).toBe(RING_CIRCLES);
    expect(thumbs(renderer!).map((thumb) => thumb.colour)).toEqual([
      wheelColour('lit', 45),
      wheelColour('shade', 230),
    ]);

    // The finger lands on the lit ring at 45° and drags it round to 200°.
    const start = onRing(RINGS.lit.mid, 45);
    const end = onRing(RINGS.lit.mid, 200);
    act(() => {
      wheel().props.onResponderGrant(touch(start.x, start.y));
    });
    act(() => {
      wheel().props.onResponderMove(touch(end.x, end.y));
    });

    // Mid-drag the wheel already wears where the finger is — and the rings
    // under the thumbs are the very ones it cut before the drag began.
    const before = { ...mockArt };
    expect(thumbs(renderer!).map((thumb) => thumb.colour)).toEqual([
      wheelColour('lit', openHue(hueOf(end))),
      wheelColour('shade', 230),
    ]);
    expect(mockArt.paths).toBe(before.paths);
    expect(mockArt.circles).toBe(before.circles);

    // Lifting the finger is what hands the hue up to the studio.
    act(() => {
      wheel().props.onResponderRelease();
    });
    const onChange = props.onChange as jest.Mock;
    const moved = onChange.mock.calls[onChange.mock.calls.length - 1][0] as { lit: number; shade: number };
    expect(moved.lit).toBeCloseTo(200, 4);
    // Unlinked, the shade holds while the lit hue turns.
    expect(moved.shade).toBe(230);

    // The studio answers the change with a re-render of the wheel.
    redraw({ ...props, lit: moved.lit, shade: moved.shade });

    // The rings, their beds, rims and seam dots are all exactly as they were...
    expect(mockArt.paths).toBe(before.paths);
    expect(mockArt.circles).toBe(before.circles);
    // ...with no second copy of the art left behind.
    expect(mockArt.paths).toBe(RING_PATHS);

    // ...and the wheel is still live: both thumbs took the new colours.
    expect(thumbs(renderer!).map((thumb) => thumb.colour)).toEqual([
      wheelColour('lit', moved.lit),
      wheelColour('shade', moved.shade),
    ]);
    expect(wheel().props.accessibilityValue.text).toBe(toneName(moved.lit, moved.shade));
  });

  test('a new size does rebuild the rings at the new cut', () => {
    const props = mount();
    expect(mockArt.paths).toBe(RING_PATHS);

    redraw({ ...props, size: SIZE + 30 });

    expect(mockArt.paths).toBe(RING_PATHS * 2);
    expect(mockArt.circles).toBe(RING_CIRCLES * 2);
    expect(thumbs(renderer!)[0].left).toBeDefined();
  });
});

describe('the wheel keeps its interaction', () => {
  test('the finger is taken on the ring bands and not in the open middle', () => {
    mount();
    const box = wheel();
    expect(box.props.onStartShouldSetResponder(touch(RINGS.c, RINGS.c))).toBe(false);
    const onLit = onRing(RINGS.lit.mid, 45);
    expect(box.props.onStartShouldSetResponder(touch(onLit.x, onLit.y))).toBe(true);
    const onShade = onRing(RINGS.shade.mid, 45);
    expect(box.props.onStartShouldSetResponder(touch(onShade.x, onShade.y))).toBe(true);
  });

  test('a drag on the inner ring reports the shade and holds the lit hue', () => {
    const props = mount();
    const start = onRing(RINGS.shade.mid, 230);
    const end = onRing(RINGS.shade.mid, 300);
    act(() => {
      wheel().props.onResponderGrant(touch(start.x, start.y));
      wheel().props.onResponderMove(touch(end.x, end.y));
      wheel().props.onResponderRelease();
    });

    const onChange = props.onChange as jest.Mock;
    const moved = onChange.mock.calls[onChange.mock.calls.length - 1][0] as { lit: number; shade: number };
    expect(moved.shade).toBeCloseTo(300, 4);
    expect(moved.lit).toBe(45);
    expect(props.onDragChange).toHaveBeenNthCalledWith(1, true);
    expect(props.onDragChange).toHaveBeenLastCalledWith(false);
  });

  test('linked, a drag turns both hues and keeps the distance between them', () => {
    const props = mount({ lit: 45, shade: 135, linked: true });
    const start = onRing(RINGS.lit.mid, 45);
    const end = onRing(RINGS.lit.mid, 110);
    act(() => {
      wheel().props.onResponderGrant(touch(start.x, start.y));
      wheel().props.onResponderMove(touch(end.x, end.y));
      wheel().props.onResponderRelease();
    });

    const onChange = props.onChange as jest.Mock;
    const moved = onChange.mock.calls[onChange.mock.calls.length - 1][0] as { lit: number; shade: number };
    expect(moved.lit).toBeCloseTo(110, 4);
    // The shade keeps the 90° lead it had when the finger went down.
    expect(moved.shade).toBeCloseTo(200, 4);
  });

  test('the adjustable action steps the lit hue and names the tone it lands on', () => {
    const props = mount({ lit: 200, shade: 300 });
    act(() => {
      wheel().props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } });
    });
    expect(props.onChange).toHaveBeenLastCalledWith({ lit: 215, shade: 300 });
    act(() => {
      wheel().props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
    });
    expect(props.onChange).toHaveBeenLastCalledWith({ lit: 185, shade: 300 });
    expect(wheel().props.accessibilityValue.text).toBe(toneName(200, 300));
  });
});

// A move used to hand the hue straight up, so the studio took a render — and
// with it the whole sheet and every figure on the rails — dozens of times a
// second while the finger turned the wheel. The drag is the wheel's own now:
// it wears the hue itself and says so twice, on landing and on lifting.
describe('a drag keeps the studio out of the loop', () => {
  test('the hue goes up when the finger lands and when it lifts, never per move', () => {
    const props = mount();
    const onChange = props.onChange as jest.Mock;
    const selection = haptics.selection as jest.Mock;
    selection.mockClear();
    const start = onRing(RINGS.lit.mid, 45);

    act(() => {
      wheel().props.onResponderGrant(touch(start.x, start.y));
    });
    // Landing on the ring is already a choice, so the studio hears it once.
    expect(onChange).toHaveBeenCalledTimes(1);

    const turns = [70, 95, 120, 160, 200];
    act(() => {
      for (const turn of turns) {
        const point = onRing(RINGS.lit.mid, turn);
        wheel().props.onResponderMove(touch(point.x, point.y));
      }
    });

    // Five frames of finger, and the studio was told nothing at all.
    expect(onChange).toHaveBeenCalledTimes(1);
    // The wheel itself kept up: the lit thumb is on the last hue it drew...
    const landed = openHue(hueOf(onRing(RINGS.lit.mid, 200)));
    expect(thumbs(renderer!).map((thumb) => thumb.colour)).toEqual([
      wheelColour('lit', landed),
      wheelColour('shade', 230),
    ]);
    // ...and the names it crossed still ticked under the finger.
    expect(selection).toHaveBeenCalled();

    act(() => {
      wheel().props.onResponderRelease();
    });
    // Lifting the finger hands the hue up exactly once, where it was left.
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith({ lit: landed, shade: 230 });
  });

  test('a touch that only lands reports the hue once, on landing', () => {
    const props = mount();
    const onChange = props.onChange as jest.Mock;
    const at = onRing(RINGS.lit.mid, 45);
    act(() => {
      wheel().props.onResponderGrant(touch(at.x, at.y));
      wheel().props.onResponderRelease();
    });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
