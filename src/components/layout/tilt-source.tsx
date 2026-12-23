import type { SharedValue } from 'react-native-reanimated';

/** A browser window is not tipped by hand. */
export function TiltSource(_: { tiltX: SharedValue<number>; tiltY: SharedValue<number> }) {
  return null;
}
