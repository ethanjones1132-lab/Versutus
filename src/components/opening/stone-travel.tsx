import { useEffect } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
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
/** Long past any late start: only a trip that was cancelled waits for this. */
const GIVE_UP_MS = 1500;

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
    // It has arrived when it gets there: the new conversation is being drawn at
    // the same moment, so the trip can start well after this runs.
    way.set(
      withTiming(1, { duration: TRAVEL_MS, easing: Easing.inOut(Easing.cubic) }, (finished) => {
        if (finished) runOnJS(onArrived)();
      }),
    );
    // A cancelled animation never finishes, and the header must not be left
    // without its crest.
    const done = setTimeout(onArrived, GIVE_UP_MS);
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
