// ─── The pace of a live reply ──────────────────────────────────────
// Words arrive in bursts; they are shown at a steady pace instead, and cut only
// where reading can stop. Pure: the hook keeps the clock.

const SLOWEST = 60;
const FASTEST = 600;
/** The longest anything waits, and what that allows to be waiting at full speed. */
const MAX_BEHIND_MS = 800;
const MAX_WAITING = (FASTEST * MAX_BEHIND_MS) / 1000;
/** A word longer than this may be cut between its letters. */
const LONG_WORD = 24;

/** Characters to show `dtMs` after `state`, of `total` that have arrived. */
export function nextShown(state: { shown: number }, total: number, dtMs: number, ended: boolean): number {
  const waiting = total - state.shown;
  if (ended || waiting <= 0) return total;
  const rate = Math.min(FASTEST, Math.max(SLOWEST, waiting * 2));
  return Math.min(total, Math.max(state.shown + (rate * dtMs) / 1000, total - MAX_WAITING));
}

/** How much of the text arrived long enough ago that it must be on screen. */
export function dueBy(arrivals: readonly { at: number; total: number }[], now: number): number {
  let due = 0;
  for (const arrival of arrivals) if (arrival.at <= now - MAX_BEHIND_MS) due = arrival.total;
  return due;
}

/** Whether `at` falls between two letters as a reader sees them. */
function betweenLetters(text: string, at: number): boolean {
  const unit = text.charCodeAt(at);
  if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  if (text.charCodeAt(at - 1) === 0x200d) return false;
  const point = text.codePointAt(at)!;
  // Joiner, variation selectors, combining marks, skin tones, tag characters.
  if (
    point === 0x200d ||
    (point >= 0xfe00 && point <= 0xfe0f) ||
    (point >= 0x300 && point <= 0x36f) ||
    (point >= 0x1f3fb && point <= 0x1f3ff) ||
    (point >= 0xe0020 && point <= 0xe007f)
  ) {
    return false;
  }
  if (point >= 0x1f1e6 && point <= 0x1f1ff) {
    // A flag is a pair: an odd number of these before means `at` is its second half.
    let before = 0;
    for (let i = at - 2; i >= 0; i -= 2) {
      const earlier = text.codePointAt(i)!;
      if (earlier < 0x1f1e6 || earlier > 0x1f1ff) break;
      before += 1;
    }
    return before % 2 === 0;
  }
  return true;
}

const LINK = /!?\[[^\]\n]*\]\([^)\n]*\)/g;
const FENCE_LINE = /^[ \t]*(```|~~~)[^\n]*/gm;

/** The last place at or before `at` where the text may stop. */
export function snapCut(text: string, at: number): number {
  if (at >= text.length) return text.length;
  if (at <= 0) return 0;
  let cut = at;
  if (!/\s/.test(text[cut - 1]) && !/\s/.test(text[cut])) {
    let start = cut;
    while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
    if (cut - start <= LONG_WORD) cut = start;
  }
  while (cut > 0 && !betweenLetters(text, cut)) cut -= 1;
  for (const match of text.matchAll(LINK)) {
    if (cut > match.index && cut < match.index + match[0].length) cut = match.index;
  }
  for (const match of text.matchAll(FENCE_LINE)) {
    if (cut > match.index && cut <= match.index + match[0].length) cut = match.index;
  }
  return cut;
}
