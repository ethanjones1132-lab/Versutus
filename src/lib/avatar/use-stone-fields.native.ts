import type { SkImage } from '@shopify/react-native-skia';
import { useSyncExternalStore } from 'react';

import { skiaKit } from './skia-kit';

/**
 * The measured forms (assets/images/stone-fields.png), decoded once for the
 * whole app: the live stone and every icon read the same picture.
 */
let fields: SkImage | null = null;
let loading = false;
const waiting = new Set<() => void>();

async function load(): Promise<void> {
  if (loading) return;
  loading = true;
  try {
    const kit = skiaKit();
    if (!kit) return;
    const picture = require('../../../assets/images/stone-fields.png');
    fields = await kit.loadData(picture, (data) => kit.Skia.Image.MakeImageFromEncoded(data));
    waiting.forEach((tell) => tell());
  } catch {
    // Without its measured form a stone stays the SVG figure it already is.
  }
}

function subscribe(tell: () => void): () => void {
  waiting.add(tell);
  void load();
  return () => waiting.delete(tell);
}

/** The picture if it is ready. */
export function stoneFields(): SkImage | null {
  return fields;
}

/** The picture, or null until it is ready. */
export function useStoneFields(): SkImage | null {
  return useSyncExternalStore(subscribe, stoneFields);
}

/** For tests: forget the picture. */
export function resetStoneFields(): void {
  fields = null;
  loading = false;
}
