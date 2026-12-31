import { Canvas, Circle, LinearGradient, Rect, Shader, Skia, vec, type SkRuntimeEffect, type Uniforms } from '@shopify/react-native-skia';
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
import { GLASS_SKSL, LIQUID_SKSL, NOISE_SKSL } from '@/lib/material/liquid';
import { GLASS_SKSL_SOURCE, glassUniforms } from '@/lib/material/glass-shader';
import { inkOf } from '@/lib/material/ink';
import { TUBE_SKSL_SOURCE, tubeUniforms } from '@/lib/material/tube-shader';
import { STILL_TIME_SEC } from '@/lib/stage/choreography';
import { getStageSignals, subscribeStageSignals } from '@/lib/stage/signals';

import {
  LINE_BLEED,
  LINE_THICK,
  TUBE_BLEED,
  TUBE_THICK,
  type DayRingProps,
  type LiquidLineProps,
  type LiquidShelfProps,
  type LiquidTubeProps,
  type ShelfGlass,
} from './liquid-props';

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
  return [GLASS_SKSL_SOURCE, TUBE_SKSL_SOURCE, DAY_SKSL_SOURCE, LINE_SKSL_SOURCE].every((source) => effectOf(source) != null);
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

/** The day as a vertical rail, coloured by each row's hour at its bead. */
// Each of the 24 hour colours can have a start and an end stop.
const MAX_LINE_STOPS = 48;

const LINE_UNIFORMS = Array.from(
  { length: MAX_LINE_STOPS },
  (_, i) => `uniform float3 uLit${i};\nuniform float3 uDeep${i};\nuniform float uPos${i};`,
).join('\n');

const LINE_HUE = (which: 'Lit' | 'Deep') => `
float3 ${which.toLowerCase()}At(float t) {
  float3 c = u${which}0;
${Array.from({ length: MAX_LINE_STOPS - 1 }, (_, k) => {
  const i = k + 1;
  return `  c = mix(c, u${which}${i}, smoothstep(uPos${i - 1}, max(uPos${i}, uPos${i - 1} + 0.001), t));`;
}).join('\n')}
  return c;
}`;

export const LINE_SKSL_SOURCE = `
uniform float2 uSize;
uniform float uThick;
uniform float uTime;
uniform float uPixel;

${LINE_UNIFORMS}
${NOISE_SKSL}
${LIQUID_SKSL}
${GLASS_SKSL}
${LINE_HUE('Lit')}
${LINE_HUE('Deep')}

half4 main(float2 pixel) {
  float2 at = pixel - float2(${LINE_BLEED}.0);
  float px = uPixel;
  float2 q = (at - uSize * 0.5) / uThick;
  float2 b = float2(0.5, max(uSize.y / (uThick * 2.0), 0.5));
  float d = -rr(q, b, 0.5, 0.5);
  float t = clamp(at.y / max(uSize.y, 1.0), 0.0, 1.0);
  float3 lit = litAt(t);
  float3 deep = deepAt(t);
  if (d < -px) {
    float3 g = mix(deep, lit, 0.35) * exp(-max(-d, 0.0) * 2.0) * 0.09;
    float2 e = uSize * 0.5 + float2(${LINE_BLEED}.0) - abs(at - uSize * 0.5);
    float fade = smoothstep(0.0, ${LINE_BLEED}.0, e.x) * smoothstep(0.0, ${LINE_BLEED}.0, e.y);
    return lightOf(g * smoothstep(0.0, 0.45, max(-d - 0.05, 0.0)) * fade, at);
  }
  float2 n = normalize(float2(q.x * 2.0, clamp(q.y / -b.y, -1.0, 1.0)) + 1e-6);
  float3 col = deep * (0.045 + 0.05 * (q.x + 0.5)) + mix(deep, lit, 0.3) * exp(-max(d, 0.0) * 9.0) * 0.10;
  float inner = smoothstep(0.0, 0.14, d);
  float2 lean = float2(clamp(q.x * 2.0, -1.0, 1.0) * 0.3, (t - 0.5) * 0.34);
  float3 lq = fluid(float2(q.x, at.y / uThick * 0.35 + 2.0), lean, 0.0, inner, lit, deep, uTime);
  col = mix(col, lq, smoothstep(-px, px, d));
  col = mix(col, mix(lit, float3(1.0), 0.35), ln(d - 0.075, 0.010, px) * 0.16);
  col += mix(lit, float3(1.0), 0.45) * (1.0 - smoothstep(0.02, 0.02 + px * 1.5, d)) * (0.10 + 0.34 * max(dot(n, LAMP), 0.0));
  float strip = 1.0 - smoothstep(0.045, 0.045 + px * 2.0, abs(q.x + 0.27) * 2.0);
  return bodyOf(col + mix(lit, float3(1.0), 0.65) * strip * 0.13, smoothstep(-px, px, d));
}
`;

export type LineFrame = {
  width: number;
  height: number;
  stops: readonly { at: number; ink: ReturnType<typeof inkOf> }[];
  timeSec: number;
  scale: number;
};

export function lineUniforms(frame: LineFrame) {
  'worklet';
  const out: Uniforms = {
    uSize: [frame.width, frame.height],
    uThick: LINE_THICK,
    uTime: frame.timeSec,
    uPixel: 1 / (LINE_THICK * frame.scale),
  };
  const last = frame.stops.length > 0 ? frame.stops[frame.stops.length - 1] : undefined;
  for (let i = 0; i < MAX_LINE_STOPS; i += 1) {
    const stop = frame.stops[i] ?? last;
    out[`uLit${i}`] = stop ? stop.ink.lit : [0, 0, 0];
    out[`uDeep${i}`] = stop ? stop.ink.deep : [0, 0, 0];
    out[`uPos${i}`] = Math.max(0, Math.min(1, stop ? stop.at : 0));
  }
  return out;
}

/** The unrolled ring, in the hour's own colours, with the same glass and drifting liquid. */
export function LiveLine({ height, stops, active = false }: LiquidLineProps) {
  const time = useLiquidTime(active);
  const scale = PixelRatio.get();
  const inks = useMemo(
    // Keep both ends of a solid stretch, dropping redundant stops in its middle.
    () => stops.filter(({ ink }, index) => {
      const before = stops[index - 1]?.ink;
      const after = stops[index + 1]?.ink;
      return before?.from !== ink.from || before.to !== ink.to
        || after?.from !== ink.from || after.to !== ink.to;
    }).map((stop) => ({ at: stop.at, ink: inkOf(stop.ink) })),
    [stops],
  );
  const uniforms = useDerivedValue(() =>
    lineUniforms({ width: LINE_THICK, height, stops: inks, timeSec: time.get(), scale }),
  );
  const effect = effectOf(LINE_SKSL_SOURCE);
  if (!effect || height <= 0) return null;
  const widthWithGlow = LINE_THICK + 2 * LINE_BLEED;
  const heightWithGlow = height + 2 * LINE_BLEED;
  return (
    <Canvas pointerEvents="none" style={{ position: 'absolute', left: -LINE_BLEED, top: -LINE_BLEED, width: widthWithGlow, height: heightWithGlow }}>
      <Rect x={0} y={0} width={widthWithGlow} height={heightWithGlow}>
        <Shader source={effect} uniforms={uniforms} />
      </Rect>
    </Canvas>
  );
}
