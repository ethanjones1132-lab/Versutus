/** The glasses, tubes and day ring compile, and take exactly the numbers they are given. */
import { DAY_SKSL_SOURCE, dayUniforms } from '@/lib/material/day-shader';
import { hourTone } from '@/lib/material/day-hours';
import { GLASS_SKSL_SOURCE, glassUniforms } from '@/lib/material/glass-shader';
import { inkOf } from '@/lib/material/ink';
import { KEY_SKSL_SOURCE, keyUniforms } from '@/lib/material/key-shader';
import { TUBE_SKSL_SOURCE, tubeUniforms } from '@/lib/material/tube-shader';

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
