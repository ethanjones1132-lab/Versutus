import { useEffect, useId, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { planSentence, fullest, wholeLeft, evenUse } from '@/lib/usage/forecast';
import { glow } from '@/lib/motion/glow';
import { planDisplayName } from '@/lib/usage/plans';
import { planRgb } from '@/lib/usage/plan-look';
import type { UsagePlan } from '@/lib/usage/types';

const SHELF = { width: 84, height: 196 };
const HERO = { width: 104, height: 212 };
const BUBBLES: readonly (readonly [number, number, number])[] = [
  [0.3, 0.8, 2.4],
  [0.62, 0.66, 1.7],
  [0.7, 0.9, 2.8],
  [0.42, 0.5, 1.4],
];

/**
 * A still glass, filled to what is left. The liquid, its surface and its bubbles rise together,
 * by one transform. Reduced motion puts them where they belong.
 */
export function PlanGlass({
  plan,
  now,
  locale,
  size,
  onPress,
}: {
  plan: UsagePlan;
  now: Date;
  locale?: string;
  size: 'shelf' | 'hero';
  onPress?: () => void;
}) {
  const box = size === 'hero' ? HERO : SHELF;
  const sentence = planSentence(plan, now, locale);
  const limit = plan.state === 'ok' ? fullest(plan) : undefined;
  const left = limit ? wholeLeft(limit) : 0;
  const even = limit ? evenUse(limit, now) : null;
  const pad = box.width < 40 ? 2.6 : 5;
  const innerW = box.width - pad * 2;
  const innerH = box.height - pad * 2;
  const radius = box.width * 0.34;
  const liquidH = innerH * (left / 100);
  const surface = innerH - liquidH;
  const meniscus = innerW * 0.085;
  const target = surface - meniscus;
  const [rise] = useState(() => new Animated.Value(innerH));
  const gid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const showMark = even != null && even > 0 && even < 100;
  // What even use would have left, so liquid under the mark is ahead of the pace.
  const markY = showMark ? pad + (innerH * (even ?? 0)) / 100 : 0;

  useEffect(() => {
    let cancel = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (cancel) return;
      if (reduced || left <= 0) {
        rise.setValue(target);
        return;
      }
      Animated.timing(rise, {
        toValue: target,
        duration: 600,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    });
    return () => {
      cancel = true;
      rise.stopAnimation();
    };
  }, [rise, target, left]);

  const windowName = limit ? limit.name.toLowerCase() : '';
  const caption = !limit
    ? plan.state === 'signed-out'
      ? 'Signed out'
      : 'Could not be read'
    : windowName === 'week' || limit.minutes === 10080
      ? 'left this week'
      : windowName === 'month' || (limit.minutes ?? 0) >= 28 * 1440
        ? 'left this month'
        : windowName === 'day' || limit.minutes === 1440
          ? 'left today'
          : `left of ${limit.name.toLowerCase()}`;
  const ink = planRgb(plan.id);
  const column = size === 'hero' ? 118 : 104;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sentence}
      onPress={onPress}
      style={[styles.glass, size === 'hero' ? { width: column } : { flexGrow: 1, flexBasis: column }]}>
      <View style={{ width: box.width, height: box.height, overflow: 'visible' }}>
        {left > 0 && box.width > 40 ? (
          <View
            pointerEvents="none"
            style={[
              styles.pool,
              glow(`radial-gradient(ellipse at center, ${planRgb(plan.id, 0.5)} 0%, ${planRgb(plan.id, 0)} 72%)`),
            ]}
          />
        ) : null}
        <Svg width={box.width} height={box.height}>
          <Defs>
            <LinearGradient id={`rim-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#ffffff" stopOpacity={0.62} />
              <Stop offset="0.3" stopColor="#ffffff" stopOpacity={0.2} />
              <Stop offset="1" stopColor={ink} stopOpacity={0.5} />
            </LinearGradient>
          </Defs>
          <Rect
            x={0.75}
            y={0.75}
            width={box.width - 1.5}
            height={box.height - 1.5}
            rx={radius}
            fill="#ffffff"
            fillOpacity={0.045}
            stroke={`url(#rim-${gid})`}
            strokeWidth={1.5}
          />
        </Svg>
        <View
          pointerEvents="none"
          style={[styles.clip, { left: pad, top: pad, width: innerW, height: innerH, borderRadius: radius - pad }]}>
          {left > 0 ? (
            <Animated.View style={{ height: Math.max(liquidH, 1) + meniscus, transform: [{ translateY: rise }] }}>
              <Svg width={innerW} height={Math.max(liquidH, 1) + meniscus}>
                <Defs>
                  <LinearGradient id={`liq-${gid}`} x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={ink} stopOpacity={1} />
                    <Stop offset="1" stopColor={ink} stopOpacity={0.42} />
                  </LinearGradient>
                </Defs>
                <Rect x={0} y={meniscus} width={innerW} height={Math.max(liquidH, 1)} fill={`url(#liq-${gid})`} />
                <Ellipse cx={innerW / 2} cy={meniscus} rx={innerW / 2} ry={meniscus} fill={ink} />
                <Ellipse cx={innerW / 2} cy={meniscus} rx={innerW / 2} ry={meniscus} fill="#ffffff" fillOpacity={0.4} />
                {box.width > 40
                  ? BUBBLES.map(([across, down, radiusBubble]) => (
                    <Circle
                      key={`${across}-${down}`}
                      cx={innerW * across}
                      cy={meniscus + Math.max(liquidH, 1) * down}
                      r={radiusBubble}
                      fill="#ffffff"
                      fillOpacity={0.28}
                    />
                  ))
                  : null}
              </Svg>
            </Animated.View>
          ) : null}
          <Svg width={innerW} height={innerH} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id={`side-${gid}`} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor="#ffffff" stopOpacity={0.3} />
                <Stop offset="0.2" stopColor="#ffffff" stopOpacity={0.03} />
                <Stop offset="0.74" stopColor="#000000" stopOpacity={0} />
                <Stop offset="1" stopColor="#000000" stopOpacity={0.34} />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={innerW} height={innerH} fill={`url(#side-${gid})`} />
          </Svg>
        </View>
        <Svg
          width={box.width + 12}
          height={box.height}
          style={styles.overhang}
          pointerEvents="none">
          <Path
            d={`M${box.width * (box.width < 40 ? 0.27 : 0.17)} ${box.height * 0.2}V${box.height * 0.42}`}
            stroke="#ffffff"
            strokeOpacity={0.6}
            strokeWidth={box.width * 0.045}
            strokeLinecap="round"
          />
          {showMark ? (
            <>
              <Path
                d={`M${box.width - 11} ${markY}h19`}
                stroke="#0a0a0b"
                strokeOpacity={0.7}
                strokeWidth={6}
                strokeLinecap="round"
              />
              <Path
                d={`M${box.width - 11} ${markY}h19`}
                stroke="#ffffff"
                strokeWidth={2.2}
                strokeLinecap="round"
              />
            </>
          ) : null}
        </Svg>
      </View>
      {limit && size !== 'hero' ? (
        <Text style={styles.percent}>
          {left}
          <Text style={styles.unit}>%</Text>
        </Text>
      ) : null}
      {size === 'hero' ? null : (
        <>
          <Text style={styles.name}>{planDisplayName(plan.id)}</Text>
          <Text variant="caption" color="secondary" style={styles.caption}>{caption}</Text>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  glass: { alignItems: 'center', overflow: 'visible' },
  overhang: { position: 'absolute', left: 0, top: 0 },
  pool: {
    position: 'absolute',
    left: -18,
    right: -18,
    bottom: -10,
    height: 34,
  },
  clip: { position: 'absolute', overflow: 'hidden' },
  percent: {
    marginTop: 14,
    fontFamily: FontFamily.serif,
    fontSize: 40,
    lineHeight: 40,
    letterSpacing: -0.8,
  },
  unit: { fontFamily: FontFamily.serif, fontSize: 24, lineHeight: 28 },
  // Full width: Android wraps a centred name that is only as wide as its words.
  name: { alignSelf: 'stretch', textAlign: 'center', marginTop: 5, fontSize: 15, lineHeight: 20, fontWeight: '500' },
  caption: { alignSelf: 'stretch', textAlign: 'center', fontSize: 14, lineHeight: 18, marginTop: 1 },
});
