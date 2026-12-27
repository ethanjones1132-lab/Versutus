import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { LiveGem } from '@/components/avatar/live-gem';
import { RoundKey, WideKey } from '@/components/material/keys';
import { StandingGem } from '@/components/material/standing-gem';
import { Wash } from '@/components/material/wash';
import { BACK, HeaderIcon } from '@/components/nav/header-icon';
import { FinishSwitch, isLastFailure, RoutineFailure } from '@/components/routines/finish-switch';
import { BotStrand } from '@/components/routines/bot-strand';
import { DayLine } from '@/components/routines/day-line';
import { InputSheet } from '@/components/routines/input-sheet';
import { routineHeadlineValue } from '@/components/routines/result-body';
import { resultRoute } from '@/components/routines/result-line';
import { RunBars } from '@/components/routines/run-bars';
import { StepChain, type ChainStep } from '@/components/routines/step-chain';
import { AppHeader, ConfirmSheet, Icon, PressableScale, Screen, SwitchRow, Text } from '@/components/ui';
import { FontFamily, Palette } from '@/constants/tokens';
import { useBotRosterIfAny } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { usePcHealth } from '@/context/pc-health-provider';
import { useRoutines } from '@/context/routines-provider';
import { useBackendRoutine } from '@/hooks/use-backend-routine';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { cronRunVerdict, type CronRun } from '@/lib/gateway/cron';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { AutomationRequestError } from '@/lib/routines/automation-client';
import type { AutomationRun } from '@/lib/routines/automation-types';
import { deviceHour12, plainWords, relativeUntil, resultWhen, scheduleLine } from '@/lib/routines/day-words';
import { lately, newestFirst, resultListTitle, spanWords, startedMs } from '@/lib/routines/result-copy';
import { homeBotId, routineTrouble, type RoutineItem } from '@/lib/routines/routine-list';
import { resultDays, type DayRow } from '@/lib/routines/results';
import { itemAsks, OLD_GATE } from '@/lib/routines/save-plan';
import { nextCronRun } from '@/lib/routines/schedule';

const PLAY = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
const PAUSE = { ios: 'pause.fill', android: 'pause', web: 'pause' } as const;
const EDIT = { ios: 'pencil', android: 'edit', web: 'edit' } as const;
const COPY = { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' } as const;
const BIN = { ios: 'trash', android: 'delete', web: 'delete' } as const;
const GEM = 132;
const INSET = 24;
/** Past this, what it does opens folded. */
const FOLDED_LINES = 5;
const SHOWN = 6;
const OWN_SHOWN = 12;
/** A run still open after this was cut off, not at work. */
const ONE_DAY = 86_400_000;

function said(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function oneParam(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function detailLine(item: RoutineItem, hour12: boolean, now: Date, alerts = false, missedDue?: number): string {
  const steps = item.steps?.length ?? 1;
  const words = scheduleLine({
    cron: item.when.kind === 'cron' ? item.when.cron : null,
    paused: item.paused,
    steps,
    hour12,
  });
  if (item.paused || item.when.kind !== 'cron' || routineTrouble(item, now.getTime(), missedDue)?.stalled) return words;
  const next = nextCronRun(item.when.cron, new Date(now.getTime() - 60_000));
  if (!next || next.getTime() <= now.getTime()) return words;
  return alerts ? `${words}, next ${relativeUntil(next.getTime(), now.getTime())}` : `${words}\nNext ${relativeUntil(next.getTime(), now.getTime())}`;
}

function chainOf(item: RoutineItem, names: ReadonlyMap<string, string>, words: string): ChainStep[] {
  const source = item.steps?.length
    ? item.steps
    : [{ id: item.id, prompt: words, botId: homeBotId(item) }];
  return source.map((step, index) => {
    const botId = step.botId || item.botId || item.key;
    return {
      id: step.id || `${item.key}-${index}`,
      botId,
      botName: names.get(botId) ?? 'Bot',
      prompt: step.prompt,
    };
  });
}

/** The Bot keeps a transcript, not an answer, so its row says how it went. */
function ownRunLine(run: CronRun, now: number): { text: string; took: string; failed: boolean } {
  const verdict = cronRunVerdict(run);
  if (verdict.tone === 'running' && run.startedAt && now - run.startedAt > ONE_DAY) return { text: 'Never finished', took: '', failed: false };
  const label = verdict.tone === 'done' ? 'Finished' : `${verdict.label.charAt(0).toUpperCase()}${verdict.label.slice(1)}`;
  const took = run.startedAt && run.finishedAt ? spanWords(run.finishedAt - run.startedAt) : '';
  return {
    text: verdict.detail ? `${label}, ${verdict.detail}` : label,
    took: took ? `Took ${took}` : '',
    failed: verdict.tone === 'failed',
  };
}

function tookLine(run: AutomationRun): string {
  if (!run.startedAt || !run.endedAt) return '';
  const words = spanWords(Date.parse(run.endedAt) - Date.parse(run.startedAt));
  return words ? `Took ${words}` : '';
}

/**
 * One routine: who does it, when, its steps, and what it has already done.
 */
export default function RoutinePage() {
  const router = useRouter();
  const tokens = useTokens();
  const focused = useIsFocused();
  const pc = usePcHealth(focused);
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ id?: string | string[]; warning?: string | string[]; alert?: string; pc?: string }>();
  const id = oneParam(params.id);
  const warning = oneParam(params.warning);
  const roster = useBotRosterIfAny();
  const { activeGateway, activeManifest } = useGateway();
  const {
    state,
    error,
    routines,
    results,
    everyResult,
    refresh,
    askHeadlines,
    remove,
    duplicate,
    runRoutine,
    pause,
    resume,
  } = useRoutines();
  const [now, setNow] = useState(() => new Date());
  const [notice, setNotice] = useState<string | null>(warning || null);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<'run' | 'pause' | 'copy' | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [allResults, setAllResults] = useState(false);
  const hour12 = deviceHour12();
  const locked = state === 'offline' || state === 'loading';
  const onNoticePc = !params.pc || activeGateway?.id === params.pc;
  const item = routines.find(row => onNoticePc && row.key === id);
  // A Bot's own routine keeps its words and its results on the Bot.
  const { detail: own, read: readOwn, watch: watchOwn } = useBackendRoutine(item, focused);
  const alerts = Boolean(pc.settings && item?.source === 'backend');
  const missedDue = item ? pc.now?.missed.get(item.key) : undefined;
  const [asking, setAsking] = useState(false);
  const [headlineChoice, setHeadlineChoice] = useState<{ key: string; base: boolean; value: boolean } | null>(null);
  const [headlineSaving, setHeadlineSaving] = useState(false);
  const headlineAttempt = useRef(0);
  const pageKey = JSON.stringify([activeGateway?.id, id]);
  const trouble = item ? routineTrouble(item, now.getTime(), missedDue) : null;
  const legacy = !Array.isArray(everyResult);
  const storedResults = useMemo(
    () => (Array.isArray(everyResult) && item ? everyResult.filter((row) => row.routine === item.key) : []),
    [everyResult, item],
  );
  const storedDays = useMemo(() => resultDays(storedResults, now.getTime()), [storedResults, now]);
  const serverHeadline = item ? routineHeadlineValue(item) : null;
  const offersHeadline = Boolean(activeManifest?.endpoints?.results) && state !== 'old-gate';
  const showHeadline = Boolean(item && offersHeadline && serverHeadline !== null);
  const headlineOn = headlineChoice
    && headlineChoice.key === item?.key
    && headlineChoice.base === serverHeadline
    ? headlineChoice.value
    : (serverHeadline ?? false);

  const onHeadline = useCallback((next: boolean) => {
    if (!item || headlineSaving || locked || serverHeadline === null) return;
    const attempt = ++headlineAttempt.current;
    const previous = headlineOn;
    setHeadlineChoice({ key: item.key, base: serverHeadline, value: next });
    setHeadlineSaving(true);
    setNotice(null);
    void askHeadlines([item.key], next)
      .then((outcome) => {
        if (headlineAttempt.current !== attempt) return;
        const refused = outcome.failed.some((failure) => failure.routine === item.key);
        if (outcome.changed.includes(item.key) && !refused) {
          setHeadlineChoice({ key: item.key, base: serverHeadline, value: next });
          return;
        }
        setHeadlineChoice({ key: item.key, base: serverHeadline, value: previous });
        setNotice(
          outcome.failed.find((failure) => failure.routine === item.key)?.message
          ?? 'The headline setting could not be changed.',
        );
      })
      .catch((caught: unknown) => {
        if (headlineAttempt.current !== attempt) return;
        setHeadlineChoice({ key: item.key, base: serverHeadline, value: previous });
        setNotice(said(caught, 'Couldn’t change the headline setting.'));
      })
      .finally(() => {
        if (headlineAttempt.current === attempt) setHeadlineSaving(false);
      });
  }, [askHeadlines, headlineOn, headlineSaving, item, locked, serverHeadline]);

  useEffect(() => () => {
    headlineAttempt.current += 1;
  }, [pageKey]);

  const warned = useRef('');
  useEffect(() => {
    if (!warning || warned.current === warning) return;
    warned.current = warning;
    setNotice(warning);
  }, [warning]);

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
  }, [refresh]));

  const [seenPage, setSeenPage] = useState(pageKey);
  if (seenPage !== pageKey) {
    setSeenPage(pageKey);
    setNotice(null);
    setAskDelete(false);
    setAllResults(false);
    setAsking(false);
    setHeadlineChoice(null);
    setHeadlineSaving(false);
  }

  const names = useMemo(() => {
    const map = new Map<string, string>();
    if (roster && (!roster.gatewayId || roster.gatewayId === activeGateway?.id)) {
      for (const bot of roster.bots) map.set(bot.id, bot.displayName);
    }
    return map;
  }, [roster, activeGateway?.id]);

  const steps = useMemo(
    () => (item ? chainOf(item, names, own.prompt ?? item.prompt ?? (own.phase === 'failed' ? 'Its words could not be read.' : '')) : []),
    [item, names, own.phase, own.prompt],
  );
  const bots = useMemo(() => steps.map((step) => step.botId), [steps]);
  const lead = useBotCrest(bots[0] ?? id, steps[0]?.botName ?? 'Bot');
  const mine = useMemo(() => {
    if (!item || item.source !== 'gate') return [];
    return newestFirst(results.filter((run) => run.routineId === item.id));
  }, [item, results]);
  const shown = allResults ? mine : mine.slice(0, SHOWN);
  const contentWidth = Math.max(1, width - INSET * 2);
  const pastRuns = lately(
    own.runs.length > 0
      ? own.runs.map((run) => ({ id: run.id, from: run.startedAt ?? 0, to: run.finishedAt ?? 0, failed: cronRunVerdict(run).tone === 'failed' }))
      : mine.map((run) => ({
        id: run.id,
        from: startedMs(run),
        to: run.endedAt ? Date.parse(run.endedAt) : 0,
        failed: run.status !== 'done',
      })),
  );

  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/routines');
  }, [router]);

  const openRun = useCallback((runId: string) => {
    router.push({ pathname: '/routines/run/[runId]', params: { runId } });
  }, [router]);

  const openStored = useCallback((row: DayRow) => {
    const target = resultRoute(row);
    if (target) router.push(target);
  }, [router]);

  const start = useCallback((input?: string) => {
    if (!item || locked || busy) return;
    setBusy('run');
    setNotice(null);
    void runRoutine(item, input)
      .then((run) => {
        if (run) {
          openRun(run.id);
          return;
        }
        // The Bot takes it up when it next looks, so its result comes a little later.
        setNotice('Started. Its result will show here.');
        watchOwn();
      })
      .catch((caught: unknown) => {
        if (caught instanceof AutomationRequestError && caught.runId) {
          openRun(caught.runId);
          return;
        }
        setNotice(said(caught, 'Couldn’t run it.'));
      })
      .finally(() => setBusy(null));
  }, [busy, item, locked, openRun, runRoutine, watchOwn]);

  const onRun = () => {
    if (item && itemAsks(item)) setAsking(true);
    else start();
  };

  const onPause = useCallback(() => {
    if (!item || locked || busy) return;
    setBusy('pause');
    setNotice(null);
    const act = item.paused ? resume(item) : pause(item);
    void act
      .catch((caught: unknown) => setNotice(said(caught, item.paused ? 'Couldn’t resume it.' : 'Couldn’t pause it.')))
      .finally(() => setBusy(null));
  }, [busy, item, locked, pause, resume]);

  const onEdit = useCallback(() => {
    if (!item || locked) return;
    router.push({ pathname: '/routines/edit', params: { id: item.key } });
  }, [item, locked, router]);

  const onDuplicate = useCallback(() => {
    if (!item || locked || busy) return;
    setBusy('copy');
    setNotice(null);
    void duplicate(item)
      .then((created) => {
        router.replace({ pathname: '/routines/[id]', params: { id: `gate:${created.id}` } });
      })
      .catch((caught: unknown) => setNotice(said(caught, 'Couldn’t duplicate it.')))
      .finally(() => setBusy(null));
  }, [busy, duplicate, item, locked, router]);

  const onDelete = () => {
    if (!item || locked || deleting) return;
    setDeleting(true);
    setNotice(null);
    void remove(item)
      .then(() => back())
      .catch((caught: unknown) => setNotice(said(caught, 'Couldn’t delete it.')))
      .finally(() => {
        setDeleting(false);
        setAskDelete(false);
      });
  };

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void Promise.all([refresh(), readOwn()]).finally(() => setRefreshing(false));
  }, [readOwn, refresh]);

  const status = notice ?? error;
  const canCopy = Boolean(item && item.source === 'gate' && item.steps?.length);
  const showEnd = canCopy || Boolean(item?.can.remove);

  const details = (
    <>
      {steps.length > 1 ? (
        <View>
          <Text style={styles.section}>Steps</Text>
          <StepChain steps={steps} />
        </View>
      ) : steps[0]?.prompt ? (
        <WhatItDoes key={item?.key ?? id} text={steps[0].prompt} color={lead.tone.from} />
      ) : null}
      {pastRuns.bars.length > 0 ? (
        <View>
          <Text style={styles.section}>Lately</Text>
          <RunBars bars={pastRuns.bars} line={pastRuns.line} ink={lead.tone} />
        </View>
      ) : null}
    </>
  );

  return (
    <Screen
      edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })}
      ambient={false}>
      <Wash ink={lead.tone} at="50% 22%" reach="110% 42%" strength={0.62} />
      <BotFigureAnimationProvider active={focused}>
        <AppHeader
          variant="page"
          titleHidden
          inset={INSET}
          leading={<HeaderIcon name={BACK} label="Back" onPress={back} />}
          status={status ? <Text color="secondary" style={styles.status}>{status}</Text> : undefined}
        />
        {!item ? (
          <View style={styles.missing}>
            <Text color="secondary" style={styles.status}>
              {state === 'loading' ? 'Loading routines' : params.alert === '1' ? 'This routine could not be read.' : 'This routine is not on this PC.'}
            </Text>
          </View>
        ) : (
          <View style={styles.body}>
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
              {bots.length > 1 ? (
                <BotStrand bots={bots} width={contentWidth} />
              ) : (
                <View style={[styles.gem, alerts && { marginBottom: 32 }]}>
                  <StandingGem botId={bots[0] ?? id} name={steps[0]?.botName} size={GEM} pool={0.85} mirror={0.32}>
                    <LiveGem botId={bots[0] ?? id} name={steps[0]?.botName} size={GEM} active={focused} />
                  </StandingGem>
                </View>
              )}
              <View accessible accessibilityRole="header">
                <Text style={[styles.name, alerts && { fontSize: 32, lineHeight: 35 }]}>{item.name}</Text>
              </View>
              <Text color="secondary" style={styles.when}>{detailLine(item, hour12, now, alerts, missedDue)}</Text>
              {trouble && (!alerts || !isLastFailure(item) || missedDue !== undefined) ? (
                <Text style={[styles.when, { color: Palette.statusDisconnected }]}>{trouble.line}</Text>
              ) : null}
              <View style={styles.keys}>
                {item.can.run ? (
                  <WideKey
                    label={busy === 'run' ? 'Starting' : 'Run it now'}
                    icon={PLAY}
                    ink={alerts ? undefined : lead.tone}
                    pale={alerts}
                    disabled={locked || busy !== null}
                    busy={busy === 'run'}
                    onPress={onRun}
                    style={[styles.run, alerts && { minHeight: 50, borderRadius: 25, flexGrow: 0 }]}
                  />
                ) : null}
                {item.can.pause ? (
                  <RoundKey
                    label={item.paused ? 'Resume' : 'Pause'}
                    style={alerts ? { width: 50, height: 50, borderRadius: 25 } : undefined}
                    icon={PAUSE}
                    on={item.paused ? lead.tone : undefined}
                    disabled={locked || busy !== null}
                    onPress={onPause}
                  />
                ) : null}
                {item.can.edit ? (
                  <RoundKey style={alerts ? { width: 50, height: 50, borderRadius: 25 } : undefined} label="Edit" icon={EDIT} disabled={locked || busy !== null} onPress={onEdit} />
                ) : null}
              </View>
              {showHeadline ? (
                <View style={[styles.headline, { borderTopColor: tokens.border }]}>
                  <SwitchRow
                    title="Start with a headline"
                    body="Each answer opens with one plain line."
                    value={headlineOn}
                    disabled={locked || headlineSaving || busy !== null}
                    accent={lead.tone.from}
                    onValueChange={onHeadline}
                  />
                </View>
              ) : null}
              {alerts ? (
                <>
                  <RoutineFailure item={item} runs={own.runs} now={now.getTime()}
                    onOpen={runId => router.push({ pathname: '/routines/own/[runId]', params: { runId, id } })} />
                  <FinishSwitch item={item} settings={pc.settings} tone={lead.tone} saving={pc.saving} error={pc.error}
                    save={(key, on) => void pc.setFinished(key, on)} />
                </>
              ) : null}
              {state === 'old-gate' ? <Text color="secondary" style={styles.note}>{OLD_GATE}</Text> : null}
              {!alerts ? details : null}
              {!legacy ? (
                storedResults.length > 0 ? (
                  <View>
                    <Text style={styles.section}>Results</Text>
                    {storedDays.map((day, index) => (
                      <View key={day.key}>
                        <Text color="secondary" style={styles.dayTitle}>{day.title}</Text>
                        <DayLine rows={day.rows} onOpen={openStored} active={focused && index === 0} now={now.getTime()} tone={lead.tone} />
                      </View>
                    ))}
                  </View>
                ) : null
              ) : (
                <>
                  {mine.length > 0 ? (
                    <View>
                      <View style={styles.sectionRow}>
                        <Text style={[styles.section, styles.sectionInRow]}>Results</Text>
                        {mine.length > SHOWN && !allResults ? (
                          <PressableScale
                            accessibilityRole="button"
                            accessibilityLabel={`See all ${mine.length} results`}
                            onPress={() => setAllResults(true)}
                            style={styles.seeAll}>
                            <Text color="secondary" style={styles.seeAllText}>{`See all ${mine.length}`}</Text>
                          </PressableScale>
                        ) : null}
                      </View>
                      {shown.map((run, index) => {
                        const line = resultListTitle(run);
                        const when = startedMs(run) ? resultWhen(startedMs(run), now.getTime(), hour12) : '';
                        const ink = line.tone === 'danger'
                          ? Palette.statusDisconnected
                          : line.tone === 'amber'
                            ? Palette.statusConnecting
                            : tokens.textSecondary;
                        return (
                          <PressableScale
                            key={run.id}
                            accessibilityRole="button"
                            accessibilityLabel={when ? `${line.text}. ${when}` : line.text}
                            onPress={() => openRun(run.id)}
                            style={[styles.result, index === 0 ? styles.resultFirst : { borderTopColor: tokens.border }]}>
                            <View style={styles.resultCopy}>
                              <Text numberOfLines={2} style={[styles.resultTitle, { color: tokens.textPrimary }]}>{line.text}</Text>
                              {tookLine(run) ? <Text style={[styles.resultSub, { color: ink }]}>{tookLine(run)}</Text> : null}
                            </View>
                            <Text color="secondary" style={styles.resultWhen}>{when}</Text>
                          </PressableScale>
                        );
                      })}
                    </View>
                  ) : null}
                  {own.runs.length > 0 ? (
                    <View>
                      <Text style={styles.section}>Results</Text>
                      {own.runs.slice(0, OWN_SHOWN).map((run, index) => {
                        const line = ownRunLine(run, now.getTime());
                        const at = run.startedAt ?? 0;
                        const yesterday = new Date(now);
                        yesterday.setDate(yesterday.getDate() - 1);
                        const when = at ? alerts && new Date(at).toDateString() === yesterday.toDateString() ? 'Yesterday' : resultWhen(at, now.getTime(), hour12) : '';
                        return (
                          <PressableScale
                            key={run.id}
                            accessibilityRole="button"
                            accessibilityLabel={[line.text, line.took, when].filter(Boolean).join('. ')}
                            onPress={() => router.push({ pathname: '/routines/own/[runId]', params: { runId: run.id, id } })}
                            style={[styles.result, index === 0 ? styles.resultFirst : { borderTopColor: tokens.border }]}>
                            <View style={styles.resultCopy}>
                              <Text
                                numberOfLines={2}
                                style={[styles.resultTitle, { color: line.failed ? alerts ? '#ECD08F' : Palette.statusDisconnected : tokens.textPrimary }]}>
                                {alerts && line.failed ? 'Failed' : line.text}
                              </Text>
                              {line.took && !alerts ? <Text color="secondary" style={styles.resultSub}>{line.took}</Text> : null}
                            </View>
                            <Text color="secondary" style={styles.resultWhen}>{when}</Text>
                          </PressableScale>
                        );
                      })}
                    </View>
                  ) : null}
                </>
              )}
              {alerts ? details : null}
              {showEnd ? (
                <View style={styles.end}>
                  {item.source === 'gate' && item.steps?.length ? (
                    <PressableScale
                      accessibilityRole="button"
                      accessibilityLabel={`Duplicate ${item.name}`}
                      accessibilityState={{ disabled: locked || busy !== null }}
                      disabled={locked || busy !== null}
                      onPress={onDuplicate}
                      style={styles.endHit}>
                      <Icon name={COPY} size={18} color={locked ? 'textTertiary' : 'textSecondary'} />
                      <Text color={locked ? 'tertiary' : 'secondary'} style={styles.endText}>Duplicate</Text>
                    </PressableScale>
                  ) : <View />}
                  {item.can.remove ? (
                    <PressableScale
                      accessibilityRole="button"
                      accessibilityLabel={`Delete ${item.name}`}
                      accessibilityState={{ disabled: locked || busy !== null }}
                      disabled={locked || busy !== null}
                      onPress={() => setAskDelete(true)}
                      style={styles.endHit}>
                      <Icon name={BIN} size={18} color={locked ? 'textTertiary' : 'statusDisconnected'} />
                      <Text color={locked ? 'tertiary' : 'statusDisconnected'} style={styles.endText}>Delete</Text>
                    </PressableScale>
                  ) : null}
                </View>
              ) : null}
            </ScrollView>
          </View>
        )}
        <ConfirmSheet
          visible={askDelete}
          title="Delete this routine?"
          message={item?.source === 'backend' ? 'The Bot stops running it.' : 'Its results go with it.'}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          danger
          busy={deleting}
          onCancel={() => {
            if (!deleting) setAskDelete(false);
          }}
          onConfirm={onDelete}
        />
        <InputSheet
          name={asking && item ? item.name : null}
          onClose={() => setAsking(false)}
          onRun={(input) => {
            setAsking(false);
            start(input);
          }}
        />
      </BotFigureAnimationProvider>
    </Screen>
  );
}

/** A one-step routine's words, folded when they are long. */
function WhatItDoes({ text: raw, color }: { text: string; color: string }) {
  const text = plainWords(raw);
  const [open, setOpen] = useState(false);
  const long = text.length > 220 || text.split('\n').length > FOLDED_LINES;
  return (
    <View>
      <Text style={styles.section}>What it does</Text>
      <Text numberOfLines={long && !open ? FOLDED_LINES : undefined} style={styles.does}>{text}</Text>
      {long ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((was) => !was)}
          style={styles.more}>
          <Text style={[styles.moreText, { color }]}>{open ? 'Show less' : 'Read all of it'}</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
  },
  missing: {
    flex: 1,
    paddingHorizontal: INSET,
    paddingTop: 24,
  },
  content: {
    paddingHorizontal: INSET,
    paddingBottom: 40,
  },
  gem: {
    alignItems: 'center',
    paddingTop: 6,
    marginBottom: 44,
  },
  status: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
  },
  name: {
    fontFamily: FontFamily.serif,
    fontSize: 36,
    lineHeight: 38,
    letterSpacing: -0.4,
    textAlign: 'center',
    alignSelf: 'stretch',
  },
  when: {
    fontSize: 16,
    lineHeight: 22,
    textAlign: 'center',
    alignSelf: 'stretch',
    marginTop: 8,
  },
  keys: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 12,
    marginTop: 24,
  },
  headline: {
    marginTop: 20,
    borderTopWidth: 1,
  },
  dayTitle: {
    fontSize: 15,
    lineHeight: 20,
    marginLeft: 4,
    marginBottom: 2,
  },
  run: {
    flexGrow: 1,
    flexShrink: 1,
  },
  does: {
    fontSize: 16.5,
    lineHeight: 25,
  },
  more: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    paddingRight: 16,
  },
  moreText: {
    fontFamily: FontFamily.sans,
    fontSize: 15.5,
    lineHeight: 20,
  },
  note: {
    flexGrow: 1,
    fontSize: 14.5,
    lineHeight: 20,
    marginTop: 8,
  },
  section: {
    fontFamily: FontFamily.serif,
    fontSize: 27,
    lineHeight: 32,
    marginTop: 30,
    marginBottom: 10,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  sectionInRow: {
    flexGrow: 1,
  },
  seeAll: {
    minHeight: 44,
    justifyContent: 'center',
    paddingLeft: 12,
  },
  seeAllText: {
    fontSize: 14,
    lineHeight: 18,
  },
  result: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderTopWidth: 1,
  },
  resultFirst: {
    borderTopWidth: 0,
  },
  resultCopy: {
    flexGrow: 1,
    flexShrink: 1,
  },
  resultTitle: {
    alignSelf: 'stretch',
    fontFamily: FontFamily.sans,
    fontSize: 16.5,
    lineHeight: 22,
  },
  resultSub: {
    alignSelf: 'stretch',
    fontSize: 14,
    lineHeight: 18,
    marginTop: 2,
  },
  resultWhen: {
    fontSize: 14,
    lineHeight: 18,
  },
  end: {
    marginTop: 34,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  endHit: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  endText: {
    fontFamily: FontFamily.sans,
    fontSize: 15,
    lineHeight: 20,
  },
});
