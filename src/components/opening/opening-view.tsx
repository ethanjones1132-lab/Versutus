import { useEffect, useRef, useState, type RefObject } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { PulsingDot, statusColor } from '@/components/connection-badge';
import { TiltSource } from '@/components/layout/tilt-source';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { useTokens } from '@/hooks/use-tokens';
import type { FigureMood } from '@/lib/avatar/figure-motion';
import type { ConnectionStatus } from '@/lib/gateway/types';
import { haptics } from '@/lib/haptics';
import { greetingFor } from '@/lib/home/greeting';
import { OPENING_HEADER, WORDS_BELOW, largestStone, openingLayout } from '@/lib/opening/layout';
import { FIRST_LIGHT_MS, HANDOVER_MS, firstLight } from '@/lib/opening/light';

import { HermesDown, type HermesDownProps } from './hermes-down';
import { OpeningStone } from './opening-stone';

/** Who stands in the light. No `botId` is Direct chat, or a Bot not read yet. */
export type InFrame = { botId?: string; name?: string; about?: string };

export type OpeningAction = { label: string; onPress: () => void };

export type OpeningViewProps = {
  front: InFrame;
  hermesDown?: HermesDownProps;
  /** The one Chat opens on; the words then greet you instead of naming it. */
  isDefault: boolean;
  /** The Gate's one line, or what went wrong reading the Bots. */
  line: string;
  onLine?: () => void;
  status: ConnectionStatus;
  action?: OpeningAction;
  /** Said for a moment in the action's place. */
  said?: string;
  tone: { from: string };
  mood: FigureMood;
  /** The screen is in front of you. */
  active: boolean;
  onStonePress?: () => void;
  /** Where the stone stands, for whatever carries it on from here. */
  placeRef?: RefObject<{ centreY: number; size: number } | null>;
};

/** Once per app start, whichever way the opening is reached. */
let dawnBroke = false;

/** Until the Bots are read there may be nobody to draw. */
const known = (front: InFrame) => Boolean(front.botId || front.name);

type Cast = { key: number; front: InFrame; arriving: boolean };

const SETTLE = { duration: 240, easing: Easing.out(Easing.cubic) };

/** Your default Bot, alone in its own light, and what to do next. */
export function OpeningView({
  front,
  hermesDown,
  isDefault,
  line,
  onLine,
  status,
  action,
  said,
  tone,
  mood,
  active,
  onStonePress,
  placeRef,
}: OpeningViewProps) {
  const tokens = useTokens();
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const foreground = useAppForeground();
  const [first] = useState(() => !dawnBroke && !reduced);
  const [reaction, setReaction] = useState(0);
  const awake = active && foreground;

  // ── First light ──
  const dawn = useSharedValue<number | null>(first ? 0 : null);
  useEffect(() => {
    dawnBroke = true;
    if (first) dawn.set(withTiming(FIRST_LIGHT_MS, { duration: FIRST_LIGHT_MS, easing: Easing.linear }));
  }, [dawn, first]);

  // ── One Bot handing the light to the next ──
  const [cast, setCast] = useState<{ now: Cast; leaving?: Cast }>({ now: { key: 0, front, arriving: false } });
  if (cast.now.front.botId !== front.botId) {
    setCast({
      now: { key: cast.now.key + 1, front, arriving: !reduced },
      leaving: reduced || !known(cast.now.front) ? undefined : cast.now,
    });
  }
  const inFrame = useRef(cast.now.key);
  const titles = useSharedValue(1);
  const [words, setWords] = useState({ key: 0, front, isDefault, line, action });
  const latest = { key: cast.now.key, front, isDefault, line, action };
  const changing = cast.leaving !== undefined && words.key !== cast.now.key;
  useEffect(() => {
    if (inFrame.current === cast.now.key) return undefined;
    inFrame.current = cast.now.key;
    if (!cast.now.arriving) return undefined;
    titles.set(withTiming(0, { duration: HANDOVER_MS * 0.42 }));
    // The words change in the dark between the two.
    const swap = setTimeout(() => {
      setWords((was) => ({ ...was, key: cast.now.key }));
      titles.set(withTiming(1, { duration: HANDOVER_MS * 0.5 }));
    }, HANDOVER_MS * 0.45);
    const done = setTimeout(
      () => setCast((was) => (was.now.key === cast.now.key ? { now: was.now } : was)),
      HANDOVER_MS + 40,
    );
    return () => {
      clearTimeout(swap);
      clearTimeout(done);
    };
  }, [cast.now, titles]);
  // What the words last said, kept until the dark moment they change in.
  if (!changing && (words.front !== front || words.isDefault !== isDefault || words.line !== line || words.action !== action || words.key !== cast.now.key)) {
    setWords(latest);
  }
  const shown = changing ? words : latest;

  // ── Where everything stands ──
  const base = largestStone(width);
  const stage = useSharedValue(0);
  const text = useSharedValue(0);
  const centreY = useSharedValue(0);
  const scale = useSharedValue(1);
  const measured = useRef({ stage: 0, text: 0 });
  const [showText, setShowText] = useState(true);
  useAnimatedReaction(
    () =>
      stage.get() > 0
        ? openingLayout({ width, dockTop: stage.get(), topInset: -OPENING_HEADER, textBlock: text.get() })
        : null,
    (next, before) => {
      if (!next) return;
      const settle = before && !reduced;
      if (!before || next.centreY !== before.centreY || next.size !== before.size) {
        centreY.set(settle ? withTiming(next.centreY, SETTLE) : next.centreY);
        scale.set(settle ? withTiming(next.size / base, SETTLE) : next.size / base);
      }
      if (next.showText !== before?.showText) runOnJS(setShowText)(next.showText);
    },
    [width, base, reduced],
  );
  const place = () => {
    const { stage: height, text: block } = measured.current;
    if (!placeRef || height <= 0) return;
    const { centreY: y, size } = openingLayout({ width, dockTop: height, topInset: -OPENING_HEADER, textBlock: block });
    placeRef.current = { centreY: y, size };
  };
  const onStage = (event: LayoutChangeEvent) => {
    measured.current.stage = event.nativeEvent.layout.height;
    stage.set(event.nativeEvent.layout.height);
    place();
  };
  const onText = (event: LayoutChangeEvent) => {
    measured.current.text = event.nativeEvent.layout.height;
    text.set(event.nativeEvent.layout.height);
    place();
  };

  const tiltX = useSharedValue(0);
  const tiltY = useSharedValue(0);
  const wordsStyle = useAnimatedStyle(() => ({
    opacity: withTiming(showText ? 1 : 0, { duration: reduced ? 0 : 160 }),
    transform: [{ translateY: centreY.get() + base * scale.get() * WORDS_BELOW + 12 * (1 - firstLight(dawn.get()).words) }],
  }));
  const titleStyle = useAnimatedStyle(() => ({ opacity: hermesDown ? 1 : titles.get() * firstLight(dawn.get()).words }));
  const targetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: centreY.get() - base / 2 }, { scale: scale.get() }],
  }));

  const performer = (one: Cast, leaving: boolean) => (
    <OpeningStone
      key={one.key}
      botId={one.front.botId}
      name={one.front.name}
      size={base}
      scale={scale}
      centreY={centreY}
      dawn={dawn}
      arriving={one.arriving}
      leaving={leaving}
      wake={first || one.arriving}
      active={awake}
      dark={Boolean(hermesDown)}
      mood={leaving ? 'idle' : mood}
      reaction={leaving ? 0 : reaction}
      tiltX={tiltX}
      tiltY={tiltY}
    />
  );

  const greets = shown.isDefault && (Boolean(shown.front.botId) || !shown.front.name);
  const title = greets ? greetingFor(new Date()) : (shown.front.name ?? '');
  const titleSize = Math.min(50, Math.max(38, width * 0.122));

  return (
    <View testID="opening" style={styles.stage} onLayout={onStage}>
      {awake && !reduced ? <TiltSource tiltX={tiltX} tiltY={tiltY} /> : null}
      {cast.leaving ? performer(cast.leaving, true) : null}
      {known(front) ? performer(cast.now, false) : null}

      <Animated.View style={[styles.target, { width: base, height: base, marginLeft: -base / 2 }, targetStyle]}>
        <Pressable
          onPress={() => {
            setReaction((count) => count + 1);
            void haptics.selection();
            onStonePress?.();
          }}
          accessibilityRole={onStonePress ? 'button' : 'image'}
          accessibilityLabel={`${front.name ?? 'Your Bot'}${onStonePress ? '. Switch Bot' : ''}`}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <Animated.View
        style={[styles.words, wordsStyle]}
        onLayout={onText}
        pointerEvents={showText ? 'box-none' : 'none'}
        accessibilityElementsHidden={!showText}
        importantForAccessibility={showText ? 'auto' : 'no-hide-descendants'}>
        <Animated.View style={[styles.lines, titleStyle]} accessibilityLiveRegion="polite" pointerEvents="box-none">
          {hermesDown ? <HermesDown {...hermesDown} /> : <>
          <Title text={title} italic={greets} size={titleSize} />
          {shown.isDefault || !shown.front.about ? (
            <Pressable
              onPress={onLine}
              disabled={!onLine}
              hitSlop={10}
              accessibilityRole={onLine ? 'button' : undefined}
              accessibilityLabel={shown.line}
              style={styles.line}>
              <PulsingDot color={statusColor(tokens, status)} active={status === 'connecting' || status === 'reconnecting'} />
              <Text variant="callout" color="secondary" numberOfLines={2} style={styles.lineText}>
                {shown.line}
              </Text>
            </Pressable>
          ) : (
            <Text variant="callout" color="secondary" numberOfLines={2} style={styles.about}>
              {shown.front.about}
            </Text>
          )}
          <View style={styles.action}>
            {said ? (
              <Text variant="callout" style={{ color: tone.from }}>
                {said}
              </Text>
            ) : shown.action ? (
              <PressableScale
                onPress={shown.action.onPress}
                accessibilityRole="button"
                accessibilityLabel={shown.action.label}
                style={styles.actionPress}>
                <Text variant="callout" style={{ color: tone.from }}>
                  {shown.action.label}
                </Text>
              </PressableScale>
            ) : null}
          </View>
          </>}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

/** The serif line. A greeting leans on its last word, as it does across the app. */
function Title({ text, italic, size }: { text: string; italic: boolean; size: number }) {
  const split = italic ? text.lastIndexOf(' ') : -1;
  const set = { fontSize: size, lineHeight: Math.round(size * 1.08), textAlign: 'center' as const };
  return (
    <Text variant="display" numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3} style={[set, styles.title]}>
      {split < 0 ? text : text.slice(0, split + 1)}
      {split < 0 ? null : (
        <Text variant="display" maxFontSizeMultiplier={1.3} style={[set, styles.italic]}>
          {text.slice(split + 1)}
        </Text>
      )}
    </Text>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: 'visible' },
  target: { position: 'absolute', left: '50%', top: 0 },
  words: { position: 'absolute', left: 0, right: 0, top: 0, paddingHorizontal: Spacing.four },
  lines: { alignItems: 'center' },
  // The whole line, not its own width: Android measures two faces in one line a
  // hair short, and the last word then wraps out of sight.
  title: { alignSelf: 'stretch' },
  italic: { fontFamily: FontFamily.serifItalic },
  // The room above makes a 20 dp line 44 to touch. It is taken back from the margin,
  // and grows upward so it never covers the action below.
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingTop: 24,
    marginTop: Spacing.two - 24,
    maxWidth: '100%',
  },
  lineText: { flexShrink: 1, textAlign: 'center' },
  about: { marginTop: Spacing.two, textAlign: 'center' },
  action: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  actionPress: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: Spacing.three },
});
