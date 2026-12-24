import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { SpendPerBotSection } from '@/components/gateway/spend-per-bot-section';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { AppHeader, EmptyState, ErrorCard, Screen, Skeleton, Text } from '@/components/ui';
import { AlertsSheet } from '@/components/usage/alerts-sheet';
import { BotsUsed } from '@/components/usage/bots-used';
import { LineRow } from '@/components/usage/line-row';
import { UsagePlans, type UsagePlansStatus } from '@/components/usage/usage-plans';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useGatewaySpend } from '@/hooks/use-gateway-spend';
import { useUsage, type UsageStatus } from '@/hooks/use-usage';
import { GatewayHttpError } from '@/lib/gateway/errors';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { totalUsage } from '@/lib/gateway/session-analytics';
import { SPEND_UNREAD_COPY, spendCostBasis } from '@/lib/gateway/spend-report';
import { formatTokenCount } from '@/lib/format';
import { paidAmount, paidBound } from '@/lib/usage/paid-copy';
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
  const connected = status === 'connected';
  const nothingYet = spend.tokens === 0 && (spend.costUsd == null || spend.costUsd === 0);
  const bound = paidBound(state.rowCount);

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
        trailingIcon={{ ios: 'bell', android: 'notifications', web: 'bell' }}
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

        {report && !report.degraded && report.rows.length > 0 ? (
          <View style={styles.sectionRow}>
            <Text style={styles.section}>Your Bots</Text>
            <Text color="secondary">Last 7 days</Text>
          </View>
        ) : null}
        {report ? <BotsUsed report={report} onOpen={(id) => router.push(`/usage/bot/${id}`)} /> : null}

        <Text style={styles.section}>Paid by use</Text>
        {state.loaded ? (
          nothingYet ? (
            <Text color="secondary">Nothing used yet</Text>
          ) : (
            <View>
              <LineRow first title="Spent" detail="Work outside your plans" value={paidAmount(spend.costUsd, basis)} />
              <LineRow
                title="Tokens"
                detail={bound ?? 'What this PC used'}
                value={formatTokenCount(spend.tokens)}
              />
            </View>
          )
        ) : state.failed ? null : status !== 'connected' ? (
          <EmptyState
            icon={{ ios: 'network', android: 'hub', web: 'hub' }}
            title="Connect to your PC"
            description="Sign in on your PC and what it used shows up here."
            actionLabel="Reconnect"
            onAction={() => void retryAutoConnect()}
          />
        ) : (
          <>
            <Skeleton height={16} width="55%" />
            <Skeleton height={12} width="40%" />
            <Skeleton height={28} width="65%" />
          </>
        )}

        {state.failed ? (
          <ErrorCard
            cause={readError ?? SPEND_UNREAD_COPY}
            affected="usage totals for this PC"
            next={
              status === 'connected'
                ? 'Try the read again.'
                : 'Connect to your PC, then try again.'
            }
            onRetry={retrySpendRead}
          />
        ) : null}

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
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
  },
  section: {
    marginTop: 8,
    flexGrow: 1,
    fontFamily: FontFamily.serif,
    fontSize: 22,
    lineHeight: 28,
  },
});
