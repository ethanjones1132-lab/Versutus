import type { BotLook } from './look';

type Look = Pick<BotLook, 'form' | 'tone'>;

export { stillPixels } from './still-pixels';

/** The web draws Bots as SVG. */
export function stoneStill(_look: Look, _dp: number, _pixelRatio: number): string | null {
  return null;
}

export function useStoneStill(_look: Look, _dp: number): string | null {
  return null;
}

export function resetStoneStills(): void {}
