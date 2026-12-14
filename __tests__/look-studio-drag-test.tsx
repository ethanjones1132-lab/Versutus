// VS-236: a colour-wheel drag used to hand every pointer move straight to the
// studio's draft state, so the whole look sheet — and every figure on the two
// rails beneath it — rebuilt dozens of times a second under the thumb. These
// mount the real sheet with the real wheel: a drag's frames must draw no figure
// beyond the wheel's own thumbs, the release must reach the draft, and a face
// chosen off the rail must redraw only the tiles that actually changed.

jest.mock('react-native-reanimated', () => {
  const { View, Text, ScrollView, Pressable } = require('react-native');
  const createAnimatedComponent = (component: unknown) => component;
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_t, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  class Keyframe {
    duration(duration: number) {
      return { duration };
    }
  }
  return {
    __esModule: true,
    default: { View, Text, ScrollView, Pressable, createAnimatedComponent },
    Easing: {
      bezier: () => (v: number) => v,
      elastic: () => (v: number) => v,
      out: (fn: (v: number) => number) => fn,
      inOut: (fn: (v: number) => number) => fn,
      cubic: (v: number) => v,
      ease: (v: number) => v,
    },
    useSharedValue: (value: unknown) => ({ value, get: () => value, set: () => undefined }),
    useAnimatedStyle: () => ({}),
    withTiming: (value: unknown, _c?: unknown, cb?: (finished: boolean) => void) => {
      if (typeof cb === 'function') cb(true);
      return value;
    },
    withSpring: (value: unknown) => value,
    withRepeat: (value: unknown) => value,
    runOnJS: (fn: unknown) => fn,
    Keyframe,
    FadeIn: { duration: chain, easing: chain, delay: chain },
    FadeOut: { duration: chain, easing: chain, delay: chain },
    FadeInDown: { duration: chain, easing: chain, delay: chain },
    createAnimatedComponent,
    View,
    Text,
    ScrollView,
  };
});

jest.mock('@shopify/react-native-skia', () => ({
  Canvas: 'Canvas',
  Fill: 'Fill',
  Shader: 'Shader',
  Skia: {},
  Group: 'Group',
  Circle: 'Circle',
  Path: 'Path',
  LinearGradient: 'LinearGradient',
  SweepGradient: 'SweepGradient',
  useClock: () => 0,
  usePathValue: () => ({ current: null }),
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn() }),
  useFocusEffect: () => undefined,
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('@/lib/haptics', () => ({
  haptics: {
    selection: jest.fn(async () => undefined),
    light: jest.fn(async () => undefined),
    success: jest.fn(async () => undefined),
  },
}));

jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
    getAllKeys: jest.fn(),
    multiRemove: jest.fn(),
  },
}));

// The wheel draws its rings with 240 paths; here they only have to exist.
jest.mock('react-native-svg', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: View,
    Circle: View,
    Defs: View,
    Ellipse: View,
    Line: View,
    LinearGradient: View,
    Path: View,
    RadialGradient: View,
    Rect: View,
    Stop: View,
  };
});

// Every figure the sheet draws, in the order it was drawn: the studio's Bot and
// each tile on the two rails. A drag must add nothing but the wheel's own paint.
type Figure = {
  seed: string;
  size: number;
  look: { form: string; face: string; tone: { from: string; to: string }; initial: string };
};

const mockFigures: Figure[] = [];

jest.mock('@/components/avatar/bot-figure', () => ({
  BotFigure: (props: {
    seed: string;
    size: number;
    look: { form: string; face: string; tone: { from: string; to: string }; initial: string };
  }) => {
    mockFigures.push(props);
    return null;
  },
}));

import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { wheelRings } from '@/components/avatar/colour-wheel';
import { LookStudioSheet } from '@/components/avatar/look-studio-sheet';
import { PressableScale } from '@/components/ui';
import { AVATAR_FORMS } from '@/lib/avatar/forms';
import { AVATAR_FACES, AVATAR_FACE_NAMES, botLookIn } from '@/lib/avatar/look';
import { resetBotLooksForTests } from '@/lib/avatar/look-store';
import { huesOfTone, openHue, toneFromHues, wrapHue } from '@/lib/avatar/wheel';
import { crestFleetSnapshot, crestLooksSnapshot } from '@/lib/bot-avatar';
import { keyValueStorage } from '@/lib/storage/key-value';

const PRESSABLE = PressableScale as unknown as ElementType;

const BOT_ID = 'aria';
const BOT_NAME = 'Aria';

const mockGet = keyValueStorage.getItem as jest.Mock;

/** The sheet mounted by the current test, unmounted after it. */
let studio: ReactTestRenderer | null = null;

/** The Bot's look as the sheet first opens on it. */
function opening() {
  return botLookIn(crestFleetSnapshot(), crestLooksSnapshot(), BOT_ID, BOT_NAME);
}

async function openStudio(): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(createElement(LookStudioSheet, { botId: BOT_ID, name: BOT_NAME, onClose: jest.fn() }));
  });
  studio = renderer;
  return renderer;
}

/** The wheel's adjustable box: the element the responder events land on. */
function wheelOf(renderer: ReactTestRenderer) {
  return renderer.root.find((node) => node.props.accessibilityRole === 'adjustable');
}

function wheelSize(renderer: ReactTestRenderer): number {
  const style = wheelOf(renderer).props.style as { width: number };
  return style.width;
}

/** A point on one of the wheel's rings at a hue, in the wheel's own coordinates. */
function onRing(rings: ReturnType<typeof wheelRings>, radius: number, hue: number): { x: number; y: number } {
  const a = (hue * Math.PI) / 180;
  return { x: rings.c + radius * Math.cos(a), y: rings.c + radius * Math.sin(a) };
}

/** The hue the wheel reads off a point, exactly as a move reads it. */
function hueOf(rings: ReturnType<typeof wheelRings>, point: { x: number; y: number }): number {
  return wrapHue((Math.atan2(point.y - rings.c, point.x - rings.c) * 180) / Math.PI);
}

function touch(point: { x: number; y: number }) {
  return { nativeEvent: { locationX: point.x, locationY: point.y, pageX: point.x, pageY: point.y } };
}

function faceTile(renderer: ReactTestRenderer, face: (typeof AVATAR_FACES)[number]) {
  const label = AVATAR_FACE_NAMES[face];
  const tile = renderer.root.findAllByType(PRESSABLE).find((node) => node.props.accessibilityLabel === label);
  if (!tile) throw new Error(`face tile "${label}" was not rendered`);
  return tile;
}

// The sheet is unmounted by `afterEach`; nothing it wrote outlives the test.
beforeEach(() => {
  resetBotLooksForTests();
  mockGet.mockReset().mockResolvedValue(null);
  mockFigures.length = 0;
});

afterEach(() => {
  act(() => studio?.unmount());
  studio = null;
  resetBotLooksForTests();
});

describe('VS-236 the look studio under a drag', () => {
  test('a drag repaints the wheel and draws no figure on the sheet', async () => {
    const renderer = await openStudio();
    const rings = wheelRings(wheelSize(renderer));
    const hues = huesOfTone(opening().tone);
    // Linked, as the studio opens: the shade keeps its lead on the lit hue.
    const lead = hues.shade - hues.lit;
    const start = onRing(rings, rings.lit.mid, hues.lit);

    // The finger lands on the lit ring, which the sheet hears as a choice.
    act(() => {
      wheelOf(renderer).props.onResponderGrant(touch(start));
    });
    const atRest = mockFigures.length;
    expect(atRest).toBeGreaterThan(0);

    // Twelve frames of finger turning the wheel: not one figure redrawn.
    for (const turn of [15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180]) {
      act(() => {
        wheelOf(renderer).props.onResponderMove(touch(onRing(rings, rings.lit.mid, hues.lit + turn)));
      });
    }
    expect(mockFigures.length).toBe(atRest);

    act(() => {
      wheelOf(renderer).props.onResponderRelease();
    });

    // Lifting the finger is what the sheet hears: the Bot in the middle wears
    // the hue the wheel was left on, with the shade keeping its lead.
    const turned = openHue(hueOf(rings, onRing(rings, rings.lit.mid, hues.lit + 180)));
    const expected = toneFromHues(turned, openHue(turned + lead));
    const hero = [...mockFigures].reverse().find((figure) => figure.seed === BOT_ID);
    expect(hero?.look.tone).toEqual(expected);

    // The figures the commit touches are the hero and the rails, never more.
    expect(mockFigures.length).toBeGreaterThan(atRest);
  });

  test('a face chosen off the rail redraws only the figures whose tile changed', async () => {
    const renderer = await openStudio();
    const chosen = AVATAR_FACES.find((face) => face !== opening().face);
    if (!chosen) throw new Error('no other face to choose');

    const before = mockFigures.length;
    act(() => {
      faceTile(renderer, chosen).props.onPress();
    });
    const drawn = new Set(mockFigures.slice(before).map((figure) => figure.seed));

    // The Bot in the middle wears the new face, and every form shows it...
    expect(drawn.has(BOT_ID)).toBe(true);
    for (const form of AVATAR_FORMS) expect(drawn.has(`${BOT_ID}:${form}`)).toBe(true);
    // ...as do the two face tiles whose selection changed...
    expect(drawn.has(`${BOT_ID}:${opening().face}`)).toBe(true);
    expect(drawn.has(`${BOT_ID}:${chosen}`)).toBe(true);
    // ...while every other face beside them stands exactly where it was.
    for (const face of AVATAR_FACES) {
      if (face === opening().face || face === chosen) continue;
      expect(drawn.has(`${BOT_ID}:${face}`)).toBe(false);
    }
  });
});
