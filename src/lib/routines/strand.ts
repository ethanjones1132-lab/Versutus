/**
 * Where each Bot stands on the strand.
 * One is centred. Two take the outer places of the three. Three match the
 * picture at 346 dp wide. Four or more sit in a row that scrolls.
 * The same Bot twice in a row is one figure.
 */

export type StrandFigure = {
  id: string;
  x: number;
  y: number;
  size: number;
};

export type StrandLayout = {
  width: number;
  height: number;
  figures: StrandFigure[];
  /** Through the centres. Absent when there is nothing to join. */
  path: string | null;
  scroll: boolean;
};

const BOX = 346;
const HEIGHT = 118;
const SIZE = 68;
const MANY = 48;
const GAP = 16;
const THREE_X = [42, 139, 236] as const;
const THREE_Y = [36, 8, 36] as const;

function place(value: number): number {
  return Math.round(value * 10) / 10;
}

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** Drop a Bot that is the same as the one just before it. */
export function collapseStrand(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const trimmed = id.trim();
    if (!trimmed || out[out.length - 1] === trimmed) continue;
    out.push(trimmed);
  }
  return out;
}

function curve(figures: readonly StrandFigure[]): string {
  const scale = figures[0].size / SIZE;
  const center = (figure: StrandFigure) => ({
    x: figure.x + figure.size / 2,
    y: figure.y + figure.size / 2,
  });
  const points = figures.map(center);
  const [first, second, third] = points;
  const lead = `M${num(first.x)},${num(first.y)} C${num(first.x + 50 * scale)},${num(first.y + 46 * scale)} ${num(second.x - 50 * scale)},${num(second.y + 50 * scale)} ${num(second.x)},${num(second.y)}`;
  if (!third) return lead;
  return `${lead} S${num(third.x - 46 * scale)},${num(third.y + 50 * scale)} ${num(third.x)},${num(third.y)}`;
}

export function strandLayout(input: { bots: readonly string[]; width: number }): StrandLayout {
  const bots = collapseStrand(input.bots);
  const width = Math.max(1, input.width);
  if (bots.length >= 4) {
    const y = (HEIGHT - MANY) / 2;
    const figures = bots.map((id, index) => ({
      id,
      x: index * (MANY + GAP),
      y,
      size: MANY,
    }));
    const content = bots.length * MANY + (bots.length - 1) * GAP;
    return {
      width: Math.max(width, content),
      height: HEIGHT,
      figures,
      path: null,
      scroll: true,
    };
  }
  const scale = width / BOX;
  const slots = bots.length === 2
    ? [{ x: THREE_X[0], y: THREE_Y[0] }, { x: THREE_X[2], y: THREE_Y[2] }]
    : bots.length === 1
      ? [{ x: (BOX - SIZE) / 2, y: (HEIGHT - SIZE) / 2 }]
      : THREE_X.map((x, index) => ({ x, y: THREE_Y[index] }));
  const figures = bots.map((id, index) => ({
    id,
    x: place((slots[index]?.x ?? 0) * scale),
    y: place((slots[index]?.y ?? 0) * scale),
    size: place(SIZE * scale),
  }));
  return {
    width,
    height: place(HEIGHT * scale),
    figures,
    path: figures.length >= 2 ? curve(figures) : null,
    scroll: false,
  };
}
