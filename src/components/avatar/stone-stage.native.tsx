import {
  Canvas,
  Fill,
  FilterMode,
  Group,
  ImageShader,
  MipmapMode,
  Path,
  Shader,
  Skia,
  type SkImage,
  type SkRuntimeEffect,
} from '@shopify/react-native-skia';
import { Component, useEffect, useMemo, type ReactNode } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated';

import { useAppForeground } from '@/hooks/use-app-foreground';
import { FORM_GEOMETRY } from '@/lib/avatar/forms';
import { STONE_FPS, clockActive, stoneLift, stoneTick } from '@/lib/avatar/stone-motion';
import { STAGE_BOX, STONE_SHADER_SKSL, stoneSkin, stoneUniformSet } from '@/lib/avatar/stone-shader';
import { useStoneFields } from '@/lib/avatar/use-stone-fields';
import { getStageSignals, subscribeStageSignals } from '@/lib/stage/signals';
import { STILL_TIME_SEC } from '@/lib/stage/choreography';

import { FigureBody } from './figure-body';
import type { StoneStageProps } from './stone-stage-props';

export { STONE_FPS, clockActive, stoneLift } from '@/lib/avatar/stone-motion';

/**
 * The light the stone throws is all soft edges, so it is drawn at a fraction of
 * its size and scaled up: most of its box costs next to nothing.
 */
const LIGHT_SCALE = 0.4;
/** Room round the stone's own canvas, in points, so an outline that touches its box keeps a smooth edge. */
const MARGIN = 2;
const SAMPLING = { filter: FilterMode.Linear, mipmap: MipmapMode.None } as const;
const [LEFT, TOP, RIGHT, BOTTOM] = STAGE_BOX;

class StoneBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Compiled once; a refusal is tried again next time, since nothing is lost by asking. */
let compiled: SkRuntimeEffect | null = null;
function stoneEffect(): SkRuntimeEffect | null {
  compiled ??= Skia.RuntimeEffect.Make(STONE_SHADER_SKSL);
  return compiled;
}

function LiveStone({
  look,
  size,
  active,
  on,
  joy,
  tiltX,
  tiltY,
  fps = STONE_FPS,
  children,
  effect,
  fields,
}: StoneStageProps & { effect: SkRuntimeEffect; fields: SkImage }) {
  const foreground = useAppForeground();
  const reduced = useReducedMotion();
  const running = clockActive({ active, foreground, reduced, fps });
  const { form, tone } = look;
  const skin = useMemo(() => stoneSkin(form, tone), [form, tone]);
  const pixel = 1 / (size * PixelRatio.get());

  // Time and tilt move together, once a tick: the tilt sensor writes more often than the stone should redraw.
  const air = useSharedValue({ time: STILL_TIME_SEC, tiltX: 0, tiltY: 0 });
  const glow = useSharedValue({ time: STILL_TIME_SEC, tiltX: 0, tiltY: 0 });
  const waited = useSharedValue(0);
  const owed = useSharedValue(0);
  const since = useSharedValue(0);
  const clock = useFrameCallback((info) => {
    'worklet';
    const elapsed = info.timeSincePreviousFrame ?? 0;
    since.set(since.get() + elapsed);
    const tick = stoneTick(waited.get(), owed.get(), elapsed, fps);
    waited.set(tick.waited);
    owed.set(tick.owed);
    if (tick.draw === 'light') glow.set(air.get());
    if (tick.draw !== 'stone') return;
    air.set({ time: air.get().time + Math.min(since.get(), 100) / 1000, tiltX: tiltX.get(), tiltY: tiltY.get() });
    since.set(0);
  }, false);
  // Held while a list moves. Read here so that the stone is not redrawn by React for it.
  useEffect(() => {
    let active: boolean | undefined;
    const apply = () => {
      const { moving } = getStageSignals();
      if (active === (running && !moving)) return;
      active = running && !moving;
      clock.setActive(running && !moving);
    };
    apply();
    return subscribeStageSignals(apply);
  }, [clock, running]);

  const lightSize = size * LIGHT_SCALE;
  const light = useDerivedValue(() => {
    const { time, tiltX: x, tiltY: y } = glow.get();
    return stoneUniformSet({
      skin,
      part: 'light',
      origin: [-LEFT * lightSize, -TOP * lightSize],
      size: lightSize,
      timeSec: time,
      tilt: [x, y],
      on: on.get(),
      lift: stoneLift(time, joy.get()),
      joy: joy.get(),
      floor: 1,
      halo: 1,
      pixel: pixel / LIGHT_SCALE,
    });
  });
  const body = useDerivedValue(() => {
    const { time, tiltX: x, tiltY: y } = air.get();
    return stoneUniformSet({
      skin,
      part: 'body',
      origin: [0, 0],
      size: 100,
      timeSec: time,
      tilt: [x, y],
      on: on.get(),
      lift: 0,
      joy: joy.get(),
      floor: 0,
      halo: 0,
      pixel,
    });
  });
  // The drift moves the finished stone and its face together, so the two can never part.
  const drift = useAnimatedStyle(() => ({ transform: [{ translateY: stoneLift(air.get().time, joy.get()) * size }] }));

  const shape = <ImageShader image={fields} tx="clamp" ty="clamp" sampling={SAMPLING} />;
  return (
    <View pointerEvents="none" style={{ width: size, height: size }}>
      <Canvas
        style={{
          position: 'absolute',
          left: LEFT * size,
          top: TOP * size,
          width: (RIGHT - LEFT) * lightSize,
          height: (BOTTOM - TOP) * lightSize,
          transformOrigin: 'top left',
          transform: [{ scale: 1 / LIGHT_SCALE }],
        }}>
        <Fill>
          <Shader source={effect} uniforms={light}>
            {shape}
          </Shader>
        </Fill>
      </Canvas>
      <Animated.View style={[StyleSheet.absoluteFill, drift]}>
        <Canvas style={{ position: 'absolute', left: -MARGIN, top: -MARGIN, width: size + MARGIN * 2, height: size + MARGIN * 2 }}>
          <Group transform={[{ translateX: MARGIN }, { translateY: MARGIN }, { scale: size / 100 }]}>
            <Path path={FORM_GEOMETRY[form].body}>
              <Shader source={effect} uniforms={body}>
                {shape}
              </Shader>
            </Path>
          </Group>
        </Canvas>
        {children}
      </Animated.View>
    </View>
  );
}

/**
 * A Bot's stone, large and alive: light drifts inside it, it breathes a little,
 * and it glows onto the floor. Until its shape has loaded, and wherever the
 * shader cannot run, it is the still SVG figure instead.
 */
export function StoneStage(props: StoneStageProps) {
  const fields = useStoneFields();
  const effect = stoneEffect();
  const fallback = (
    <View testID="stone-fallback" pointerEvents="none" style={{ width: props.size, height: props.size }}>
      <FigureBody look={props.look} size={props.size} />
      {props.children}
    </View>
  );
  if (!effect || !fields) return fallback;
  return (
    <StoneBoundary fallback={fallback}>
      <LiveStone {...props} effect={effect} fields={fields} />
    </StoneBoundary>
  );
}
