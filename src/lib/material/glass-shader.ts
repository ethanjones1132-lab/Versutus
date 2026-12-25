/**
 * A tumbler of the gems' liquid: dark tinted glass, a heavy base, one soft
 * highlight, and a dense lit body for what is left.
 *
 * Coordinates are widths of the glass, from its middle, y down. `light` is the
 * glow it throws, soft enough to draw small; `body` is the glass itself.
 */
import { GLASS_SKSL, LIQUID_SKSL, NOISE_SKSL } from './liquid';
import type { Ink } from './ink';

/** How far the light reaches from the middle: sideways, and past the top and the foot. */
export const GLASS_LIGHT = { side: 1.75, above: 1.2, below: 0.32 } as const;

export const GLASS_SKSL_SOURCE = `
uniform float2 uCenter;
uniform float uWidth;
uniform float uHalf;
uniform float3 uLit;
uniform float3 uDeep;
uniform float uLevel;
uniform float uMark;
uniform float uSeed;
uniform float uTime;
uniform float uGlow;
uniform float uPixel;
uniform float uBody;

${NOISE_SKSL}
${LIQUID_SKSL}
${GLASS_SKSL}

float hw(float y) { return mix(0.5, 0.435, clamp((y + uHalf) / (2.0 * uHalf), 0.0, 1.0)); }
float bow(float x, float w, float k) { return k * sqrt(max(1.0 - x * x / (w * w), 0.0)); }
float shell(float2 q) {
  float w = hw(q.y);
  return rr(float2(q.x * 0.5 / w, q.y - bow(q.x, w, 0.052) + 0.052), float2(0.5, uHalf), 0.02, 0.13);
}
float hollow(float2 q) {
  float w = hw(q.y) - 0.052;
  return rr(float2(q.x * 0.45 / w, q.y - bow(q.x, w, 0.05) + 0.125), float2(0.45, uHalf - 0.025), 0.0, 0.12);
}

float3 thrown(float2 q, float on) {
  float2 h = (q - float2(0.0, uHalf * (1.0 - uLevel) * 0.55)) / float2(1.05, 1.3);
  float3 add = mix(uDeep, uLit, 0.4) * exp(-dot(h, h) * 2.9) * 0.15 * on;
  float2 f = float2(q.x / 0.74, (q.y - uHalf - 0.03) / 0.075);
  float pool = exp(-dot(f, f));
  add += (mix(uDeep, uLit, 0.3) * 0.55 + uLit * 0.30 * pool) * pool * on;
  return add * uGlow;
}

half4 main(float2 at) {
  float2 q = (at - uCenter) / uWidth;
  float hh = uHalf;
  float px = uPixel;
  float on = 0.30 + 0.70 * sqrt(uLevel);
  float3 add = thrown(q, on);
  if (uBody < 0.5) {
    float edge = smoothstep(${GLASS_LIGHT.side}, 1.2, abs(q.x)) * smoothstep(-hh - ${GLASS_LIGHT.above}, -hh - 0.5, q.y);
    edge *= smoothstep(hh + ${GLASS_LIGHT.below}, hh + 0.08, q.y);
    return lightOf(add * edge, at);
  }

  float d = -shell(q);
  float rimY = -hh;
  float rb = bow(q.x, 0.5, 0.058);
  float back = rimY - rb;
  float front = rimY + rb;
  float oe = length(float2(q.x / 0.5, (q.y - rimY) / 0.061));
  bool mouth = oe < 1.02 && q.y < front;
  if ((d < -px || q.y < rimY) && !mouth) return half4(0.0);
  float a = mouth ? (q.y < rimY ? 1.0 - smoothstep(0.985, 1.02, oe) : 1.0) : smoothstep(-px, px, d);
  float2 n = normalize(float2(
    shell(q + float2(0.002, 0.0)) - shell(q - float2(0.002, 0.0)),
    shell(q + float2(0.0, 0.002)) - shell(q - float2(0.0, 0.002))) + 1e-6);
  float side = dot(n, LAMP);
  float dc = -hollow(q);
  float within = smoothstep(-px, px, dc);

  // Empty glass: nearly the page, with a breath of its colour by the walls.
  float v = clamp((q.y + hh) / (2.0 * hh), 0.0, 1.0);
  float3 col = uDeep * (0.022 + 0.045 * v) + mix(uDeep, uLit, 0.25) * exp(-max(dc, 0.0) * 13.0) * 0.10;
  float w = hw(q.y) - 0.052;
  float y0 = hh - 0.20;
  float y1 = -hh + 0.17;
  if (uLevel > 0.003) {
    float ly = mix(y0, y1, uLevel);
    float el = bow(q.x, w, 0.052);
    float lf = ly + el;
    float lb = ly - el;
    float dep = clamp((q.y - ly) / max(y0 + 0.05 - ly, 0.12), 0.0, 1.0);
    float tall = max((y0 + 0.07 - ly) * 0.5, 0.12);
    float2 lean = float2(q.x / w * 0.52, clamp((q.y - ly - tall) / tall, -1.0, 1.0) * 0.36);
    float3 lq = fluid(q * 0.92 + float2(uSeed * 23.0, uSeed * 11.0), lean, clamp(dep - 0.62, -0.5, 0.5) * 0.42,
      smoothstep(0.0, 0.10, dc), uLit, uDeep, uTime);
    col += mix(uDeep, uLit, 0.5) * exp(-max(lb - q.y, 0.0) * 6.0) * 0.075;
    col = mix(col, lq, smoothstep(lf - px, lf + px, q.y));
    // The surface seen from above, and the bright line where it meets the front.
    float top = smoothstep(lb - px, lb + px, q.y) * (1.0 - smoothstep(lf - px, lf + px, q.y));
    col = mix(col, mix(uLit, float3(1.0), 0.10) * (0.60 - 0.22 * q.x), top);
    col = mix(col, mix(uLit, float3(1.0), 0.55), ln(q.y - lf, 0.004, px) * 0.75);
  }
  if (uMark > 0.001) {
    // Where even use would have left it: one ring round the glass.
    float my = mix(y0, y1, uMark) + bow(q.x, w, 0.052);
    col = mix(col, float3(0.92), ln(q.y - my, 0.0055, px) * 0.62);
  }

  // Walls and the heavy base, finished like a gem's bevel.
  float3 wall = mix(uDeep * 0.10, mix(uDeep, uLit, 0.55) * 0.62, smoothstep(-0.35, 0.9, side));
  wall += uLit * 0.10 * smoothstep(0.3, -1.0, side);
  float3 foot = mix(uDeep * 0.12, mix(uDeep, uLit, 0.55) * (0.20 + 0.62 * on), smoothstep(0.02, 0.16, -dc) * 0.75);
  foot += mix(uDeep, uLit, 0.7) * exp(-max(d, 0.0) * 30.0) * 0.42 * on;
  col = mix(mix(wall, foot, smoothstep(hh - 0.24, hh - 0.05, q.y)), col, within);
  col = mix(col, mix(uLit, float3(1.0), 0.35), ln(dc, 0.0035, px) * mix(0.16, 0.46, max(side, 0.0)));
  col += mix(uLit, float3(1.0), 0.45) * (1.0 - smoothstep(0.004, 0.004 + px * 1.5, d)) * (0.10 + 0.42 * max(side, 0.0));

  // With nothing in it to light it, only the glass is left.
  if (uLevel <= 0.003) col *= 0.42;

  if (mouth) {
    float u = (q.y - back) / max(front - back, 0.001);
    col = uDeep * 0.05 + mix(uDeep, uLit, 0.3) * 0.05 * (1.0 - u);
  } else {
    // One highlight, soft at both ends, falling the length of the glass.
    float hx = q.x + hw(q.y) * 0.62;
    float strip = smoothstep(-0.062 - px, -0.062 + px * 2.0, hx) * (1.0 - smoothstep(0.0, 0.062, hx));
    strip *= smoothstep(-hh + 0.10, -hh + 0.42, q.y) * (1.0 - smoothstep(hh - 0.62, hh - 0.26, q.y));
    float hx2 = q.x - hw(q.y) * 0.80;
    float thin = (1.0 - smoothstep(0.007, 0.007 + px * 2.0, abs(hx2)));
    thin *= smoothstep(-hh + 0.16, -hh + 0.5, q.y) * (1.0 - smoothstep(hh - 0.9, hh - 0.5, q.y));
    col += mix(uLit, float3(1.0), 0.6) * (strip * 0.15 + thin * 0.10);
  }
  float2 eq = float2(q.x / 0.493, (q.y - rimY) / 0.054);
  float ell = length(eq);
  float er = abs(ell - 1.0) * ell / max(length(eq / float2(0.493, 0.054)), 0.001);
  float lip = 1.0 - smoothstep(0.007, 0.007 + px * 1.6, er);
  col = mix(col, mix(uLit, float3(1.0), 0.45), lip * (0.40 + 0.35 * smoothstep(0.3, -0.5, q.x)));
  return bodyOf(col + add * 0.35, a);
}
`;

export type GlassFrame = {
  part: 'light' | 'body';
  ink: Ink;
  /** The middle of the glass and its size, in canvas points. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** How full, 0 to 1. */
  level: number;
  /** Where even use would be, 0 to 1; 0 draws no ring. */
  mark: number;
  seed: number;
  timeSec: number;
  glow: number;
  /** Device pixels in a canvas point. */
  scale: number;
};

export function glassUniforms(frame: GlassFrame) {
  'worklet';
  return {
    uCenter: [frame.x, frame.y],
    uWidth: frame.width,
    uHalf: (frame.height * 0.5) / frame.width,
    uLit: frame.ink.lit,
    uDeep: frame.ink.deep,
    uLevel: Math.max(0, Math.min(1, frame.level)),
    uMark: Math.max(0, Math.min(1, frame.mark)),
    uSeed: frame.seed,
    uTime: frame.timeSec,
    uGlow: frame.glow,
    uPixel: 1 / (frame.width * frame.scale),
    uBody: frame.part === 'body' ? 1 : 0,
  };
}
