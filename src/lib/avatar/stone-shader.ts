/**
 * The stone's light, as a Skia runtime effect.
 *
 * It is drawn in two parts. `light` is what the stone throws on the room: a
 * halo behind it, a pool on the floor and its own faint reflection there.
 * `body` is the stone itself, painted through the form's vector path so the
 * outline is as sharp as the screen allows; the shader only ever has to light
 * the inside. In order, the body is: a dense coloured body with slow veins of
 * light held in it, a bevel that carries the contrast, drawn creases, and one
 * clean reflection that follows the outline toward the lamp.
 *
 * The form's shape comes from assets/images/stone-fields.png (stone-fields.ts).
 * Coordinates are fractions of the form's box, y down.
 */

import type { BotCrestTone } from '@/lib/bot-avatar';
import { hexToLinear } from '@/lib/stage/lamp';

import type { AvatarForm } from './forms';
import { DIST_MAX, DIST_MIN, STONE_CELL, STONE_PAD, stoneCell } from './stone-fields';

/** How far the light reaches past the stone: left, top, right, bottom, in box units. */
export const STAGE_BOX = [-0.75, -0.6, 1.75, 1.95] as const;

/** Width of the bevel, in box units. */
export const STONE_BEVEL = 0.082;

/** Every uniform the shader declares, in order, with its component count. */
export const STONE_UNIFORM_LAYOUT = [
  ['uOrigin', 2],
  ['uSize', 1],
  ['uCell', 1],
  ['uLit', 3],
  ['uDeep', 3],
  ['uTilt', 2],
  ['uTime', 1],
  ['uOn', 1],
  ['uLift', 1],
  ['uJoy', 1],
  ['uFloor', 1],
  ['uHalo', 1],
  ['uCut', 1],
  ['uPixel', 1],
  ['uBody', 1],
] as const;

const DECLARATIONS = STONE_UNIFORM_LAYOUT.map(
  ([name, count]) => `uniform ${count === 1 ? 'float' : `float${count}`} ${name};`,
).join('\n');

const num = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(value));

export const STONE_SHADER_SKSL = `
uniform shader uFields;
${DECLARATIONS}

const float BW = ${num(STONE_BEVEL)};

float h12(float2 q) {
  float3 v = fract(q.xyx * 0.1031);
  v += dot(v, v.yzx + 33.33);
  return fract((v.x + v.y) * v.z);
}

float vn(float2 q) {
  float2 i = floor(q);
  float2 f = fract(q);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(h12(i), h12(i + float2(1.0, 0.0)), f.x),
    mix(h12(i + float2(0.0, 1.0)), h12(i + float2(1.0, 1.0)), f.x), f.y);
}

float fbm(float2 q) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vn(q);
    q = float2(1.6 * q.x - 1.2 * q.y, 1.2 * q.x + 1.6 * q.y) + float2(1.7, 9.2);
    a *= 0.5;
  }
  return s / 0.9375;
}

float3 srgb(float3 c) {
  c = max(c, float3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, float3(1.0 / 2.4)) - 0.055, step(float3(0.0031308), c));
}

float line(float x, float w) {
  return 1.0 - smoothstep(w, w + uPixel * 1.2, abs(x));
}

// A field's texel, kept half a texel inside its cell so neighbours never bleed in.
float4 field(float2 q, float row) {
  float2 t = clamp((q + ${num(STONE_PAD)}) / ${num(1 + STONE_PAD * 2)} * ${num(STONE_CELL)}, 0.5, ${num(STONE_CELL - 0.5)});
  return float4(uFields.eval(t + float2(uCell, row * ${num(STONE_CELL)})));
}

// Direction out of the stone, and distance in.
float3 edgeAt(float2 q) {
  float4 e = field(q, 0.0);
  return float3(e.xy * 2.0 - 1.0, ${num(DIST_MIN)} + e.z * ${num(Number((DIST_MAX - DIST_MIN).toFixed(4)))});
}

float3 stone(float2 q) {
  float3 e = edgeAt(q);
  float d = max(e.z, 0.0);
  float2 outward = normalize(e.xy + 1e-5);
  float2 lean = field(q, 1.0).xy * 2.0 - 1.0;
  float3 L = normalize(float3(-0.46 + uTilt.x * 0.4, -0.76 + uTilt.y * 0.3, 0.6));
  float side = dot(outward, normalize(L.xy));
  float face = smoothstep(BW - uPixel, BW + uPixel, d);
  float2 n = lean * 0.72;
  float ridge = 0.0;
  if (uCut > 1.5) {
    // The gem: a hexagonal table and six flats, turned to face their own sides.
    float2 c = (q - float2(0.5, 0.48)) * 100.0;
    float3 along = float3(c.x, 0.5 * c.x + 0.866 * c.y, 0.866 * c.y - 0.5 * c.x);
    float3 far = abs(along);
    float top = max(far.x, max(far.y, far.z));
    float low = min(far.x, min(far.y, far.z));
    float next = far.x + far.y + far.z - top - low;
    float2 flatTo = far.x >= top ? float2(sign(along.x), 0.0)
      : far.y >= top ? float2(0.5, 0.866) * sign(along.y)
      : float2(-0.5, 0.866) * sign(along.z);
    float k = top / 25.1;
    float table = 1.0 - smoothstep(1.0 - uPixel * 3.0, 1.0 + uPixel * 3.0, k);
    n = mix(flatTo * 0.56, lean * 0.2, table);
    ridge = max(line((k - 1.0) * 0.2, 0.003), (1.0 - table) * line((top - next) * 0.01, 0.002));
  } else if (uCut > 0.5) {
    // The diamond: a kite table and four flats.
    float2 c = (q - float2(0.5, 0.49)) * 100.0;
    float k = abs(c.x) / 24.0 + abs(c.y) / (c.y < 0.0 ? 25.0 : 27.0);
    float table = 1.0 - smoothstep(1.0 - uPixel * 3.0, 1.0 + uPixel * 3.0, k);
    n = mix(sign(c) * 0.42, lean * 0.2, table);
    ridge = max(line((k - 1.0) * 0.2, 0.003), (1.0 - table) * max(line(c.x * 0.01, 0.002), line(c.y * 0.01, 0.002)));
  }
  float turn = smoothstep(0.0, 0.55, d / BW);
  n = mix(outward * mix(0.95, 0.62, turn), n, face);
  n += uTilt * 0.14 * (1.0 - dot(n, n));
  float l = length(n);
  if (l > 0.99) n *= 0.99 / l;
  float diff = dot(float3(n, sqrt(1.0 - dot(n, n))), L);

  // The living part: slow veins of light held inside a dense body.
  float2 in2 = q - n * 0.22;
  float s = fbm(in2 * 2.7 + float2(uTime * 0.055, -uTime * 0.075) + fbm(in2 * 2.1 - uTime * 0.045) * 1.8);
  float inner = smoothstep(BW, BW + 0.13, d);
  float sat = smoothstep(0.04, 0.3, max(uLit.r, max(uLit.g, uLit.b)) - min(uLit.r, min(uLit.g, uLit.b)));
  float veil = smoothstep(0.34, 0.7, s);
  float veinAt = (s - 0.53) / 0.017;
  float vein = exp(-veinAt * veinAt);
  float3 ink = uDeep * 0.13;
  float3 heart = mix(uDeep, uLit * uLit * 1.1 + uDeep * 0.3, 0.42);
  float level = 0.47 + (diff - 0.6) * 0.95 - (q.y - 0.5) * 0.34 + (veil - 0.5) * mix(0.2, 0.32, sat) * inner + (1.0 - sat) * 0.1;
  float3 col = mix(ink, heart, smoothstep(-0.05, 0.5, level));
  col = mix(col, uLit, smoothstep(0.46, 1.06, level) * 0.92);
  col += mix(heart, uLit, 0.8) * vein * 0.3 * inner;
  // A few bright grains, far apart.
  float2 g = in2 * 17.0;
  float2 cell = floor(g);
  float seed = h12(cell + 3.7);
  float2 grainAt = fract(g) - 0.3 - 0.4 * float2(h12(cell), h12(cell + 9.0));
  float grain = step(seed, 0.075) * (1.0 - smoothstep(0.05, 0.16, length(grainAt)));
  float shimmer = 0.5 + 0.5 * sin(uTime * (1.0 + seed * 9.0) + seed * 90.0);
  col += mix(uLit, float3(1.0), 0.5) * grain * inner * (0.25 + 0.55 * shimmer * shimmer * shimmer);

  // The bevel carries the contrast: bright toward the lamp, near-dark away from it.
  float3 bevel = mix(ink * 0.8, heart * 0.9, smoothstep(-0.8, 0.2, side));
  bevel = mix(bevel, mix(uLit, float3(1.0), 0.22), smoothstep(0.1, 0.95, side) * 0.88);
  bevel += uLit * 0.3 * smoothstep(0.55, 1.0, outward.y) * (1.0 - turn * 0.5);
  col = mix(bevel, col, face);
  float toLamp = max(side, 0.0);
  col = mix(col, mix(uLit, float3(1.0), 0.5), line(d - BW, 0.0035) * mix(0.1, 0.85, pow(toLamp, 1.4)));
  col *= 1.0 - 0.55 * line(d - BW - 0.012, 0.005) * (1.0 - smoothstep(-0.8, 0.1, side));
  col += mix(uLit, float3(1.0), 0.4) * ridge * face * mix(0.22, 0.5, smoothstep(-0.35, 0.95, side));
  col += mix(uLit, float3(1.0), 0.45) * (1.0 - smoothstep(0.004, 0.004 + uPixel * 1.5, d)) * (0.2 + 0.6 * toLamp);

  if (uCut < 0.5) {
    // One reflection that follows the outline, and its small companion.
    float tip = uCut > 0.1 ? smoothstep(0.035, 0.13, abs(q.x - 0.5)) : 1.0;
    float band = tip * smoothstep(BW + 0.034, BW + 0.034 + uPixel, d) * (1.0 - smoothstep(BW + 0.083, BW + 0.083 + uPixel, d));
    float2 r = normalize(float2(-0.46, -0.76) + uTilt * 0.05);
    // Aimed by the dome, which turns smoothly where a scalloped edge jumps;
    // the straight sides of a drop or a spark hold it better themselves.
    float2 aim = uCut > 0.1 ? outward : normalize(lean + 1e-5);
    float arc = smoothstep(0.76, 0.88, dot(aim, r));
    float dotAt = dot(aim, float2(r.x * 0.72 + r.y * 0.69, r.x * -0.69 + r.y * 0.72));
    float companion = smoothstep(0.985, 0.985 + uPixel * 2.0, dotAt);
    col = mix(col, float3(1.0), band * max(arc * 0.8, companion * 0.6) * inner);
    col = mix(col, float3(1.0), band * arc * 0.55);
  } else {
    float2 c = (q - float2(0.5, uCut > 1.5 ? 0.48 : 0.49)) * 100.0;
    float glint = uCut > 1.5
      ? (1.0 - smoothstep(1.7, 2.1, abs(0.5 * c.x + 0.866 * c.y + 19.5))) * (1.0 - smoothstep(8.6, 9.0, abs(0.866 * c.x - 0.5 * c.y)))
      : (1.0 - smoothstep(3.6, 4.2, abs(c.x * 0.72 + c.y + 27.0))) * step(c.x, -1.5) * step(c.y, -1.5);
    col = mix(col, float3(1.0), glint * 0.32 * face);
  }
  return col * (1.0 + uJoy * 0.3);
}

float3 thrown(float2 p) {
  float3 add = float3(0.0);
  float c = length(p - float2(0.5, 0.5 + uLift));
  add += mix(uDeep, uLit, 0.4) * exp(-c * c * 5.4) * (0.13 + 0.3 * uJoy) * uHalo * (1.0 - smoothstep(0.5, 1.2, c));
  if (p.y > 0.8 && uFloor > 0.01) {
    float ground = 1.14;
    float2 f = float2(p.x - 0.5 - uTilt.x * 0.06, (p.y - ground - 0.02) / 0.125);
    float pool = exp(-(f.x * f.x * 3.61 + f.y * f.y));
    float2 g = float2(f.x * 3.9, f.y * 0.95);
    float2 bend = float2(vn(g * 0.9 + uTime * 0.16), vn(g * 0.9 + 7.3 - uTime * 0.13)) * 1.5;
    float a1 = 1.0 - abs(2.0 * vn(g + bend + uTime * 0.08) - 1.0);
    float a2 = 1.0 - abs(2.0 * vn(g * 1.45 - bend * 0.8 + 3.1 - uTime * 0.1) - 1.0);
    float fade = (1.0 - smoothstep(1.2, 1.75, p.y)) * smoothstep(-0.75, -0.35, p.x) * (1.0 - smoothstep(1.35, 1.75, p.x));
    add += (mix(uDeep, uLit, 0.3) * pool * 0.5 + uLit * pool * (0.2 * pool + pow(a1 * a2, 1.5) * pool * 0.4)) * uFloor * fade;
    float k = p.y - ground + 0.06;
    if (k > 0.0) {
      float ripple = (vn(float2(p.x * 9.0, p.y * 26.0 - uTime * 0.5)) - 0.5) * 0.04 * (1.0 + k * 3.0);
      float inside = edgeAt(float2(p.x + ripple, 2.0 * ground - p.y - 0.1 - uLift)).z;
      add += mix(uDeep, uLit, 0.4) * smoothstep(-0.03 - k * 0.2, 0.05 + k * 0.3, inside) * 0.34 * (1.0 - smoothstep(0.0, 0.27, k)) * uFloor;
    }
  }
  return add * uOn;
}

half4 main(float2 at) {
  float2 p = (at - uOrigin) / uSize;
  float dither = (h12(at) + h12(at + 19.0) - 1.0) / 255.0;
  if (uBody > 0.5) {
    float3 lit = stone(p - float2(0.0, uLift)) * mix(0.012, 1.0, uOn);
    return half4(half3(clamp(srgb(lit) + dither, 0.0, 1.0)), 1.0);
  }
  // Light has no body of its own: it carries only as much alpha as it is bright.
  float3 add = thrown(p);
  float3 glow = clamp(srgb(add) + dither * step(0.0005, add.r + add.g + add.b), 0.0, 1.0);
  return half4(half3(glow), half(max(glow.r, max(glow.g, glow.b))));
}
`;

/**
 * How a form is finished: 2 the gem's six flats, 1 the diamond's four, 0.25 a
 * reflection that parts at a sharp tip, 0 a plain polished front.
 */
export function stoneCut(form: AvatarForm): 0 | 0.25 | 1 | 2 {
  if (form === 'gem') return 2;
  if (form === 'diamond') return 1;
  return form === 'drop' || form === 'spark' ? 0.25 : 0;
}

/** What stays the same while a stone is drawn: its shape and its colour, ready for the shader. */
export type StoneSkin = {
  cell: number;
  cut: number;
  lit: readonly [number, number, number];
  deep: readonly [number, number, number];
};

export function stoneSkin(form: AvatarForm, tone: BotCrestTone): StoneSkin {
  return { cell: stoneCell(form, 'edge').x, cut: stoneCut(form), lit: hexToLinear(tone.from), deep: hexToLinear(tone.to) };
}

export type StoneFrame = {
  skin: StoneSkin;
  part: 'light' | 'body';
  /** Top-left of the form's box, in canvas points. */
  origin: readonly [number, number];
  /** Width of the form's box, in canvas points. */
  size: number;
  timeSec: number;
  /** Which way the light leans, -1 to 1 each way. */
  tilt: readonly [number, number];
  /** How far the lamp is up, 0 to 1. */
  on: number;
  /** How far the stone has drifted down, in box units. */
  lift: number;
  joy: number;
  floor: number;
  halo: number;
  /** One device pixel, in box units. */
  pixel: number;
};

/** The numbers behind STONE_UNIFORM_LAYOUT, in its order. */
export function stoneUniforms(frame: StoneFrame): number[] {
  'worklet';
  const { skin, origin, tilt } = frame;
  return [
    origin[0], origin[1],
    frame.size,
    skin.cell,
    skin.lit[0], skin.lit[1], skin.lit[2],
    skin.deep[0], skin.deep[1], skin.deep[2],
    tilt[0], tilt[1],
    frame.timeSec,
    frame.on,
    frame.lift,
    frame.joy,
    frame.floor,
    frame.halo,
    skin.cut,
    frame.pixel,
    frame.part === 'body' ? 1 : 0,
  ];
}

/** The same numbers by name, as Skia's `Shader` component takes them. */
export function stoneUniformSet(frame: StoneFrame): Record<string, number | number[]> {
  'worklet';
  const flat = stoneUniforms(frame);
  const named: Record<string, number | number[]> = {};
  let at = 0;
  for (const [name, count] of STONE_UNIFORM_LAYOUT) {
    named[name] = count === 1 ? flat[at] : flat.slice(at, at + count);
    at += count;
  }
  return named;
}
