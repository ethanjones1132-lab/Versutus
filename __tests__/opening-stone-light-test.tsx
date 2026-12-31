/**
 * The light a stone throws reaches past its own box. React Native clips a view
 * that has any `filter`, an empty one too, so the figure on the opening must not
 * be boxed in by one.
 */
import { createElement } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { OpeningStone, type OpeningStoneProps } from '@/components/opening/opening-stone';
import { STAGE_BOX } from '@/lib/avatar/stone-shader';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Animated.View' },
  Easing: { linear: (t: number) => t, bezier: () => (t: number) => t },
  useAnimatedStyle: (style: () => object) => style(),
  useDerivedValue: (value: () => unknown) => ({ get: value }),
  useSharedValue: (value: unknown) => ({ get: () => value, set: () => undefined }),
  useReducedMotion: () => false,
  withTiming: (value: unknown) => value,
}));
jest.mock('@/components/avatar/stone-stage', () => ({ StoneStage: () => null }));
jest.mock('@/components/avatar/face-layer', () => ({ FaceLayer: () => null }));
jest.mock('@/components/avatar/use-face-tracks', () => ({ useFaceTracks: () => ({ joy: {} }) }));
jest.mock('@/hooks/use-bot-look', () => ({ useBotLook: () => ({ form: 'orb', face: 'calm', tone: {}, initial: 'W' }) }));

const SIZE = 200;
const value = (held: unknown) => ({ get: () => held, set: () => undefined }) as never;
const props: OpeningStoneProps = {
  botId: 'writer', size: SIZE, scale: value(1), centreY: value(300), dawn: value(null), arriving: false,
  leaving: false, wake: false, active: true, mood: 'idle', reaction: 0, tiltX: value(0), tiltY: value(0),
};

function figure(over: Partial<OpeningStoneProps> = {}) {
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(createElement(OpeningStone, { ...props, ...over })); });
  return StyleSheet.flatten(renderer.root.findByProps({ testID: 'opening-bot' }).props.style) as Record<string, unknown>;
}

test('a lit stone has no filter at all', () => {
  expect(figure()).not.toHaveProperty('filter');
});

test('the view that dims a stone holds all the light it throws, about the same centre', () => {
  const [left, top, right, bottom] = STAGE_BOX;
  const style = figure({ dark: true });
  expect(style.filter).toBeDefined();
  expect(style.width).toBe((right - left) * SIZE);
  expect(style.height).toBe((bottom - top) * SIZE);
  // The stone's own box keeps its place: its top at the stage's, centred across.
  expect(style.top).toBe(top * SIZE);
  expect(style.marginLeft).toBe((left - 0.5) * SIZE);
  expect(style.transformOrigin).toEqual([(0.5 - left) * SIZE, (0.5 - top) * SIZE, 0]);
});
