import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { LiquidTube } from '@/components/material/liquid';
import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { limitNote, refillWords, wholeLeft } from '@/lib/usage/forecast';
import { planInkHex } from '@/lib/usage/plan-look';
import type { PlanId, UsageLimit } from '@/lib/usage/types';

const GAP = 18;

/** A plan's limits side by side: what is left of each, and when that changes. */
export function LimitTubes({
  planId,
  limits,
  now,
  locale,
  inset,
}: {
  planId: PlanId;
  limits: readonly UsageLimit[];
  now: Date;
  locale?: string;
  /** The page's side margin. */
  inset: number;
}) {
  const { width, fontScale } = useWindowDimensions();
  const across = fontScale > 1.4 ? 1 : Math.min(3, Math.max(1, limits.length));
  const cell = Math.floor((width - inset * 2 - GAP * (across - 1)) / across);
  return (
    <View style={styles.row}>
      {limits.map((limit, index) => {
        const left = wholeLeft(limit);
        const note = limitNote(limit, now, locale);
        return (
          <View
            key={limit.id}
            accessible
            accessibilityLabel={[limit.name, `${left} percent left`, refillWords(limit, now, locale)].filter(Boolean).join(', ')}
            style={{ width: cell }}>
            <Text style={styles.percent}>
              {left}
              <Text style={styles.unit}>%</Text>
            </Text>
            <View style={styles.tube}>
              <LiquidTube ink={planInkHex(planId)} level={left / 100} width={cell} seed={(index + 1) * 0.37} active />
            </View>
            <Text style={styles.name}>{limit.name}</Text>
            {note.text ? (
              <Text color="secondary" style={[styles.note, note.warn ? styles.warn : null]}>{note.text}</Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: GAP, rowGap: 22, marginTop: 12 },
  percent: { fontFamily: FontFamily.serif, fontSize: 31, lineHeight: 34, letterSpacing: -0.5 },
  unit: { fontFamily: FontFamily.serif, fontSize: 19, lineHeight: 34 },
  tube: { marginTop: 9, marginBottom: 10 },
  name: { fontSize: 14, lineHeight: 19, color: '#e6e7ee' },
  note: { fontSize: 14, lineHeight: 19 },
  warn: { color: '#e2c37c' },
});
