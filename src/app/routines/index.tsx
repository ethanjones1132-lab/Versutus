import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { DayArcView } from '@/components/routines/day-arc';
import { InputSheet } from '@/components/routines/input-sheet';
import { ResultRow } from '@/components/routines/result-row';
import { RoutineRow, TemplateRow } from '@/components/routines/routine-row';
import { RunningCard } from '@/components/routines/running-card';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { AppHeader, Icon, PressableScale, Screen, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useBotRosterIfAny } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useTokens } from '@/hooks/use-tokens';
import { ROUTINE_TEMPLATES } from '@/lib/gateway/routine-templates';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { useAmbientParallaxScroll } from '@/lib/motion/ambient-parallax';
import { AutomationRequestError } from '@/lib/routines/automation-client';
import type { AutomationRun } from '@/lib/routines/automation-types';
import {
  dayArc,
  deviceHour12,
  resultSubtitle,
  resultWhen,
  scheduleLine,
  type DayArcItem,
  type DayArcResult,
} from '@/lib/routines/day-arc';
import { newestFirst, startedMs } from '@/lib/routines/result-copy';
import { homeBotId, type RoutineItem } from '@/lib/routines/routine-list';
import { itemAsks } from '@/lib/routines/save-plan';
import { nextCronRun } from '@/lib/routines/schedule';

const PLUS = { ios: 'plus', android: 'add', web: 'add' } as const;
const TEMPLATE_BOT: Record<string, string> = {
  'morning-briefing': 'scout',
  'inbox-triage': 'echo',
  'server-watchdog': 'hermes',
  'weekly-code-review': 'forge',
};
const SHOWN_RESULTS = 6;
const OLD_GATE = 'Update the Gate to build routines with steps.';

function said(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function stepBot(item: RoutineItem): string | undefined {
  return item.steps?.find((step) => step.botId)?.botId ?? (item.source === 'backend' ? homeBotId(item) : undefined);
}

function botPile(item: RoutineItem): string {
  const ids: string[] = [];
  for (const step of item.steps ?? []) {
    if (step.botId && ids[ids.length - 1] !== step.botId) ids.push(step.botId);
  }
  if (ids.length === 0) ids.push(stepBot(item) ?? item.key);
  return ids.slice(0, 3).join('\n');
}

function toArcItem(item: RoutineItem): DayArcItem {
  const botId = stepBot(item);
  return {
    key: item.key,
    name: item.name,
    paused: item.paused,
    cron: item.when.kind === 'cron' ? item.when.cron : null,
    ...(botId ? { botId } : {}),
  };
}

function toArcResult(run: AutomationRun): DayArcResult {
  const botId = run.steps.find((step) => step.botId)?.botId;
  return {
    id: run.id,
    routineKey: run.routineId ? `gate:${run.routineId}` : run.id,
    name: run.name,
    ...(run.startedAt ? { startedAt: run.startedAt } : {}),
    ...(botId ? { botId } : {}),
  };
}

function ordered(items: readonly RoutineItem[], now: Date): RoutineItem[] {
  const score = (item: RoutineItem): number => {
    if (item.paused) return Number.MAX_SAFE_INTEGER - 1;
    if (item.when.kind !== 'cron') return Number.MAX_SAFE_INTEGER - 2;
    const at = nextCronRun(item.when.cron, new Date(now.getTime() - 60_000));
    return at ? at.getTime() : Number.MAX_SAFE_INTEGER - 2;
  };
  return items.slice().sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
}

function rowLine(item: RoutineItem, hour12: boolean, going: 'running' | 'started' | null): string {
  if (going) return going === 'running' ? 'Running' : 'Started';
  return scheduleLine({
    cron: item.when.kind === 'cron' ? item.when.cron : null,
    paused: item.paused,
    steps: item.steps?.length ?? 1,
    hour12,
  });
}

/**
 * The day, what is running, and every routine. One list. The arc is a summary.
 */
export default function RoutinesHome() {
  const router = useRouter();
  const tokens = useTokens();
  const { width, fontScale } = useWindowDimensions();
  const focused = useIsFocused();
  const ambient = useAmbientParallaxScroll();
  const roster = useBotRosterIfAny();
  const { activeGateway } = useGateway();
  const {
    state,
    error,
    routines,
    running,
    results,
    unreadable,
    notMoved,
    refresh,
    runRoutine,
    pauseRun,
    resumeRun,
    stopRun,
  } = useRoutines();
  const [now, setNow] = useState(() => new Date());
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [allResults, setAllResults] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const hour12 = deviceHour12();
  const locked = state === 'offline';
  const loading = state === 'loading' && routines.length === 0;
  const routinesRef = useRef(routines);
  useEffect(() => {
    routinesRef.current = routines;
  }, [routines]);

  useEffect(() => {
    if (!focused) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      setNow(new Date());
      const wait = 60_000 - (Date.now() % 60_000) || 60_000;
      timer = setTimeout(tick, wait);
    };
    timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [focused]);

  useFocusEffect(useCallback(() => {
    void refresh();
    return () => setStarted(null);
  }, [refresh]));

  const gateId = activeGateway?.id;
  const [seenGate, setSeenGate] = useState(gateId);
  if (seenGate !== gateId) {
    setSeenGate(gateId);
    setAllResults(false);
    setNotice(null);
    setStarted(null);
    setAsking(null);
  }

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const bot of roster?.bots ?? []) map.set(bot.id, bot.displayName);
    return map;
  }, [roster?.bots]);

  const arc = useMemo(
    () => dayArc({
      now,
      items: routines.map(toArcItem),
      results: results.map(toArcResult),
      width,
      hour12,
    }),
    [hour12, now, results, routines, width],
  );
  const rows = useMemo(() => ordered(routines, now), [now, routines]);
  const newest = useMemo(() => newestFirst(results), [results]);
  const going = useMemo(() => new Set(running.map((run) => run.routineId)), [running]);
  const shownResults = allResults ? newest : newest.slice(0, SHOWN_RESULTS);

  const openRoutine = useCallback((key: string) => {
    router.push({ pathname: '/routines/[id]', params: { id: key } });
  }, [router]);
  const openRun = useCallback((runId: string) => {
    router.push({ pathname: '/routines/run/[runId]', params: { runId } });
  }, [router]);
  const openEdit = useCallback((template?: string) => {
    if (template) router.push({ pathname: '/routines/edit', params: { template } });
    else router.push('/routines/edit');
  }, [router]);
  const start = useCallback((key: string, input?: string) => {
    const item = routinesRef.current.find((row) => row.key === key);
    if (!item) return;
    setBusy(key);
    setNotice(null);
    void runRoutine(item, input)
      .then((run) => {
        // One the Bot keeps is only asked for here. The Bot takes it up when it next looks.
        if (run) openRun(run.id);
        else setStarted(key);
      })
      .catch((caught: unknown) => {
        if (caught instanceof AutomationRequestError && caught.runId) {
          openRun(caught.runId);
          return;
        }
        setNotice(said(caught, 'Couldn’t run it.'));
      })
      .finally(() => setBusy(null));
  }, [openRun, runRoutine]);
  const onRun = useCallback((key: string) => {
    const item = routinesRef.current.find((row) => row.key === key);
    if (item && itemAsks(item)) setAsking(key);
    else start(key);
  }, [start]);
  const onPause = useCallback((id: string) => {
    setNotice(null);
    void pauseRun(id).catch((caught: unknown) => setNotice(said(caught, 'Couldn’t pause it.')));
  }, [pauseRun]);
  const onResume = useCallback((id: string) => {
    setNotice(null);
    void resumeRun(id).catch((caught: unknown) => setNotice(said(caught, 'Couldn’t resume it.')));
  }, [resumeRun]);
  const onStop = useCallback((id: string) => {
    setNotice(null);
    void stopRun(id).catch((caught: unknown) => setNotice(said(caught, 'Couldn’t stop it.')));
  }, [stopRun]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void refresh().finally(() => setRefreshing(false));
  }, [refresh]);

  const templateBot = useCallback((key: string) => {
    const wanted = TEMPLATE_BOT[key];
    const match = wanted
      ? (roster?.bots ?? []).find((bot) => bot.displayName.trim().toLowerCase() === wanted)
      : undefined;
    return match?.id ?? key;
  }, [roster?.bots]);

  const status = notice ?? error;

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} parallaxY={ambient.parallaxY}>
      <BotFigureAnimationProvider active={focused}>
        <AppHeader
          variant="page"
          title="Routines"
          inset={Spacing.four - 4}
          leading={<DrawerMenuButton />}
          status={status ? <Text color="secondary" style={styles.status}>{status}</Text> : undefined}
        />
        <View style={styles.body}>
          {loading ? (
            <StillShapes />
          ) : (
            <ScrollView
              {...SCROLL_FADE}
              onScroll={ambient.onScroll}
              scrollEventThrottle={16}
              refreshControl={(
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor={tokens.textSecondary}
                  progressBackgroundColor={tokens.backgroundElevated}
                />
              )}
              contentContainerStyle={styles.content}>
              <DayArcView
                arc={arc}
                now={now}
                hour12={hour12}
                stacked={fontScale > 1.15}
                empty={routines.length === 0}
                idle={routines.every((item) => item.paused) ? 'Paused ones stay in the list.' : 'These run when you tap.'}
              />
              {state === 'old-gate' ? <Text color="secondary" style={styles.note}>{OLD_GATE}</Text> : null}
              {notMoved ? <Text color="secondary" style={styles.note}>{notMoved}</Text> : null}
              {running.map((run) => {
                const botId = run.steps.find((step) => step.status === 'running')?.botId
                  ?? run.steps.find((step) => step.botId)?.botId;
                return (
                  <RunningCard
                    key={run.id}
                    run={run}
                    botName={botId ? names.get(botId) : undefined}
                    disabled={locked}
                    onPause={onPause}
                    onResume={onResume}
                    onStop={onStop}
                  />
                );
              })}
              {routines.length > 0 ? (
                <>
                  <Section title="Yours" trailing={`${routines.length} ${routines.length === 1 ? 'routine' : 'routines'}`} />
                  {rows.map((item, index) => (
                    <RoutineRow
                      key={item.key}
                      itemKey={item.key}
                      name={item.name}
                      line={rowLine(item, hour12, item.source === 'gate' && going.has(item.id) ? 'running' : started === item.key ? 'started' : null)}
                      paused={item.paused}
                      bots={botPile(item)}
                      first={index === 0}
                      showRun={item.can.run}
                      disabled={locked || !item.can.run}
                      busy={busy === item.key}
                      onOpen={openRoutine}
                      onRun={onRun}
                    />
                  ))}
                </>
              ) : (
                <>
                  <Section title="Start with one" />
                  {ROUTINE_TEMPLATES.map((template, index) => (
                    <TemplateRow
                      key={template.key}
                      templateKey={template.key}
                      name={template.label}
                      line={template.description}
                      botId={templateBot(template.key)}
                      first={index === 0}
                      disabled={locked}
                      onPress={openEdit}
                    />
                  ))}
                </>
              )}
              {newest.length > 0 ? (
                <>
                  <Section
                    title="Results"
                    trailing={newest.length > SHOWN_RESULTS && !allResults ? 'See all' : undefined}
                    onTrailing={newest.length > SHOWN_RESULTS && !allResults ? () => setAllResults(true) : undefined}
                  />
                  {shownResults.map((run, index) => {
                    const copy = resultSubtitle(run);
                    const at = startedMs(run);
                    const botId = run.steps.find((step) => step.botId)?.botId ?? run.id;
                    return (
                      <ResultRow
                        key={run.id}
                        runId={run.id}
                        name={run.name}
                        line={copy.text}
                        tone={copy.tone}
                        when={at ? resultWhen(at, now.getTime(), hour12) : ''}
                        botId={botId}
                        first={index === 0}
                        onOpen={openRun}
                      />
                    );
                  })}
                  {unreadable > 0 ? (
                    <Text color="secondary" style={styles.note}>
                      {unreadable === 1
                        ? '1 result on this PC could not be read.'
                        : `${unreadable} results on this PC could not be read.`}
                    </Text>
                  ) : null}
                </>
              ) : null}
            </ScrollView>
          )}
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="New routine"
            accessibilityState={{ disabled: locked || loading }}
            disabled={locked || loading}
            onPress={() => openEdit()}
            style={[
              styles.pill,
              { backgroundColor: locked || loading ? tokens.backgroundElevated : tokens.textPrimary },
            ]}>
            <Icon name={PLUS} size={18} color={locked || loading ? 'textSecondary' : 'textInverse'} />
            <Text style={[styles.pillText, { color: locked || loading ? tokens.textSecondary : tokens.textInverse }]}>
              New routine
            </Text>
          </PressableScale>
        </View>
        <InputSheet
          name={asking ? (routines.find((row) => row.key === asking)?.name ?? null) : null}
          onClose={() => setAsking(null)}
          onRun={(input) => {
            const key = asking;
            setAsking(null);
            if (key) start(key, input);
          }}
        />
      </BotFigureAnimationProvider>
    </Screen>
  );
}

function Section({ title, trailing, onTrailing }: { title: string; trailing?: string; onTrailing?: () => void }) {
  const tokens = useTokens();
  const side = trailing ? (
    <Text color="secondary" style={styles.sectionSide}>{trailing}</Text>
  ) : null;
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: tokens.textPrimary }]}>{title}</Text>
      {onTrailing ? (
        <PressableScale accessibilityRole="button" accessibilityLabel={trailing} onPress={onTrailing} style={styles.sectionHit}>
          {side}
        </PressableScale>
      ) : side}
    </View>
  );
}

function StillShapes() {
  const tokens = useTokens();
  const block = { backgroundColor: tokens.backgroundElevated };
  return (
    <View accessibilityLabel="Loading routines" style={styles.content}>
      <View style={[styles.ghostArc, block]} />
      {[0, 1, 2, 3].map((key) => (
        <View key={key} style={styles.ghostRow}>
          <View style={[styles.ghostFigure, block]} />
          <View style={styles.ghostCopy}>
            <View style={[styles.ghostLine, block]} />
            <View style={[styles.ghostShort, block]} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 22,
    paddingBottom: 130,
  },
  status: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
  },
  note: {
    flexGrow: 1,
    fontSize: 14.5,
    lineHeight: 20,
    marginTop: 14,
  },
  section: {
    marginTop: 26,
    marginBottom: 6,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontFamily: FontFamily.serif,
    fontSize: 25,
    lineHeight: 30,
    flexGrow: 1,
  },
  sectionSide: {
    fontSize: 14,
    lineHeight: 18,
  },
  sectionHit: {
    minHeight: 44,
    justifyContent: 'center',
    paddingLeft: 12,
  },
  pill: {
    position: 'absolute',
    right: 20,
    bottom: 26,
    maxWidth: '86%',
    minHeight: 54,
    borderRadius: 27,
    paddingLeft: 18,
    paddingRight: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    boxShadow: '0px 14px 34px rgba(0, 0, 0, 0.55)',
  },
  pillText: {
    flexGrow: 1,
    flexShrink: 1,
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 16,
    lineHeight: 20,
  },
  ghostArc: {
    height: 180,
    borderRadius: 28,
    marginBottom: 18,
  },
  ghostRow: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  ghostFigure: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  ghostCopy: {
    flexGrow: 1,
    gap: 8,
  },
  ghostLine: {
    height: 14,
    borderRadius: 7,
    width: '72%',
  },
  ghostShort: {
    height: 12,
    borderRadius: 6,
    width: '46%',
  },
});
