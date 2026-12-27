import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { AppHeader, PressableScale, Screen, Text } from '@/components/ui';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { BACK, BELL, HeaderIcon } from '@/components/nav/header-icon';
import { AlertsSheet } from '@/components/usage/alerts-sheet';
import { DayGlasses, type DayGlass } from '@/components/usage/day-glasses';
import { LimitTubes } from '@/components/usage/limit-tubes';
import { PlanHero } from '@/components/usage/plan-hero';
import { Said } from '@/components/usage/said';
import { SignedOut } from '@/components/usage/signed-out';
import { FontFamily } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useOpenBotChat } from '@/hooks/use-open-bot-chat';
import { useUsage } from '@/hooks/use-usage';
import type { PublicBot } from '@/lib/gateway/bots';
import { GatewayHttpError } from '@/lib/gateway/errors';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import type { UsageAlerts } from '@/lib/usage/alerts';
import { evenLeft, leftByDay, leftWords, outlook, paceSentence, tightest, wholeLeft } from '@/lib/usage/forecast';
import { planDisplayName, planOfModel } from '@/lib/usage/plans';
import { planRgb } from '@/lib/usage/plan-look';
import { isPlanId, type PlanId, type UsageLimit } from '@/lib/usage/types';

type BotSlot = { gatewayId?: string; bots: PublicBot[] | null; failed: boolean };

const INSET = 24;

/** One plan: the large percent left, every limit, the days kept so far, and the Bots on it. */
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
      <Screen edges={['top', 'bottom']} ambient={false}>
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

  const limit = plan && plan.state === 'ok' ? tightest(plan) : undefined;
  const left = limit ? wholeLeft(limit) : null;
  const even = limit ? evenLeft(limit, now) : null;
  const line = limit ? outlook(limit, now) : null;
  const pace = limit
    ? limit.group
      ? `${leftWords(limit)} on ${limit.group}, the tightest of its limits.`
      : paceSentence(limit, now)
    : '';
  const days = plan ? dayGlasses(leftByDay(plan, now), now) : [];
  const onPlan = (bots ?? []).filter((bot) => planOfModel(
    { providerId: bot.model?.provider ?? '', modelId: bot.model?.default ?? '' },
    bot.backendId ?? bot.runtime,
  ) === id);

  return (
    <Screen edges={['top', 'bottom']} ambient={false}>
      <AppHeader
        variant="page"
        title={planDisplayName(id)}
        inset={INSET}
        leading={<Back onPress={back} />}
        trailing={<HeaderIcon name={BELL} label="Tell me when" onPress={() => setBell(true)} />}
      />
      <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
        {!plan && plans.status === 'reading' ? <Text color="secondary">Reading your plans</Text> : null}
        {!plan && plans.status !== 'reading' ? <Text>Add a plan</Text> : null}
        {plan && limit && left != null ? (
          <View style={styles.wide}>
            <PlanHero plan={plan} now={now} inset={INSET}>
              <Text maxFontSizeMultiplier={1.1} style={styles.percent}>
                {left}
                <Text maxFontSizeMultiplier={1.1} style={styles.unit}>%</Text>
              </Text>
              <Text style={styles.pace}>
                {pace}
                {even != null && !limit.group ? (
                  <>
                    {' Even use would have left '}
                    <Text style={[styles.pace, styles.even]}>{`${even}%`}</Text>
                    {'.'}
                  </>
                ) : null}
              </Text>
            </PlanHero>
          </View>
        ) : null}
        {line ? <Said line={line} /> : null}
        {plan && plan.state === 'unavailable' ? (
          <Text color="secondary">{`${planDisplayName(id)} could not be read`}</Text>
        ) : null}
        {days.length > 1 ? (
          <View style={styles.days}>
            <DayGlasses planId={id} days={days} inset={INSET} />
          </View>
        ) : null}
        {plan && plan.state === 'ok' && plan.limits.length > 0 ? (
          <View style={styles.limits}>
            {limitGroups(plan.limits).map((entry, index) => (
              <View key={entry.group ?? `plain-${index}`} style={index > 0 ? styles.groupBlock : null}>
                {entry.group ? <Text style={styles.group}>{entry.group}</Text> : null}
                <LimitTubes planId={plan.id} limits={entry.limits} now={now} inset={INSET} />
              </View>
            ))}
          </View>
        ) : null}
        {botsFailed ? <Text color="secondary" style={styles.unread}>The Bots on this plan could not be read</Text> : null}
        {onPlan.length > 0 ? <View style={styles.bots}>{onPlan.map((bot) => (
          <View key={bot.id} style={styles.bot}>
            <BotAvatar botId={bot.id} name={bot.displayName} size={46} animated={false} />
            <View style={styles.botCopy}>
              <Text style={styles.botName}>{bot.displayName}</Text>
              <Text color="secondary" style={styles.botNote}>Runs on this plan</Text>
            </View>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`Move ${bot.displayName}`}
              onPress={() => openBot(bot.id)}
              style={styles.move}>
              <Text style={[styles.moveText, { color: planRgb(id) }]}>Move it</Text>
            </PressableScale>
          </View>
        ))}</View> : null}
      </ScrollView>
      <AlertsSheet visible={bell} onClose={() => setBell(false)} load={loadAlerts} save={saveAlerts} />
    </Screen>
  );
}

/** Ungrouped limits first with no heading, then each group under its own name. */
function limitGroups(limits: readonly UsageLimit[]): { group?: string; limits: UsageLimit[] }[] {
  const plain = limits.filter((limit) => !limit.group);
  const out: { group?: string; limits: UsageLimit[] }[] = plain.length > 0 ? [{ limits: plain }] : [];
  const groups = new Map<string, UsageLimit[]>();
  for (const limit of limits) {
    if (!limit.group) continue;
    const rows = groups.get(limit.group) ?? [];
    rows.push(limit);
    groups.set(limit.group, rows);
  }
  for (const [group, rows] of groups) out.push({ group, limits: rows });
  return out;
}

function dayGlasses(days: { date: string; left: number }[], now: Date): DayGlass[] {
  const today = localDate(now);
  return days.map((day) => ({
    key: day.date,
    label: day.date === today ? 'Today' : weekday(day.date),
    left: day.left,
    today: day.date === today,
  }));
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
  return <HeaderIcon name={BACK} label="Back" onPress={onPress} />;
}

const styles = StyleSheet.create({
  column: { flex: 1 },
  content: { paddingHorizontal: INSET, paddingBottom: 36 },
  wide: { marginHorizontal: -INSET, marginBottom: 22 },
  percent: { fontFamily: FontFamily.serif, fontSize: 124, lineHeight: 116, letterSpacing: -5.5 },
  unit: { fontFamily: FontFamily.serif, fontSize: 58, lineHeight: 116, letterSpacing: 0 },
  pace: { fontSize: 17, lineHeight: 24, marginTop: 12, color: '#d6d8e2' },
  even: { fontFamily: FontFamily.sansSemiBold, color: '#ffffff' },
  days: { marginTop: 22 },
  limits: { marginTop: 22 },
  groupBlock: { marginTop: 24 },
  group: { fontSize: 16, lineHeight: 22, fontFamily: FontFamily.sansSemiBold },
  unread: { marginTop: 26 },
  bots: { marginTop: 26 },
  bot: { minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: 14 },
  botCopy: { flex: 1 },
  botName: { fontSize: 16.5, lineHeight: 22, fontFamily: FontFamily.sans },
  botNote: { fontSize: 14, lineHeight: 19 },
  move: { minWidth: 64, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' },
  moveText: { fontFamily: FontFamily.sans },
});
