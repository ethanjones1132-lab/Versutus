import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { SpendPerBotSection } from '@/components/gateway/spend-per-bot-section';
import { SpendSessionTable } from '@/components/gateway/spend-session-table';
import { AppHeader, Icon, PressableScale, Screen, Skeleton, Text } from '@/components/ui';
import { UsageBars, type UsageBar } from '@/components/usage/usage-bars';
import { FontFamily, Palette } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useGatewaySpend } from '@/hooks/use-gateway-spend';
import { formatTokenCount } from '@/lib/format';
import {
  SESSION_SPEND_LIST_LIMIT,
  sessionSpendCopy,
  sessionSpendReadFromUnknown,
  spendWindowCopy,
  totalUsage,
  weekBuckets,
  type SessionUsageInput,
} from '@/lib/gateway/session-analytics';
import {
  spendBasisCopy,
  spendCostBasis,
  spendSessionRows,
} from '@/lib/gateway/spend-report';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';

type Held = {
  gatewayId?: string;
  botId?: string;
  sessions: SessionUsageInput[];
  rowCount: number;
  failed: boolean;
  settled: boolean;
};

const EMPTY: Held = { sessions: [], rowCount: 0, failed: false, settled: false };

/** One Bot: the week, the biggest chats, what it cost, and the cap on this phone. */
export default function UsageBotScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ botId?: string }>();
  const botId = Array.isArray(params.botId) ? params.botId[0] : params.botId;
  const { status, activeGateway, readBotSessions } = useGateway();
  const { report, budgets, handleSetBudget } = useGatewaySpend();
  const gatewayId = activeGateway?.id;
  const [now] = useState(() => Date.now());
  const [held, setHeld] = useState<Held>(EMPTY);
  if (held.gatewayId !== gatewayId || held.botId !== botId) {
    setHeld({ ...EMPTY, gatewayId, botId });
  }
  const shown = held.gatewayId === gatewayId && held.botId === botId ? held : { ...EMPTY, gatewayId, botId };

  useEffect(() => {
    if (status !== 'connected' || !gatewayId || !botId) return undefined;
    const askedGateway = gatewayId;
    const askedBot = botId;
    const controller = new AbortController();
    void readBotSessions(askedBot, SESSION_SPEND_LIST_LIMIT, controller.signal).then(
      (payload) => {
        if (controller.signal.aborted) return;
        const parsed = sessionSpendReadFromUnknown(payload);
        setHeld(parsed.ok
          ? {
            gatewayId: askedGateway,
            botId: askedBot,
            sessions: parsed.sessions,
            rowCount: parsed.rowCount,
            failed: false,
            settled: true,
          }
          : { ...EMPTY, gatewayId: askedGateway, botId: askedBot, failed: true, settled: true });
      },
      () => {
        if (controller.signal.aborted) return;
        setHeld({ ...EMPTY, gatewayId: askedGateway, botId: askedBot, failed: true, settled: true });
      },
    );
    return () => controller.abort();
  }, [status, gatewayId, botId, readBotSessions]);

  const buckets = useMemo(() => weekBuckets(shown.sessions, now), [shown.sessions, now]);
  const weekTokens = buckets.reduce((sum, bucket) => sum + bucket.tokens, 0);
  const bars: UsageBar[] = buckets.map((bucket) => ({
    label: dayLabel(bucket.startMs, now),
    value: bucket.tokens,
    text: bucket.tokens > 0 ? formatTokenCount(bucket.tokens) : '',
    today: sameDay(bucket.startMs, now),
  }));
  const spend = totalUsage(shown.sessions);
  const basis = spendCostBasis(shown.sessions);
  const rows = spendSessionRows(shown.sessions);
  const row = report?.rows.find((item) => item.botId === botId);
  const sectionReport = report?.degraded ? report : row ? { degraded: false, rows: [row] } : null;
  const name = row?.label || 'This Bot';
  const back = () => (router.canGoBack() ? router.back() : router.replace('/usage'));

  return (
    <Screen edges={['top', 'bottom']}>
      <AppHeader variant="page" title={name} leading={<Back onPress={back} />} />
      <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
        <View style={styles.identity}>
          {botId ? <BotAvatar botId={botId} name={name} size={44} animated={false} /> : null}
          <Text style={styles.count}>
            {shown.settled && !shown.failed ? `${formatTokenCount(weekTokens)} tokens in 7 days` : ''}
          </Text>
        </View>
        {shown.settled && !shown.failed ? (
          <>
            <Text style={styles.section}>By day</Text>
            <UsageBars bars={bars} color={Palette.accent} />
            <Text variant="caption" color="secondary">{spendWindowCopy(shown.rowCount)}</Text>
            <Text style={styles.section}>Biggest chats</Text>
            <SpendSessionTable rows={rows} rowCount={shown.rowCount} />
            <Text style={styles.section}>Paid by use</Text>
            <Text color="secondary">Work outside your plans</Text>
            <Text variant="headline">{sessionSpendCopy(spend)}</Text>
            <Text variant="caption" color="secondary">{spendBasisCopy(basis)}</Text>
          </>
        ) : null}
        {shown.failed ? <Text>Could not be read</Text> : null}
        {!shown.settled && !shown.failed && status === 'connected' ? <Skeleton height={22} width="50%" /> : null}
        {!shown.settled && status !== 'connected' ? <Text>Connect to your PC</Text> : null}
        {sectionReport ? (
          <>
            <Text color="secondary">Work started from this phone stops here</Text>
            <SpendPerBotSection
              report={sectionReport}
              gatewayId={gatewayId}
              budgets={budgets}
              onSetBudget={activeGateway ? handleSetBudget : undefined}
            />
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

function sameDay(startMs: number, now: number): boolean {
  const left = new Date(startMs);
  const right = new Date(now);
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
}

function dayLabel(startMs: number, now: number): string {
  if (sameDay(startMs, now)) return 'Today';
  return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(startMs));
}

function Back({ onPress }: { onPress: () => void }) {
  return (
    <PressableScale
      onPress={onPress}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel="Back"
      style={styles.back}>
      <Icon name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }} size={20} color="textSecondary" />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingBottom: 28, gap: 8 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
  count: { flex: 1, fontSize: 17, lineHeight: 22 },
  section: { marginTop: 18, fontFamily: FontFamily.serif, fontSize: 22, lineHeight: 28 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
