/**
 * Generates assets/images/stone-fields.png — the measured edge and dome of all
 * ten Bot forms, which the stone shader lights (src/lib/avatar/stone-shader.ts).
 *
 * Deterministic: the picture depends only on src/lib/avatar/forms.ts and
 * stone-fields.ts. Run it again whenever a form changes:
 *   npx tsx scripts/gen-stone-fields.mts
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AVATAR_FORMS, FORM_GEOMETRY } from '../src/lib/avatar/forms';
import { STONE_CELL, STONE_SHEET, encodeDistance, measureForm, stoneCell } from '../src/lib/avatar/stone-fields';
import { encodePng } from './lib/png.mts';

const { width, height } = STONE_SHEET;
const rgba = Buffer.alloc(width * height * 4);
const signed = (v: number) => Math.round((Math.min(1, Math.max(-1, v)) * 0.5 + 0.5) * 255);
const unit = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);

for (const form of AVATAR_FORMS) {
  const fields = measureForm(FORM_GEOMETRY[form].body);
  for (const row of ['edge', 'dome'] as const) {
    const cell = stoneCell(form, row);
    const field = fields[row];
    for (let y = 0; y < STONE_CELL; y += 1) {
      for (let x = 0; x < STONE_CELL; x += 1) {
        const from = (y * STONE_CELL + x) * 3;
        const to = ((cell.y + y) * width + cell.x + x) * 4;
        rgba[to] = signed(field[from]);
        rgba[to + 1] = signed(field[from + 1]);
        rgba[to + 2] = row === 'edge' ? encodeDistance(field[from + 2]) : unit(field[from + 2]);
        // Opaque, so no platform's premultiplied alpha can bend the numbers.
        rgba[to + 3] = 255;
      }
    }
  }
}

const png = encodePng(width, height, rgba);
const out = resolve(dirname(fileURLToPath(import.meta.url)), '../assets/images/stone-fields.png');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`wrote ${out} (${width}x${height}, ${png.length} bytes, sha256 ${createHash('sha256').update(png).digest('hex').slice(0, 16)})`);
