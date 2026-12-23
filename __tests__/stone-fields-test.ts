import { AVATAR_FORMS, FORM_GEOMETRY } from '@/lib/avatar/forms';
import {
  STONE_CELL,
  STONE_PAD,
  decodeDistance,
  encodeDistance,
  flattenPath,
  measureForm,
  stoneCell,
} from '@/lib/avatar/stone-fields';

/** The texel nearest a point given as a fraction of the form's box. */
function at(field: Float32Array, x: number, y: number): [number, number, number] {
  const texel = (v: number) => Math.round(((v + STONE_PAD) / (1 + STONE_PAD * 2)) * STONE_CELL - 0.5);
  const i = (texel(y) * STONE_CELL + texel(x)) * 3;
  return [field[i], field[i + 1], field[i + 2]];
}

test('every form flattens to a closed outline inside the box', () => {
  for (const form of AVATAR_FORMS) {
    const points = flattenPath(FORM_GEOMETRY[form].body);
    expect(points.length).toBeGreaterThan(24);
    for (const [x, y] of points) {
      expect(x).toBeGreaterThan(-2);
      expect(x).toBeLessThan(102);
      expect(y).toBeGreaterThan(-2);
      expect(y).toBeLessThan(102);
    }
  }
});

test('an arc is followed, not cut across', () => {
  for (const [x, y] of flattenPath(FORM_GEOMETRY.orb.body)) {
    expect(Math.abs(Math.hypot(x - 50, y - 50) - 50)).toBeLessThan(0.05);
  }
});

test('an unknown path command throws instead of drawing a wrong stone', () => {
  expect(() => flattenPath('M0 0S1 1 2 2Z')).toThrow('S');
});

test('distance is positive inside, negative outside, and points outward', () => {
  const { edge } = measureForm(FORM_GEOMETRY.orb.body);
  const [dx, , d] = at(edge, 0.9, 0.5);
  expect(dx).toBeGreaterThan(0.95);
  expect(d).toBeCloseTo(0.1, 1);
  const outside = at(edge, -0.06, 0.5);
  expect(outside[2]).toBeLessThan(0);
  expect(outside[0]).toBeLessThan(-0.95);
});

test('the dome rises to the middle and leans outward on the way', () => {
  const { dome } = measureForm(FORM_GEOMETRY.orb.body);
  expect(at(dome, 0.5, 0.5)[2]).toBeGreaterThan(at(dome, 0.85, 0.5)[2]);
  expect(at(dome, 0.85, 0.5)[0]).toBeGreaterThan(0.3);
  expect(at(dome, 0.15, 0.5)[0]).toBeLessThan(-0.3);
});

test('a stored distance is within a thousandth of the real one', () => {
  for (const v of [-0.1, 0, 0.082, 0.22]) {
    expect(Math.abs(decodeDistance(encodeDistance(v)) - v)).toBeLessThan(0.001);
  }
});

test('no two cells share a pixel', () => {
  const seen = new Set(
    AVATAR_FORMS.flatMap((form) =>
      (['edge', 'dome'] as const).map((row) => {
        const cell = stoneCell(form, row);
        return `${cell.x}:${cell.y}:${cell.size}`;
      }),
    ),
  );
  expect(seen.size).toBe(20);
});
