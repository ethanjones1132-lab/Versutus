/**
 * A tab's page while the drawer is its room: slid aside, inset, its corners
 * rounded and a lip of its own light down the edge. All of it moves on the UI
 * thread from the drawer's progress, so nothing re-renders while it does.
 */
import { useDrawerProgress } from 'expo-router/drawer';
import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion } from 'react-native-reanimated';

import { useGateway } from '@/context/gateway-provider';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

const DRAWER_WIDTH = 326;
/** The least of the page that stays in reach, to tap it back. */
const PAGE_SLICE = 64;
const INSET = 40;
const RADIUS = 34;

export function drawerWidthFor(windowWidth: number): number {
  return Math.min(DRAWER_WIDTH, windowWidth - PAGE_SLICE);
}

/**
 * Around the drawer navigator. On the web the slid page sticks out past the
 * window and would widen the document; `clip` cuts that sideways without making
 * a scroll container, so the page still scrolls as it did.
 */
export function drawerFrameStyle(os: string): ViewStyle {
  return os === 'web' ? ({ flex: 1, overflowX: 'clip' } as unknown as ViewStyle) : { flex: 1 };
}

/** At rest nothing is rounded or clipped; reduced motion only slides. */
export function pageStyle(progress: number, reduced: boolean, width: number, height: number) {
  'worklet';
  const p = reduced || progress < 0.001 ? 0 : Math.min(progress, 1);
  const scale = 1 - (p * INSET * 2) / height;
  return {
    borderRadius: (RADIUS * p) / scale,
    overflow: p > 0 ? ('hidden' as const) : ('visible' as const),
    // Scaling shrinks towards the middle; this holds the left edge where the slide put it.
    transform: [{ translateX: p > 0 ? (-width * (1 - scale)) / 2 : 0 }, { scale }],
  };
}

/** The page's lit edge: the Bot's own tone on Chat, the house violet elsewhere. */
function Lip({ chat }: { chat: boolean }) {
  const tokens = useTokens();
  const { selectedBotId } = useGateway();
  const { tone } = useBotCrest(selectedBotId ?? '');
  return (
    <View
      pointerEvents="none"
      style={[styles.lip, { borderColor: hexAlpha(chat && selectedBotId ? tone.from : tokens.accent, 0.55) }]}
    />
  );
}

export function DrawerPage({ children, chat = false }: { children: ReactNode; chat?: boolean }) {
  const tokens = useTokens();
  const progress = useDrawerProgress();
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();

  // The transform is the outer view's, so the shadow can sit outside the clip.
  const moved = useAnimatedStyle(
    () => ({ transform: pageStyle(progress.value, reduced, width, height).transform }),
    [reduced, width, height],
  );
  const clipped = useAnimatedStyle(() => {
    const { borderRadius, overflow } = pageStyle(progress.value, reduced, width, height);
    return { borderRadius, overflow };
  }, [reduced, width, height]);
  const edge = useAnimatedStyle(() => ({
    opacity: progress.value,
    borderRadius: pageStyle(progress.value, reduced, width, height).borderRadius,
  }), [reduced, width, height]);

  return (
    <Animated.View style={[styles.fill, moved]}>
      <Animated.View pointerEvents="none" style={[styles.shadow, edge]} />
      {/* The scene behind is clear for the drawer's light, so the page brings its own ground. */}
      <Animated.View style={[styles.fill, { backgroundColor: tokens.background }, clipped]}>{children}</Animated.View>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, edge]}>
        <Lip chat={chat} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shadow: {
    position: 'absolute',
    top: RADIUS,
    bottom: RADIUS,
    left: -44,
    width: 44,
    ...glow('linear-gradient(90deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.5) 100%)'),
  },
  lip: {
    flex: 1,
    borderLeftWidth: 1.5,
    borderTopWidth: 1.5,
    borderBottomWidth: 1.5,
    borderTopLeftRadius: RADIUS,
    borderBottomLeftRadius: RADIUS,
  },
});
