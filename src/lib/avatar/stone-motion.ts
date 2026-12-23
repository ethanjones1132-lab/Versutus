/** How the live stone moves, and when it is allowed to. Pure, so every renderer agrees. */

/** Redraws a second for the live stone; 0 holds one still frame. Measured on the A54 (docs/perf/README.md). */
export type StoneFps = 24 | 12 | 0;
export const STONE_FPS = 24 as StoneFps;

/** The clock costs frames, so it runs only for a stone someone can see and wants moving. */
export function clockActive(when: { active: boolean; foreground: boolean; reduced: boolean; fps: StoneFps }): boolean {
  return when.active && when.foreground && !when.reduced && when.fps !== 0;
}

/** How far the stone has drifted down, as a fraction of its size: a slow breath, and a small rise when touched. */
export function stoneLift(timeSec: number, joy: number): number {
  'worklet';
  return Math.sin(timeSec / 1.5) * 0.016 - 0.012 - joy * 0.05;
}

export type StoneTick = { waited: number; owed: number; draw: 'stone' | 'light' | null };

/**
 * What to redraw this frame. The stone and the light it throws are two draws,
 * and both in one frame is what made it late, so they never share one: the
 * stone goes on its tick, and the light, at half the rate, midway between two.
 */
export function stoneTick(waited: number, owed: number, elapsed: number, fps: number): StoneTick {
  'worklet';
  const step = 1000 / fps;
  const now = waited + elapsed;
  if (now >= step) return { waited: 0, owed: owed + 1, draw: 'stone' };
  if (owed >= 2 && now >= step / 2) return { waited: now, owed: 0, draw: 'light' };
  return { waited: now, owed, draw: null };
}
