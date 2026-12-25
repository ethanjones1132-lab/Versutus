import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';

export type UsageBar = { label: string; value: number; text: string; today?: boolean };

/** A week of bars. The tallest day fills the row, or `full` does. A zero day draws no bar. */
export function UsageBars({ bars, color, full }: { bars: UsageBar[]; color: string; full?: number }) {
  const peak = full ?? Math.max(0, ...bars.map((bar) => bar.value));
  return (
    <View style={styles.row}>
      {bars.map((bar) => {
        const height = peak > 0 && bar.value > 0 ? Math.max(4, (bar.value / peak) * 62) : 0;
        return (
          <View key={bar.label} style={styles.day}>
            <Text variant="caption" color={bar.today ? 'primary' : 'secondary'}>{bar.text}</Text>
            <View style={[styles.bar, { height, backgroundColor: color, opacity: bar.today ? 1 : 0.5 }]} />
            <Text variant="caption" color={bar.today ? 'primary' : 'secondary'}>{bar.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', height: 104, gap: 9, marginTop: 12 },
  day: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%', gap: 7 },
  bar: { width: 24, borderTopLeftRadius: 5, borderTopRightRadius: 5, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 },
});
