import { memo, useState } from 'react';
import { Image, PixelRatio, StyleSheet, View } from 'react-native';
import { ImageFormat, Skia, type SkRuntimeEffect } from '@shopify/react-native-skia';

import { inkOf } from '@/lib/material/ink';
import { KEY_SKSL_SOURCE, KEY_UNIT, keyUniforms } from '@/lib/material/key-shader';
import { PlainFace, type KeyFaceProps } from './plain-face';

/** Enough for a page of keys, up and down. */
const KEPT = 32;
const cache = new Map<string, string>();
let effect: SkRuntimeEffect | null | undefined;

/**
 * One key's picture, drawn once per colour, size and state. It is a PNG in a
 * data URI, as the stones are: an off-screen image does not reach another
 * drawing view on every phone. Null where the shader will not run.
 */
function face(w: number, h: number, { base, light, on = 1, down = false }: KeyFaceProps): string | null {
  if (!w || !h) return null;
  const key = [base, light, w, h, on, down].join(':');
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    if (effect === undefined) effect = Skia.RuntimeEffect.Make(KEY_SKSL_SOURCE);
    const scale = PixelRatio.get();
    const surface = effect && Skia.Surface.MakeOffscreen(Math.round(w * scale), Math.round(h * scale));
    if (!effect || !surface) return null;
    const uniforms = keyUniforms({ ink: inkOf({ from: light, to: base }), width: w, height: h, on, down, scale });
    const paint = Skia.Paint();
    paint.setShader(effect.makeShader(Object.values(uniforms).flat()));
    const canvas = surface.getCanvas();
    canvas.clear(Skia.Color('transparent'));
    canvas.scale(KEY_UNIT * scale, KEY_UNIT * scale);
    canvas.drawRect(Skia.XYWHRect(0, 0, w / KEY_UNIT, h / KEY_UNIT), paint);
    surface.flush();
    const image = surface.makeImageSnapshot();
    const uri = `data:image/png;base64,${image.encodeToBase64(ImageFormat.PNG, 100)}`;
    image.dispose();
    surface.dispose();
    const oldest = cache.keys().next().value;
    if (cache.size >= KEPT && oldest !== undefined) cache.delete(oldest);
    cache.set(key, uri);
    return uri;
  } catch {
    effect = null;
    return null;
  }
}

export const KeyFace = memo(function KeyFace(props: KeyFaceProps) {
  const [{ w, h }, size] = useState({ w: 0, h: 0 });
  const uri = face(w, h, props);
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={({ nativeEvent: { layout } }) => size({ w: Math.round(layout.width), h: Math.round(layout.height) })}
    >
      {uri ? (
        <Image source={{ uri }} fadeDuration={0} style={{ width: w, height: h }} />
      ) : w > 0 ? (
        <PlainFace {...props} />
      ) : null}
    </View>
  );
});
