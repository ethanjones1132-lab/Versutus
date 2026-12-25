import { StyleSheet, View } from 'react-native';

import type { InkHex } from '@/lib/material/ink';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

/** The colour a page stands in: one soft light behind everything, still while the page scrolls. */
export function Wash({ ink, at = '50% 36%', reach = '100% 44%', strength = 0.34 }: { ink: InkHex; at?: string; reach?: string; strength?: number }) {
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        glow(
          `radial-gradient(${reach} at ${at}, ${hexAlpha(ink.to, strength)}, ${hexAlpha(ink.to, strength * 0.36)} 55%, ${hexAlpha(ink.to, 0)})`,
        ),
      ]}
    />
  );
}
