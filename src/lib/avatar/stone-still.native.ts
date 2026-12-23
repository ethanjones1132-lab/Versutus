import type { SkRuntimeEffect } from '@shopify/react-native-skia';
import { useEffect, useState } from 'react';
import { PixelRatio } from 'react-native';

import { FORM_GEOMETRY } from './forms';
import type { BotLook } from './look';
import { skiaKit } from './skia-kit';
import { stillPixels } from './still-pixels';
import { STONE_SHADER_SKSL, stoneSkin, stoneUniforms } from './stone-shader';
import { stoneFields, useStoneFields } from './use-stone-fields';

export { stillPixels } from './still-pixels';

type Look = Pick<BotLook, 'form' | 'tone'>;

/** The moment every icon is drawn at, so one Bot looks the same everywhere. */
const STILL_SEC = 41.5;
/** Enough for a whole fleet at two sizes. */
const KEPT = 48;
/** While a colour is being dragged the figure stays simple; the stone is cut once it settles. */
const SETTLE_MS = 160;

const stills = new Map<string, string>();
let effect: SkRuntimeEffect | null = null;

function keyOf(look: Look, dp: number, pixelRatio: number): string {
  return `${look.form}:${look.tone.from}:${look.tone.to}:${stillPixels(dp * pixelRatio)}`;
}

/**
 * A Bot's stone as a small picture, drawn once per look and size by the same
 * shader as the live stone. It is a PNG in a data URI, so a list shows plain
 * images rather than one GPU view a row. Null when it cannot be drawn yet.
 */
export function stoneStill(look: Look, dp: number, pixelRatio: number): string | null {
  const key = keyOf(look, dp, pixelRatio);
  const kept = stills.get(key);
  if (kept) return kept;
  const fields = stoneFields();
  const kit = fields && skiaKit();
  if (!fields || !kit) return null;
  const { FilterMode, ImageFormat, MipmapMode, Skia, TileMode } = kit;
  const px = stillPixels(dp * pixelRatio);
  try {
    effect ??= Skia.RuntimeEffect.Make(STONE_SHADER_SKSL);
    const surface = effect && Skia.Surface.MakeOffscreen(px, px);
    if (!effect || !surface) return null;
    const paint = Skia.Paint();
    paint.setAntiAlias(true);
    paint.setShader(
      effect.makeShaderWithChildren(
        stoneUniforms({
          skin: stoneSkin(look.form, look.tone),
          part: 'body',
          origin: [0, 0],
          size: 100,
          timeSec: STILL_SEC,
          tilt: [0, 0],
          on: 1,
          lift: 0,
          joy: 0,
          floor: 0,
          halo: 0,
          pixel: 1 / px,
        }),
        [fields.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None)],
      ),
    );
    const outline = Skia.Path.MakeFromSVGString(FORM_GEOMETRY[look.form].body);
    if (!outline) return null;
    const canvas = surface.getCanvas();
    canvas.scale(px / 100, px / 100);
    canvas.drawPath(outline, paint);
    surface.flush();
    const image = surface.makeImageSnapshot();
    const uri = `data:image/png;base64,${image.encodeToBase64(ImageFormat.PNG, 100)}`;
    image.dispose();
    surface.dispose();
    const oldest = stills.keys().next().value;
    if (stills.size >= KEPT && oldest !== undefined) stills.delete(oldest);
    stills.set(key, uri);
    return uri;
  } catch {
    return null;
  }
}

/** One stone a frame: a roster arriving all at once must not hold up the screen it arrives on. */
const queue: (() => void)[] = [];
let draining = false;
function drain(): void {
  const next = queue.shift();
  if (!next) {
    draining = false;
    return;
  }
  next();
  requestAnimationFrame(drain);
}
function enqueue(job: () => void): () => void {
  queue.push(job);
  if (!draining) {
    draining = true;
    requestAnimationFrame(drain);
  }
  return () => {
    const at = queue.indexOf(job);
    if (at >= 0) queue.splice(at, 1);
  };
}

/** The still for a figure on screen: at once if it is kept, a moment later if it must be drawn. */
export function useStoneStill(look: Look, dp: number): string | null {
  const fields = useStoneFields();
  const pixelRatio = PixelRatio.get();
  const key = keyOf(look, dp, pixelRatio);
  const [drawn, setDrawn] = useState<{ key: string; uri: string } | null>(null);
  const kept = stills.get(key) ?? (drawn?.key === key ? drawn.uri : null);
  const missing = kept === null && fields !== null;
  const changed = drawn !== null;
  const { form, tone } = look;
  const { from, to } = tone;
  useEffect(() => {
    if (!missing) return;
    let cancel = () => {};
    const cut = () => {
      cancel = enqueue(() => {
        const uri = stoneStill({ form, tone: { from, to } }, dp, pixelRatio);
        if (uri) setDrawn({ key, uri });
      });
    };
    if (!changed) {
      cut();
      return () => cancel();
    }
    const timer = setTimeout(cut, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [missing, changed, key, form, from, to, dp, pixelRatio]);
  return kept;
}

/** For tests: forget every still. */
export function resetStoneStills(): void {
  stills.clear();
  effect = null;
}
