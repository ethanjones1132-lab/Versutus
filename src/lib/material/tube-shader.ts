/** A lying vial of the gems' liquid: how much of one limit is left. */
import type { Ink } from './ink';
import { GLASS_SKSL, LIQUID_SKSL, NOISE_SKSL } from './liquid';

export const TUBE_SKSL_SOURCE = `
uniform float2 uSize;
uniform float uThick;
uniform float uInset;
uniform float3 uLit;
uniform float3 uDeep;
uniform float uLevel;
uniform float uMark;
uniform float uSeed;
uniform float uTime;
uniform float uPixel;

${NOISE_SKSL}
${LIQUID_SKSL}
${GLASS_SKSL}

half4 main(float2 at) {
  float px = uPixel;
  float2 q = (at - uSize * 0.5) / uThick;
  float hl = (uSize.x * 0.5 - uInset) / uThick;
  float2 b = float2(hl, 0.5);
  float d = -rr(q, b, 0.5, 0.5);
  float x0 = -hl + 0.09;
  float x1 = hl - 0.09;
  float lx = mix(x0 + 0.42, x1, uLevel);
  float2 m = q - float2(clamp(q.x, -hl + 0.5, max(lx - 0.41, -hl + 0.5)), 0.0);
  float fd = 0.41 - length(m);
  float has = step(0.004, uLevel);
  if (d < -px) {
    float2 e = min(at, uSize - at) / uSize.y;
    float3 g = mix(uDeep, uLit, 0.35) * exp(-max(-fd, 0.0) * 5.5) * 0.20 * has;
    return lightOf(g * smoothstep(0.0, 0.25, e.x) * smoothstep(0.0, 0.16, e.y), at);
  }
  float2 n = normalize(q - float2(clamp(q.x, -hl + 0.5, hl - 0.5), 0.0) + 1e-6);
  float3 col = uDeep * (0.03 + 0.06 * (q.y + 0.5)) + mix(uDeep, uLit, 0.3) * exp(-max(d, 0.0) * 9.0) * 0.09;
  if (has > 0.5 && fd > -px) {
    float along = (q.x + hl) / max(lx + hl, 0.2);
    float2 lean = float2((along - 0.5) * 0.34 + clamp(m.x / 0.41, -1.0, 1.0) * 0.36, m.y / 0.41 * 0.40);
    float3 lq = fluid(q * 0.42 + uSeed, lean, q.y * 0.6, smoothstep(0.0, 0.10, fd), uLit, uDeep, uTime);
    lq += mix(uLit, float3(1.0), 0.4) * ln(fd - 0.02, 0.012, px) * 0.35 * max(dot(normalize(m + 1e-5), LAMP), 0.0);
    col = mix(col, lq, smoothstep(-px, px, fd));
  }
  if (uMark > 0.001) {
    float mx = mix(x0 + 0.42, x1, uMark);
    col = mix(col, float3(0.92), ln(q.x - mx, 0.045, px) * smoothstep(0.38, 0.30, abs(q.y)) * 0.62);
  }
  col = mix(col, mix(uLit, float3(1.0), 0.35), ln(d - 0.075, 0.010, px) * 0.16);
  col += mix(uLit, float3(1.0), 0.45) * (1.0 - smoothstep(0.02, 0.02 + px * 1.5, d)) * (0.10 + 0.34 * max(dot(n, LAMP), 0.0));
  float strip = 1.0 - smoothstep(0.045, 0.045 + px * 2.0, abs(q.y + 0.27) * 1.25);
  strip *= smoothstep(-hl + 0.40, -hl + 0.62, q.x) * (1.0 - smoothstep(hl - 1.3, hl - 0.5, q.x));
  return bodyOf(col + mix(uLit, float3(1.0), 0.65) * strip * 0.13, smoothstep(-px, px, d));
}
`;

export type TubeFrame = {
  ink: Ink;
  /** The canvas, and the vial's thickness and side margin within it, in points. */
  width: number;
  height: number;
  thick: number;
  inset: number;
  level: number;
  mark: number;
  seed: number;
  timeSec: number;
  scale: number;
};

export function tubeUniforms(frame: TubeFrame) {
  'worklet';
  return {
    uSize: [frame.width, frame.height],
    uThick: frame.thick,
    uInset: frame.inset,
    uLit: frame.ink.lit,
    uDeep: frame.ink.deep,
    uLevel: Math.max(0, Math.min(1, frame.level)),
    uMark: Math.max(0, Math.min(1, frame.mark)),
    uSeed: frame.seed,
    uTime: frame.timeSec,
    uPixel: 1 / (frame.thick * frame.scale),
  };
}
