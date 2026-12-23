/**
 * What the stone shader needs to know about each form, measured once.
 *
 * Every silhouette in forms.ts becomes two small fields: how far each point is
 * from the edge and which way the edge lies, and how the surface domes over the
 * outline. `scripts/gen-stone-fields.mts` runs this at build time and packs all
 * ten forms into one image, so the phone measures nothing; the shader reads the
 * cells back through the same constants.
 *
 * Pure maths, no renderer. Fields are in units of the form's box: 0 to 1, with
 * a margin round it for what falls just outside the stone.
 */

import { AVATAR_FORMS, type AvatarForm } from './forms';

/** Texels along one side of a form's cell. */
export const STONE_CELL = 144;
/** Margin round the box, as a fraction of it. */
export const STONE_PAD = 0.1;
/** The distances one byte spans: enough for the bevel, the glow inside and the reflection. */
export const DIST_MIN = -0.1;
export const DIST_MAX = 0.22;

export const STONE_SHEET = { width: STONE_CELL * AVATAR_FORMS.length, height: STONE_CELL * 2 } as const;

type Pt = [number, number];
type Field = Float32Array;

export function encodeDistance(value: number): number {
  const t = (value - DIST_MIN) / (DIST_MAX - DIST_MIN);
  return Math.round(Math.min(1, Math.max(0, t)) * 255);
}

export function decodeDistance(byte: number): number {
  return DIST_MIN + (byte / 255) * (DIST_MAX - DIST_MIN);
}

/** Where a form's cell sits on the sheet: forms left to right, edges above domes. */
export function stoneCell(form: AvatarForm, row: 'edge' | 'dome'): { x: number; y: number; size: number } {
  return { x: AVATAR_FORMS.indexOf(form) * STONE_CELL, y: row === 'edge' ? 0 : STONE_CELL, size: STONE_CELL };
}

const ARITY: Record<string, number> = { M: 2, L: 2, Q: 4, C: 6, A: 7, Z: 0 };
/** Longest straight step along a curve, in the path's own units. */
const STEP = 1.5;

/** An SVG arc as centre and angles (the implementation notes' F.6.5). */
function arcPoints(from: Pt, args: number[]): Pt[] {
  const [rxIn, ryIn, turn, large, sweep, x2, y2] = args;
  const phi = (turn * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from[0] - x2) / 2;
  const dy = (from[1] - y2) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const grow = Math.max(1, Math.sqrt((x1 / rxIn) ** 2 + (y1 / ryIn) ** 2));
  const rx = rxIn * grow;
  const ry = ryIn * grow;
  const under = (rx * ry) ** 2 - (rx * y1) ** 2 - (ry * x1) ** 2;
  const k = Math.sqrt(Math.max(0, under) / ((rx * y1) ** 2 + (ry * x1) ** 2)) * (large === sweep ? -1 : 1);
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (from[0] + x2) / 2;
  const cy = sin * cx1 + cos * cy1 + (from[1] + y2) / 2;
  const start = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx);
  let delta = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - start;
  if (sweep && delta < 0) delta += Math.PI * 2;
  if (!sweep && delta > 0) delta -= Math.PI * 2;
  const steps = Math.max(2, Math.ceil((Math.abs(delta) * Math.max(rx, ry)) / STEP));
  return Array.from({ length: steps }, (_, i) => {
    const a = start + (delta * (i + 1)) / steps;
    const px = rx * Math.cos(a);
    const py = ry * Math.sin(a);
    return [cos * px - sin * py + cx, sin * px + cos * py + cy] as Pt;
  });
}

/** A Bézier of any degree, sampled in steps no longer than STEP. */
function curvePoints(controls: Pt[]): Pt[] {
  let reach = 0;
  for (let i = 1; i < controls.length; i += 1) {
    reach += Math.hypot(controls[i][0] - controls[i - 1][0], controls[i][1] - controls[i - 1][1]);
  }
  const steps = Math.max(2, Math.ceil(reach / STEP));
  return Array.from({ length: steps }, (_, i) => {
    const t = (i + 1) / steps;
    let row = controls;
    while (row.length > 1) {
      const above = row;
      row = above.slice(1).map((p, j) => [above[j][0] + (p[0] - above[j][0]) * t, above[j][1] + (p[1] - above[j][1]) * t] as Pt);
    }
    return row[0];
  });
}

/** A closed path as points. Only the commands forms.ts writes; any other is refused by name. */
export function flattenPath(d: string): Pt[] {
  const points: Pt[] = [];
  for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const arity = ARITY[command];
    if (arity === undefined) throw new Error(`stone outline: unsupported path command ${command}`);
    const values = (rest.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    for (let i = 0; arity > 0 && i < values.length; i += arity) {
      const args = values.slice(i, i + arity);
      const from = points[points.length - 1];
      if (command === 'M' || command === 'L') points.push([args[0], args[1]]);
      else if (command === 'A') points.push(...arcPoints(from, args));
      else {
        const controls: Pt[] = [from];
        for (let j = 0; j < arity; j += 2) controls.push([args[j], args[j + 1]]);
        points.push(...curvePoints(controls));
      }
    }
  }
  const [first, last] = [points[0], points[points.length - 1]];
  if (first && last && Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.01) points.pop();
  return points;
}

/** Which cells of an n-by-n raster of the padded box lie inside the outline. */
function insideMask(outline: readonly Pt[], n: number): Uint8Array {
  const mask = new Uint8Array(n * n);
  const span = 1 + STONE_PAD * 2;
  for (let y = 0; y < n; y += 1) {
    const py = ((y + 0.5) / n) * span - STONE_PAD;
    const crossings: number[] = [];
    for (let k = 0; k < outline.length; k += 1) {
      const a = outline[k];
      const b = outline[(k + 1) % outline.length];
      if (a[1] > py === b[1] > py) continue;
      crossings.push(a[0] + ((py - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    crossings.sort((a, b) => a - b);
    for (let x = 0; x < n; x += 1) {
      const px = ((x + 0.5) / n) * span - STONE_PAD;
      let passed = 0;
      while (passed < crossings.length && crossings[passed] < px) passed += 1;
      mask[y * n + x] = passed % 2;
    }
  }
  return mask;
}

/** Coarse-to-fine grids for the dome: size, and how many relaxation passes. */
const DOME_LEVELS = [
  [26, 90],
  [52, 70],
  [104, 60],
] as const;

/** A soap film over the outline: the height of a surface pulled tight and lifted evenly. */
function filmOver(outline: readonly Pt[]): { size: number; height: Field } {
  let height: Field | null = null;
  let size = 0;
  for (const [n, passes] of DOME_LEVELS) {
    const mask = insideMask(outline, n);
    const step = (1 + STONE_PAD * 2) / n;
    const next: Field = new Float32Array(n * n);
    if (height) {
      for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) next[y * n + x] = height[(y >> 1) * size + (x >> 1)];
    }
    for (let pass = 0; pass < passes; pass += 1) {
      for (let y = 1; y < n - 1; y += 1) {
        for (let x = 1; x < n - 1; x += 1) {
          const i = y * n + x;
          if (!mask[i]) {
            next[i] = 0;
            continue;
          }
          const settled = (next[i - 1] + next[i + 1] + next[i - n] + next[i + n] + 4 * step * step) / 4;
          next[i] += (settled - next[i]) * 1.85;
        }
      }
    }
    height = next;
    size = n;
  }
  return { size, height: height as Field };
}

/**
 * Both fields for one outline, three numbers a texel:
 *  - edge: the direction out (x, y) and the distance in, negative outside;
 *  - dome: the surface normal's lean (x, y) and its height.
 */
export function measureForm(d: string): { edge: Field; dome: Field } {
  const outline = flattenPath(d).map(([x, y]) => [x / 100, y / 100] as Pt);
  const n = STONE_CELL;
  const span = 1 + STONE_PAD * 2;

  const mask = insideMask(outline, n);
  const edge: Field = new Float32Array(n * n * 3);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const px = ((x + 0.5) / n) * span - STONE_PAD;
      const py = ((y + 0.5) / n) * span - STONE_PAD;
      let best = Infinity;
      let bx = 0;
      let by = 0;
      for (let k = 0; k < outline.length; k += 1) {
        const a = outline[k];
        const b = outline[(k + 1) % outline.length];
        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        const t = Math.min(1, Math.max(0, ((px - a[0]) * ex + (py - a[1]) * ey) / (ex * ex + ey * ey + 1e-12)));
        const dx = a[0] + ex * t - px;
        const dy = a[1] + ey * t - py;
        const d2 = dx * dx + dy * dy;
        if (d2 < best) {
          best = d2;
          bx = dx;
          by = dy;
        }
      }
      const distance = Math.sqrt(best) || 1e-6;
      const sign = mask[y * n + x] ? 1 : -1;
      edge.set([(bx / distance) * sign, (by / distance) * sign, distance * sign], (y * n + x) * 3);
    }
  }

  const film = filmOver(outline);
  const m = film.size;
  const lean: Field = new Float32Array(m * m * 3);
  const step = span / m;
  for (let y = 1; y < m - 1; y += 1) {
    for (let x = 1; x < m - 1; x += 1) {
      const i = y * m + x;
      const gx = (film.height[i + 1] - film.height[i - 1]) / (4 * step);
      const gy = (film.height[i + m] - film.height[i - m]) / (4 * step);
      const rise = Math.sqrt(Math.max(film.height[i], 0));
      const length = Math.hypot(gx, gy, rise * 1.5 + 0.03);
      lean.set([-gx / length, -gy / length, rise], i * 3);
    }
  }
  const dome: Field = new Float32Array(n * n * 3);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const sx = Math.min(m - 1.001, Math.max(0, ((x + 0.5) / n) * m - 0.5));
      const sy = Math.min(m - 1.001, Math.max(0, ((y + 0.5) / n) * m - 0.5));
      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      const fx = sx - ix;
      const fy = sy - iy;
      for (let c = 0; c < 3; c += 1) {
        const v = (ox: number, oy: number) => lean[((iy + oy) * m + ix + ox) * 3 + c];
        dome[(y * n + x) * 3 + c] =
          (v(0, 0) * (1 - fx) + v(1, 0) * fx) * (1 - fy) + (v(0, 1) * (1 - fx) + v(1, 1) * fx) * fy;
      }
    }
  }
  return { edge, dome };
}
