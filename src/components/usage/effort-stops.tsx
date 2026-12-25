import { useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { Palette } from '@/constants/tokens';
import { hexAlpha } from '@/lib/stage/composer-light';
import { effortLabel, effortStops, planRgb } from '@/lib/usage/plan-look';
import type { PlanId } from '@/lib/usage/types';

/**
 * The effort row. One adjustable control for a screen reader.
 * Each stop is a 44 dp target. No list draws nothing.
 */
export function EffortStops({
  efforts,
  value,
  onChange,
  planId = 'chatgpt',
}: {
  efforts: readonly string[];
  value: string;
  onChange: (effort: string) => void;
  planId?: PlanId;
}) {
  const stops = effortStops(efforts);
  const width = useRef(1);
  if (stops.length === 0) return null;
  const found = stops.indexOf(value);
  const index = found >= 0 ? found : 0;
  const selected = stops[index] ?? stops[0];

  function pick(next: number) {
    const at = Math.min(stops.length - 1, Math.max(0, next));
    const effort = stops[at];
    if (effort) onChange(effort);
  }

  function pickAt(x: number) {
    if (stops.length === 1) {
      pick(0);
      return;
    }
    pick(Math.round((x / width.current) * (stops.length - 1)));
  }

  return (
    <View>
      <View style={styles.heading}>
        <Text color="secondary">Effort</Text>
        <Text style={styles.value}>{effortLabel(selected)}</Text>
      </View>
      <View
        accessibilityRole="adjustable"
        accessibilityLabel={`Effort, ${effortLabel(selected)}`}
        accessibilityValue={{ min: 0, max: stops.length - 1, now: index, text: effortLabel(selected) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'increment') pick(index + 1);
          if (event.nativeEvent.actionName === 'decrement') pick(index - 1);
        }}
        onLayout={(event) => {
          width.current = Math.max(1, event.nativeEvent.layout.width);
        }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderRelease={(event) => pickAt(event.nativeEvent.locationX)}
        style={styles.track}>
        <View style={styles.rail} />
        <View style={styles.stops}>
          {stops.map((stop, at) => (
            <Pressable
              key={at}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              onPress={() => pick(at)}
              style={styles.stop}>
              <View
                style={[
                  styles.dot,
                  at === index ? styles.knob : null,
                  { backgroundColor: at <= index ? (at === index ? '#ffffff' : planRgb(planId)) : '#8d929d' },
                ]}
              />
            </Pressable>
          ))}
        </View>
      </View>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.names}>
        {stops.map((stop, at) => (
          <Text key={at} variant="caption" style={styles.name}>{effortLabel(stop)}</Text>
        ))}
      </View>
      <View style={styles.ends}>
        <Text variant="caption" color="secondary">Faster</Text>
        <Text variant="caption" color="secondary">Thinks longer</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  value: { fontWeight: '600', fontSize: 16 },
  track: { height: 44, justifyContent: 'center', marginTop: 13 },
  rail: {
    position: 'absolute',
    left: 18,
    right: 18,
    height: 4,
    borderRadius: 2,
    backgroundColor: hexAlpha(Palette.textPrimary, 0.14),
  },
  stops: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  stop: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  knob: { width: 26, height: 26, borderRadius: 13 },
  names: { flexDirection: 'row', justifyContent: 'space-between', gap: 4, marginTop: 4 },
  name: { flex: 1, textAlign: 'center', fontSize: 13, lineHeight: 16 },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 1 },
});
