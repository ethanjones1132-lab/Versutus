/**
 * The stone shader, run for real: CanvasKit compiles the exact SkSL the phone
 * runs, reads the measured forms from the shipped image, and paints each stone
 * through its own outline, so these tests judge pixels.
 */

import { AVATAR_FORMS, FORM_GEOMETRY, type AvatarForm } from '@/lib/avatar/forms';
import {
  STAGE_BOX,
  STONE_SHADER_SKSL,
  STONE_UNIFORM_LAYOUT,
  stoneCut,
  stoneSkin,
  stoneUniforms,
  type StoneFrame,
} from '@/lib/avatar/stone-shader';
import { BOT_CREST_TONES } from '@/lib/bot-avatar';
import { luminance, srgbToLinear } from '@/lib/stage/lamp';

declare const __dirname: string;

type Disposable = { delete(): void };
type PathLike = Disposable & { contains(x: number, y: number): boolean };
type CanvasKitLike = {
  RuntimeEffect: { Make(source: string, onError: (error: string) => void): EffectLike | null };
  MakeSurface(width: number, height: number): SurfaceLike;
  MakeImageFromEncoded(bytes: Uint8Array): { makeShaderOptions(...options: unknown[]): Disposable } | null;
  Path: { MakeFromSVGString(d: string): PathLike };
  Paint: new () => Disposable & { setShader(shader: unknown): void; setAntiAlias(on: boolean): void };
  TileMode: { Clamp: unknown };
  FilterMode: { Linear: unknown };
  MipmapMode: { None: unknown };
  ColorType: { RGBA_8888: unknown };
  AlphaType: { Unpremul: unknown };
  ColorSpace: { SRGB: unknown };
};
type EffectLike = {
  makeShaderWithChildren(uniforms: number[], children: unknown[]): Disposable;
  getUniformFloatCount(): number;
};
type SurfaceLike = Disposable & {
  getCanvas(): {
    drawPaint(paint: unknown): void;
    drawPath(path: unknown, paint: unknown): void;
    scale(x: number, y: number): void;
  };
  makeImageSnapshot(): Disposable & { readPixels(x: number, y: number, info: Record<string, unknown>): Uint8Array };
};

const SIDE = 128;

let ck: CanvasKitLike;
let effect: EffectLike;
let fields: Disposable;

beforeAll(async () => {
  // jest-expo's TextDecoder polyfill cannot decode UTF-16, which CanvasKit's
  // loader needs; Node's own decoder can.
  const { TextDecoder } = jest.requireActual('util') as { TextDecoder: unknown };
  (globalThis as { TextDecoder: unknown }).TextDecoder = TextDecoder;
  const path = jest.requireActual('path') as { join(...parts: string[]): string };
  const fs = jest.requireActual('fs') as { readFileSync(file: string): Uint8Array };
  const root = path.join(__dirname, '..');
  const dir = path.join(root, 'node_modules', 'canvaskit-wasm', 'bin', 'full');
  const init = jest.requireActual(path.join(dir, 'canvaskit.js')) as (options: {
    locateFile(file: string): string;
  }) => Promise<CanvasKitLike>;
  ck = await init({ locateFile: (file) => path.join(dir, file) });
  const errors: string[] = [];
  const made = ck.RuntimeEffect.Make(STONE_SHADER_SKSL, (error) => errors.push(error));
  if (!made) throw new Error(`the stone's SkSL did not compile:\n${errors.join('\n')}`);
  effect = made;
  const image = ck.MakeImageFromEncoded(fs.readFileSync(path.join(root, 'assets', 'images', 'stone-fields.png')));
  if (!image) throw new Error('stone-fields.png did not decode');
  fields = image.makeShaderOptions(ck.TileMode.Clamp, ck.TileMode.Clamp, ck.FilterMode.Linear, ck.MipmapMode.None);
}, 60_000);

type Setup = Partial<Omit<StoneFrame, 'skin'>> & { form?: AvatarForm; tone?: (typeof BOT_CREST_TONES)[number] };

function frame({ form = 'orb', tone = BOT_CREST_TONES[0], ...rest }: Setup): StoneFrame {
  return {
    skin: stoneSkin(form, tone),
    part: 'body',
    origin: [0, 0],
    size: SIDE,
    timeSec: 41.5,
    tilt: [0, 0],
    on: 1,
    lift: 0,
    joy: 0,
    floor: 0,
    halo: 0,
    pixel: 1 / SIDE,
    ...rest,
  };
}

function renderStone(setup: Setup) {
  const shader = effect.makeShaderWithChildren(stoneUniforms(frame(setup)), [fields]);
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  paint.setShader(shader);
  const surface = ck.MakeSurface(SIDE, SIDE);
  const canvas = surface.getCanvas();
  const outline = ck.Path.MakeFromSVGString(FORM_GEOMETRY[setup.form ?? 'orb'].body);
  if (setup.part === 'light') canvas.drawPaint(paint);
  else {
    // The shader works in points; the path in its own 100-unit box.
    canvas.scale(SIDE / 100, SIDE / 100);
    const local = effect.makeShaderWithChildren(
      stoneUniforms(frame({ ...setup, size: 100 })),
      [fields],
    );
    paint.setShader(local);
    canvas.drawPath(outline, paint);
    local.delete();
  }
  const image = surface.makeImageSnapshot();
  const rgba = image.readPixels(0, 0, {
    width: SIDE,
    height: SIDE,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB,
  });
  const inside = (x: number, y: number) =>
    [-2, 2].every((dx) => [-2, 2].every((dy) => outline.contains(((x + dx) / SIDE) * 100, ((y + dy) / SIDE) * 100)));
  const within: boolean[] = [];
  const lum: number[] = [];
  for (let i = 0; i < SIDE * SIDE; i += 1) {
    within.push(inside((i % SIDE) + 0.5, Math.floor(i / SIDE) + 0.5));
    const [r, g, b, a] = [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], rgba[i * 4 + 3]];
    lum.push(luminance([srgbToLinear(r / 255), srgbToLinear(g / 255), srgbToLinear(b / 255)]) * (a / 255));
  }
  for (const made of [image, surface, paint, shader, outline]) made.delete();
  const mean = (take: (x: number, y: number) => boolean) => {
    const picked = lum.filter((_, i) => within[i] && take((i % SIDE) / SIDE, Math.floor(i / SIDE) / SIDE));
    return picked.reduce((sum, v) => sum + v, 0) / picked.length;
  };
  return {
    lum,
    meanLuminance: (corner: 'upperLeft' | 'lowerRight') =>
      mean((x, y) => (corner === 'upperLeft' ? x + y < 0.8 : x + y > 1.2)),
    maxLuminance: () => Math.max(...lum),
    minAlphaInside: () => Math.min(...within.flatMap((yes, i) => (yes ? [rgba[i * 4 + 3]] : []))),
    alphaAt: (x: number, y: number) => rgba[(Math.floor(y) * SIDE + Math.floor(x)) * 4 + 3],
    difference(other: { lum: number[] }) {
      return lum.reduce((sum, v, i) => sum + Math.abs(v - other.lum[i]), 0) / lum.length;
    },
  };
}

test('the shader compiles and takes exactly the declared numbers', () => {
  expect(effect.getUniformFloatCount()).toBe(STONE_UNIFORM_LAYOUT.reduce((sum, [, n]) => sum + n, 0));
  expect(stoneUniforms(frame({}))).toHaveLength(effect.getUniformFloatCount());
});

test.each(AVATAR_FORMS)('%s is solid, lit from upper left and dark at lower right', (form) => {
  const px = renderStone({ form });
  expect(px.meanLuminance('upperLeft')).toBeGreaterThan(px.meanLuminance('lowerRight') * 1.6);
  expect(px.minAlphaInside()).toBe(255);
});

test('an unlit stone is nearly black', () => {
  expect(renderStone({ on: 0 }).maxLuminance()).toBeLessThan(0.02);
});

test('the light inside moves with time and stops when time stops', () => {
  const now = renderStone({ timeSec: 41.5 });
  expect(now.difference(renderStone({ timeSec: 44.5 }))).toBeGreaterThan(0.004);
  expect(now.difference(renderStone({ timeSec: 41.5 }))).toBe(0);
});

test('the light part fades out before the edge of its box, so no square shows', () => {
  const [left, top, right] = STAGE_BOX;
  const size = SIDE / (right - left);
  const px = renderStone({ part: 'light', size, origin: [-left * size, -top * size], floor: 1, halo: 1, pixel: 1 / size });
  for (let i = 0; i < SIDE; i += 1) {
    for (const [x, y] of [[i, 0], [i, SIDE - 1], [0, i], [SIDE - 1, i]]) expect(px.alphaAt(x, y)).toBeLessThanOrEqual(8);
  }
  expect(px.alphaAt(SIDE / 2, (1.16 - top) * size)).toBeGreaterThan(60);
});

test('gem and diamond are cut; drop and spark keep a softened highlight', () => {
  expect((['gem', 'diamond', 'drop', 'spark', 'orb'] as const).map(stoneCut)).toEqual([2, 1, 0.25, 0.25, 0]);
});
