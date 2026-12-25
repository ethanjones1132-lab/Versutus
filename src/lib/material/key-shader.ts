/**
 * A key to press: a dished cap on a dark skirt, lit from beneath in the colour
 * of whoever does its job. Lengths are parts of a 138 key, so a taller or a
 * wider one keeps the same corners and the same depth.
 */
import { NOISE_SKSL } from './liquid';
import type { Ink } from './ink';

/** One part of the drawing, and where the cap's face lies in the key, in dp. */
export const KEY_UNIT = 138;
export const KEY_CAP = { side: 21, top: 20, bottom: 31, radius: 18 } as const;

export const KEY_SKSL_SOURCE = `
uniform float2 uSize;
uniform float3 uLit;
uniform float3 uDeep;
uniform float uOn;
uniform float uDown;
uniform float uPixel;

${NOISE_SKSL}

float3 film(float3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

float rb(float2 p, float2 b, float r) {
  float2 d = abs(p) - b + r;
  return min(max(d.x, d.y), 0.0) + length(max(d, float2(0.0))) - r;
}

half4 main(float2 at) {
  float2 s = uSize;
  float2 p = float2(at.x - 0.5 * s.x, 0.5 * s.y - at.y);
  // Heights are told from the foot, so a tall key is still lit from beneath.
  float up = p.y + 0.5 * (s.y - 1.0);
  float px = uPixel;
  float lift = 0.038 - 0.026 * uDown;
  float2 b = float2(0.5 * s.x - 0.10, 0.5 * s.y - 0.115);
  float base = rb(p - float2(0.0, -0.012), b, 0.17);
  float2 tb = b - float2(0.052, 0.068);
  float2 tc = p - float2(0.0, lift);
  float top = rb(tc, tb, 0.135);

  float3 col = mix(uDeep, uLit, 0.5) * exp(-max(base, 0.0) * 13.0) * (0.16 + 0.5 * smoothstep(0.1, -0.5, up)) * uOn * 0.55;
  // The light must be gone before the picture's own edge.
  float2 rim = min(at, s - at);
  col *= smoothstep(0.0, 0.07, min(rim.x, rim.y));
  float a = clamp(max(col.r, max(col.g, col.b)) * 3.0, 0.0, 0.9);
  float shade = exp(-max(rb(p - float2(0.0, -0.05), b, 0.17), 0.0) * 26.0) * smoothstep(0.0, 0.07, min(rim.x, rim.y));
  a = max(a, shade * 0.55);

  float inBase = 1.0 - smoothstep(-px, px, base);
  float inTop = 1.0 - smoothstep(-px, px, top);
  float2 e = float2(0.002, 0.0);
  float2 n = normalize(float2(
    rb(p + e.xy, b, 0.17) - rb(p - e.xy, b, 0.17),
    rb(p + e.yx, b, 0.17) - rb(p - e.yx, b, 0.17)) + 0.000001);
  float side = dot(n, normalize(float2(-0.45, 0.85)));
  float3 skirt = mix(float3(0.0035, 0.0033, 0.005), float3(0.05, 0.05, 0.062), smoothstep(-0.2, 1.0, side));
  skirt += uLit * pow(clamp(-n.y, 0.0, 1.0), 2.0) * exp(-abs(base) * 32.0) * 0.5 * uOn;
  skirt += float3(0.5) * (1.0 - smoothstep(0.0, 0.007, abs(base + 0.006))) * max(side, 0.0) * 0.35;

  float2 q = tc / tb;
  float3 face = normalize(float3(q * float2(-0.16, -0.30), 1.0));
  float dif = dot(face, normalize(float3(-0.3, 0.62, 0.72)));
  float3 cap = mix(float3(0.010, 0.010, 0.014), float3(0.044, 0.043, 0.054), smoothstep(0.45, 0.92, dif));
  float2 foot = q - float2(0.0, -1.05);
  cap += mix(uDeep, uLit, 0.35) * (0.012 + 0.075 * exp(-dot(foot, foot) * 1.5)) * uOn;
  cap += (vn(p * 260.0) - 0.5) * 0.004;
  float2 tn = normalize(float2(
    rb(tc + e.xy, tb, 0.135) - rb(tc - e.xy, tb, 0.135),
    rb(tc + e.yx, tb, 0.135) - rb(tc - e.yx, tb, 0.135)) + 0.000001);
  float ts = dot(tn, normalize(float2(-0.45, 0.85)));
  float lip = 1.0 - smoothstep(0.0, 0.011, abs(top + 0.007));
  cap += lip * (float3(0.34, 0.34, 0.4) * pow(max(ts, 0.0), 1.5) + uLit * 0.22 * pow(max(-ts, 0.0), 2.0) * uOn);

  col = mix(col, skirt, inBase);
  a = max(a, inBase);
  col = mix(col, cap, inTop);
  col *= mix(1.0, 1.0 - 0.6 * exp(-max(top, 0.0) * 60.0), inBase * (1.0 - inTop) * smoothstep(0.0, -0.3, up));
  return half4(half3(srgb(film(col * 1.35)) * a), half(a));
}
`;

/** `width` and `height` in dp, `scale` pixels to each. `on` is how brightly it is lit, 0 for dark. */
export function keyUniforms({ ink, width, height, on, down, scale }: {
  ink: Ink;
  width: number;
  height: number;
  on: number;
  down: boolean;
  scale: number;
}) {
  return {
    uSize: [width / KEY_UNIT, height / KEY_UNIT],
    uLit: ink.lit,
    uDeep: ink.deep,
    uOn: on,
    uDown: down ? 1 : 0,
    uPixel: 1.3 / (KEY_UNIT * scale),
  };
}
