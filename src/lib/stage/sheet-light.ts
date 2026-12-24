/**
 * The colour of a sheet's light. It falls from the sheet's top edge, full at the
 * top and half as strong 46% of the way down; content can start about 78 dp
 * down, and the dimmest text there must still read. So the light is not a pale
 * colour laid thin, which washes to grey over black, but a deep colour of the
 * same hue laid at full strength.
 */

import { mixHex } from './composer-light';
import { contrastRatio, hexToLinear, luminance } from './lamp';

export const SHEET_LIGHT_HEIGHT = 270;
/** Where the light is at half its strength, as a part of its height. */
export const SHEET_LIGHT_HALF = 0.46;
/** The highest line content can start on: under a one-line title, 78 dp down. */
const CONTENT_TOP = 78;
const MAX_SATURATION = 0.7;
const MAX_LIGHTNESS = 0.36;

function hueAndSaturation(hex: string): { hue: number; saturation: number } {
  const n = parseInt(hex.slice(1, 7), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma === 0) return { hue: 0, saturation: 0 };
  const sector =
    max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return { hue: sector * 60, saturation: chroma / (1 - Math.abs(2 * max - chroma - 1)) };
}

function hslHex(hue: number, saturation: number, lightness: number): string {
  const spread = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    const value = lightness - spread * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`.toUpperCase();
}

/** The deepest-enough shade of `light` to lay over `body` with `dimmest` text still at 4.5:1. */
export function sheetLight(light: string, body: string, dimmest: string): string {
  const own = hueAndSaturation(light);
  const saturation = Math.min(own.saturation, MAX_SATURATION);
  const text = luminance(hexToLinear(dimmest));
  const reach = 1 - 0.5 * (CONTENT_TOP / SHEET_LIGHT_HEIGHT / SHEET_LIGHT_HALF);
  for (let step = Math.round(MAX_LIGHTNESS * 500); step > 0; step -= 1) {
    const colour = hslHex(own.hue, saturation, step / 500);
    const ground = luminance(hexToLinear(mixHex(body, colour, reach)));
    if (contrastRatio(text, ground) >= 4.5) return colour;
  }
  return body;
}
