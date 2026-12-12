// Thread config list height — keeps FlatList/SectionList inside the sheet's
// shrunken maxHeight on a 640px phone with IME open.
//
// The thread config sheet lives inside BaseSheet whose ceiling is
// sheetMaxHeight(). A list with only flexGrow:0 and no maxHeight grows to its
// content, exceeding the sheet budget when ~40 sessions or many model groups
// render (seen on session picker overflow). Bounding the list to
// sheetMaxHeight minus header/search chrome keeps it scrollable inside the
// sheet, matching the slash palette fix.

import { sheetListMaxHeight, type SheetListHeightInput } from './sheet-list-height';

export const THREAD_CONFIG_LIST_MAX_HEIGHT = 380;
export const THREAD_CONFIG_LIST_MIN_HEIGHT = 120;
// Chrome inside the sheet that the list must leave room for:
// eyebrow (~26) + title (~28) + switcher row (~32 + gap 8) + search/newRow
// TextField (~48 + margin) + gaps/padding (~20) ≈ 130. The whole estimate is
// the budget: the old 120 let the list run 10px under the sheet's lower edge.
export const THREAD_CONFIG_CHROME = 130;

export function threadConfigListMaxHeight(input: SheetListHeightInput): number {
  return sheetListMaxHeight(input, {
    chrome: THREAD_CONFIG_CHROME,
    minimum: THREAD_CONFIG_LIST_MIN_HEIGHT,
    maximum: THREAD_CONFIG_LIST_MAX_HEIGHT,
  });
}
