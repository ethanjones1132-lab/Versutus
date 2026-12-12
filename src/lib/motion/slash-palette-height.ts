// Palette list height — keeps the SectionList inside the sheet's shrunken
// maxHeight on a 640px phone with IME open.
//
// The palette lives inside BaseSheet whose ceiling is sheetMaxHeight().
// A fixed 380px list plus the search field exceeds that ceiling when the IME
// shrinks the sheet to ~300px, clipping the last section rows under the
// keyboard. Bounding the list to sheetMaxHeight minus chrome keeps it
// scrollable inside the sheet.

import { sheetListMaxHeight, type SheetListHeightInput } from './sheet-list-height';

export const PALETTE_LIST_MAX_HEIGHT = 380;
export const PALETTE_LIST_MIN_HEIGHT = 120;
// Header chrome inside the sheet that the list must leave room for:
// eyebrow row (~26) + title (~28) + search TextField (~48) + gaps/padding (~20) ≈ 122
// The estimate's whole value is the budget: the old 116 left the list 6px past
// the sheet edge, clipping its last row when the keyboard was open.
export const PALETTE_CHROME = 122;

export function paletteListMaxHeight(input: SheetListHeightInput): number {
  return sheetListMaxHeight(input, {
    chrome: PALETTE_CHROME,
    minimum: PALETTE_LIST_MIN_HEIGHT,
    maximum: PALETTE_LIST_MAX_HEIGHT,
  });
}
