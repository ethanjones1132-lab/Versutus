import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { AppHeader, Icon, PressableScale, Screen, Text } from '@/components/ui';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { AlertsSheet } from '@/components/usage/alerts-sheet';
import { LimitRow } from '@/components/usage/limit-row';
import { PlanGlass } from '@/components/usage/plan-glass';
import { SignedOut } from '@/components/usage/signed-out';
import { UsageBars, type UsageBar } from '@/components/usage/usage-bars';
import { UsageMark } from '@/components/usage/usage-mark';
import { FontFamily } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useOpenBotChat } from '@/hooks/use-open-bot-chat';
import { useUsage } from '@/hooks/use-usage';
import type { PublicBot } from '@/lib/gateway/bots';
import { GatewayHttpError } from '@/lib/gateway/errors';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { glow } from '@/lib/motion/glow';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import type { UsageAlerts } from '@/lib/usage/alerts';
import { fullest, paceSentence, wholePercent } from '@/lib/usage/forecast';
import { planDisplayName, planOfModel } from '@/lib/usage/plans';
import { planDeepRgb, planRgb } from '@/lib/usage/plan-look';
import { isPlanId, type PlanId, type UsageDay } from '@/lib/usage/types';

type BotSlot = { gatewayId?: string; bots: PublicBot[] | null; failed: boolean };

const INSET = 20;

/** One plan: the large percent, every limit, the days kept so far, and the Bots on it. */
export default function UsagePlanScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ plan?: string }>();
  const raw = Array.isArray(params.plan) ? params.plan[0] : params.plan;
  const id: PlanId | null = isPlanId(raw) ? raw : null;
  const { activityFeed, activeGateway, status, listBots } = useGateway();
  const gatewayId = activeGateway?.id;
  const openBot = useOpenBotChat();
  const [bell, setBell] = useState(false);
  const plans = useUsage({
    gatewayId,
    active: status === 'connected' && id != null,
    read: (options) => {
      const read = activityFeed?.readUsage;
      return read ? read(options) : Promise.reject(new GatewayHttpError('Not Found', 404));
    },
  });
  const loadAlerts = useCallback((): Promise<UsageAlerts> => {
    const read = activityFeed?.readUsageAlerts;
    return read ? read() : Promise.reject(new GatewayHttpError('Not Found', 404));
  }, [activityFeed]);
  const saveAlerts = useCallback((next: UsageAlerts): Promise<UsageAlerts> => {
    const save = activityFeed?.saveUsageAlerts;
    return save ? save(next) : Promise.reject(new GatewayHttpError('Not Found', 404));
  }, [activityFeed]);
  const [slot, setSlot] = useState<BotSlot>({ bots: null, failed: false });
  if (slot.gatewayId !== gatewayId) setSlot({ gatewayId, bots: null, failed: false });
  const bots = slot.gatewayId === gatewayId ? slot.bots : null;
  const botsFailed = slot.gatewayId === gatewayId ? slot.failed : false;

  useEffect(() => {
    if (!gatewayId) return undefined;
    const asked = gatewayId;
    let cancel = false;
    void listBots().then(
      (rows) => {
        if (!cancel) setSlot({ gatewayId: asked, bots: rows, failed: false });
      },
      () => {
        if (!cancel) setSlot({ gatewayId: asked, bots: null, failed: true });
      },
    );
    return () => {
      cancel = true;
    };
  }, [gatewayId, listBots]);

  const plan = id ? plans.reading?.plans.find((item) => item.id === id) ?? null : null;
  const now = new Date();
  const pcName = gatewayName(activeGateway);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/usage'));
  const wash = id
    ? glow(`radial-gradient(90% 55% at 70% 0%, ${planRgb(id, 0.45)}, ${planDeepRgb(id, 0.22)} 46%, rgba(10, 10, 11, 0) 74%)`)
    : null;

  if (!id) {
    return (
      <Screen edges={['top', 'bottom']}>
        <AppHeader variant="page" title="Usage" inset={INSET} leading={<Back onPress={back} />} />
        <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
          <Text>Add a plan</Text>
        </ScrollView>
      </Screen>
    );
  }

  if (plan?.state === 'signed-out') {
    return (
      <Screen edges={['top', 'bottom']}>
        {wash ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, wash]} /> : null}
        <AppHeader variant="page" title={planDisplayName(id)} inset={INSET} leading={<Back onPress={back} />} />
        <View style={styles.column}>
          <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
            <SignedOut plan={plan} pcName={pcName} now={now} part="body" />
          </ScrollView>
          <SignedOut
            plan={plan}
            pcName={pcName}
            now={now}
            part="dock"
            onClose={back}
            onOpenTerminal={(command) => {
              void Clipboard.setStringAsync(command);
              router.push({ pathname: '/terminal', params: { open: 'terminal' } });
            }}
          />
        </View>
      </Screen>
    );
  }

  const limit = plan && plan.state === 'ok' ? fullest(plan) : undefined;
  const percent = limit ? wholePercent(limit) : null;
  const onPlan = (bots ?? []).filter((bot) => planOfModel(
    { providerId: bot.model?.provider ?? '', modelId: bot.model?.default ?? '' },
    bot.backendId ?? bot.runtime,
  ) === id);

  return (
    <Screen edges={['top', 'bottom']}>
      {wash ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, wash]} /> : null}
      <AppHeader
        variant="page"
        title={planDisplayName(id)}
        inset={INSET}
        leading={<Back onPress={back} />}
        onTrailingPress={() => setBell(true)}
        trailingIcon={{ ios: 'bell', android: 'notifications', web: 'bell' }}
        trailingLabel="Tell me when"
      />
      <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
        {!plan && plans.status === 'reading' ? <Text color="secondary">Reading your plans</Text> : null}
        {!plan && plans.status !== 'reading' ? <Text>Add a plan</Text> : null}
        {plan && limit && percent != null ? (
          <View style={styles.hero}>
            <View style={styles.heroCopy}>
              <Text style={styles.percent}>
                {percent}
                <Text style={styles.unit}>%</Text>
              </Text>
              <Text style={styles.pace}>{paceSentence(limit, now)}</Text>
            </View>
            <PlanGlass plan={plan} now={now} size="hero" />
          </View>
        ) : null}
        {plan && plan.state === 'ok'
          ? plan.limits.map((item) => (
            <LimitRow key={item.id} planId={plan.id} limit={item} now={now} />
          ))
          : null}
        {plan && plan.state === 'unavailable' ? (
          <Text color="secondary">{`${planDisplayName(id)} could not be read`}</Text>
        ) : null}
        <View style={styles.sectionRow}>
          <Text style={[styles.section, styles.sectionInRow]}>This week</Text>
          <Text color="secondary">Share used each day</Text>
        </View>
        {plan && plan.days && plan.days.length > 0 ? (
          <UsageBars bars={dayBars(plan.days, now)} color={planRgb(id)} />
        ) : (
          <Text color="secondary">Starts today</Text>
        )}
        <Text style={styles.section}>Bots on this plan</Text>
        {botsFailed ? <Text color="secondary">Could not be read</Text> : null}
        {onPlan.map((bot) => (
          <View key={bot.id} style={styles.bot}>
            <BotAvatar botId={bot.id} name={bot.displayName} size={38} animated={false} />
            <Text style={styles.botName}>{bot.displayName}</Text>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`Move ${bot.displayName}`}
              onPress={() => openBot(bot.id)}
              style={styles.move}>
              <Text>Move</Text>
              <UsageMark name="chevronRight" size={16} color="rgba(244, 241, 234, 0.7)" />
            </PressableScale>
          </View>
        ))}
      </ScrollView>
      <AlertsSheet visible={bell} onClose={() => setBell(false)} load={loadAlerts} save={saveAlerts} />
    </Screen>
  );
}

function dayBars(days: UsageDay[], now: Date): UsageBar[] {
  const today = localDate(now);
  return days.map((day) => {
    const isToday = day.date === today;
    return {
      label: isToday ? 'Today' : weekday(day.date),
      value: day.percent,
      text: `${Math.round(day.percent)}%`,
      today: isToday,
    };
  });
}

function localDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function weekday(date: string): string {
  const [year, month, day] = date.split('-').map((part) => Number(part));
  if (!year || !month || !day) return date.slice(5);
  return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(year, month - 1, day));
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
  column: { flex: 1 },
  content: { paddingHorizontal: INSET, paddingBottom: 28 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 26, marginTop: 14, marginBottom: 8 },
  heroCopy: { flex: 1 },
  percent: { fontFamily: FontFamily.serif, fontSize: 92, lineHeight: 80, letterSpacing: -3.2 },
  unit: { fontFamily: FontFamily.serif, fontSize: 46, lineHeight: 50 },
  pace: { flexGrow: 1, fontSize: 16, lineHeight: 23, marginTop: 13, color: '#d9dce3' },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 14,
  },
  section: { marginTop: 18, flexGrow: 1, fontFamily: FontFamily.serif, fontSize: 22, lineHeight: 28 },
  sectionInRow: { marginTop: 0 },
  bot: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 14 },
  botName: { flex: 1, flexGrow: 1, fontSize: 16, lineHeight: 22 },
  move: { minWidth: 72, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
