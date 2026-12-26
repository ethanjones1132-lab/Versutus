import { useEffect, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { FaceLayer } from '@/components/avatar/face-layer';
import { StoneStage } from '@/components/avatar/stone-stage';
import { useFaceTracks } from '@/components/avatar/use-face-tracks';
import { useBotLook } from '@/hooks/use-bot-look';
import { figureAnimationPlan, type FigureMood } from '@/lib/avatar/figure-motion';
import { HANDOVER_MS, firstLight, handover } from '@/lib/opening/light';
import { BRAND_TONE } from '@/lib/stage/lamp';

/** No Bot has this id. Direct chat is a stone too, in the house violet. */
const DIRECT_SEED = 'versutus:direct';

export type OpeningStoneProps = {
  botId?: string;
  dark?: boolean;
  name?: string;
  /** What it is drawn at; `scale` brings it down to its place. */
  size: number;
  scale: SharedValue<number>;
  /** Its centre, from the top of the stage. */
  centreY: SharedValue<number>;
  /** Milliseconds into first light, or null when that has already happened. */
  dawn: SharedValue<number | null>;
  /** This one takes the light from another. */
  arriving: boolean;
  /** This one is giving it up. */
  leaving: boolean;
  /** Its eyes open as it appears. */
  wake: boolean;
  active: boolean;
  mood: FigureMood;
  reaction: number;
  tiltX: SharedValue<number>;
  tiltY: SharedValue<number>;
};

/** One Bot's big stone with its face, coming into the light or going out of it. */
export function OpeningStone({
  botId,
  dark = false,
  name,
  size,
  scale,
  centreY,
  dawn,
  arriving,
  leaving,
  wake,
  active,
  mood,
  reaction,
  tiltX,
  tiltY,
}: OpeningStoneProps) {
  const seed = botId ?? DIRECT_SEED;
  const own = useBotLook(seed, name);
  const look = useMemo(() => (botId ? own : { ...own, tone: BRAND_TONE }), [botId, own]);
  const reducedMotion = useReducedMotion();
  const live = active && !leaving && !dark;
  const dim = useSharedValue(dark ? 1 : 0);
  useEffect(() => {
    dim.set(reducedMotion ? Number(dark) : withTiming(Number(dark), { duration: 600 }));
  }, [dark, dim, reducedMotion]);
  const plan = figureAnimationPlan({ animated: true, animationActive: live, reducedMotion, size, mood, face: look.face });
  const tracks = useFaceTracks({ plan, seed, mood, wake, reaction });

  const coming = useSharedValue(arriving ? 0 : 1);
  const going = useSharedValue(0);
  useEffect(() => {
    if (arriving) coming.set(withTiming(1, { duration: HANDOVER_MS, easing: Easing.linear }));
  }, [arriving, coming]);
  useEffect(() => {
    if (leaving) going.set(withTiming(1, { duration: HANDOVER_MS, easing: Easing.linear }));
  }, [leaving, going]);

  const lamp = useDerivedValue(() => firstLight(dawn.get()).lamp * handover(coming.get()).wake);
  const place = useAnimatedStyle(() => {
    const there = handover(coming.get()).incoming;
    const still = handover(going.get()).outgoing;
    const drawn = size * scale.get();
    return {
      opacity: there * still,
      // No filter at all on a lit stone: an empty one still costs a layer every frame.
      filter: dim.get() > 0 ? [{ grayscale: dim.get() * 0.88 }, { brightness: 1 - dim.get() * 0.5 }] : [],
      transform: [
        { translateY: centreY.get() - size / 2 + drawn * (0.16 * (1 - there) + 0.12 * (1 - still)) },
        { scale: scale.get() * (0.9 + 0.1 * there) * (0.84 + 0.16 * still) },
      ],
    };
  });

  return (
    <Animated.View
      testID={leaving ? 'opening-bot-leaving' : 'opening-bot'}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.stone, { width: size, height: size, marginLeft: -size / 2 }, place]}>
      <StoneStage look={look} size={size} active={live} on={lamp} joy={tracks.joy} tiltX={tiltX} tiltY={tiltY}>
        <FaceLayer look={look} size={size} tracks={tracks} />
      </StoneStage>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stone: { position: 'absolute', left: '50%', top: 0 },
});
