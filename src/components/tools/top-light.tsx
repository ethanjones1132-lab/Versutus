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

/** The light at the foot of the terminal's glass. Its layer hangs below the card, because Android centres a light placed outside its own layer. */
export function FootLight({ lit }: { lit: string }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { bottom: '-18%' }]}>
      <View
        style={[
          StyleSheet.absoluteFill,
          glow(
            `radial-gradient(130% 85% at 50% 100%, ${hexAlpha(lit, 0.85)}, ${hexAlpha(lit, 0.4)} 38%, ${hexAlpha(lit, 0)} 78%)`,
          ),
        ]}
      />
    </View>
  );
}

/** One slanted window's reflection across the upper left of the glass. */
export function GlassSheen() {
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        glow('linear-gradient(112deg, rgba(255, 255, 255, 0.11) 0%, rgba(255, 255, 255, 0.03) 28%, rgba(255, 255, 255, 0) 28.5%)'),
      ]}
    />
  );
}

/** What the glass throws on the floor in front of it. */
export function UnderPool({ lit, deep }: { lit: string; deep: string }) {
  return (
    <View
      pointerEvents="none"
      style={[
        styles.pool,
        glow(
          `radial-gradient(50% 50% at 50% 50%, ${hexAlpha(lit, 0.5)}, ${hexAlpha(deep, 0.4)} 42%, ${hexAlpha(deep, 0)})`,
        ),
      ]}
    />
  );
}

const styles = StyleSheet.create({
  pool: { height: 52, marginTop: -12, marginHorizontal: -14, zIndex: -1 },
});
