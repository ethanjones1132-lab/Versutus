import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { SpendPerBotSection } from '@/components/gateway/spend-per-bot-section';
import { AppHeader, ErrorCard, Icon, PressableScale, Screen, Skeleton, Text } from '@/components/ui';
import { LineRow } from '@/components/usage/line-row';
import { UsageBars, type UsageBar } from '@/components/usage/usage-bars';
import { FontFamily } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useGatewaySpend } from '@/hooks/use-gateway-spend';
import { useOpenBotChat } from '@/hooks/use-open-bot-chat';
import { formatTokenCount } from '@/lib/format';
import {
  SESSION_SPEND_LIST_LIMIT,
  sessionSpendReadFromUnknown,
  totalUsage,
  weekBuckets,
  type SessionUsageInput,
} from '@/lib/gateway/session-analytics';
import { sessionListTitle } from '@/lib/gateway/session-list';
import { spendCostBasis, spendSessionRows } from '@/lib/gateway/spend-report';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { chatDay } from '@/lib/usage/chat-day';
import { paidAmount, paidBound } from '@/lib/usage/paid-copy';

type Held = {
  gatewayId?: string;
  botId?: string;
  sessions: SessionUsageInput[];
  rowCount: number;
  failed: boolean;
  settled: boolean;
};

const EMPTY: Held = { sessions: [], rowCount: 0, failed: false, settled: false };
const INSET = 20;

/** One Bot: the week, the biggest chats, what it cost, and the cap on this phone. */
export default function UsageBotScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ botId?: string }>();
  const botId = Array.isArray(params.botId) ? params.botId[0] : params.botId;
  const { status, activeGateway, readBotSessions } = useGateway();
  const { report, budgets, budgetsStatus, handleSetBudget, readStoredBudgets } = useGatewaySpend();
  const gatewayId = activeGateway?.id;
  const openBot = useOpenBotChat();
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
  const chats = [...spendSessionRows(shown.sessions)].sort((a, b) => b.tokens - a.tokens).slice(0, 6);
  const row = report?.rows.find((item) => item.botId === botId);
  const sectionReport = report?.degraded ? report : row ? { degraded: false, rows: [row] } : null;
  const name = row?.label || 'This Bot';
  const crest = useBotCrest(botId || 'bot', name);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/usage'));
  const quiet = shown.settled && !shown.failed && weekTokens === 0 && (spend.costUsd == null || spend.costUsd === 0);
  const bound = paidBound(shown.rowCount);

  return (
    <Screen edges={['top', 'bottom']} room={botId ? { kind: 'bot', botId, name } : undefined}>
      <AppHeader
        variant="page"
        titleHidden
        inset={INSET}
        leading={<Back onPress={back} />}
      />
      <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
        <View style={styles.identity}>
          {botId ? <BotAvatar botId={botId} name={name} size={84} animated={false} /> : null}
          <View style={styles.identityCopy}>
            <Text style={styles.name}>{name}</Text>
            <Text color="secondary" style={styles.count}>
              {shown.settled && !shown.failed ? `${formatTokenCount(weekTokens)} tokens in 7 days` : ''}
            </Text>
          </View>
        </View>
        {shown.settled && !shown.failed && quiet ? <Text color="secondary">Nothing used yet</Text> : null}
        {shown.settled && !shown.failed && !quiet ? (
          <>
            <View style={styles.sectionRow}>
              <Text style={[styles.section, styles.sectionInRow]}>By day</Text>
              {bound ? <Text color="secondary" style={styles.bound}>{bound}</Text> : null}
            </View>
            <UsageBars bars={bars} color={crest.tone.from} />
            <Text style={styles.section}>Biggest chats</Text>
            {chats.map((chat, index) => (
              <LineRow
                key={chat.key}
                first={index === 0}
                title={sessionListTitle(shown.sessions.find((session) => session.id === chat.key)?.title)}
                detail={chatDay(chat.lastActiveMs, now)}
                value={formatTokenCount(chat.tokens)}
                onPress={botId && chat.label === chat.key ? () => openBot(botId, chat.key) : undefined}
              />
            ))}
            <Text style={styles.section}>Paid by use</Text>
            <LineRow
              first
              title="Spent"
              detail="Work outside your plans"
              value={paidAmount(spend.costUsd, basis)}
            />
          </>
        ) : null}
        {shown.failed ? <Text>Could not be read</Text> : null}
        {!shown.settled && !shown.failed && status === 'connected' ? <Skeleton height={22} width="50%" /> : null}
        {!shown.settled && status !== 'connected' ? <Text>Connect to your PC</Text> : null}
        {sectionReport ? (
          <SpendPerBotSection
            report={sectionReport}
            gatewayId={gatewayId}
            budgets={budgets}
            onSetBudget={activeGateway ? handleSetBudget : undefined}
          />
        ) : null}
        {sectionReport && budgetsStatus === 'unread' ? (
          <ErrorCard
            cause="The caps kept on this phone could not be read."
            affected="this Bot’s cap"
            next="Try again before you change it, so your other caps are not lost."
            retryLabel="Try again"
            onRetry={readStoredBudgets}
          />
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
  content: { paddingHorizontal: INSET, paddingBottom: 28 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 4 },
  identityCopy: { flex: 1 },
  name: { flexGrow: 1, fontFamily: FontFamily.serif, fontSize: 40, lineHeight: 44 },
  count: { flexGrow: 1, fontSize: 15, lineHeight: 20, marginTop: 4 },
  sectionRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginTop: 28 },
  section: { marginTop: 22, flexGrow: 1, fontFamily: FontFamily.serif, fontSize: 22, lineHeight: 28 },
  sectionInRow: { marginTop: 0 },
  bound: { flexGrow: 1, textAlign: 'right' },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
