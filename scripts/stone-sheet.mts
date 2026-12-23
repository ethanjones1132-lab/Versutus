/**
 * Draws a contact sheet of the Bot stones with the exact shader the phone runs,
 * for looking at: every form across the top, a tone to each row, on the stage's
 * black, then the same forms at the sizes lists use.
 *
 *   npx tsx scripts/stone-sheet.mts <out.png> [tones, default 0-9]
 *
 * It draws on the CPU, about 20 s a tone: do two or three tones a run, side by side.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AVATAR_FORMS, FORM_GEOMETRY } from '../src/lib/avatar/forms';
import { STONE_SHADER_SKSL, stoneSkin, stoneUniforms } from '../src/lib/avatar/stone-shader';
import { BOT_CREST_TONES } from '../src/lib/bot-avatar';

const [out, range = '0-9'] = process.argv.slice(2);
if (!out) throw new Error('usage: npx tsx scripts/stone-sheet.mts <out.png> [0-9]');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const kit = join(root, 'node_modules', 'canvaskit-wasm', 'bin', 'full');
const ck = await createRequire(import.meta.url)(join(kit, 'canvaskit.js'))({ locateFile: (file: string) => join(kit, file) });
const effect = ck.RuntimeEffect.Make(STONE_SHADER_SKSL, (error: string) => {
  throw new Error(error);
});
const fields = ck
  .MakeImageFromEncoded(readFileSync(join(root, 'assets', 'images', 'stone-fields.png')))
  .makeShaderOptions(ck.TileMode.Clamp, ck.TileMode.Clamp, ck.FilterMode.Linear, ck.MipmapMode.None);

const [from, to = from] = range.split('-').map(Number);
const tones = BOT_CREST_TONES.slice(from, to + 1);
const STONE = 264;
const CELL = 340;
const ICONS = [96, 42, 30];
const width = CELL * AVATAR_FORMS.length;
const height = CELL * tones.length + ICONS.reduce((sum, size) => sum + size + 24, 24);
const surface = ck.MakeSurface(width, height);
const canvas = surface.getCanvas();
canvas.clear(ck.Color(11, 10, 14, 1));

function draw(form: (typeof AVATAR_FORMS)[number], tone: (typeof tones)[number], x: number, y: number, size: number): void {
  const base = { skin: stoneSkin(form, tone), timeSec: 41.5, tilt: [0, 0] as const, on: 1, lift: 0, joy: 0, floor: 0, halo: 0 };
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  canvas.save();
  canvas.translate(x, y);
  canvas.scale(size / 100, size / 100);
  paint.setShader(effect.makeShaderWithChildren(stoneUniforms({ ...base, part: 'body', origin: [0, 0], size: 100, pixel: 1 / size }), [fields]));
  canvas.drawPath(ck.Path.MakeFromSVGString(FORM_GEOMETRY[form].body), paint);
  canvas.restore();
}

const started = Date.now();
AVATAR_FORMS.forEach((form, column) => {
  tones.forEach((tone, row) => {
    const pad = (CELL - STONE) / 2;
    draw(form, tone, column * CELL + pad, row * CELL + pad, STONE);
  });
  let y = CELL * tones.length + 24;
  for (const size of ICONS) {
    draw(form, BOT_CREST_TONES[column % BOT_CREST_TONES.length], column * CELL + (CELL - size) / 2, y, size);
    y += size + 24;
  }
});
const image = surface.makeImageSnapshot();
writeFileSync(out, image.encodeToBytes());
console.log(`wrote ${out} (${width}x${height}) in ${((Date.now() - started) / 1000).toFixed(1)} s`);
