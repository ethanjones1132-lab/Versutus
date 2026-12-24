import { StyleSheet, View } from 'react-native';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

/**
 * A still light falling from a card's top edge. The layer starts at the lamp,
 * over the card, because Android centres a light placed outside its own layer.
 */
export function TopLight({
  color,
  strength = 0.7,
  above = 14,
  reachX = 90,
  reachY = 60,
  x = 50,
}: {
  color: string;
  strength?: number;
  /** How far over the card the lamp hangs, in percent of the card. */
  above?: number;
  reachX?: number;
  reachY?: number;
  x?: number;
}) {
  const reach = (reachY * 100) / (100 + above);
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { top: `${-above}%` }]}>
      <View
        style={[
          StyleSheet.absoluteFill,
          glow(
            `radial-gradient(${reachX}% ${reach.toFixed(1)}% at ${x}% 0%, ${hexAlpha(color, strength)} 0%, ${hexAlpha(color, 0)} 100%)`,
          ),
        ]}
      />
    </View>
  );
}
