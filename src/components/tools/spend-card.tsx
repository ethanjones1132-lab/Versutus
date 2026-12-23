import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Text } from '@/components/ui';
import { useSessionSpend } from '@/hooks/use-session-spend';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { SpendChartPlot } from '@/components/gateway/spend-chart-plot';
import { weekBuckets, totalUsage, spendWindowCopy } from '@/lib/gateway/session-analytics';
import { spendCostBasis, spendBasisCopy } from '@/lib/gateway/spend-report';
import { formatCost, formatTokenCount } from '@/lib/format';
import { useGateway } from '@/context/gateway-provider';

export function SpendCard({ wanted }: { wanted: boolean }) {
  const foreground = useAppForeground();
  const { state, at } = useSessionSpend(wanted && foreground);
  const { status } = useGateway();
  const router = useRouter();
  const buckets = weekBuckets(state.sessions, at || 1);
  // The same fold as the Spend screen: the total covers this read, the bars
  // cover the last seven days. Neither surface re-aggregates the other one.
  const total = totalUsage(state.sessions);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open Spend"
      onPress={() => router.push('/gateway/spend')}
      style={{
        marginTop: 26,
        borderRadius: 26,
        padding: 18,
        gap: 8,
        backgroundColor: '#ffffff0b',
        borderWidth: 1,
        borderColor: '#ffffff14',
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="title" style={{ fontSize: 26 }}>
          Spend
        </Text>
        <Text color="secondary">↗</Text>
      </View>
      {state.loaded ? (
        <>
          <Text variant="headline">
            {total.costUsd == null ? '' : formatCost(total.costUsd) + ' · '}
            {formatTokenCount(total.tokens)} tokens
          </Text>
          <Text color="secondary" variant="caption">
            {spendBasisCopy(spendCostBasis(state.sessions))}
          </Text>
          <SpendChartPlot buckets={buckets} />
          <Text color="secondary" variant="caption">
            Tokens per day · {spendWindowCopy(state.rowCount)}
          </Text>
          {(state.failed || status !== 'connected') && (
            <Text color="secondary">Last read {new Date(at).toLocaleTimeString()}</Text>
          )}
        </>
      ) : (
        <Text color="secondary">
          {status !== 'connected'
            ? 'Connect to read spend'
            : state.failed
              ? 'Couldn’t read spend. Tap to try again.'
              : 'Checking the last seven days…'}
        </Text>
      )}
    </Pressable>
  );
}
