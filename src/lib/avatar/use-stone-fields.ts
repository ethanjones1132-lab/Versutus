import type { SkImage } from '@shopify/react-native-skia';

/** The web draws Bots as SVG, so it never loads the measured forms. */
export function stoneFields(): SkImage | null {
  return null;
}

export function useStoneFields(): SkImage | null {
  return null;
}

export function resetStoneFields(): void {}
