import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';

import { SpendChart } from '@/components/gateway/spend-chart';
import { SpendPerBotSection } from '@/components/gateway/spend-per-bot-section';
import { SpendSessionTable } from '@/components/gateway/spend-session-table';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { AppHeader, Card, EmptyState, ErrorCard, Screen, Skeleton, Text } from '@/components/ui';
import { AlertsSheet } from '@/components/usage/alerts-sheet';
import { BotsUsed } from '@/components/usage/bots-used';
import { UsagePlans, type UsagePlansStatus } from '@/components/usage/usage-plans';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useGatewaySpend } from '@/hooks/use-gateway-spend';
import { useUsage, type UsageStatus } from '@/hooks/use-usage';
import { GatewayHttpError } from '@/lib/gateway/errors';
import { gatewayName } from '@/lib/gateway/gateway-name';
import {
  sessionSpendCopy,
  spendTotalBoundCopy,
  totalUsage,
  weekBuckets,
} from '@/lib/gateway/session-analytics';
import {
  SPEND_UNREAD_COPY,
  spendBasisCopy,
  spendCostBasis,
  spendSessionRows,
} from '@/lib/gateway/spend-report';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import type { UsageAlerts } from '@/lib/usage/alerts';
import type { UsageReading } from '@/lib/usage/types';

const BUDGETS_UNREAD_COPY = 'The budget caps stored on this device could not be read.';

type UsageCaller = {
  readUsage?: (options?: { fresh?: boolean }) => Promise<UsageReading>;
  readUsageAlerts?: () => Promise<UsageAlerts>;
  saveUsageAlerts?: (alerts: UsageAlerts) => Promise<UsageAlerts>;
};

function missingUsage<T>(): Promise<T> {
  return Promise.reject(new GatewayHttpError('Not Found', 404));
}

/**
 * What the plan list should say. A live connection with no answer yet is still
 * reading. A connection that is down, with nothing kept, says so. Numbers from
 * the PC on screen stay up when a later read fails.
 */
function plansStatus(connected: boolean, status: UsageStatus, hasReading: boolean): UsagePlansStatus {
  if (hasReading) return status === 'idle' ? 'ready' : status;
  if (!connected) return 'offline';
  if (status === 'idle') return 'reading';
  return status;
}

/** Plans, then the Bots and the work this PC did outside them. */
export default function UsageScreen() {
  const router = useRouter();
  const { activityFeed } = useGateway();
  const {
    status,
    activeGateway,
    retryAutoConnect,
    state,
    readError,
    retrySpendRead,
    report,
    budgets,
    budgetsStatus,
    handleSetBudget,
    readStoredBudgets,
  } = useGatewaySpend();
  const [now] = useState(() => Date.now());
  const [bell, setBell] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const feed = activityFeed as UsageCaller;
  const readPlans = useCallback((options?: { fresh?: boolean }): Promise<UsageReading> => {
    const read = feed?.readUsage;
    return read ? read(options) : missingUsage<UsageReading>();
  }, [feed]);
  const loadAlerts = useCallback((): Promise<UsageAlerts> => {
    const read = feed?.readUsageAlerts;
    return read ? read() : missingUsage<UsageAlerts>();
  }, [feed]);
  const saveAlerts = useCallback((next: UsageAlerts): Promise<UsageAlerts> => {
    const save = feed?.saveUsageAlerts;
    return save ? save(next) : missingUsage<UsageAlerts>();
  }, [feed]);
  const plans = useUsage({
    gatewayId: activeGateway?.id,
    active: status === 'connected',
    read: readPlans,
  });
  const spend = useMemo(() => totalUsage(state.sessions), [state.sessions]);
  const basis = useMemo(() => spendCostBasis(state.sessions), [state.sessions]);
  const sessionRows = useMemo(() => spendSessionRows(state.sessions), [state.sessions]);
  const buckets = useMemo(() => weekBuckets(state.sessions, now), [state.sessions, now]);
  const connected = status === 'connected';

  const onRefresh = () => {
    setRefreshing(true);
    void plans.refresh().finally(() => setRefreshing(false));
    retrySpendRead();
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <AppHeader
        variant="page"
        title="Usage"
        inset={20}
        leading={<DrawerMenuButton />}
        onTrailingPress={() => setBell(true)}
        trailingIcon={{ ios: 'bell', android: 'notifications', web: 'notifications' }}
        trailingLabel="Tell me when"
      />
      <ScrollView
        {...SCROLL_FADE}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={styles.content}>
        <UsagePlans
          status={plansStatus(connected, plans.status, plans.reading != null)}
          reading={plans.reading}
          stale={plans.stale}
          label={plans.label}
          now={new Date()}
          pcName={gatewayName(activeGateway)}
          onOpenPlan={(id) => router.push(`/usage/${id}`)}
        />

        {report ? (
          <Text style={styles.section}>Your Bots</Text>
        ) : null}
        {report ? <BotsUsed report={report} /> : null}

        <Text style={styles.section}>Paid by use</Text>
        <Text color="secondary">Work outside your plans</Text>
        {state.loaded ? (
          <Card variant="hero" padding={Spacing.three} style={styles.card}>
            <Text variant="headline">{spendBasisCopy(basis)}</Text>
            <Text variant="caption" color="secondary">
              {spendTotalBoundCopy(state.rowCount)}
            </Text>
            <Text variant="mono" color="secondary" style={styles.total}>
              {sessionSpendCopy(spend)}
            </Text>
          </Card>
        ) : state.failed ? null : status !== 'connected' ? (
          <EmptyState
            icon={{ ios: 'network', android: 'hub', web: 'hub' }}
            title="Connect to your PC"
            description="Usage is folded from the session catalogue this device reads over the live connection."
            actionLabel="Reconnect"
            onAction={() => void retryAutoConnect()}
          />
        ) : (
          <Card variant="surface" padding={Spacing.three} style={styles.card}>
            <Skeleton height={16} width="55%" />
            <Skeleton height={12} width="40%" />
            <Skeleton height={28} width="65%" />
          </Card>
        )}

        {state.failed ? (
          <ErrorCard
            cause={readError ?? SPEND_UNREAD_COPY}
            affected="usage totals for this PC"
            next={
              status === 'connected'
                ? 'Retry the session catalogue read.'
                : 'Connect to your PC, then retry.'
            }
            onRetry={retrySpendRead}
          />
        ) : null}

        {state.loaded ? <SpendChart buckets={buckets} rowCount={state.rowCount} /> : null}

        {report ? (
          <SpendPerBotSection
            report={report}
            gatewayId={activeGateway?.id}
            budgets={budgets}
            onSetBudget={activeGateway ? handleSetBudget : undefined}
          />
        ) : null}

        {report && budgetsStatus === 'unread' ? (
          <ErrorCard
            cause={BUDGETS_UNREAD_COPY}
            affected="the Bot caps stored on this device"
            next="No cap can be saved until they can be read again, because a save replaces the whole stored map."
            retryLabel="Try again"
            onRetry={readStoredBudgets}
          />
        ) : null}

        <SpendSessionTable rows={sessionRows} rowCount={state.rowCount} />
      </ScrollView>
      <AlertsSheet visible={bell} onClose={() => setBell(false)} load={loadAlerts} save={saveAlerts} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: Spacing.four - 4,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.four,
    gap: Spacing.three,
  },
  section: {
    marginTop: 8,
    fontFamily: FontFamily.serif,
    fontSize: 22,
    lineHeight: 28,
  },
  card: { gap: Spacing.two },
  total: { marginTop: Spacing.one },
});
