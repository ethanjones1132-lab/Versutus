import { hexToLinear } from '@/lib/stage/lamp';

/** A liquid's two colours, in linear light as the shaders take them. */
export type Ink = { lit: readonly number[]; deep: readonly number[] };

/** A lit hex and a deep one, such as a Bot's tone. */
export type InkHex = { from: string; to: string };

const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);

/** Two hexes blended, 0 all of the first to 1 all of the second. */
export function mixHex(a: string, b: string, t: number): string {
  return `#${[1, 3, 5]
    .map((at) => Math.round(channel(a, at) * (1 - t) + channel(b, at) * t).toString(16).padStart(2, '0'))
    .join('')}`;
}

export function inkOf({ from, to }: InkHex): Ink {
  return { lit: hexToLinear(from), deep: hexToLinear(to) };
}
