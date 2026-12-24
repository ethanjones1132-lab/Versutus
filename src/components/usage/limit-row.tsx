import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { evenUse, refillWords, wholePercent } from '@/lib/usage/forecast';
import { glow } from '@/lib/motion/glow';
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
  const showMark = even != null && even > 0 && even < 100;
  return (
    <View style={styles.row}>
      <View style={styles.line}>
        <Text style={styles.name}>{limit.name}</Text>
        <View style={styles.trackWrap}>
          <View style={styles.track}>
            <View
              style={[
                styles.fill,
                { width: `${percent}%` },
                glow(`linear-gradient(90deg, ${planRgb(planId, 0.55)}, ${planRgb(planId, 1)})`),
              ]}
            />
          </View>
          {showMark ? (
            <View style={[styles.markHalo, { left: `${even}%` }]}>
              <View style={styles.mark} />
            </View>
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
  name: { width: 62, flexGrow: 0, flexShrink: 0, fontSize: 15, lineHeight: 20 },
  trackWrap: { flex: 1, height: 18, justifyContent: 'center' },
  track: {
    height: 10,
    borderRadius: 5,
    backgroundColor: 'rgba(255,255,255,0.09)',
    overflow: 'hidden',
  },
  fill: { height: 10, borderRadius: 5 },
  markHalo: {
    position: 'absolute',
    top: 0,
    width: 6,
    height: 18,
    marginLeft: -3,
    borderRadius: 3,
    backgroundColor: '#0a0a0b',
    alignItems: 'center',
  },
  mark: {
    width: 2,
    height: 18,
    borderRadius: 1,
    backgroundColor: '#ffffff',
  },
  percent: { width: 44, textAlign: 'right', fontWeight: '600', fontSize: 15, fontVariant: ['tabular-nums'] },
  words: { marginLeft: 74, marginTop: 2, flexGrow: 1, fontSize: 13.5, lineHeight: 18 },
});
