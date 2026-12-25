import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { BotStrand } from '@/components/routines/bot-strand';
import { StepChain, type ChainStep } from '@/components/routines/step-chain';
import { AppHeader, ConfirmSheet, Icon, PressableScale, Screen, Text, type IconName } from '@/components/ui';
import { FontFamily, Palette, Spacing } from '@/constants/tokens';
import { useBotRosterIfAny } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useTokens } from '@/hooks/use-tokens';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { useAmbientParallaxScroll } from '@/lib/motion/ambient-parallax';
import { AutomationRequestError } from '@/lib/routines/automation-client';
import { isOpenRun, type AutomationRun } from '@/lib/routines/automation-types';
import { deviceHour12, relativeUntil, resultWhen, scheduleLine } from '@/lib/routines/day-arc';
import { resultListTitle, spanWords, startedMs } from '@/lib/routines/result-copy';
import type { RoutineItem } from '@/lib/routines/routine-list';
import { nextCronRun } from '@/lib/routines/schedule';
import type { StageRoom } from '@/lib/stage/lamp';

const BACK = { ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' } as const;
const PLAY = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
const PAUSE = { ios: 'pause.fill', android: 'pause', web: 'pause' } as const;
const EDIT = { ios: 'pencil', android: 'edit', web: 'edit' } as const;
const COPY = { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' } as const;
const BIN = { ios: 'trash', android: 'delete', web: 'delete' } as const;
const SHOWN = 6;
const OLD_GATE = 'Update the Gate to build routines with steps.';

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

function detailLine(item: RoutineItem, hour12: boolean, now: Date): string {
  const steps = item.steps?.length ?? (item.prompt ? 1 : 1);
  const words = scheduleLine({
    cron: item.when.kind === 'cron' ? item.when.cron : null,
    paused: item.paused,
    steps,
    hour12,
  });
  if (item.paused || item.when.kind !== 'cron') return words;
  const next = nextCronRun(item.when.cron, new Date(now.getTime() - 60_000));
  if (!next || next.getTime() <= now.getTime()) return words;
  return `${words}, next ${relativeUntil(next.getTime(), now.getTime())}`;
}

function chainOf(item: RoutineItem, names: ReadonlyMap<string, string>): ChainStep[] {
  const source = item.steps?.length
    ? item.steps
    : [{ id: item.id, prompt: item.prompt ?? '', botId: item.botId }];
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
  const ambient = useAmbientParallaxScroll();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ id?: string | string[]; warning?: string | string[] }>();
  const id = oneParam(params.id);
  const warning = oneParam(params.warning);
  const roster = useBotRosterIfAny();
  const { activeGateway } = useGateway();
  const {
    state,
    error,
    routines,
    results,
    refresh,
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
  const item = routines.find((row) => row.key === id);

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

  const gateId = activeGateway?.id;
  const [seenGate, setSeenGate] = useState(gateId);
  if (seenGate !== gateId) {
    setSeenGate(gateId);
    setNotice(null);
    setAskDelete(false);
    setAllResults(false);
  }

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const bot of roster?.bots ?? []) map.set(bot.id, bot.displayName);
    return map;
  }, [roster?.bots]);

  const steps = useMemo(() => (item ? chainOf(item, names) : []), [item, names]);
  const bots = useMemo(() => steps.map((step) => step.botId), [steps]);
  const room: StageRoom = bots.length === 1
    ? { kind: 'bot', botId: bots[0] }
    : bots.length > 1
      ? { kind: 'room', memberIds: bots.slice(0, 3) }
      : { kind: 'lobby' };
  const mine = useMemo(() => {
    if (!item || item.source !== 'gate') return [];
    return results.filter((run) => run.routineId === item.id).slice().sort((a, b) => startedMs(b) - startedMs(a));
  }, [item, results]);
  const shown = allResults ? mine : mine.slice(0, SHOWN);
  const contentWidth = Math.max(1, width - 44);

  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/routines');
  }, [router]);

  const openRun = useCallback((runId: string) => {
    router.push({ pathname: '/routines/run/[runId]', params: { runId } });
  }, [router]);

  const onRun = useCallback(() => {
    if (!item || locked || busy) return;
    setBusy('run');
    setNotice(null);
    void runRoutine(item)
      .then((run) => {
        if (run && isOpenRun(run.status)) openRun(run.id);
      })
      .catch((caught: unknown) => {
        if (caught instanceof AutomationRequestError && caught.runId) {
          openRun(caught.runId);
          return;
        }
        setNotice(said(caught, 'Couldn’t run it.'));
      })
      .finally(() => setBusy(null));
  }, [busy, item, locked, openRun, runRoutine]);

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

  const onDelete = useCallback(() => {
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
  }, [back, deleting, item, locked, remove]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void refresh().finally(() => setRefreshing(false));
  }, [refresh]);

  const status = notice ?? error;
  const canCopy = Boolean(item && item.source === 'gate' && item.steps?.length);
  const showEnd = canCopy || Boolean(item?.can.remove);

  return (
    <Screen
      edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })}
      parallaxY={ambient.parallaxY}
      room={room}>
      <BotFigureAnimationProvider active={focused}>
        <AppHeader
          variant="page"
          titleHidden
          inset={Spacing.four - 4}
          leading={(
            <PressableScale
              onPress={back}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Back"
              style={styles.back}>
              <Icon name={BACK} size={20} color="textPrimary" />
            </PressableScale>
          )}
          status={status ? <Text color="secondary" style={styles.status}>{status}</Text> : undefined}
        />
        {!item ? (
          <View style={styles.missing}>
            <Text color="secondary" style={styles.status}>
              {state === 'loading' ? 'Loading routines' : 'This routine is not on this PC.'}
            </Text>
          </View>
        ) : (
          <View style={styles.body}>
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
              contentContainerStyle={[styles.content, showEnd ? styles.contentEnd : null]}>
              <BotStrand bots={bots} width={contentWidth} />
              <View accessible accessibilityRole="header">
                <Text style={[styles.name, { color: tokens.textPrimary }]}>{item.name}</Text>
              </View>
              <Text color="secondary" style={styles.when}>{detailLine(item, hour12, now)}</Text>
              <View style={styles.keys}>
                {item.can.run ? (
                  <Key
                    label="Run now"
                    icon={PLAY}
                    lit
                    disabled={locked || busy !== null}
                    onPress={onRun}
                  />
                ) : null}
                {item.can.pause ? (
                  <Key
                    label={item.paused ? 'Resume' : 'Pause'}
                    icon={item.paused ? PLAY : PAUSE}
                    disabled={locked || busy !== null}
                    onPress={onPause}
                  />
                ) : null}
                {item.can.edit ? (
                  <Key label="Edit" icon={EDIT} disabled={locked || busy !== null} onPress={onEdit} />
                ) : null}
              </View>
              {state === 'old-gate' ? <Text color="secondary" style={styles.note}>{OLD_GATE}</Text> : null}
              {steps.length > 0 ? (
                <View>
                  <Text style={[styles.section, { color: tokens.textPrimary }]}>Steps</Text>
                  <StepChain steps={steps} />
                </View>
              ) : null}
              {mine.length > 0 ? (
                <View>
                  <View style={styles.sectionRow}>
                    <Text style={[styles.section, styles.sectionInRow, { color: tokens.textPrimary }]}>Results</Text>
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
            </ScrollView>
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
          </View>
        )}
        <ConfirmSheet
          visible={askDelete}
          title="Delete this routine?"
          message="Its results go with it."
          confirmLabel="Delete"
          cancelLabel="Cancel"
          danger
          busy={deleting}
          onCancel={() => {
            if (!deleting) setAskDelete(false);
          }}
          onConfirm={onDelete}
        />
      </BotFigureAnimationProvider>
    </Screen>
  );
}

function Key({
  label,
  icon,
  lit,
  disabled,
  onPress,
}: {
  label: string;
  icon: IconName;
  lit?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const tokens = useTokens();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.key}>
      <View
        style={[
          styles.keyFace,
          lit && !disabled
            ? { backgroundColor: tokens.textPrimary }
            : { backgroundColor: 'rgba(255, 255, 255, 0.075)' },
        ]}>
        <Icon
          name={icon}
          size={18}
          color={disabled ? 'textTertiary' : lit ? 'textInverse' : 'textPrimary'}
        />
      </View>
      <Text color={disabled ? 'tertiary' : 'secondary'} style={styles.keyLabel}>{label}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
  },
  missing: {
    flex: 1,
    paddingHorizontal: 22,
    paddingTop: 24,
  },
  content: {
    paddingHorizontal: 22,
    paddingBottom: 40,
  },
  contentEnd: {
    paddingBottom: 88,
  },
  back: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  status: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
  },
  name: {
    flexGrow: 1,
    fontFamily: FontFamily.serif,
    fontSize: 40,
    lineHeight: 44,
    textAlign: 'center',
    marginTop: 8,
  },
  when: {
    flexGrow: 1,
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
  },
  keys: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    marginTop: 22,
    marginBottom: 8,
  },
  key: {
    width: 76,
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
  },
  keyFace: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyLabel: {
    flexGrow: 1,
    fontSize: 13.5,
    lineHeight: 18,
    textAlign: 'center',
  },
  note: {
    flexGrow: 1,
    fontSize: 14.5,
    lineHeight: 20,
    marginTop: 8,
  },
  section: {
    fontFamily: FontFamily.serif,
    fontSize: 25,
    lineHeight: 30,
    marginTop: 16,
    marginBottom: 14,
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
    flexGrow: 1,
    fontFamily: FontFamily.sans,
    fontSize: 16.5,
    lineHeight: 22,
  },
  resultSub: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
    marginTop: 2,
  },
  resultWhen: {
    fontSize: 14,
    lineHeight: 18,
  },
  end: {
    position: 'absolute',
    left: 22,
    right: 22,
    bottom: 14,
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
