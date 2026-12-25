import type { InkHex } from '@/lib/material/ink';

/** One glass, placed by its middle within the shelf. */
export type ShelfGlass = {
  key: string;
  ink: InkHex;
  /** How full, 0 to 1. */
  level: number;
  /** Where even use would have left it, 0 to 1. */
  mark?: number | null;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type LiquidShelfProps = {
  glasses: readonly ShelfGlass[];
  width: number;
  height: number;
  /** The liquid drifts. Off for a small or hidden one, which is drawn once. */
  active?: boolean;
  /** The glasses fill as they arrive. */
  rise?: boolean;
  /** How strongly they light the room. */
  glow?: number;
  /** Their light eases out over this much of the top, where something cuts it off. */
  fadeTop?: number;
};

export type LiquidTubeProps = {
  ink: InkHex;
  level: number;
  mark?: number | null;
  width: number;
  seed?: number;
  active?: boolean;
};

/** A tube's thickness, and the room its light needs on every side. */
export const TUBE_THICK = 17;
export const TUBE_BLEED = 8;

export type DayRingProps = {
  /** The box the ring's light may use, and the ring's place in it. */
  width: number;
  height: number;
  x: number;
  y: number;
  radius: number;
  thick: number;
  /** How much of the day has gone, 0 to 1. */
  now: number;
  active?: boolean;
  /** Fills from midnight as it arrives. */
  rise?: boolean;
};
