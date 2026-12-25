/**
 * Draws the plans' glasses, a limit bar, the day ring and Tools' keys with the exact
 * shaders the phone runs, for looking at.
 *
 *   npx tsx scripts/material-sheet.mts <out.png>
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DAY_SKSL_SOURCE, dayUniforms } from '../src/lib/material/day-shader';
import { GLASS_SKSL_SOURCE, glassUniforms } from '../src/lib/material/glass-shader';
import { inkOf } from '../src/lib/material/ink';
import { KEY_SKSL_SOURCE, KEY_UNIT, keyUniforms } from '../src/lib/material/key-shader';
import { TUBE_SKSL_SOURCE, tubeUniforms } from '../src/lib/material/tube-shader';
import { planInkHex } from '../src/lib/usage/plan-look';

const [out] = process.argv.slice(2);
if (!out) throw new Error('usage: npx tsx scripts/material-sheet.mts <out.png>');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const kit = join(root, 'node_modules', 'canvaskit-wasm', 'bin', 'full');
const ck = await createRequire(import.meta.url)(join(kit, 'canvaskit.js'))({ locateFile: (file: string) => join(kit, file) });
const make = (source: string) =>
  ck.RuntimeEffect.Make(source, (error: string) => {
    throw new Error(error);
  });
const effects = { glass: make(GLASS_SKSL_SOURCE), tube: make(TUBE_SKSL_SOURCE), day: make(DAY_SKSL_SOURCE), key: make(KEY_SKSL_SOURCE) };
const SCALE = 2;
const surface = ck.MakeSurface(786 * SCALE, 550 * SCALE);
const canvas = surface.getCanvas();
canvas.clear(ck.Color(7, 7, 9, 1));
canvas.scale(SCALE, SCALE);

function draw(effect: typeof effects.day, uniforms: Record<string, unknown>, rect: number[]): void {
  const paint = new ck.Paint();
  paint.setShader(effect.makeShader(Object.values(uniforms).flat()));
  canvas.save();
  canvas.translate(rect[0], rect[1]);
  canvas.drawRect(ck.XYWHRect(0, 0, rect[2], rect[3]), paint);
  canvas.restore();
}

const plans = [
  { id: 'chatgpt', level: 0.1, mark: 0.27 },
  { id: 'opencode-go', level: 0.27, mark: 0.5 },
  { id: 'claude', level: 0.62, mark: 0.4 },
] as const;
for (const part of ['light', 'body'] as const) {
  plans.forEach(({ id, level, mark }, at) => {
    draw(
      effects.glass,
      glassUniforms({ part, ink: inkOf(planInkHex(id)), x: 73 + at * 123, y: 170, width: 96, height: 226, level, mark, seed: at * 3 + 0.6, timeSec: 12, glow: 1, scale: SCALE }),
      [0, 0, 393, 330],
    );
  });
  draw(effects.day, dayUniforms({ part, x: 590, y: 200, radius: 127, thick: 40, now: 14.17 / 24, timeSec: 12, reach: 195, scale: SCALE }), [0, 0, 786, 400]);
}
draw(
  effects.tube,
  tubeUniforms({ ink: inkOf(planInkHex('chatgpt')), width: 180, height: 34, thick: 17, inset: 8, level: 0.5, mark: 0.7, seed: 2, timeSec: 12, scale: SCALE }),
  [20, 345, 180, 34],
);
[
  { from: '#F190C8', to: '#8C2766', on: 1, down: false },
  { from: '#6FD2D8', to: '#12646E', on: 1, down: false },
  { from: '#62B6F2', to: '#1B5A90', on: 1.5, down: true },
  { from: '#777788', to: '#333344', on: 0, down: false },
].forEach(({ from, to, on, down }, at) => {
  const [width, height] = [182, 138];
  canvas.save();
  canvas.translate(20 + at * 188, 405);
  canvas.scale(KEY_UNIT, KEY_UNIT);
  draw(effects.key, keyUniforms({ ink: inkOf({ from, to }), width, height, on, down, scale: SCALE }), [0, 0, width / KEY_UNIT, height / KEY_UNIT]);
  canvas.restore();
});

writeFileSync(out, surface.makeImageSnapshot().encodeToBytes());
console.log(`wrote ${out}`);
