import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { evenUse, refillWords, wholePercent } from '@/lib/usage/forecast';
import { planRgb } from '@/lib/usage/plan-look';
import type { PlanId, UsageLimit } from '@/lib/usage/types';

/** One limit: percent, the fill, the even-use mark, and when it refills. */
export function LimitRow({
  planId,
  limit,
  now,
  locale,
}: {
  planId: PlanId;
  limit: UsageLimit;
  now: Date;
  locale?: string;
}) {
  const percent = wholePercent(limit);
  const even = evenUse(limit, now);
  const words = refillWords(limit, now, locale);
  const likely = words.startsWith('Likely');
  return (
    <View style={styles.row}>
      <View style={styles.line}>
        <Text style={styles.name} numberOfLines={2}>{limit.name}</Text>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${percent}%`, backgroundColor: planRgb(planId) }]} />
          {even != null && even > 0 && even < 100 ? (
            <View style={[styles.mark, { left: `${even}%` }]} />
          ) : null}
        </View>
        <Text style={styles.percent}>{percent}%</Text>
      </View>
      {words ? (
        <Text variant="caption" color={likely ? 'statusConnecting' : 'secondary'} style={styles.words}>
          {words}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 44, justifyContent: 'center', paddingVertical: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { width: 72, fontSize: 15, lineHeight: 20 },
  track: {
    flex: 1,
    height: 10,
    borderRadius: 5,
    backgroundColor: 'rgba(255,255,255,0.09)',
    overflow: 'hidden',
  },
  fill: { height: 10, borderRadius: 5 },
  mark: {
    position: 'absolute',
    top: -4,
    width: 2,
    height: 18,
    borderRadius: 1,
    backgroundColor: '#ffffff',
  },
  percent: { width: 44, textAlign: 'right', fontWeight: '600', fontSize: 15, fontVariant: ['tabular-nums'] },
  words: { marginLeft: 84, marginTop: 2 },
});
