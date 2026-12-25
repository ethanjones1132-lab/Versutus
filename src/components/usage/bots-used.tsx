import { Pressable, StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { Text } from '@/components/ui';
import { formatTokenCount } from '@/lib/format';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import type { BotSpendReport } from '@/lib/gateway/spend-report';

/** Tokens by Bot over the last 7 days. A row opens that Bot. */
export function BotsUsed({
  report,
  onOpen,
}: {
  report: BotSpendReport;
  onOpen?: (botId: string) => void;
}) {
  if (report.degraded || report.rows.length === 0) return null;
  const rows = [...report.rows].sort((a, b) => (b.weekTokens ?? -1) - (a.weekTokens ?? -1));
  const peak = Math.max(1, rows[0]?.weekTokens ?? 0);
  return (
    <View>
      {rows.map((row, index) => (
        <BotUsedRow key={row.botId} row={row} peak={peak} first={index === 0} onOpen={onOpen} />
      ))}
    </View>
  );
}

function BotUsedRow({
  row,
  peak,
  first,
  onOpen,
}: {
  row: BotSpendReport['rows'][number];
  peak: number;
  first: boolean;
  onOpen?: (botId: string) => void;
}) {
  const crest = useBotCrest(row.botId, row.label);
  const tokens = row.weekTokens ?? 0;
  const width = row.failed ? 0 : Math.max(tokens > 0 ? 4 : 0, (tokens / peak) * 100);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={row.label}
      onPress={() => onOpen?.(row.botId)}
      style={[styles.row, first ? styles.first : null]}>
      <BotAvatar botId={row.botId} name={row.label} size={44} animated={false} />
      <View style={styles.body}>
        <Text style={styles.name}>{row.label}</Text>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${width}%`, backgroundColor: crest.tone.from }]} />
        </View>
      </View>
      {row.failed ? (
        <Text style={styles.amountText}>Could not be read</Text>
      ) : (
        <View style={styles.amount}>
          <Text style={styles.amountText}>{formatTokenCount(tokens)}</Text>
          <Text color="secondary" style={styles.amountUnit}>tokens</Text>
        </View>
      )}
    </Pressable>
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
  first: { borderTopWidth: 0 },
  body: { flex: 1 },
  name: { fontSize: 17, lineHeight: 22, fontWeight: '500' },
  track: { height: 6, borderRadius: 3, marginTop: 9, backgroundColor: 'rgba(255,255,255,0.09)', overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  amount: { flexDirection: 'row', alignItems: 'baseline', flexShrink: 0, gap: 4 },
  amountText: { fontSize: 15, lineHeight: 20, fontVariant: ['tabular-nums'] },
  // Nothing here grows: on Android that took the whole row and left the name none.
  amountUnit: { fontSize: 14, lineHeight: 18 },
});
