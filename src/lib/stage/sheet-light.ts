/**
 * How bright a sheet's light may be. The light falls from the sheet's top edge,
 * full at the top and half as strong 46% of the way down; content can start
 * about 78 dp down, and the dimmest text there must still read.
 */

import { mixHex } from './composer-light';
import { contrastRatio, hexToLinear, luminance } from './lamp';

export const SHEET_LIGHT_HEIGHT = 270;
/** Where the light is at half its strength, as a part of its height. */
export const SHEET_LIGHT_HALF = 0.46;
/** The highest line content can start on: under a one-line title, 78 dp down. */
const CONTENT_TOP = 78;

/** The strongest the light may be over `body` with `dimmest` text still at 4.5:1. */
export function sheetLightPeak(light: string, body: string, dimmest: string): number {
  const text = luminance(hexToLinear(dimmest));
  const reach = 1 - 0.5 * (CONTENT_TOP / SHEET_LIGHT_HEIGHT / SHEET_LIGHT_HALF);
  for (let percent = 100; percent > 0; percent -= 1) {
    const ground = luminance(hexToLinear(mixHex(body, light, (percent / 100) * reach)));
    if (contrastRatio(text, ground) >= 4.5) return percent / 100;
  }
  return 0;
}
