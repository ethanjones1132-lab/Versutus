/**
 * The phone's copy of a real terminal's screen (mode=pty).
 *
 * The Gate runs the emulator and sends the visible rows as runs of styled
 * text, only the rows that changed. This file keeps the latest picture, turns
 * a run's colours into ones the app can draw, and names the bytes each key
 * sends. It has no React in it so it can be tested on its own.
 */

/** One run of identically styled text; absent fields are the default. */
export type ScreenRun = {
  t: string;
  /** A palette index (0-255) or '#rrggbb'. */
  fg?: number | string;
  bg?: number | string;
  b?: 1;
  d?: 1;
  i?: 1;
  u?: 1;
  s?: 1;
  inv?: 1;
};

export type ScreenFrame = {
  full?: boolean;
  cols: number;
  rows: number;
  cursor: { x: number; y: number; visible: boolean };
  lines: { y: number; runs: ScreenRun[] }[];
  title?: string;
  alt?: 0 | 1;
};

export type ScreenModel = {
  cols: number;
  rows: number;
  lines: ScreenRun[][];
  cursor: { x: number; y: number; visible: boolean };
  alt: boolean;
  title: string;
};

export function emptyScreen(cols = 80, rows = 24): ScreenModel {
  return { cols, rows, lines: Array.from({ length: rows }, () => []), cursor: { x: 0, y: 0, visible: true }, alt: false, title: '' };
}

/** A new model with the frame applied; rows the frame does not name stay as they were. */
export function applyFrame(model: ScreenModel, frame: ScreenFrame): ScreenModel {
  const rows = Math.max(1, Math.min(500, Number(frame.rows) || model.rows));
  const cols = Math.max(1, Math.min(1000, Number(frame.cols) || model.cols));
  const lines = frame.full || rows !== model.rows
    ? Array.from({ length: rows }, (_, y) => (frame.full ? [] : model.lines[y] ?? []))
    : model.lines.slice();
  for (const line of frame.lines ?? []) {
    if (Number.isInteger(line.y) && line.y >= 0 && line.y < rows && Array.isArray(line.runs)) lines[line.y] = line.runs;
  }
  return {
    cols,
    rows,
    lines,
    cursor: frame.cursor ?? model.cursor,
    alt: frame.alt === 1,
    title: typeof frame.title === 'string' ? frame.title : model.title,
  };
}

/** Plain text of a row, for copy and for tests. */
export function rowText(runs: ScreenRun[]): string {
  return runs.map((run) => run.t).join('');
}

/**
 * Split a row so the cursor's cell is a run of its own, marked inverse, so the
 * renderer draws a block cursor without knowing about cursors. Past the row's
 * end it is padded with spaces.
 */
export function withCursor(runs: ScreenRun[], x: number): ScreenRun[] {
  const out: ScreenRun[] = [];
  let column = 0;
  let placed = false;
  for (const run of runs) {
    const chars = Array.from(run.t);
    if (!placed && x >= column && x < column + chars.length) {
      const offset = x - column;
      if (offset > 0) out.push({ ...run, t: chars.slice(0, offset).join('') });
      out.push({ ...run, t: chars[offset], inv: run.inv ? undefined : 1 });
      if (offset + 1 < chars.length) out.push({ ...run, t: chars.slice(offset + 1).join('') });
      placed = true;
    } else {
      out.push(run);
    }
    column += chars.length;
  }
  if (!placed) {
    if (x > column) out.push({ t: ' '.repeat(x - column) });
    out.push({ t: ' ', inv: 1 });
  }
  return out;
}

/** The 16 base colours, tuned to read on the app's dark surface. */
export const BASE_PALETTE = [
  '#1d1f21', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#c5c8c6',
  '#5c6370', '#ff7b86', '#b5e890', '#ffd68a', '#7cc4ff', '#de94f0', '#7fd3dc', '#ffffff',
];

/** xterm's 256-colour palette: 16 base, a 6x6x6 cube, then 24 greys. */
export function paletteColour(index: number): string {
  if (index < 16) return BASE_PALETTE[Math.max(0, index)];
  if (index < 232) {
    const n = index - 16;
    const level = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    const r = level(Math.floor(n / 36));
    const g = level(Math.floor(n / 6) % 6);
    const b = level(n % 6);
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }
  const grey = 8 + (index - 232) * 10;
  const hex = grey.toString(16).padStart(2, '0');
  return `#${hex}${hex}${hex}`;
}

export function runColour(value: number | string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') return /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
  return Number.isInteger(value) && value >= 0 && value < 256 ? paletteColour(value) : undefined;
}

/** Colours for a run, inverse and bold-brightening applied. */
export function runStyle(run: ScreenRun, defaults: { fg: string; bg: string }): { color: string; backgroundColor?: string } {
  let fgIndex = run.fg;
  // A bold base colour draws in its bright twin, as most terminals do.
  if (run.b && typeof fgIndex === 'number' && fgIndex < 8) fgIndex += 8;
  let fg = runColour(fgIndex) ?? defaults.fg;
  let bg = runColour(run.bg);
  if (run.inv) {
    const swap = fg;
    fg = bg ?? defaults.bg;
    bg = swap;
  }
  return bg ? { color: fg, backgroundColor: bg } : { color: fg };
}

/** What each key on the key bar sends. */
export const KEY_SEQUENCES = {
  esc: '\x1b',
  tab: '\t',
  enter: '\r',
  backspace: '\x7f',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  home: '\x1b[H',
  end: '\x1b[F',
  pageUp: '\x1b[5~',
  pageDown: '\x1b[6~',
} as const;

/** Ctrl with a key: Ctrl+C is 0x03, Ctrl+[ is Esc, anything else is sent as typed. */
export function ctrlChord(text: string): string {
  return Array.from(text).map((char) => {
    const upper = char.toUpperCase();
    const code = upper.charCodeAt(0);
    if (code >= 64 && code <= 95) return String.fromCharCode(code - 64);
    if (char === ' ') return '\x00';
    if (char === '?') return '\x7f';
    return char;
  }).join('');
}

/** Columns and rows that fit a box, for a monospace cell of this size. */
export function fitTerminal(width: number, height: number, cellWidth: number, cellHeight: number): { cols: number; rows: number } {
  const cols = Math.floor(Math.max(0, width) / Math.max(1, cellWidth));
  const rows = Math.floor(Math.max(0, height) / Math.max(1, cellHeight));
  return { cols: Math.max(20, Math.min(400, cols)), rows: Math.max(6, Math.min(200, rows)) };
}
