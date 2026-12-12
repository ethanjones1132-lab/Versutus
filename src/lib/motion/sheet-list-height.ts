// ─── One clamping rule for every list inside a sheet ──────────────────────
//
// The slash palette and the thread config sheet bound their lists the same way:
// the sheet's own ceiling minus the chrome the sheet draws above the list,
// clamped to the list's [minimum, maximum]. Kept in one place because the two
// hand-copied bodies had already drifted on their chrome constant (2026-10-11
// scan), and a change to the clamping rule — rounding, the IME case, the
// degenerate-window floor — has to hold for both.

import { sheetMaxHeight } from './sheet-height';

export type SheetListHeightInput = {
  windowHeight: number;
  insetTop?: number;
  insetBottom?: number;
  keyboardHeight?: number;
};

export type SheetListHeightBounds = {
  /** Sheet chrome (header, search field, gaps) the list must leave room for. */
  chrome: number;
  minimum: number;
  maximum: number;
};

/**
 * The tallest a list may be inside a sheet: the sheet's ceiling minus its chrome,
 * bounded to [minimum, maximum]. The chrome must be the whole of what the sheet
 * draws above the list, or the list's last rows run under the sheet's lower edge.
 */
export function sheetListMaxHeight(
  input: SheetListHeightInput,
  bounds: SheetListHeightBounds,
): number {
  const { windowHeight, insetTop = 0, insetBottom = 0, keyboardHeight = 0 } = input;
  const sheet = sheetMaxHeight({
    windowHeight,
    insetTop,
    insetBottom,
    keyboardHeight,
  });
  const available = sheet - bounds.chrome;
  const bounded = Math.min(bounds.maximum, available);
  return Math.max(bounds.minimum, Math.round(bounded));
}
