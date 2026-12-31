/** The glasses, tubes and day ring compile, and take exactly the numbers they are given. */
import { LINE_SKSL_SOURCE, lineUniforms } from '@/components/material/liquid-live';
import { LINE_BLEED, LINE_THICK } from '@/components/material/liquid-props';
import { DAY_SKSL_SOURCE, dayUniforms } from '@/lib/material/day-shader';
import { hourTone } from '@/lib/material/day-hours';
import { GLASS_SKSL_SOURCE, glassUniforms } from '@/lib/material/glass-shader';
import { inkOf } from '@/lib/material/ink';
import { KEY_SKSL_SOURCE, keyUniforms } from '@/lib/material/key-shader';
import { TUBE_SKSL_SOURCE, tubeUniforms } from '@/lib/material/tube-shader';

// The line's shader lives beside its components; only the text and its numbers are read here.
jest.mock('@shopify/react-native-skia', () => ({}));
jest.mock('react-native-reanimated', () => ({ Easing: { out: () => null, inOut: () => null, cubic: null } }));

declare const __dirname: string;

type Kit = {
  RuntimeEffect: {
    Make(source: string, onError: (error: string) => void): { getUniformCount(): number; getUniformName(index: number): string } | null;
  };
};

async function loadKit(): Promise<Kit> {
  // jest-expo's TextDecoder cannot decode the UTF-16 CanvasKit's loader needs; Node's own can.
  const { TextDecoder } = jest.requireActual('util') as { TextDecoder: unknown };
  (globalThis as { TextDecoder: unknown }).TextDecoder = TextDecoder;
  const path = jest.requireActual('path') as { join(...parts: string[]): string };
  const dir = path.join(__dirname, '..', 'node_modules', 'canvaskit-wasm', 'bin', 'full');
  const init = jest.requireActual(path.join(dir, 'canvaskit.js')) as (options: { locateFile(file: string): string }) => Promise<Kit>;
  return init({ locateFile: (file) => path.join(dir, file) });
}

const ink = inkOf({ from: '#8f9bff', to: '#2b32a8' });

test('every shader compiles and its numbers are named in the order it declares them', async () => {
  const kit = await loadKit();
  const cases: [string, Record<string, unknown>][] = [
    [GLASS_SKSL_SOURCE, glassUniforms({ part: 'body', ink, x: 50, y: 90, width: 60, height: 140, level: 0.4, mark: 0.5, seed: 0.2, timeSec: 3, glow: 1, scale: 2 })],
    [TUBE_SKSL_SOURCE, tubeUniforms({ ink, width: 160, height: 33, thick: 17, inset: 8, level: 0.4, mark: 0, seed: 0.2, timeSec: 3, scale: 2 })],
    [KEY_SKSL_SOURCE, keyUniforms({ ink, width: 180, height: 138, on: 1, down: false, scale: 2 })],
    [DAY_SKSL_SOURCE, dayUniforms({ part: 'body', x: 100, y: 100, radius: 70, thick: 20, now: 0.6, timeSec: 3, reach: 100, scale: 2 })],
  ];
  for (const [source, uniforms] of cases) {
    let error = '';
    const effect = kit.RuntimeEffect.Make(source, (message: string) => { error = message; });
    expect(error).toBe('');
    const declared = Array.from({ length: effect!.getUniformCount() }, (_, index) => effect!.getUniformName(index));
    expect(Object.keys(uniforms)).toEqual(declared);
  }
});

test('the day has a colour for every hour, and midnight meets itself', () => {
  expect(hourTone(24)).toEqual(hourTone(0));
  for (let hour = 0; hour <= 24; hour += 0.5) expect(hourTone(hour).from).toMatch(/^#[0-9a-f]{6}$/i);
});

test('the line compiles, and its light is gone before the edge of its canvas', async () => {
  const kit = (await loadKit()) as unknown as {
    RuntimeEffect: { Make(source: string, onError: (error: string) => void): { makeShader(numbers: number[]): object } | null };
    MakeSurface(width: number, height: number): {
      getCanvas(): { drawRect(rect: Float32Array, paint: object): void; readPixels(x: number, y: number, info: object): Uint8Array };
    };
    Paint: new () => { setShader(shader: object): void };
    XYWHRect(x: number, y: number, width: number, height: number): Float32Array;
    ColorType: { RGBA_8888: unknown };
    AlphaType: { Premul: unknown };
    ColorSpace: { SRGB: unknown };
  };
  let error = '';
  const effect = kit.RuntimeEffect.Make(LINE_SKSL_SOURCE, (message) => { error = message; });
  expect(error).toBe('');
  const height = 60;
  const width = LINE_THICK + 2 * LINE_BLEED;
  const tall = height + 2 * LINE_BLEED;
  const surface = kit.MakeSurface(width, tall);
  const paint = new kit.Paint();
  const frame = { width: LINE_THICK, height, stops: [{ at: 0, ink }, { at: 1, ink }], timeSec: 1, scale: 1 };
  paint.setShader(effect!.makeShader(Object.values(lineUniforms(frame)).flat() as number[]));
  const canvas = surface.getCanvas();
  canvas.drawRect(kit.XYWHRect(0, 0, width, tall), paint);
  const pixels = canvas.readPixels(0, 0, { width, height: tall, colorType: kit.ColorType.RGBA_8888, alphaType: kit.AlphaType.Premul, colorSpace: kit.ColorSpace.SRGB });
  const alpha = (x: number, y: number) => pixels[(y * width + x) * 4 + 3];
  const edge = [
    ...Array.from({ length: width }, (_, x) => Math.max(alpha(x, 0), alpha(x, tall - 1))),
    ...Array.from({ length: tall }, (_, y) => Math.max(alpha(0, y), alpha(width - 1, y))),
  ];
  // 255ths: a step this small cannot be seen against the page.
  expect(Math.max(...edge)).toBeLessThanOrEqual(3);
  // Still a halo beside the tube.
  expect(alpha(Math.round(LINE_BLEED / 2), Math.round(tall / 2))).toBeGreaterThan(8);
});
