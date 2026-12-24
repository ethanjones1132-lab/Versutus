import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '@/components/ui';
import { useSessionSpend } from '@/hooks/use-session-spend';
import { useAppForeground } from '@/hooks/use-app-foreground';
import {
  SESSION_SPEND_LIST_LIMIT,
  spendTotalBoundCopy,
  spendWindowCopy,
  toEpochMs,
  totalUsage,
  weekBuckets,
  type SessionUsageInput,
  type WeekBucket,
} from '@/lib/gateway/session-analytics';
import { spendCostBasis, spendBasisCopy } from '@/lib/gateway/spend-report';
import { formatCost, formatTokenCount } from '@/lib/format';
import { useGateway } from '@/context/gateway-provider';
import { useBotRoster } from '@/context/bot-roster-provider';
import { FontFamily } from '@/constants/tokens';
import type { BotCrestTone } from '@/lib/bot-avatar';
import { hexAlpha } from '@/lib/stage/composer-light';
import { TopLight } from './top-light';

const BAR_HEIGHT = 42;

/** Whether a read reaches back over the whole week the bars draw. */
function coversWeek(sessions: SessionUsageInput[], rowCount: number, buckets: WeekBucket[]) {
  // Short of the list's cap, the read is everything there was.
  if (rowCount < SESSION_SPEND_LIST_LIMIT) return true;
  return sessions.some(
    (s) => typeof s.last_active === 'number' && toEpochMs(s.last_active) < buckets[0].startMs,
  );
}

export function SpendCard({ wanted, tone }: { wanted: boolean; tone?: BotCrestTone }) {
  const foreground = useAppForeground();
  const { state, at } = useSessionSpend(wanted && foreground);
  const { status, activeGateway, selectedBotId } = useGateway();
  const roster = useBotRoster();
  // The Gate answers for one Bot at a time: the one whose chat was last open.
  const bot =
    roster.gatewayId === activeGateway?.id ? roster.bots.find((b) => b.id === selectedBotId)?.displayName : undefined;
  const router = useRouter();
  const large = useWindowDimensions().fontScale >= 1.5;
  const buckets = weekBuckets(state.sessions, at || 1);
  // The same fold as the Spend screen: the total covers this read, the bars
  // cover the last seven days. Neither surface re-aggregates the other one.
  const total = totalUsage(state.sessions);
  const stale = state.failed || status !== 'connected';
  const lit = tone?.from ?? '#ced6e8';
  const line = !state.loaded
    ? status !== 'connected'
      ? 'Connect to read spend'
      : state.failed
        ? 'Couldn’t read spend. Tap to try again.'
        : 'Checking the last seven days…'
    : [
        total.costUsd == null
          ? null
          : (spendCostBasis(state.sessions) === 'estimated' ? 'About ' : '') + formatCost(total.costUsd),
        `${formatTokenCount(total.tokens)} tokens`,
        coversWeek(state.sessions, state.rowCount, buckets)
          ? null
          : `newest ${SESSION_SPEND_LIST_LIMIT} sessions`,
        stale ? `Last read ${new Date(at).toLocaleTimeString()}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
  const full = state.loaded
    ? [
        bot ? `Open Spend for ${bot}` : 'Open Spend',
        line,
        spendTotalBoundCopy(state.rowCount),
        spendBasisCopy(spendCostBasis(state.sessions)),
        `Tokens per day · ${spendWindowCopy(state.rowCount)}`,
      ]
    : ['Open Spend', line];
  const peak = Math.max(1, ...buckets.map((b) => b.tokens));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={full.join('. ')}
      onPress={() => router.push('/gateway/spend')}
      style={[styles.card, large && styles.stacked, { borderTopColor: hexAlpha(lit, 0.34) }]}
    >
      {tone ? <TopLight color={tone.to} above={6} reachX={85} reachY={74} /> : null}
      <View style={large ? styles.words : [styles.words, styles.grow]}>
        <Text style={styles.title}>{bot ? `Spend · ${bot}` : 'Spend'}</Text>
        <Text color="secondary" variant="caption">
          {line}
        </Text>
      </View>
      {state.loaded && (
        <View style={styles.bars} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {buckets.map((bucket, i) => (
            <View
              key={bucket.startMs}
              testID="spend-bar"
              style={[
                styles.bar,
                {
                  height: Math.max(4, Math.round((bucket.tokens / peak) * BAR_HEIGHT)),
                  backgroundColor: lit,
                  opacity: i === buckets.length - 1 ? 1 : 0.4,
                },
              ]}
            />
          ))}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 22,
    borderRadius: 26,
    paddingVertical: 15,
    paddingHorizontal: 18,
    gap: 16,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    backgroundColor: '#131317',
    borderWidth: 1,
    borderColor: '#ffffff12',
  },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  words: { gap: 2 },
  grow: { flex: 1 },
  title: { fontFamily: FontFamily.sansSemiBold, fontSize: 16.5, lineHeight: 22 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 5, height: BAR_HEIGHT },
  bar: { width: 8, borderRadius: 4 },
});
