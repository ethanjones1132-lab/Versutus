import type { ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { useBotLook } from '@/hooks/use-bot-look';
import { useStoneStill } from '@/lib/avatar/stone-still';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

/** Where a stone's foot is in its box, and how the floor keeps its picture. */
const FOOT = 0.95;
const STRIPS = 7;
const DEEP = 0.42;

export type StandingGemProps = {
  botId: string;
  name?: string;
  size: number;
  /** How strongly the floor under it is lit. */
  pool?: number;
  /** How much of it the floor gives back, 0 for none. */
  mirror?: number;
  mood?: 'idle' | 'thinking';
  animated?: boolean;
  /** Drawn in place of the still one, such as the live stone. */
  children?: ReactNode;
};

/** A Bot standing on a lit floor: its light pools under it and the floor gives a little of it back. */
export function StandingGem({ botId, name, size, pool = 0.7, mirror = 0.28, mood, animated = false, children }: StandingGemProps) {
  const look = useBotLook(botId, name);
  const wide = size * 1.9;
  const tall = size * 0.44;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={{ width: size, height: size }}>
      <View
        style={[
          styles.abs,
          { left: (size - wide) / 2, top: size * 1.02 - tall / 2, width: wide, height: tall },
          glow(
            `radial-gradient(50% 50% at 50% 50%, ${hexAlpha(look.tone.from, pool * 0.62)}, ${hexAlpha(look.tone.from, pool * 0.2)} 48%, ${hexAlpha(look.tone.from, 0)})`,
          ),
        ]}
      />
      {mirror > 0 ? <Mirrored look={look} size={size} strength={mirror} /> : null}
      {children ?? <BotAvatar botId={botId} name={name} size={size} mood={mood} animated={animated} />}
    </View>
  );
}

/** The stone's own picture upside down, in strips that each keep a little less of it. */
function Mirrored({ look, size, strength }: { look: ReturnType<typeof useBotLook>; size: number; strength: number }) {
  const still = useStoneStill(look, size);
  if (!still) return null;
  const strip = (size * DEEP) / STRIPS;
  return Array.from({ length: STRIPS }, (_, at) => (
    <View
      key={at}
      style={[styles.abs, styles.strip, { left: 0, top: size * FOOT + at * strip, width: size, height: strip, opacity: strength * (1 - at / STRIPS) ** 1.6 }]}>
      <Image
        source={{ uri: still }}
        fadeDuration={0}
        style={[styles.abs, styles.flipped, { left: 0, top: -(1 - FOOT) * size - at * strip, width: size, height: size }]}
      />
    </View>
  ));
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  strip: { overflow: 'hidden' },
  flipped: { transform: [{ scaleY: -1 }] },
});
