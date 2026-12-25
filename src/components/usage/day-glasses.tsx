import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { LiquidShelf } from '@/components/material/liquid';
import { Text } from '@/components/ui';
import { planInkHex } from '@/lib/usage/plan-look';
import type { PlanId } from '@/lib/usage/types';

export type DayGlass = { key: string; label: string; left: number; today: boolean };

const GLASS = { width: 43, height: 79 };
const STEP = 57.5;
const HEAD = 30;

/** What was left at the end of each day, the same glass over and over as it empties. */
export function DayGlasses({ planId, days, inset }: { planId: PlanId; days: readonly DayGlass[]; inset: number }) {
  const { width } = useWindowDimensions();
  const room = width - inset * 2;
  const step = Math.min(STEP, room / Math.max(1, days.length));
  const k = Math.min(1, step / STEP + 0.04);
  const glass = { width: GLASS.width * k, height: GLASS.height * k };
  const start = inset + Math.max(0, (room - step * days.length) / 2);
  const height = HEAD + glass.height + 18;
  return (
    <View style={{ width, marginLeft: -inset }}>
      <LiquidShelf
        glasses={days.map((day, index) => ({
          key: day.key,
          ink: planInkHex(planId),
          level: day.left / 100,
          x: start + step * (index + 0.5),
          y: HEAD + glass.height / 2,
          ...glass,
        }))}
        width={width}
        height={height}
        active
        rise
        glow={0.6}
      />
      {days.map((day, index) => (
        <View
          key={day.key}
          accessible
          accessibilityLabel={`${day.label}, ${Math.round(day.left)} percent left`}
          style={[styles.day, { left: start + step * index, width: step }]}>
          <Text maxFontSizeMultiplier={1.15} color={day.today ? 'primary' : 'secondary'} style={styles.text}>{`${Math.round(day.left)}%`}</Text>
          <Text maxFontSizeMultiplier={1.15} color={day.today ? 'primary' : 'secondary'} style={styles.text}>{day.label}</Text>
        </View>
      ))}
      <View style={styles.foot} />
    </View>
  );
}

const styles = StyleSheet.create({
  day: { position: 'absolute', top: 0, bottom: 0, justifyContent: 'space-between' },
  text: { alignSelf: 'stretch', textAlign: 'center', fontSize: 14, lineHeight: 19 },
  foot: { height: 16 },
});
