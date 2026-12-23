import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Skia, TileMode, Canvas, Image, type SkImage, vec } from '@shopify/react-native-skia';

const cache = new Map<string, SkImage>();
function face(w: number, h: number, base: string, light: string) {
  const key = [base, light, w, h].join(':');
  const hit = cache.get(key);
  if (hit) return hit;
  if (!w || !h) return;
  const surface = Skia.Surface.MakeOffscreen(w, h);
  if (!surface) return;
  const canvas = surface.getCanvas(),
    paint = Skia.Paint();
  const colors = (...values: string[]) => values.map((c) => Skia.Color(c));
  canvas.clear(Skia.Color('#121319'));
  paint.setShader(
    Skia.Shader.MakeLinearGradient(
      vec(0, 0),
      vec(w * 0.23, h),
      colors(base, base + '80', base + '50', light + '52'),
      [0, 0.6, 0.87, 1],
      TileMode.Clamp,
    ),
  );
  canvas.drawPaint(paint);
  paint.setShader(
    Skia.Shader.MakeRadialGradient(
      vec(w * 0.25, -h * 0.18),
      w * 0.93,
      colors(light + '83', light + '00'),
      null,
      TileMode.Clamp,
    ),
  );
  canvas.drawPaint(paint);
  const result = surface.makeImageSnapshot();
  if (cache.size >= 32) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}
export const KeyFace = memo(function KeyFace({ base, light }: { base: string; light: string }) {
  const [{ w, h }, size] = useState({ w: 0, h: 0 });
  const image = face(w, h, base, light);
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: base }]}
      onLayout={({ nativeEvent: { layout } }) =>
        size({ w: Math.ceil(layout.width), h: Math.ceil(layout.height) })
      }
    >
      {image && (
        <Canvas style={StyleSheet.absoluteFill}>
          <Image image={image} width={w} height={h} x={0} y={0} />
        </Canvas>
      )}
    </View>
  );
});
