import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { AppHeader, Icon, PressableScale, Screen, Text } from '@/components/ui';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { PlanBlock } from '@/components/usage/plan-block';
import { PlanGlass } from '@/components/usage/plan-glass';
import { SignedOut } from '@/components/usage/signed-out';
import { UsageBars, type UsageBar } from '@/components/usage/usage-bars';
import { FontFamily } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useOpenBotChat } from '@/hooks/use-open-bot-chat';
import { useUsage } from '@/hooks/use-usage';
import type { PublicBot } from '@/lib/gateway/bots';
import { GatewayHttpError } from '@/lib/gateway/errors';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { fullest, wholePercent } from '@/lib/usage/forecast';
import { planDisplayName, planOfModel } from '@/lib/usage/plans';
import { planRgb } from '@/lib/usage/plan-look';
import { isPlanId, type PlanId } from '@/lib/usage/types';

type BotSlot = { gatewayId?: string; bots: PublicBot[] | null; failed: boolean };

/** One plan: the large percent, every limit, the days kept so far, and the Bots on it. */
export default function UsagePlanScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ plan?: string }>();
  const raw = Array.isArray(params.plan) ? params.plan[0] : params.plan;
  const id: PlanId | null = isPlanId(raw) ? raw : null;
  const { activityFeed, activeGateway, status, listBots } = useGateway();
  const gatewayId = activeGateway?.id;
  const openBot = useOpenBotChat();
  const plans = useUsage({
    gatewayId,
    active: status === 'connected' && id != null,
    read: (options) => {
      const read = activityFeed?.readUsage;
      return read ? read(options) : Promise.reject(new GatewayHttpError('Not Found', 404));
    },
  });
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

  if (!id) {
    return (
      <Screen edges={['top', 'bottom']}>
        <AppHeader variant="page" title="Usage" leading={<Back onPress={back} />} />
        <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
          <Text>Add a plan</Text>
        </ScrollView>
      </Screen>
    );
  }

  if (plan?.state === 'signed-out') {
    return (
      <Screen edges={['top', 'bottom']}>
        <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
          <Back onPress={back} />
          <SignedOut
            plan={plan}
            pcName={pcName}
            now={now}
            onClose={back}
            onOpenTerminal={(command) => {
              void Clipboard.setStringAsync(command);
              router.push({ pathname: '/terminal', params: { open: 'terminal' } });
            }}
          />
        </ScrollView>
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
      <AppHeader variant="page" title={planDisplayName(id)} leading={<Back onPress={back} />} />
      <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
        {!plan && plans.status === 'reading' ? <Text color="secondary">Reading your plans</Text> : null}
        {!plan && plans.status !== 'reading' ? <Text>Add a plan</Text> : null}
        {plan ? (
          <View style={styles.hero}>
            {percent != null ? (
              <Text style={styles.percent}>
                {percent}
                <Text style={styles.unit}>%</Text>
              </Text>
            ) : null}
            <PlanGlass plan={plan} now={now} size="hero" />
          </View>
        ) : null}
        {plan ? <PlanBlock plan={plan} now={now} /> : null}
        <Text style={styles.section}>This week</Text>
        <Text color="secondary">Share used each day</Text>
        {plan && plan.days && plan.days.length > 0 ? (
          <UsageBars bars={dayBars(plan.days)} color={planRgb(id)} />
        ) : (
          <Text color="secondary">Starts today</Text>
        )}
        <Text style={styles.section}>Bots on this plan</Text>
        {botsFailed ? <Text color="secondary">Could not be read</Text> : null}
        {onPlan.map((bot) => (
          <View key={bot.id} style={styles.bot}>
            <BotAvatar botId={bot.id} name={bot.displayName} size={44} animated={false} />
            <Text style={styles.botName}>{bot.displayName}</Text>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`Move ${bot.displayName}`}
              onPress={() => openBot(bot.id)}
              style={styles.move}>
              <Text>Move</Text>
            </PressableScale>
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}

function dayBars(days: { date: string; percent: number }[]): UsageBar[] {
  return days.map((day) => ({
    label: day.date.slice(5),
    value: day.percent,
    text: `${Math.round(day.percent)}%`,
  }));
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
  hero: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 8 },
  percent: { fontFamily: FontFamily.serif, fontSize: 92, lineHeight: 92 },
  unit: { fontFamily: FontFamily.serif, fontSize: 28, lineHeight: 32 },
  section: { marginTop: 18, fontFamily: FontFamily.serif, fontSize: 22, lineHeight: 28 },
  bot: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 12 },
  botName: { flex: 1, fontSize: 17, lineHeight: 22 },
  move: { minWidth: 72, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
