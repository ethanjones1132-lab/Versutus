import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { formatTokenCount } from '@/lib/format';
import { hexAlpha } from '@/lib/stage/composer-light';
import { Palette } from '@/constants/tokens';
import type { BotSpendReport } from '@/lib/gateway/spend-report';

/** Tokens by Bot over the read, drawn as the picture's rows. Cost stays on the section below. */
export function BotsUsed({ report }: { report: BotSpendReport }) {
  if (report.degraded || report.rows.length === 0) return null;
  const peak = Math.max(1, ...report.rows.map((row) => row.tokens ?? 0));
  return (
    <View>
      {report.rows.map((row) => {
        const tokens = row.tokens ?? 0;
        const width = row.failed ? 0 : Math.max(tokens > 0 ? 4 : 0, (tokens / peak) * 100);
        return (
          <View key={row.botId} style={styles.row}>
            <View style={styles.mark} />
            <View style={styles.body}>
              <Text style={styles.name}>{row.label}</Text>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${width}%` }]} />
              </View>
            </View>
            <Text style={styles.amount}>
              {row.failed ? 'Could not be read' : formatTokenCount(tokens)}
              {row.failed ? '' : <Text color="secondary"> tokens</Text>}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  mark: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: hexAlpha(Palette.textPrimary, 0.08),
  },
  body: { flex: 1 },
  name: { fontSize: 17, lineHeight: 22, fontWeight: '500' },
  track: { height: 6, borderRadius: 3, marginTop: 9, backgroundColor: 'rgba(255,255,255,0.09)' },
  fill: { height: 6, borderRadius: 3, backgroundColor: Palette.accent },
  amount: { fontSize: 15, fontVariant: ['tabular-nums'] },
});
