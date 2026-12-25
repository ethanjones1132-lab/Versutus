/**
 * The liquid every glass thing in the app holds, as SkSL: the Bots' gems, the
 * plans' glasses, the limit bars and the day ring all run these same lines.
 * Functions only, so each shader can put them after its own uniforms.
 */

export const NOISE_SKSL = `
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
`;

/** Needs NOISE_SKSL before it. */
export const LIQUID_SKSL = `
float3 liquidInk(float3 deep) { return deep * 0.13; }
float3 liquidHeart(float3 lit, float3 deep) { return mix(deep, lit * lit * 1.1 + deep * 0.3, 0.42); }

// Slow veins of light held inside a dense body, with a few bright grains.
// q is in gem widths, n is how far the surface leans, diff how squarely it
// meets the lamp, fall how far down it is, inner how far in from the wall.
float3 liquid(float2 q, float2 n, float diff, float fall, float inner, float3 lit, float3 deep, float t) {
  float2 at = q - n * 0.22;
  float s = fbm(at * 2.7 + float2(t * 0.055, -t * 0.075) + fbm(at * 2.1 - t * 0.045) * 1.8);
  float sat = smoothstep(0.04, 0.3, max(lit.r, max(lit.g, lit.b)) - min(lit.r, min(lit.g, lit.b)));
  float veil = smoothstep(0.34, 0.7, s);
  float veinAt = (s - 0.53) / 0.017;
  float vein = exp(-veinAt * veinAt);
  float3 heart = liquidHeart(lit, deep);
  float level = 0.47 + (diff - 0.6) * 0.95 - fall * 0.34 + (veil - 0.5) * mix(0.2, 0.32, sat) * inner + (1.0 - sat) * 0.1;
  float3 col = mix(liquidInk(deep), heart, smoothstep(-0.05, 0.5, level));
  col = mix(col, lit, smoothstep(0.46, 1.06, level) * 0.92);
  col += mix(heart, lit, 0.8) * vein * 0.3 * inner;
  float2 g = at * 17.0;
  float2 cell = floor(g);
  float seed = h12(cell + 3.7);
  float2 grainAt = fract(g) - 0.3 - 0.4 * float2(h12(cell), h12(cell + 9.0));
  float grain = step(seed, 0.075) * (1.0 - smoothstep(0.05, 0.16, length(grainAt)));
  float shimmer = 0.5 + 0.5 * sin(t * (1.0 + seed * 9.0) + seed * 90.0);
  return col + mix(lit, float3(1.0), 0.5) * grain * inner * (0.25 + 0.55 * shimmer * shimmer * shimmer);
}
`;

/** What the glass things share beyond the liquid. px is one device pixel in the shape's own units. */
export const GLASS_SKSL = `
const float2 LAMP = float2(-0.518, -0.855);

float ln(float x, float w, float px) { return 1.0 - smoothstep(w, w + px * 1.2, abs(x)); }

// A box with its own rounding above and below.
float rr(float2 p, float2 b, float above, float below) {
  float r = p.y < 0.0 ? above : below;
  float2 d = abs(p) - b + r;
  return min(max(d.x, d.y), 0.0) + length(max(d, float2(0.0))) - r;
}

float3 fluid(float2 q, float2 n, float fall, float inner, float3 lit, float3 deep, float t) {
  float l = length(n);
  float2 m = l > 0.99 ? n * (0.99 / l) : n;
  float diff = dot(float3(m, sqrt(1.0 - dot(m, m))), float3(-0.429, -0.709, 0.560));
  return liquid(q - (n - m) * 0.22, m, diff, fall, inner, lit, deep, t);
}

// Light has no body of its own: it carries only as much alpha as it is bright.
half4 lightOf(float3 add, float2 at) {
  float dither = (h12(at) - 0.5) / 255.0;
  float3 g = clamp(srgb(add) + dither * step(0.0005, add.r + add.g + add.b), 0.0, 1.0);
  return half4(half3(g), half(max(g.r, max(g.g, g.b))));
}

half4 bodyOf(float3 col, float a) {
  return half4(half3(clamp(srgb(col), 0.0, 1.0)) * half(a), half(a));
}
`;
