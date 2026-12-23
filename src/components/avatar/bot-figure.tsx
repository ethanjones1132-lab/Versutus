import { useState } from 'react';
import { Image, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion } from 'react-native-reanimated';

import { useAppForeground } from '@/hooks/use-app-foreground';
import type { BotLook } from '@/lib/avatar/look';
import { figureAnimationPlan, type FigureMood } from '@/lib/avatar/figure-motion';
import { useFigureAnimationActive } from '@/lib/avatar/figure-motion-context';
import { useStoneStill } from '@/lib/avatar/stone-still';
import { hexAlpha } from '@/lib/stage/composer-light';

import { FaceLayer } from './face-layer';
import { CUT_MARGIN, FigureBody, GLOW_FROM } from './figure-body';
import { useFaceTracks } from './use-face-tracks';

export type { FigureMood } from '@/lib/avatar/figure-motion';

export type BotFigureProps = {
  look: BotLook;
  /** Width and height in points. */
  size: number;
  /** Whose figure this is: it seeds the rhythm, so a roster never blinks in unison. */
  seed: string;
  mood?: FigureMood;
  /** Off for figures drawn as swatches; the face then holds still. */
  animated?: boolean;
  /** Optional explicit visibility override for surfaces that stay mounted while unfocused. */
  animationActive?: boolean;
  /** The eyes open as the figure first appears — the Bot looking up as you arrive. */
  wake?: boolean;
  /** Bump to make the Bot light up at a touch: a smile of the eyes and a swell of light. */
  reaction?: number;
  /**
   * Draw a keyline in this colour round the silhouette, so figures overlapped
   * in a group crest read as separate people whatever their form.
   */
  cutout?: string;
};

/**
 * A Bot drawn in the Versutus manner: a cut stone in its own colour, lit from
 * the upper left like everything on the stage, wearing a face that lives —
 * it blinks on its own rhythm, glances about, looks up and away while the
 * Bot is thinking, and smiles with its eyes when touched.
 */
export function BotFigure({
  look,
  size,
  seed,
  mood = 'idle',
  animated = true,
  animationActive,
  wake = false,
  reaction = 0,
  cutout,
}: BotFigureProps) {
  const reduced = useReducedMotion();
  const inheritedActive = useFigureAnimationActive();
  const foreground = useAppForeground();
  const plan = figureAnimationPlan({
    animated,
    animationActive: (animationActive ?? inheritedActive) && foreground,
    reducedMotion: reduced,
    size,
    mood,
    face: look.face,
  });
  const live = plan.live;
  const tracks = useFaceTracks({ plan, seed, mood, wake, reaction });
  const { joy, pulse, think } = tracks;
  const still = useStoneStill(look, cutout ? (size * 100) / (100 + CUT_MARGIN * 2) : size);

  const figureStyle = useAnimatedStyle(() => ({
    // A touch makes the stone grow by a hair, never bounce.
    transform: [{ scale: 1 + 0.035 * joy.get() }],
  }));
  const auraStyle = useAnimatedStyle(() => ({
    opacity: think.get() * (0.35 + 0.45 * pulse.get()) + joy.get() * 0.55,
    transform: [{ scale: 0.92 + 0.08 * pulse.get() * think.get() + 0.1 * joy.get() }],
  }));

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width: size, height: size }, live ? figureStyle : null]}>
      {live ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.aura,
            {
              left: size * 0.06,
              top: size * 0.06,
              width: size * 0.88,
              height: size * 0.88,
              borderRadius: size,
              backgroundColor: hexAlpha(look.tone.from, 0.18),
              boxShadow: `0 0 ${Math.round(size * 0.32)}px ${hexAlpha(look.tone.from, 0.7)}`,
            } as ViewStyle,
            auraStyle,
          ]}
        />
      ) : null}
      {size >= GLOW_FROM && !cutout ? (
        // Seated in the light: a soft pool of the stone's own colour beneath it.
        <View
          pointerEvents="none"
          style={[
            styles.abs,
            {
              left: size * 0.18,
              top: size * 0.3,
              width: size * 0.64,
              height: size * 0.6,
              borderRadius: size,
              boxShadow: `0 ${Math.round(size * 0.1)}px ${Math.round(size * 0.34)}px ${hexAlpha(look.tone.to, 0.55)}`,
            } as ViewStyle,
          ]}
        />
      ) : null}
      <StoneBody look={look} size={size} cutout={cutout} still={still} />
      <FaceLayer look={look} size={size} tracks={tracks} inset={cutout ? CUT_MARGIN : 0} />
    </Animated.View>
  );
}

/** The stone as the shader cut it, over the SVG one until its picture is on screen. */
function StoneBody({ look, size, cutout, still }: { look: BotLook; size: number; cutout?: string; still: string | null }) {
  const [shown, setShown] = useState<string | null>(null);
  const ready = still !== null && shown === still;
  const inset = cutout ? (size * CUT_MARGIN) / (100 + CUT_MARGIN * 2) : 0;
  return (
    <>
      {ready && !cutout ? null : <FigureBody look={look} size={size} cutout={cutout} />}
      {still ? (
        <Image
          testID="stone-still"
          source={{ uri: still }}
          fadeDuration={0}
          onLoad={() => setShown(still)}
          style={{ position: 'absolute', left: inset, top: inset, width: size - inset * 2, height: size - inset * 2 }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  abs: {
    position: 'absolute',
  },
  aura: {
    position: 'absolute',
  },
});
