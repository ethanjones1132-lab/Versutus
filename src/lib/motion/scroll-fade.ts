/**
 * Spread on a page's scroll view. Its content dissolves where it meets the
 * header and the tab bar, and only while there is more beyond that edge.
 *
 * It is the content that fades, never a shade painted over it: the stage behind
 * has a colour of its own, and any shade shows on it as a box. Android only;
 * elsewhere the content ends at the edge.
 */
export const SCROLL_FADE = { fadingEdgeLength: { start: 28, end: 28 } } as const;
