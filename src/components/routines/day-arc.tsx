import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { Text } from '@/components/ui';
import { FontFamily, Motion, Palette } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import {
  arcPath,
  arcPoint,
  clockFace,
  relativeUntil,
  type DayArc as DayArcModel,
} from '@/lib/routines/day-arc';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

const HOURS = [6, 12, 18] as const;

type DayArcViewProps = {
  arc: DayArcModel;
  now: Date;
  hour12: boolean;
  /** Large text sits under the curve so a 200% size is not clipped. */
  stacked: boolean;
  empty: boolean;
  /** Shown when nothing is scheduled next, and the list is not empty. */
  idle: string;
};

/**
 * Midnight to midnight. The lit part eases in once. The whole curve is one
 * summary; the list under it is what can be pressed.
 */
export function DayArcView({ arc, now, hour12, stacked, empty, idle }: DayArcViewProps) {
  const tokens = useTokens();
  const reduced = useReducedMotion();
  const lit = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    lit.value = reduced ? 1 : withTiming(1, { duration: 700, easing: Motion.easing.decelerate });
  }, [lit, reduced]);
  const litStyle = useAnimatedStyle(() => ({ opacity: lit.value }));
  const scale = arc.width / 390;
  const face = arc.next ? clockFace(new Date(arc.next.at), hour12) : null;
  const summary = empty
    ? 'Nothing planned yet. Give a Bot a job and a time.'
    : arc.next
      ? arc.summary
      : `Nothing coming up. ${idle}`;

  return (
    <View
      accessible
      accessibilityRole="summary"
      accessibilityLabel={summary}
      style={[styles.wrap, { width: arc.width, minHeight: arc.height }, stacked ? null : { height: arc.height }]}>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.stage, { height: arc.height }]}>
        <Svg width={arc.width} height={arc.height}>
          <Path
            d={arcPath(arc.width, 0, 24)}
            stroke={hexAlpha('#FFFFFF', 0.17)}
            strokeWidth={2}
            strokeLinecap="round"
            fill="none"
          />
          {oddHours(arc.width, arc.nowHour).map((tick) => (
            <Circle
              key={tick.hour}
              cx={tick.x}
              cy={tick.y}
              r={2.6}
              fill={tick.past ? Palette.accentWarm : tokens.textTertiary}
            />
          ))}
          {arc.dots.map((dot) => (
            <Circle
              key={dot.key}
              cx={dot.x}
              cy={dot.y}
              r={3}
              fill={dot.past ? Palette.accentWarm : tokens.textTertiary}
            />
          ))}
        </Svg>
        <Animated.View style={[StyleSheet.absoluteFill, litStyle]} pointerEvents="none">
          <Svg width={arc.width} height={arc.height}>
            <Path
              d={arcPath(arc.width, 0, arc.nowHour)}
              stroke={Palette.accentWarm}
              strokeWidth={3}
              strokeLinecap="round"
              fill="none"
            />
          </Svg>
          <View
            style={[
              styles.glow,
              { left: arc.now.x - 22, top: arc.now.y - 22 },
              glow(
                `radial-gradient(circle at 50% 50%, ${hexAlpha('#FFFFFF', 0.95)} 0%, ${hexAlpha(Palette.accentWarm, 0.55)} 22%, ${hexAlpha(Palette.accent, 0)} 72%)`,
              ),
            ]}
          />
          <View style={[styles.dot, { left: arc.now.x - 5, top: arc.now.y - 5, backgroundColor: tokens.textPrimary }]} />
        </Animated.View>
        {hourLabels(arc.width, hour12).map((mark) => (
          <Text
            key={mark.label}
            variant="caption"
            color="secondary"
            style={[styles.hour, { left: mark.x - 32, top: mark.y - 3 }]}>
            {mark.label}
          </Text>
        ))}
        {arc.bots.map((bot) => (
          <View
            key={bot.key}
            style={{
              position: 'absolute',
              left: bot.x - bot.size / 2,
              top: bot.y - bot.size / 2,
              opacity: bot.past ? 0.5 : 1,
            }}>
            <BotAvatar botId={bot.botId ?? bot.routineKey} name={bot.name} size={bot.size} animated={false} />
          </View>
        ))}
      </View>
      {stacked ? <View style={{ height: arc.height }} /> : null}
      <View style={stacked ? styles.heroFlow : [styles.hero, { top: 140 * scale }]} pointerEvents="none">
        {face ? (
          <Text
            style={[styles.clock, { color: tokens.textPrimary }]}
            adjustsFontSizeToFit
            numberOfLines={1}
            maxFontSizeMultiplier={2}>
            {face.clock}
            {face.meridiem ? <Text style={[styles.meridiem, { color: tokens.textPrimary }]}>{` ${face.meridiem}`}</Text> : null}
          </Text>
        ) : (
          <Text style={[styles.emptyTitle, { color: tokens.textPrimary }]} maxFontSizeMultiplier={2}>
            {empty ? 'Nothing planned yet' : 'Nothing coming up'}
          </Text>
        )}
        {face && arc.next ? (
          <Text style={[styles.sub, { color: tokens.textPrimary }]} maxFontSizeMultiplier={2}>
            {`${arc.next.name} `}
            <Text style={[styles.sub, { color: tokens.textSecondary }]}>{relativeUntil(arc.next.at, now.getTime())}</Text>
          </Text>
        ) : (
          <Text style={[styles.sub, { color: tokens.textSecondary }]} maxFontSizeMultiplier={2}>
            {empty ? 'Give a Bot a job and a time' : idle}
          </Text>
        )}
      </View>
    </View>
  );
}

function oddHours(width: number, nowHour: number): { hour: number; x: number; y: number; past: boolean }[] {
  const ticks = [];
  for (let hour = 1; hour < 24; hour += 2) {
    const point = arcPoint(hour, width, 0);
    ticks.push({ hour, x: point.x, y: point.y, past: hour < nowHour });
  }
  return ticks;
}

function hourLabels(width: number, hour12: boolean): { label: string; x: number; y: number }[] {
  const scale = width / 390;
  const names = hour12
    ? (['6 AM', 'Noon', '6 PM'] as const)
    : (['6', '12', '18'] as const);
  return HOURS.map((hour, index) => {
    const point = arcPoint(hour, width, -14 * scale);
    return { label: names[index], x: point.x, y: point.y };
  });
}

const styles = StyleSheet.create({
  wrap: {
    marginHorizontal: -22,
  },
  stage: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
  },
  glow: {
    position: 'absolute',
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  dot: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  hour: {
    position: 'absolute',
    width: 64,
    textAlign: 'center',
    fontSize: 13,
  },
  hero: {
    position: 'absolute',
    left: 22,
    right: 22,
    alignItems: 'center',
  },
  heroFlow: {
    paddingHorizontal: 22,
    paddingTop: 12,
    alignItems: 'center',
  },
  clock: {
    fontFamily: FontFamily.serif,
    fontSize: 62,
    lineHeight: 66,
    letterSpacing: -1.5,
    width: '100%',
    textAlign: 'center',
    flexGrow: 1,
  },
  meridiem: {
    fontFamily: FontFamily.serif,
    fontSize: 30,
    letterSpacing: 0,
  },
  emptyTitle: {
    fontFamily: FontFamily.serif,
    fontSize: 44,
    lineHeight: 48,
    width: '100%',
    textAlign: 'center',
    flexGrow: 1,
  },
  sub: {
    fontSize: 15.5,
    lineHeight: 22,
    marginTop: 8,
    width: '100%',
    textAlign: 'center',
    flexGrow: 1,
  },
});
