import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { planSentence, fullest, wholePercent, evenUse } from '@/lib/usage/forecast';
import { planDisplayName } from '@/lib/usage/plans';
import { planRgb } from '@/lib/usage/plan-look';
import type { UsagePlan } from '@/lib/usage/types';

const SHELF = { width: 84, height: 196 };
const HERO = { width: 104, height: 212 };

/**
 * A still glass. The fill is a clipped view that rises once, by transform.
 * Reduced motion puts the fill where it belongs with no animation.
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
  const percent = limit ? wholePercent(limit) : 0;
  const even = limit ? evenUse(limit, now) : null;
  const pad = 5;
  const innerW = box.width - pad * 2;
  const innerH = box.height - pad * 2;
  const radius = box.width * 0.34;
  const target = innerH * (1 - percent / 100);
  const [rise] = useState(() => new Animated.Value(innerH));

  useEffect(() => {
    let cancel = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (cancel) return;
      if (reduced) {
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
  }, [rise, target]);

  const windowName = limit ? limit.name.toLowerCase() : '';
  const caption = !limit
    ? plan.state === 'signed-out'
      ? 'Signed out'
      : 'Could not be read'
    : windowName === 'week' || limit.minutes === 10080
      ? 'this week'
      : windowName === 'month' || (limit.minutes ?? 0) >= 28 * 1440
        ? 'this month'
        : windowName === 'day' || limit.minutes === 1440
          ? 'today'
          : limit.name;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sentence}
      onPress={onPress}
      style={[styles.glass, { width: size === 'shelf' ? 104 : box.width }]}>
      <View style={{ width: box.width, height: box.height }}>
        <Svg width={box.width} height={box.height}>
          <Defs>
            <LinearGradient id={`rim-${plan.id}`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#ffffff" stopOpacity="0.62" />
              <Stop offset="0.3" stopColor="#ffffff" stopOpacity="0.2" />
              <Stop offset="1" stopColor={planRgb(plan.id)} stopOpacity="0.5" />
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
            stroke={`url(#rim-${plan.id})`}
            strokeWidth={1.5}
          />
        </Svg>
        <View
          pointerEvents="none"
          style={[styles.clip, { left: pad, top: pad, width: innerW, height: innerH, borderRadius: radius - pad }]}>
          <Animated.View
            style={{
              height: innerH,
              backgroundColor: planRgb(plan.id, 0.85),
              transform: [{ translateY: rise }],
            }}
          />
        </View>
        {even != null && even > 0 && even < 100 ? (
          <View
            pointerEvents="none"
            style={[styles.mark, { top: pad + innerH * (1 - even / 100) }]}
          />
        ) : null}
      </View>
      {limit && size !== 'hero' ? (
        <Text style={styles.percent}>
          {percent}
          <Text style={styles.unit}>%</Text>
        </Text>
      ) : null}
      <Text style={styles.name}>{planDisplayName(plan.id)}</Text>
      <Text variant="caption" color="secondary">{caption}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  glass: { alignItems: 'center' },
  clip: { position: 'absolute', overflow: 'hidden' },
  mark: {
    position: 'absolute',
    right: -8,
    width: 19,
    height: 2,
    borderRadius: 1,
    backgroundColor: '#ffffff',
  },
  percent: {
    marginTop: 14,
    fontFamily: FontFamily.serif,
    fontSize: 40,
    lineHeight: 40,
    letterSpacing: -0.8,
  },
  unit: { fontFamily: FontFamily.serif, fontSize: 24, lineHeight: 28 },
  name: { marginTop: 5, fontSize: 15, lineHeight: 20, fontWeight: '500' },
});
