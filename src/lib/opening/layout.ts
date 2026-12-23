/** The header row above the Bot. */
const HEADER = 64;
/** Under this much room, the Bot stands alone. */
const ROOM_FOR_WORDS = 285;
const SMALLEST = 36;
const LARGEST = 106;
/** The words start this far below the Bot's centre, in Bot sizes. */
export const WORDS_BELOW = 0.98;

export type OpeningLayout = {
  size: number;
  /** From the top of the screen. */
  centreY: number;
  showText: boolean;
};

/**
 * Where the opening's Bot stands and how big it is. `textBlock` is the
 * measured height of the words under it, so large text is counted. When the
 * words would run into the composer they are left out, not squeezed.
 */
export function openingLayout(input: {
  width: number;
  /** The top of the composer, or of whatever stands on it. */
  dockTop: number;
  topInset: number;
  textBlock: number;
}): OpeningLayout {
  const top = input.topInset + HEADER;
  const room = Math.max(0, input.dockTop - top);
  const place = (text: boolean): OpeningLayout => {
    const size = Math.min(LARGEST, Math.max(SMALLEST, Math.min(input.width * 0.244, room * (text ? 0.22 : 0.268))));
    const block = size * 1.4 + (text ? input.textBlock : 0);
    return { size, centreY: top + Math.max(6, (room - block) * 0.52) + size / 2, showText: text };
  };
  if (room > ROOM_FOR_WORDS) {
    const withText = place(true);
    if (withText.centreY + withText.size * WORDS_BELOW + input.textBlock <= input.dockTop) return withText;
  }
  return place(false);
}
