import { useEffect } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { OPENING_HEADER } from '@/lib/opening/layout';

/** Where a stone stands on the opening, from the top of its stage. */
export type StonePlace = { centreY: number; size: number };

/** Where the chat header draws its crest. */
const CREST = { x: 71, y: 28, size: 30 };
const TRAVEL_MS = 300;

/** The Bot you wrote to, going up into the header of its new conversation. */
export function StoneTravel({
  botId,
  name,
  from,
  onArrived,
}: {
  botId: string;
  name?: string;
  from: StonePlace;
  onArrived: () => void;
}) {
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const way = useSharedValue(0);
  useEffect(() => {
    if (reduced) {
      const now = setTimeout(onArrived, 0);
      return () => clearTimeout(now);
    }
    way.set(withTiming(1, { duration: TRAVEL_MS, easing: Easing.inOut(Easing.cubic) }));
    // By the clock as well: an animation the system cancels never says it ended,
    // and the header must not be left without its crest.
    const done = setTimeout(onArrived, TRAVEL_MS + 40);
    return () => clearTimeout(done);
  }, [onArrived, reduced, way]);

  const style = useAnimatedStyle(() => {
    const t = way.get();
    return {
      transform: [
        { translateX: (CREST.x - width / 2) * t },
        { translateY: (CREST.y - OPENING_HEADER - from.centreY) * t },
        { scale: 1 + (CREST.size / from.size - 1) * t },
      ],
    };
  });
  if (reduced) return null;
  return (
    <View style={styles.layer} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View
        style={[
          styles.stone,
          { left: width / 2 - from.size / 2, top: OPENING_HEADER + from.centreY - from.size / 2 },
          style,
        ]}>
        <BotAvatar botId={botId} name={name} size={from.size} animated={false} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { height: 0, zIndex: 5 },
  stone: { position: 'absolute' },
});
