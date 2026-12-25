import { Canvas, Circle, LinearGradient, Rect, Shader, Skia, vec, type SkRuntimeEffect } from '@shopify/react-native-skia';
import { useEffect, useMemo } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import {
  Easing,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { useAppForeground } from '@/hooks/use-app-foreground';
import { STONE_FPS, clockActive } from '@/lib/avatar/stone-motion';
import { DAY_SKSL_SOURCE, dayUniforms } from '@/lib/material/day-shader';
import { GLASS_SKSL_SOURCE, glassUniforms } from '@/lib/material/glass-shader';
import { inkOf } from '@/lib/material/ink';
import { TUBE_SKSL_SOURCE, tubeUniforms } from '@/lib/material/tube-shader';
import { STILL_TIME_SEC } from '@/lib/stage/choreography';
import { getStageSignals, subscribeStageSignals } from '@/lib/stage/signals';

import { TUBE_BLEED, TUBE_THICK, type DayRingProps, type LiquidShelfProps, type LiquidTubeProps, type ShelfGlass } from './liquid-props';

/** Light is all soft edges, so it is drawn small and scaled up. */
const LIGHT_SCALE = 0.4;
const RISE = { duration: 1200, easing: Easing.out(Easing.cubic) };
const SETTLE = { duration: 700, easing: Easing.inOut(Easing.cubic) };

const compiled = new Map<string, SkRuntimeEffect | null>();
function effectOf(source: string): SkRuntimeEffect | null {
  const kept = compiled.get(source);
  if (kept) return kept;
  const made = Skia.RuntimeEffect.Make(source);
  compiled.set(source, made);
  return made;
}

/** Every shader compiles here, once, or the plain versions are used. */
export function liquidReady(): boolean {
  return [GLASS_SKSL_SOURCE, TUBE_SKSL_SOURCE, DAY_SKSL_SOURCE].every((source) => effectOf(source) != null);
}

/** The liquid's own time: the gems' pace, held while the page moves, hides, or wants no motion. */
function useLiquidTime(active: boolean): SharedValue<number> {
  const foreground = useAppForeground();
  const reduced = useReducedMotion();
  const running = clockActive({ active, foreground, reduced, fps: STONE_FPS });
  const time = useSharedValue(STILL_TIME_SEC);
  const waited = useSharedValue(0);
  const clock = useFrameCallback((info) => {
    'worklet';
    const now = waited.get() + (info.timeSincePreviousFrame ?? 0);
    if (now < 1000 / STONE_FPS) {
      waited.set(now);
      return;
    }
    waited.set(0);
    time.set(time.get() + Math.min(now, 100) / 1000);
  }, false);
  useEffect(() => {
    let was: boolean | undefined;
    const apply = () => {
      const next = running && !getStageSignals().moving;
      if (next === was) return;
      was = next;
      clock.setActive(next);
    };
    apply();
    return subscribeStageSignals(apply);
  }, [clock, running]);
  return time;
}

/** A value that fills from nothing as it arrives, then glides to each new one. */
function useFill(target: number, rise: boolean): SharedValue<number> {
  const reduced = useReducedMotion();
  const still = reduced || !rise;
  const value = useSharedValue(still ? target : 0);
  const risen = useSharedValue(still);
  useEffect(() => {
    if (still) {
      value.set(target);
      return;
    }
    value.set(withTiming(target, risen.get() ? SETTLE : RISE));
    risen.set(true);
  }, [target, still, value, risen]);
  return value;
}

function GlassPart({
  glass,
  seed,
  part,
  time,
  level,
  glow,
  scale,
}: {
  glass: ShelfGlass;
  seed: number;
  part: 'light' | 'body';
  time: SharedValue<number>;
  level: SharedValue<number>;
  glow: number;
  scale: number;
}) {
  const { ink: hex, mark, x, y, width, height } = glass;
  const { from, to } = hex;
  const ink = useMemo(() => inkOf({ from, to }), [from, to]);
  const k = part === 'light' ? LIGHT_SCALE : 1;
  const uniforms = useDerivedValue(() =>
    glassUniforms({
      part,
      ink,
      x: x * k,
      y: y * k,
      width: width * k,
      height: height * k,
      level: level.get(),
      mark: mark ?? 0,
      seed,
      // The glow moves with the level, not the time, so it is not redrawn for the drift.
      timeSec: part === 'light' ? 0 : time.get(),
      glow,
      scale: scale / k,
    }),
  );
  const effect = effectOf(GLASS_SKSL_SOURCE);
  if (!effect) return null;
  const reach = part === 'light' ? { side: width * 1.75, above: width * 1.2, below: width * 0.32 } : { side: width * 0.5 + 2, above: 0.06 * width + 2, below: 2 };
  return (
    <Rect
      x={(x - reach.side) * k}
      y={(y - height / 2 - reach.above) * k}
      width={reach.side * 2 * k}
      height={(height + reach.above + reach.below) * k}>
      <Shader source={effect} uniforms={uniforms} />
    </Rect>
  );
}

function GlassFill({ glass, rise, children }: { glass: ShelfGlass; rise: boolean; children: (level: SharedValue<number>) => React.ReactNode }) {
  const level = useFill(glass.level, rise);
  return <>{children(level)}</>;
}

/** Glasses standing on one floor: their light first, then the glasses over it. */
export function LiveShelf({ glasses, width, height, active = false, rise = false, glow = 1, fadeTop = 0 }: LiquidShelfProps) {
  const time = useLiquidTime(active);
  const scale = PixelRatio.get();
  const parts = (part: 'light' | 'body') =>
    glasses.map((glass) => (
      <GlassFill key={glass.key} glass={glass} rise={rise}>
        {(level) => (
          <GlassPart glass={glass} seed={width > 0 ? glass.x / width : 0} part={part} time={time} level={level} glow={glow} scale={scale} />
        )}
      </GlassFill>
    ));
  return (
    <View pointerEvents="none" style={{ width, height }}>
      {glow > 0 ? (
        <Canvas style={lightStyle(width, height)}>
          {parts('light')}
          {fadeTop > 0 ? (
            <Rect x={0} y={0} width={width * LIGHT_SCALE} height={height * LIGHT_SCALE} blendMode="dstIn">
              <LinearGradient start={vec(0, 0)} end={vec(0, fadeTop * LIGHT_SCALE)} colors={['transparent', 'black']} />
            </Rect>
          ) : null}
        </Canvas>
      ) : null}
      <Canvas style={StyleSheet.absoluteFill}>{parts('body')}</Canvas>
    </View>
  );
}

function lightStyle(width: number, height: number) {
  return {
    position: 'absolute',
    left: 0,
    top: 0,
    width: width * LIGHT_SCALE,
    height: height * LIGHT_SCALE,
    transformOrigin: 'top left',
    transform: [{ scale: 1 / LIGHT_SCALE }],
  } as const;
}

export function LiveTube({ ink: hex, level, mark, width, seed = 0, active = false }: LiquidTubeProps) {
  const time = useLiquidTime(active);
  const fill = useFill(level, active);
  const { from, to } = hex;
  const ink = useMemo(() => inkOf({ from, to }), [from, to]);
  const scale = PixelRatio.get();
  const box = { width: width + TUBE_BLEED * 2, height: TUBE_THICK + TUBE_BLEED * 2 };
  const uniforms = useDerivedValue(() =>
    tubeUniforms({
      ink,
      width: box.width,
      height: box.height,
      thick: TUBE_THICK,
      inset: TUBE_BLEED,
      level: fill.get(),
      mark: mark ?? 0,
      seed,
      timeSec: time.get(),
      scale,
    }),
  );
  const effect = effectOf(TUBE_SKSL_SOURCE);
  if (!effect) return null;
  return (
    <Canvas pointerEvents="none" style={{ ...box, margin: -TUBE_BLEED }}>
      <Rect x={0} y={0} width={box.width} height={box.height}>
        <Shader source={effect} uniforms={uniforms} />
      </Rect>
    </Canvas>
  );
}

export function LiveRing({ width, height, x, y, radius, thick, now, active = false, rise = false }: DayRingProps) {
  const time = useLiquidTime(active);
  const fill = useFill(now, rise);
  const scale = PixelRatio.get();
  const reach = Math.min(Math.max(x, width - x), Math.max(y, height - y));
  const light = useDerivedValue(() =>
    dayUniforms({
      part: 'light',
      x: x * LIGHT_SCALE,
      y: y * LIGHT_SCALE,
      radius: radius * LIGHT_SCALE,
      thick: thick * LIGHT_SCALE,
      now: fill.get(),
      timeSec: 0,
      reach: reach * LIGHT_SCALE,
      scale: scale / LIGHT_SCALE,
    }),
  );
  const body = useDerivedValue(() =>
    dayUniforms({ part: 'body', x, y, radius, thick, now: fill.get(), timeSec: time.get(), reach, scale }),
  );
  const effect = effectOf(DAY_SKSL_SOURCE);
  if (!effect) return null;
  return (
    <View pointerEvents="none" style={{ width, height }}>
      <Canvas style={lightStyle(width, height)}>
        <Rect x={0} y={0} width={width * LIGHT_SCALE} height={height * LIGHT_SCALE}>
          <Shader source={effect} uniforms={light} />
        </Rect>
      </Canvas>
      <Canvas style={StyleSheet.absoluteFill}>
        <Circle cx={x} cy={y} r={radius} style="stroke" strokeWidth={thick + 2}>
          <Shader source={effect} uniforms={body} />
        </Circle>
      </Canvas>
    </View>
  );
}
