import { memo, useEffect, useId, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { botStateLine, type BotState } from '@/lib/activity/bot-state';
import { useFigureAnimationActive } from '@/lib/avatar/figure-motion-context';
import type { BotCrestTone } from '@/lib/bot-avatar';
import type { PublicBot } from '@/lib/gateway/bots';
import { haptics } from '@/lib/haptics';
import { usePressScale } from '@/lib/motion/hooks';
import { hexAlpha } from '@/lib/stage/composer-light';

/** A card with nothing lit on it: the stage, one step up. */
export const CARD_GROUND = '#131317';
export const CARD_RADIUS = 26;
const STONE = 78;
const STONE_TOP = 20;

const FLOOR_WIDTH = 116;
const FLOOR_DEPTH = 22;

const READY: BotState = { kind: 'ready' };

/** Where the lamp hangs over a card and how far it reaches, in percent of the card. */
type Lamp = { x: number; above: number; reachX: number; reachY: number; strength: number };
const OVERHEAD: Lamp = { x: 50, above: 6, reachX: 85, reachY: 74, strength: 0.78 };

/**
 * A gradient the phone's own renderer draws. An SVG one is painted in software
 * on the main thread, which held a scroll up each time a card came into view.
 */
export const glow = (gradient: string): ViewStyle =>
  Platform.OS === 'web'
    ? ({ backgroundImage: gradient } as ViewStyle)
    : { experimental_backgroundImage: gradient };

/** The lamp above a card and the pool of light its stone stands in. */
export const CardLight = memo(function CardLight({
  tone,
  lamp = OVERHEAD,
  floorAt,
}: {
  tone: BotCrestTone;
  lamp?: Lamp;
  /** The stone's foot, from the top of the card; none where the stone throws its own light. */
  floorAt?: number;
}) {
  const from = (alpha: number) => hexAlpha(tone.from, alpha);
  const reachY = (lamp.reachY * 100) / (100 + lamp.above);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* The layer starts at the lamp, over the card: Android centres a light placed outside its own layer. */}
      <View
        style={[
          StyleSheet.absoluteFill,
          { top: `${-lamp.above}%` },
          glow(
            `radial-gradient(${lamp.reachX}% ${reachY.toFixed(1)}% at ${lamp.x}% 0%, ${hexAlpha(tone.to, lamp.strength)} 0%, ${hexAlpha(tone.to, 0)} 100%)`,
          ),
        ]}
      />
      {floorAt === undefined ? null : (
        <View
          style={[
            styles.floor,
            { top: floorAt - FLOOR_DEPTH / 2 },
            glow(`radial-gradient(50% 50% at 50% 50%, ${from(0.62)} 0%, ${from(0.14)} 55%, ${from(0)} 100%)`),
          ]}
        />
      )}
    </View>
  );
});

/** Light passing along the top of a card while its Bot works. */
export function WorkingLine({ color }: { color: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const reduced = useReducedMotion();
  const seen = useFigureAnimationActive();
  const moves = seen && !reduced;
  const at = useSharedValue(0);
  useEffect(() => {
    if (!moves) return undefined;
    at.set(0);
    at.set(withRepeat(withTiming(1, { duration: 2800, easing: Easing.linear }), -1));
    return () => at.set(0);
  }, [at, moves]);
  const place = useAnimatedStyle(() => ({ left: `${-45 + at.get() * 145}%` }));
  return (
    <Animated.View pointerEvents="none" style={[styles.working, reduced ? styles.workingStill : place]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={`pass${id}`} x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={color} stopOpacity={0} />
            <Stop offset="0.5" stopColor={color} stopOpacity={1} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#pass${id})`} />
      </Svg>
    </Animated.View>
  );
}

/**
 * A lit card. The whole of it is one press, drawn behind what it shows, so the
 * buttons on it stay their own for a finger and for a screen reader.
 */
export function LitCard({
  tone,
  state,
  label,
  onPress,
  onLongPress,
  lamp,
  floorAt,
  style,
  children,
}: {
  tone: BotCrestTone;
  state: BotState;
  label: string;
  onPress: () => void;
  onLongPress?: () => void;
  lamp?: Lamp;
  floorAt?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const tokens = useTokens();
  const { animatedStyle, onPressIn, onPressOut } = usePressScale();
  return (
    <Animated.View style={[styles.card, style, animatedStyle]}>
      <CardLight tone={tone} lamp={lamp} floorAt={floorAt} />
      {state.kind === 'working' ? <WorkingLine color={tone.from} /> : null}
      <Pressable
        testID="bot-card"
        onPress={async () => {
          await haptics.selection();
          onPress();
        }}
        onLongPress={
          onLongPress
            ? async () => {
                await haptics.selection();
                onLongPress();
              }
            : undefined
        }
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[
          StyleSheet.absoluteFill,
          styles.edge,
          state.kind === 'waiting'
            ? { borderColor: hexAlpha(tokens.statusConnecting, 0.62), borderWidth: 1.5 }
            : { borderTopColor: hexAlpha(tone.from, 0.34) },
        ]}
      />
      {children}
    </Animated.View>
  );
}

/** The "…" on a card: everything about its Bot. */
export function MoreButton({ name, onPress, style }: { name: string; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  return (
    <PressableScale
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={`More about ${name}`}
      style={[styles.more, style]}>
      <Icon name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }} size={20} color="textSecondary" />
    </PressableScale>
  );
}

/** What the state is written in: amber when it waits, the Bot's own light while it works. */
export function StateText({ state, tone, now, align }: { state: BotState; tone: BotCrestTone; now: number; align?: 'center' }) {
  const tokens = useTokens();
  const color =
    state.kind === 'waiting' ? tokens.statusConnecting : state.kind === 'working' ? tone.from : tokens.textSecondary;
  return (
    <Text variant="caption" numberOfLines={1} style={{ color, textAlign: align }}>
      {botStateLine(state, now)}
    </Text>
  );
}

export type BotCardProps = {
  bot: PublicBot;
  state?: BotState;
  now: number;
  onOpen: (bot: PublicBot) => void;
  onDetail?: (bot: PublicBot) => void;
};

/** One Bot standing in its own light, and what it is doing. */
export const BotCard = memo(function BotCard({ bot, state = READY, now, onOpen, onDetail }: BotCardProps) {
  const { tone } = useBotCrest(bot.id, bot.displayName);
  const detail = onDetail ? () => onDetail(bot) : undefined;
  return (
    <LitCard
      tone={tone}
      state={state}
      label={`${bot.displayName}, ${botStateLine(state, now)}`}
      onPress={() => onOpen(bot)}
      onLongPress={detail}
      floorAt={STONE_TOP + STONE + 5}
      style={styles.cast}>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.castBody}>
        <BotAvatar botId={bot.id} name={bot.displayName} size={STONE} mood={state.kind === 'working' ? 'thinking' : 'idle'} />
        <View style={styles.castText}>
          <Text variant="callout" numberOfLines={1} style={styles.name}>
            {bot.displayName}
          </Text>
          <StateText state={state} tone={tone} now={now} align="center" />
        </View>
      </View>
      {detail ? <MoreButton name={bot.displayName} onPress={detail} style={styles.castMore} /> : null}
    </LitCard>
  );
});

/** The empty place beside an odd last card. */
export function NewBotCard({ onPress }: { onPress: () => void }) {
  return (
    <PressableScale
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel="New Bot"
      style={[styles.cast, styles.add]}>
      {/* Drawn over the card: a border of its own would make it wider than its neighbour. */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.addEdge]} />
      <Icon name={{ ios: 'plus', android: 'add', web: 'add' }} size={26} color="textSecondary" />
      <Text variant="callout" color="secondary">
        New Bot
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: CARD_RADIUS, overflow: 'hidden', backgroundColor: CARD_GROUND },
  edge: {
    borderRadius: CARD_RADIUS,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.045)',
  },
  floor: { position: 'absolute', left: '50%', marginLeft: -FLOOR_WIDTH / 2, width: FLOOR_WIDTH, height: FLOOR_DEPTH },
  working: { position: 'absolute', top: 0, left: 0, width: '45%', height: 2 },
  workingStill: { left: '27.5%' },
  more: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  cast: { flex: 1, minHeight: 172 },
  castBody: { alignItems: 'center', paddingTop: STONE_TOP, paddingBottom: Spacing.three, paddingHorizontal: 12 },
  castText: { alignItems: 'center', alignSelf: 'stretch', marginTop: 20, gap: 2 },
  castMore: { position: 'absolute', top: 1, right: 1 },
  name: { fontFamily: FontFamily.sansSemiBold, fontSize: 16.5, lineHeight: 22, textAlign: 'center' },
  add: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  addEdge: {
    borderRadius: CARD_RADIUS,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.11)',
  },
});
