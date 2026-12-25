/**
 * The day as a ring of glass. It fills clockwise from midnight at the top with
 * the gems' liquid, each hour in its own colour, brightest at now.
 *
 * Coordinates are thicknesses of the ring, from its middle, y down.
 */
import { hexToLinear } from '@/lib/stage/lamp';

import { DAY_HOURS } from './day-hours';
import { GLASS_SKSL, LIQUID_SKSL, NOISE_SKSL } from './liquid';

const rgb = (hex: string) => `float3(${hexToLinear(hex).map((part) => part.toFixed(5)).join(', ')})`;

// One step per stop: every stop already passed is mixed all the way in.
const hue = (name: string, which: 0 | 1) => `
float3 ${name}(float turn) {
  float k = clamp(turn, 0.0, 1.0) * 8.0;
  float3 c = ${rgb(DAY_HOURS[0][which])};
${DAY_HOURS.slice(1).map((stop, at) => `  c = mix(c, ${rgb(stop[which])}, smoothstep(${at}.0, ${at + 1}.0, k));`).join('\n')}
  return c;
}`;

export const DAY_SKSL_SOURCE = `
uniform float2 uCenter;
uniform float uThick;
uniform float uRadius;
uniform float uNow;
uniform float uTime;
uniform float uPixel;
uniform float uReach;
uniform float uBody;

${NOISE_SKSL}
${LIQUID_SKSL}
${GLASS_SKSL}
${hue('litAt', 0)}
${hue('deepAt', 1)}

const float TURN = 6.2831853;

half4 main(float2 at) {
  float px = uPixel;
  float2 q = (at - uCenter) / uThick;
  float r = length(q);
  float2 dir = q / max(r, 1e-4);
  float th = fract(atan(q.x, -q.y) / TURN + 1.0);
  float off = r - uRadius;
  float d = 0.5 - abs(off);
  if (uBody > 0.5 && d < -px) return half4(0.0);
  float3 lit = litAt(th);
  float3 deep = deepAt(th);
  // The liquid starts a cap's width past midnight, so its two ends never touch.
  float a0 = 0.40 / (TURN * uRadius) + 0.004;
  float a1 = max(uNow, a0 + 0.002);
  float2 h0 = uRadius * float2(sin(a0 * TURN), -cos(a0 * TURN));
  float2 h1 = uRadius * float2(sin(a1 * TURN), -cos(a1 * TURN));
  float within = step(a0, th) * step(th, a1);
  float fd = 0.405 - (within > 0.5 ? abs(off) : min(length(q - h0), length(q - h1)));
  float2 toNow = q - h1;
  float hd2 = dot(toNow, toNow);

  if (uBody < 0.5) {
    float3 nl = litAt(uNow);
    float3 nd = deepAt(uNow);
    float3 g = mix(deep, lit, 0.35) * exp(-max(-fd, 0.0) * 2.3) * 0.10;
    g += mix(nd, nl, 0.45) * exp(-hd2 * 0.42) * 0.26;
    g += mix(nd, nl, 0.3) * exp(-r * r * 0.05) * 0.035;
    return lightOf(g * smoothstep(uReach, uReach - 1.3, r), at);
  }

  float3 col = deep * (0.05 + 0.05 * (1.0 - d)) + mix(deep, lit, 0.3) * exp(-max(d, 0.0) * 9.0) * 0.11;
  if (fd > -px) {
    float2 lean = dir * clamp(off / 0.405, -1.0, 1.0) * 0.46 + q / uRadius * 0.04;
    float3 lq = fluid(q * 0.62 + 3.0, lean, q.y / uRadius * 0.03, smoothstep(0.0, 0.12, fd), lit, deep, uTime);
    lq += mix(lit, float3(1.0), 0.35) * exp(-hd2 * 3.2) * 0.42;
    lq += mix(lit, float3(1.0), 0.5) * ln(fd - 0.02, 0.013, px) * (0.18 + 0.5 * exp(-hd2 * 1.6));
    col = mix(col, lq, smoothstep(-px, px, fd));
  }
  col = mix(col, mix(lit, float3(1.0), 0.35), ln(d - 0.075, 0.010, px) * 0.16);
  col += mix(lit, float3(1.0), 0.45) * (1.0 - smoothstep(0.02, 0.02 + px * 1.5, d)) * (0.10 + 0.36 * max(dot(dir * sign(off), LAMP), 0.0));
  // One highlight, where the lamp is.
  float an = fract(th - 0.86 + 0.5) - 0.5;
  float band = 1.0 - smoothstep(0.042, 0.042 + px * 2.0, abs(off - 0.25));
  col += mix(lit, float3(1.0), 0.7) * band * smoothstep(0.095, 0.015, abs(an)) * 0.24;
  return bodyOf(col, smoothstep(-px, px, d));
}
`;

export type DayFrame = {
  part: 'light' | 'body';
  /** The ring's middle, the radius of its middle line and its thickness, in canvas points. */
  x: number;
  y: number;
  radius: number;
  thick: number;
  /** How much of the day has gone, 0 to 1. */
  now: number;
  timeSec: number;
  /** How far the light may reach from the middle, in points. */
  reach: number;
  scale: number;
};

export function dayUniforms(frame: DayFrame) {
  'worklet';
  return {
    uCenter: [frame.x, frame.y],
    uThick: frame.thick,
    uRadius: frame.radius / frame.thick,
    uNow: Math.max(0, Math.min(1, frame.now)),
    uTime: frame.timeSec,
    uPixel: 1 / (frame.thick * frame.scale),
    uReach: frame.reach / frame.thick,
    uBody: frame.part === 'body' ? 1 : 0,
  };
}
