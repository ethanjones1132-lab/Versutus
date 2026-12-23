import { useEffect } from 'react';
import {
  SensorType,
  useAnimatedReaction,
  useAnimatedSensor,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

type Tilt = { x: number; y: number };

/**
 * The phone's tilt as light: gravity, measured against a slowly following
 * rest pose, so the lamp shifts when the operator tips the phone and drifts
 * home when they hold it still — like a reflection that follows your hand.
 * Mounted only while the stage is on screen and motion is allowed, so the
 * sensor is off everywhere else.
 */
export function TiltSource({ tiltX, tiltY }: { tiltX: SharedValue<number>; tiltY: SharedValue<number> }) {
  const gravity = useAnimatedSensor(SensorType.GRAVITY, { interval: 33 });
  const rest = useSharedValue<Tilt | null>(null);
  useAnimatedReaction(
    () => gravity.sensor.get(),
    (g) => {
      const length = Math.hypot(g.x, g.y, g.z);
      if (length < 1e-3) return;
      const x = g.x / length;
      const y = g.y / length;
      const base = rest.get() ?? { x, y };
      const next = { x: base.x + (x - base.x) * 0.015, y: base.y + (y - base.y) * 0.015 };
      rest.set(next);
      const dx = Math.max(-1, Math.min(1, (x - next.x) * 3));
      const dy = Math.max(-1, Math.min(1, (y - next.y) * 3));
      tiltX.set(tiltX.get() + (dx - tiltX.get()) * 0.2);
      tiltY.set(tiltY.get() + (dy - tiltY.get()) * 0.2);
    },
  );
  useEffect(
    () => () => {
      tiltX.set(withTiming(0, { duration: 600 }));
      tiltY.set(withTiming(0, { duration: 600 }));
    },
    [tiltX, tiltY],
  );
  return null;
}
