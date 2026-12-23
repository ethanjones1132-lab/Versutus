/** The field stops only its frame clock while a list moves. */
import { createElement, Profiler } from 'react';
import { act, create } from 'react-test-renderer';

import { AmbientCanvas } from '@/components/layout/AmbientCanvas.native';
import { resetStageSignals, signalMoving } from '@/lib/stage/signals';

const mockSetActive = jest.fn();

jest.mock('@shopify/react-native-skia', () => ({
  Canvas: 'Canvas',
  Fill: 'Fill',
  Shader: 'Shader',
  Skia: { RuntimeEffect: { Make: () => ({}) } },
}));
jest.mock('react-native-reanimated', () => {
  const box = (value: unknown) => ({ get: () => value, set: jest.fn() });
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    Easing: { linear: 0, cubic: 0, out: () => 0, bezier: () => 0, elastic: () => 0 },
    runOnJS: (fn: unknown) => fn,
    useAnimatedStyle: () => ({}),
    useDerivedValue: () => box({}),
    useFrameCallback: () => ({ setActive: mockSetActive }),
    useReducedMotion: () => false,
    useSharedValue: box,
    withTiming: (value: unknown) => value,
  };
});
jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => true }));
jest.mock('@/lib/motion/breath', () => ({ useBreath: () => ({ get: () => 0 }) }));
jest.mock('@/lib/stage/use-stage-lights', () => ({ useStageLights: () => ({ key: { core: [0, 0, 0] } }) }));
jest.mock('@/lib/stage/layers', () => ({
  ...jest.requireActual('@/lib/stage/layers'),
  lightCss: () => '#000',
  stageBaseCss: () => '#000',
}));
jest.mock('@/components/layout/StageGlint.native', () => ({ StageGlint: () => null }));
jest.mock('@/components/layout/tilt-source', () => ({ TiltSource: 'TiltSource' }));
jest.mock('@/components/layout/ambient-fallback', () => ({ AmbientFallback: () => null }));

test('moving stops the clock without redrawing React, and the tilt stays mounted', () => {
  resetStageSignals();
  const commits = jest.fn();
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(createElement(Profiler, { id: 'lamp', onRender: commits }, createElement(AmbientCanvas)));
  });
  expect(mockSetActive).toHaveBeenLastCalledWith(true);
  commits.mockClear();
  act(() => signalMoving(true));
  expect(mockSetActive).toHaveBeenLastCalledWith(false);
  expect(renderer.root.findAllByType('TiltSource' as never)).toHaveLength(1);
  act(() => signalMoving(false));
  expect(mockSetActive).toHaveBeenLastCalledWith(true);
  expect(commits).not.toHaveBeenCalled();
  act(() => renderer.unmount());
});
