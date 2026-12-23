import { useIsFocused, useRouter, type Href } from 'expo-router';
import { memo, useCallback, useEffect, useId } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { PressableScale, Text } from '@/components/ui';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useBotLook } from '@/hooks/use-bot-look';
import { useKeyboardOpen } from '@/hooks/use-keyboard-open';
import { useTokens } from '@/hooks/use-tokens';
import { FORM_GEOMETRY } from '@/lib/avatar/forms';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { useBotHome } from '@/lib/gateway/bot-home-store';
import { haptics } from '@/lib/haptics';
import { TABS, TAB_BAR_HEIGHT, TAB_HREF, activityBadge, tabBarVisible, type TabName } from '@/lib/nav/tab-bar';
import { BRAND_TONE } from '@/lib/stage/lamp';

const LABELS: Record<TabName, string> = { chat: 'Chat', bots: 'Bots', activity: 'Activity', tools: 'Tools' };

/**
 * Drawn in the same line as the Bot outline beside them, in a 24-unit box.
 * Chat wears the front Bot's shape; its speech bubble is for Direct chat.
 */
const ICONS: Record<TabName, string> = {
  chat: 'M5.5 4.5h13a2 2 0 012 2v8a2 2 0 01-2 2H11l-4.6 3.6V16.5h-.9a2 2 0 01-2-2v-8a2 2 0 012-2z',
  bots: 'M8 3.8l4 4-4 4-4-4zM16 3.8l4 4-4 4-4-4zM8 12.2l4 4-4 4-4-4zM16 12.2l4 4-4 4-4-4z',
  activity: 'M13 3L5.5 13.5h5.3L10 21l7.8-10.8h-5.4z',
  tools: 'M6.5 5h11a3 3 0 013 3v8a3 3 0 01-3 3h-11a3 3 0 01-3-3V8a3 3 0 013-3zM7.5 9.8l2.7 2.2-2.7 2.2M12.8 14.8h3.6',
};

/**
 * The tab last lit. Each screen draws its own bar, so the light has to be told
 * where it is coming from to be seen travelling between them.
 */
let litTab = 0;

export type TabBarProps = {
  active: TabName;
  /** The Bot in front on Chat, when it is not the one Chat opens on. */
  botId?: string;
  /** The tab you are already in was tapped. */
  onReselect?: () => void;
};

/** Chat, Bots, Activity and Tools, along the bottom of the four main screens. */
export function TabBar({ active, botId, onReselect }: TabBarProps) {
  const { activeGateway, pendingQuestions = [], pendingApprovals = [] } = useGateway();
  const { bots } = useBotRoster();
  const { defaultId } = useBotHome(activeGateway?.id);
  const keyboardOpen = useKeyboardOpen();
  const { width, height } = useWindowDimensions();
  if (!tabBarVisible({ keyboardOpen, windowHeight: height })) return null;
  return (
    <Bar
      active={active}
      botId={botId ?? resolveDefaultBot(defaultId, bots)?.id}
      waiting={activityBadge({ questions: pendingQuestions.length, approvals: pendingApprovals.length })}
      width={width}
      onReselect={onReselect}
    />
  );
}

type BarProps = {
  active: TabName;
  botId?: string;
  waiting?: string;
  width: number;
  onReselect?: () => void;
};

/** The drawing, kept apart so a streamed reply does not redraw it. */
const Bar = memo(function Bar({ active, botId, waiting, width, onReselect }: BarProps) {
  const router = useRouter();
  const tokens = useTokens();
  const look = useBotLook(botId ?? '');
  const tone = botId ? look.tone : BRAND_TONE;
  const outline = botId ? FORM_GEOMETRY[look.form].body : undefined;

  const press = useCallback(
    (tab: TabName) => {
      void haptics.selection();
      if (tab === active) onReselect?.();
      else router.navigate(TAB_HREF[tab] as Href);
    },
    [active, onReselect, router],
  );

  return (
    <View style={styles.bar} accessibilityRole="tablist">
      <Veil color={tokens.background} />
      <Light index={TABS.indexOf(active)} step={width / TABS.length} color={tone.from} />
      {TABS.map((tab) => {
        const selected = tab === active;
        const badge = tab === 'activity' ? waiting : undefined;
        const ink = selected ? tone.from : tokens.textTertiary;
        return (
          <PressableScale
            key={tab}
            onPress={() => press(tab)}
            accessibilityRole="tab"
            accessibilityLabel={LABELS[tab]}
            accessibilityState={{ selected }}
            accessibilityValue={badge ? { text: badge } : undefined}
            style={styles.tab}>
            <View>
              {tab === 'chat' && outline ? (
                <Svg width={24} height={24} viewBox="-12 -12 124 124">
                  <Path d={outline} {...stroke(ink, selected)} strokeWidth={8.6} />
                </Svg>
              ) : (
                <Svg width={24} height={24} viewBox="0 0 24 24">
                  <Path d={ICONS[tab]} {...stroke(ink, selected)} strokeWidth={1.7} />
                </Svg>
              )}
              {badge ? (
                <View
                  testID="tab-waiting"
                  style={[styles.dot, { backgroundColor: tokens.statusConnecting, borderColor: tokens.background }]}
                />
              ) : null}
            </View>
            <Text
              variant="caption"
              maxFontSizeMultiplier={1.3}
              style={{ color: selected ? tokens.textPrimary : tokens.textTertiary }}>
              {LABELS[tab]}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
});

function stroke(color: string, filled: boolean) {
  return {
    stroke: color,
    fill: filled ? color : 'none',
    fillOpacity: 0.24,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  } as const;
}

/** Softens the edge where a page scrolls under the bar. */
const Veil = memo(function Veil({ color }: { color: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <View pointerEvents="none" style={styles.veil}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={`veil${id}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity={0} />
            <Stop offset="1" stopColor={color} stopOpacity={0.9} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#veil${id})`} />
      </Svg>
    </View>
  );
});

/** How far the light falls either side of the bar's own foot, so no edge cuts it. */
const SPILL = 52;
const AT = `${(100 * TAB_BAR_HEIGHT) / (TAB_BAR_HEIGHT + SPILL)}%`;
const REACH = `${(100 * SPILL) / (TAB_BAR_HEIGHT + SPILL)}%`;

/** The light under the tab you are in. It slides from the tab you were in. */
function Light({ index, step, color }: { index: number; step: number; color: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const focused = useIsFocused();
  const still = useReducedMotion();
  const at = useSharedValue(index);
  useEffect(() => {
    if (!focused) return;
    at.value = still ? index : litTab;
    litTab = index;
    if (!still) at.value = withTiming(index, { duration: 500, easing: Easing.bezier(0.22, 0.8, 0.24, 1) });
  }, [at, focused, index, still]);
  const place = useAnimatedStyle(() => ({ transform: [{ translateX: at.value * step }] }));
  return (
    <Animated.View pointerEvents="none" style={[styles.light, { width: step }, place]}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id={`beam${id}`} cx="50%" cy={AT} rx="48%" ry={REACH} fx="50%" fy={AT}>
            <Stop offset="0" stopColor={color} stopOpacity={0.3} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#beam${id})`} />
      </Svg>
      <View style={[styles.bead, { backgroundColor: color, boxShadow: `0px 0px 14px 1px ${color}` }]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    height: TAB_BAR_HEIGHT,
    paddingBottom: 6,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  dot: {
    position: 'absolute',
    top: -4,
    right: -5,
    width: 13,
    height: 13,
    borderRadius: 7,
    borderWidth: 2,
  },
  veil: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: -22,
    height: 22,
  },
  light: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: -SPILL,
  },
  bead: {
    position: 'absolute',
    bottom: SPILL,
    alignSelf: 'center',
    width: 34,
    height: 2.5,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
});
