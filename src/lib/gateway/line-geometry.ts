/** Where the line's cables run, in the drawing's own units (viewBox `14 0 350 178`). */
export type Point = { x: number; y: number };
export type CableName = 'phone' | 'pc' | 'direct';
type Pair = readonly [number, number];

/** Each cable as one cubic curve: its start, its two handles, its end. */
export const CABLES: Record<CableName, readonly [Pair, Pair, Pair, Pair]> = {
  phone: [[87, 88], [104, 130], [142, 130], [158, 92]],
  pc: [[192, 92], [206, 130], [232, 128], [247, 82]],
  direct: [[87, 88], [130, 146], [206, 146], [247, 82]],
};

export function cablePath(cable: CableName): string {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = CABLES[cable];
  return `M${x0} ${y0}C${x1} ${y1} ${x2} ${y2} ${x3} ${y3}`;
}

const SAMPLES = 200;

function at([a, b, c, d]: readonly [Pair, Pair, Pair, Pair], t: number): Point {
  const u = 1 - t;
  const blend = (axis: 0 | 1) =>
    u * u * u * a[axis] + 3 * u * u * t * b[axis] + 3 * u * t * t * c[axis] + t * t * t * d[axis];
  return { x: blend(0), y: blend(1) };
}

/** `count` points (two or more) evenly spaced along a cable, both ends included. */
export function cablePoints(cable: CableName, count: number): Point[] {
  const curve = CABLES[cable];
  const samples = Array.from({ length: SAMPLES + 1 }, (_, i) => at(curve, i / SAMPLES));
  const along = [0];
  for (let i = 1; i <= SAMPLES; i += 1) {
    along.push(along[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y));
  }
  let i = 1;
  return Array.from({ length: count }, (_, index) => {
    if (index === 0) return samples[0];
    if (index === count - 1) return samples[SAMPLES];
    const want = (along[SAMPLES] * index) / (count - 1);
    while (along[i] < want) i += 1;
    const part = (want - along[i - 1]) / (along[i] - along[i - 1]);
    return {
      x: samples[i - 1].x + (samples[i].x - samples[i - 1].x) * part,
      y: samples[i - 1].y + (samples[i].y - samples[i - 1].y) * part,
    };
  });
}
