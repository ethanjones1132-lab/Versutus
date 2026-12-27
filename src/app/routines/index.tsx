import { useFocusEffect, useIsFocused, useRouter, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { Wash } from '@/components/material/wash';
import { DayHero } from '@/components/routines/day-hero';
import { DayLine } from '@/components/routines/day-line';
import { resultRoute } from '@/components/routines/result-line';
import { InputSheet } from '@/components/routines/input-sheet';
import { ResultRow } from '@/components/routines/result-row';
import { RoutineCard } from '@/components/routines/routine-card';
import { RunningCard } from '@/components/routines/running-card';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { AppHeader, Icon, PressableScale, Screen, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useBotRosterIfAny } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { usePcHealth } from '@/context/pc-health-provider';
import { useRoutines } from '@/context/routines-provider';
import { useTokens } from '@/hooks/use-tokens';
import { backendName } from '@/lib/activity/backends';
import { ROUTINE_TEMPLATES } from '@/lib/gateway/routine-templates';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { hourTone } from '@/lib/material/day-hours';
import { AutomationRequestError } from '@/lib/routines/automation-client';
import type { AutomationRun } from '@/lib/routines/automation-types';
import { dayRing, type RingItem, type RingResult } from '@/lib/routines/day-ring';
import { cadenceLine, clockFace, deviceHour12, resultSubtitle, resultWhen, scheduleLine } from '@/lib/routines/day-words';
import { newestFirst, startedMs } from '@/lib/routines/result-copy';
import { homeBotId, routineTrouble, type RoutineItem } from '@/lib/routines/routine-list';
import { resultDays, type ResultRow as EveryRow } from '@/lib/routines/results';
import { itemAsks } from '@/lib/routines/save-plan';

const PLUS = { ios: 'plus', android: 'add', web: 'add' } as const;
const TEMPLATE_BOT: Record<string, string> = {
  'morning-briefing': 'scout',
  'inbox-triage': 'echo',
  'server-watchdog': 'hermes',
  'weekly-code-review': 'forge',
};
const SHOWN_RESULTS = 6;
const HOME_SHOWN = 5;
const DAY_MS = 86_400_000;
const INSET = 24;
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

/** When it last ran, where that is known. Null is never. */
function lastRan(item: RoutineItem, results: readonly AutomationRun[]): number | null | undefined {
  if (item.source === 'gate') {
    const at = Math.max(...results.filter((run) => run.routineId === item.id).map(startedMs));
    return at > 0 ? at : null;
  }
  const at = Date.parse(item.lastRunAt ?? '');
  return Number.isFinite(at) ? at : undefined;
}

function toRingItem(item: RoutineItem, results: readonly AutomationRun[], now: number, missedDue?: number): RingItem {
  const botId = stepBot(item);
  // Nothing is running a stalled one, so it has no time today to show.
  const cron = item.when.kind === 'cron' && !routineTrouble(item, now, missedDue)?.stalled ? item.when.cron : null;
  return {
    key: item.key,
    name: item.name,
    paused: item.paused,
    cron,
    lastRunAt: lastRan(item, results),
    ...(botId ? { botId } : {}),
  };
}

function toRingResult(run: AutomationRun): RingResult {
  return {
    id: run.id,
    routineKey: run.routineId ? `gate:${run.routineId}` : run.id,
    name: run.name,
    ...(run.startedAt ? { startedAt: run.startedAt } : {}),
  };
}

type Card = {
  item: RoutineItem;
  line: string;
  wrong?: boolean;
  said: string;
  clock?: string;
  meridiem?: string;
};

/** A card that has a time: today's or tomorrow's by the clock, further out by its day. */
function timedCard(item: RoutineItem, at: number, now: number, hour12: boolean, going: string | null, missedDue?: number): Card {
  const cron = item.when.kind === 'cron' ? item.when.cron : '';
  const steps = item.steps?.length ?? 1;
  const face = at - now < DAY_MS ? clockFace(new Date(at), hour12) : { clock: resultWhen(at, now, hour12) };
  const trouble = going ? null : routineTrouble(item, now, missedDue);
  return {
    item,
    line: going ?? trouble?.line ?? cadenceLine({ cron, steps, hour12 }),
    wrong: Boolean(trouble),
    said: `${item.name}. ${trouble ? `${trouble.line}. ` : ''}${going ?? scheduleLine({ cron, paused: false, steps, hour12 })}`,
    ...face,
  };
}

/**
 * The day as it goes round, what is running, and every routine after that.
 */
export default function RoutinesHome() {
  const router = useRouter();
  const tokens = useTokens();
  const focused = useIsFocused();
  const pc = usePcHealth(focused);
  const missed = pc.now?.missed;
  const { warning, pc: warningPc } = useLocalSearchParams<{ warning?: string; pc?: string }>();
  const roster = useBotRosterIfAny();
  const { activeGateway } = useGateway();
  const {
    state,
    error,
    routines,
    running,
    results,
    everyResult,
    unreadable,
    down,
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
    if (roster && (!roster.gatewayId || roster.gatewayId === activeGateway?.id)) {
      for (const bot of roster.bots) map.set(bot.id, bot.displayName);
    }
    return map;
  }, [roster, activeGateway?.id]);

  const ring = useMemo(
    () => dayRing({ now, items: routines.map((item) => toRingItem(item, [...running, ...results], now.getTime(), missed?.get(item.key))), results: results.map(toRingResult), hour12 }),
    [hour12, now, results, routines, running, missed],
  );
  const newest = useMemo(() => newestFirst(results), [results]);
  const everyDays = useMemo(() => (everyResult ? resultDays(everyResult, now.getTime()) : []), [everyResult, now]);
  const homeDay = everyDays[0];
  const homeRows = homeDay ? homeDay.rows.slice(0, HOME_SHOWN) : [];
  const going = useMemo(() => new Set(running.map((run) => run.routineId)), [running]);
  const [timed, onTap, stalled, paused] = useMemo(() => {
    const word = (item: RoutineItem) =>
      item.source === 'gate' && going.has(item.id) ? 'Running' : started === item.key ? 'Started' : null;
    const plain = (item: RoutineItem): Card => {
      const trouble = word(item) ? null : routineTrouble(item, now.getTime(), missed?.get(item.key));
      const line = word(item) ?? trouble?.line ?? scheduleLine({
        cron: item.when.kind === 'cron' ? item.when.cron : null,
        paused: item.paused,
        steps: item.steps?.length ?? 1,
        hour12,
      });
      return { item, line, wrong: Boolean(trouble), said: `${item.name}. ${line}` };
    };
    const byKey = new Map(routines.map((item) => [item.key, item]));
    const withTime = ring.after.flatMap((fire) => {
      const item = byKey.get(fire.key);
      return item ? [timedCard(item, fire.at, now.getTime(), hour12, word(item), missed?.get(item.key))] : [];
    });
    const placed = new Set(withTime.map((card) => card.item.key));
    const rest = routines
      .filter((item) => !placed.has(item.key))
      .sort((a, b) => a.name.localeCompare(b.name));
    const stuck = (item: RoutineItem) => Boolean(routineTrouble(item, now.getTime(), missed?.get(item.key))?.stalled);
    return [
      withTime,
      rest.filter((item) => !item.paused && !stuck(item)).map(plain),
      rest.filter(stuck).map(plain),
      rest.filter((item) => item.paused).map(plain),
    ];
  }, [going, hour12, now, ring.after, routines, started, missed]);
  const shownResults = allResults ? newest : newest.slice(0, SHOWN_RESULTS);

  const openRoutine = useCallback((key: string) => {
    router.push({ pathname: '/routines/[id]', params: { id: key } });
  }, [router]);
  const openRun = useCallback((runId: string) => {
    router.push({ pathname: '/routines/run/[runId]', params: { runId } });
  }, [router]);
  const openEvery = useCallback((row: EveryRow) => {
    const target = resultRoute(row);
    if (target) router.push(target);
  }, [router]);
  const openResults = useCallback(() => {
    router.push('/routines/results');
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

  const openTemplate = useCallback((key: string) => {
    if (!locked) openEdit(key);
  }, [locked, openEdit]);

  const downNames = down?.map((backend) => backendName(backend.label, backend.id)).join(' and ');
  const plural = (down?.length ?? 0) > 1;
  const status = notice ?? (warningPc === activeGateway?.id ? warning : undefined) ?? error ?? (downNames
    ? `${downNames} ${plural ? 'aren’t' : 'isn’t'} answering. ${plural ? 'Their' : 'Its'} routines wait until ${plural ? 'they’re' : 'it’s'} back.`
    : undefined);
  const cardsOf = (title: string, cards: readonly Card[], act = false) =>
    cards.length === 0 ? null : (
      <>
        <Section title={title} />
        {cards.map(({ item, ...card }) => (
          <RoutineCard
            key={item.key}
            itemKey={item.key}
            name={item.name}
            {...card}
            paused={item.paused}
            bots={botPile(item)}
            act={act && item.can.run ? 'run' : undefined}
            disabled={locked}
            busy={busy === item.key}
            onOpen={openRoutine}
            onAct={onRun}
          />
        ))}
      </>
    );

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} ambient={false}>
      <Wash ink={hourTone(ring.nowHour)} />
      <BotFigureAnimationProvider active={focused}>
        <AppHeader
          variant="page"
          title="Routines"
          inset={INSET}
          leading={<DrawerMenuButton />}
          trailing={(
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="New routine"
              accessibilityState={{ disabled: locked || loading }}
              disabled={locked || loading}
              onPress={() => openEdit()}
              style={[styles.pill, { backgroundColor: locked || loading ? tokens.backgroundElevated : tokens.textPrimary }]}>
              <Icon name={PLUS} size={18} color={locked || loading ? 'textSecondary' : 'textInverse'} />
              <Text maxFontSizeMultiplier={1.4} style={[styles.pillText, { color: locked || loading ? tokens.textSecondary : tokens.textInverse }]}>
                New
              </Text>
            </PressableScale>
          )}
          status={status ? <Text color="secondary" style={styles.status}>{status}</Text> : undefined}
        />
        <View style={styles.body}>
          {loading ? (
            <StillShapes />
          ) : (
            <ScrollView
              {...SCROLL_FADE}
              refreshControl={(
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor={tokens.textSecondary}
                  progressBackgroundColor={tokens.backgroundElevated}
                />
              )}
              contentContainerStyle={styles.content}>
              <DayHero
                ring={ring}
                now={now}
                hour12={hour12}
                active={focused}
                empty={routines.length === 0}
                down={downNames}
                idle={routines.length > 0 && routines.every((item) => item.paused) ? 'Paused ones stay in the list' : 'These run when you tap'}
                onOpen={openRoutine}
              />
              <View style={styles.list}>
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
                  {cardsOf('After that', timed)}
                  {cardsOf('When you tap', onTap, true)}
                  {cardsOf('Not running', stalled, true)}
                  {cardsOf('Paused', paused, true)}
                </>
              ) : downNames ? null : (
                <>
                  <Section title="Start with one" />
                  {ROUTINE_TEMPLATES.map((template) => (
                    <RoutineCard
                      key={template.key}
                      itemKey={template.key}
                      name={template.label}
                      line={template.description}
                      said={`${template.label}. ${template.description}`}
                      bots={templateBot(template.key)}
                      act="start"
                      disabled={locked}
                      onOpen={openTemplate}
                      onAct={openTemplate}
                    />
                  ))}
                </>
              )}
              {everyResult != null ? (
                <>
                  <Section title="Results" trailing="See all" onTrailing={openResults} />
                  {homeDay ? (
                    <>
                      <Text color="secondary" style={styles.summary}>{homeDay.title === 'Today' ? homeDay.line.replace(/ results?\./, ' today.') : `${homeDay.title}: ${homeDay.line}`}</Text>
                      <DayLine rows={homeRows} onOpen={openEvery} active={focused} now={now.getTime()} />
                    </>
                  ) : null}
                </>
              ) : null}
              {everyResult == null && newest.length > 0 ? (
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
                </>
              ) : null}
              {unreadable > 0 ? (
                <Text color="secondary" style={styles.note}>
                  {unreadable === 1
                    ? '1 result on this PC could not be read.'
                    : `${unreadable} results on this PC could not be read.`}
                </Text>
              ) : null}
              </View>
            </ScrollView>
          )}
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
    <View accessibilityLabel="Loading routines" style={styles.list}>
      <View style={[styles.ghostRing, { borderColor: tokens.backgroundElevated }]} />
      {[0, 1, 2].map((key) => (
        <View key={key} style={[styles.ghostCard, block]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
  },
  content: {
    paddingBottom: 40,
  },
  list: {
    paddingHorizontal: 20,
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
  summary: {
    fontSize: 15,
    lineHeight: 20,
    marginLeft: 4,
  },
  section: {
    marginTop: 24,
    marginHorizontal: 4,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontFamily: FontFamily.serif,
    fontSize: 27,
    lineHeight: 32,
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
    minHeight: 46,
    borderRadius: 23,
    paddingLeft: 13,
    paddingRight: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pillText: {
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 15.5,
    lineHeight: 20,
  },
  ghostRing: {
    width: 286,
    height: 286,
    borderRadius: 143,
    borderWidth: 39,
    alignSelf: 'center',
    marginTop: 26,
    marginBottom: 56,
  },
  ghostCard: {
    height: 92,
    borderRadius: 26,
    marginTop: 11,
  },
});
