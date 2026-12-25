// ─── Where the activity block sits in the reply ─────────────────────
// The assistant bubble carries two kinds of content: the words the model wrote
// (`text`) and the activity block (thinking + tool cards). The block is one
// quiet expandable line, so it cannot be split into several cards — but it also
// must not jump above words that were written before it existed. A fast turn
// that streamed "Let me check." → a shell call → "All good." used to render the
// card first and both sentences below it, i.e. out of order.
//
// `ChatMessage.activityAnchor` records the text length at the moment the block
// first held anything, so this fold can keep the earlier text ABOVE the block
// and the later text below it. Everything here is pure; the bubble renders what
// it returns and nothing else.

/** A reply body split around the activity block's place in arrival order. */
export type ActivitySplit = {
  /** Text written before the block appeared, rendered above it. */
  before: string;
  /** Text written after it, rendered below it (the body, in the usual place). */
  after: string;
};

/** An odd number of fence lines means a code block the text has not closed. */
const FENCE_LINE = /^[ \t]*(?:```|~~~)/gm;

function hasUnclosedFence(text: string): boolean {
  const fences = text.match(FENCE_LINE);
  return fences !== null && fences.length % 2 === 1;
}

/**
 * Split a reply body around its activity anchor.
 *
 * The cut is at the recorded moment, even mid-line: a reply that wrote
 * "Let me check.", ran a tool and went on without a line break still reads in
 * the order it happened. The one place it does not cut is inside an open code
 * fence, where each half would parse as broken code; the body then stays whole.
 *
 * `before` is empty when there is nothing honestly above the block: no anchor
 * (history rows, command turns), an anchor at the very start, or an anchor past
 * the end (a settled turn whose text was replaced wholesale).
 */
export function splitBodyAroundActivity(
  text: string,
  anchor: number | undefined,
): ActivitySplit {
  const whole: ActivitySplit = { before: '', after: text };
  if (!text) return whole;
  if (anchor === undefined || !Number.isFinite(anchor)) return whole;

  const cut = Math.floor(anchor);
  if (cut <= 0 || cut > text.length) return whole;

  const before = text.slice(0, cut);
  const after = text.slice(cut);
  if (!before.trim() || hasUnclosedFence(before) || hasUnclosedFence(after)) return whole;

  return { before, after };
}
