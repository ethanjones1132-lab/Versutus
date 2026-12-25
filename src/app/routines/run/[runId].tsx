import * as Clipboard from 'expo-clipboard';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { InputSheet } from '@/components/routines/input-sheet';
import { ResultBody, type EarlierResult } from '@/components/routines/result-body';
import { DOCK_GROUND } from '@/components/routines/dock';
import { StepChain, type ChainStep } from '@/components/routines/step-chain';
import { AppHeader, Icon, PressableScale, Screen, Text, type IconName } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useBotRosterIfAny } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useTokens } from '@/hooks/use-tokens';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { useAmbientParallaxScroll } from '@/lib/motion/ambient-parallax';
import { AutomationRequestError } from '@/lib/routines/automation-client';
import { isOpenRun, type AutomationRun, type RunStep } from '@/lib/routines/automation-types';
import { deviceHour12, resultWhen } from '@/lib/routines/day-arc';
import {
  finalAnswer,
  goOnStep,
  resultListTitle,
  resultOccasion,
  resultTitle,
  runningPace,
  startedMs,
  stepMark,
} from '@/lib/routines/result-copy';
import { itemAsks } from '@/lib/routines/save-plan';
import type { StageRoom } from '@/lib/stage/lamp';

const BACK = { ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' } as const;
const PLAY = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
const PAUSE = { ios: 'pause.fill', android: 'pause', web: 'pause' } as const;
const STOP = { ios: 'stop.fill', android: 'stop', web: 'stop' } as const;
const COPY = { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' } as const;
const COPIED = { ios: 'checkmark', android: 'check', web: 'check' } as const;
const AGAIN = { ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' } as const;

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

function sameRun(left: AutomationRun, right: AutomationRun): boolean {
  if (left.id !== right.id || left.status !== right.status || left.name !== right.name) return false;
  if (left.error !== right.error || left.startedAt !== right.startedAt || left.endedAt !== right.endedAt) return false;
  if (left.answer !== right.answer || left.routineId !== right.routineId || left.steps.length !== right.steps.length) return false;
  return left.steps.every((step, index) => {
    const other = right.steps[index];
    return step.id === other.id
      && step.status === other.status
      && step.text === other.text
      && step.error === other.error
      && step.botId === other.botId
      && step.backendId === other.backendId
      && step.sessionId === other.sessionId
      && step.prompt === other.prompt
      && step.startedAt === other.startedAt
      && step.endedAt === other.endedAt;
  });
}

function pace(run: AutomationRun, now: number): string {
  if (run.status === 'pausing') return 'Pausing after this step';
  if (run.status === 'stopping') return 'Stopping';
  if (run.status === 'paused') return 'Paused';
  const total = Math.max(run.steps.length, 1);
  const current = run.steps.findIndex((step) => step.status === 'running');
  const done = run.steps.filter((step) => step.status === 'done').length;
  const step = current >= 0 ? current + 1 : Math.min(total, done + 1);
  const elapsed = run.startedAt ? Math.max(0, now - Date.parse(run.startedAt)) : Number.NaN;
  return runningPace({ step, total, elapsedMs: elapsed });
}

function replyTarget(run: AutomationRun): RunStep | undefined {
  return [...run.steps].reverse().find((step) => step.sessionId && step.botId)
    ?? [...run.steps].reverse().find((step) => step.botId);
}

function reasonFor(run: AutomationRun): string | undefined {
  if (run.status !== 'failed' && run.status !== 'stopped' && run.status !== 'interrupted') return undefined;
  return run.error?.trim() || (run.status === 'interrupted' ? 'Interrupted' : run.status === 'failed' ? 'Failed' : 'Stopped');
}

/**
 * A routine while it is going, and the result once it has finished.
 * A read replaces the text in place. Nothing here scrolls the page back down.
 */
export default function RoutineRunPage() {
  const router = useRouter();
  const tokens = useTokens();
  const focused = useIsFocused();
  const ambient = useAmbientParallaxScroll();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ runId?: string | string[] }>();
  const runId = oneParam(params.runId);
  const roster = useBotRosterIfAny();
  const gateway = useGateway();
  const {
    routines,
    results,
    running,
    readRun,
    pauseRun,
    resumeRun,
    stopRun,
    retryRun,
    runRoutine,
    setRunningPage,
  } = useRoutines();
  const [run, setRun] = useState<AutomationRun | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [pending, setPending] = useState<'pause' | 'stop' | 'again' | 'go' | null>(null);
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState(false);
  // Reading stops when it finishes. Going on starts it again.
  const [watch, setWatch] = useState(0);
  const listedRef = useRef(running);
  const hour12 = deviceHour12();
  const open = run ? isOpenRun(run.status) : false;

  useEffect(() => {
    listedRef.current = running;
  }, [running]);

  const gateId = gateway.activeGateway?.id ?? null;
  const [seenGate, setSeenGate] = useState(gateId);
  const [seenId, setSeenId] = useState(runId);
  if (seenGate !== gateId || seenId !== runId) {
    setSeenGate(gateId);
    setSeenId(runId);
    setRun(null);
    setNotice(null);
    setPending(null);
    setAsking(false);
  }

  useEffect(() => {
    if (!focused || !runId) return undefined;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (ms: number) => {
      timer = setTimeout(() => {
        void tick();
      }, ms);
    };
    const tick = async () => {
      const known = listedRef.current.find((row) => row.id === runId);
      if (known && isOpenRun(known.status)) setRunningPage(true);
      try {
        const next = await readRun(runId);
        if (!alive) return;
        setNotice(null);
        setRun((prev) => (prev && sameRun(prev, next) ? prev : next));
        const still = isOpenRun(next.status);
        setRunningPage(still);
        if (still) schedule(2000);
      } catch (caught) {
        if (!alive) return;
        const message = said(caught, 'Can’t read this result.');
        setNotice(message);
        if (/not on this PC/i.test(message)) setRunningPage(false);
        else schedule(2000);
      }
    };
    schedule(0);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      setRunningPage(false);
    };
  }, [focused, readRun, runId, setRunningPage, watch]);

  useEffect(() => {
    if (!focused || !open) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      setNow(Date.now());
      const wait = 60_000 - (Date.now() % 60_000) || 60_000;
      timer = setTimeout(tick, wait);
    };
    timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [focused, open]);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const bot of roster?.bots ?? []) map.set(bot.id, bot.displayName);
    return map;
  }, [roster?.bots]);

  const chain = useMemo<ChainStep[]>(() => {
    if (!run) return [];
    return run.steps.map((step, index) => {
      const botId = step.botId || run.id;
      return {
        id: step.id || `${run.id}-${index}`,
        botId,
        botName: names.get(botId) ?? 'Bot',
        prompt: step.prompt ?? '',
        status: step.status,
        ...(step.text ? { text: step.text } : {}),
        // Its own row already says which step it is.
        ...(step.error ? { error: step.error.replace(/^Step \d+:\s*/, '') } : {}),
        mark: step.status === 'waiting' && !isOpenRun(run.status)
          ? 'Didn’t run'
          : stepMark({ status: step.status, startedAt: step.startedAt, endedAt: step.endedAt }),
      };
    });
  }, [names, run]);

  const parent = useMemo(
    () => routines.find((row) => Boolean(run?.routineId) && row.source === 'gate' && row.id === run?.routineId),
    [routines, run],
  );
  const answer = run ? finalAnswer(run) : '';
  const heading = run ? resultTitle({ name: run.name, answer }) : { title: '', body: '' };
  const articleStepId = run && run.steps.length > 1
    ? [...run.steps].reverse().find((step) => step.text?.trim() === answer)?.id
    : undefined;
  const resultChain = useMemo(
    () => chain.map((step) => (step.id === articleStepId ? { ...step, text: undefined } : step)),
    [articleStepId, chain],
  );
  const earlier = useMemo<EarlierResult[]>(() => {
    if (!run?.routineId) return [];
    // Opened from an old one, the newer results are not earlier.
    const at = startedMs(run);
    return results
      .filter((row) => row.routineId === run.routineId && row.id !== run.id && startedMs(row) <= at)
      .slice()
      .sort((a, b) => startedMs(b) - startedMs(a))
      .slice(0, 12)
      .map((row) => ({
        id: row.id,
        title: resultListTitle(row).text,
        when: startedMs(row) ? resultWhen(startedMs(row), now, hour12) : '',
      }));
  }, [hour12, now, results, run]);

  const workingId = run?.steps.find((step) => step.status === 'running')?.botId
    ?? run?.steps.find((step) => step.botId)?.botId;
  const room: StageRoom = workingId ? { kind: 'bot', botId: workingId } : { kind: 'lobby' };
  const pc = gatewayName(gateway.activeGateway);
  const target = run ? replyTarget(run) : undefined;
  const replyName = target?.botId ? (names.get(target.botId) ?? 'Bot') : '';
  const failed = run ? run.status === 'failed' || run.status === 'stopped' || run.status === 'interrupted' : false;
  const canAgain = Boolean(parent?.can.run);
  const narrow = width < 360;

  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/routines');
  }, [router]);

  const openOther = useCallback((id: string) => {
    router.replace({ pathname: '/routines/run/[runId]', params: { runId: id } });
  }, [router]);

  const onPause = useCallback(() => {
    if (!run || pending || run.status === 'stopping' || run.status === 'pausing') return;
    setPending('pause');
    setNotice(null);
    const act = run.status === 'paused' ? resumeRun(run.id) : pauseRun(run.id);
    void act
      .then((next) => setRun((prev) => (prev && sameRun(prev, next) ? prev : next)))
      .catch((caught: unknown) => setNotice(said(caught, run.status === 'paused' ? 'Couldn’t resume it.' : 'Couldn’t pause it.')))
      .finally(() => setPending(null));
  }, [pauseRun, pending, resumeRun, run]);

  const onStop = useCallback(() => {
    if (!run || pending || run.status === 'stopping') return;
    setPending('stop');
    setNotice(null);
    void stopRun(run.id)
      .then((next) => setRun((prev) => (prev && sameRun(prev, next) ? prev : next)))
      .catch((caught: unknown) => setNotice(said(caught, 'Couldn’t stop it.')))
      .finally(() => setPending(null));
  }, [pending, run, stopRun]);

  const again = useCallback((input?: string) => {
    if (!parent || pending || !parent.can.run) return;
    setPending('again');
    setNotice(null);
    void runRoutine(parent, input)
      .then((next) => {
        if (next) openOther(next.id);
      })
      .catch((caught: unknown) => {
        if (caught instanceof AutomationRequestError && caught.runId) {
          openOther(caught.runId);
          return;
        }
        setNotice(said(caught, 'Couldn’t run it.'));
      })
      .finally(() => setPending(null));
  }, [openOther, parent, pending, runRoutine]);

  const onAgain = useCallback(() => {
    if (parent && itemAsks(parent)) setAsking(true);
    else again();
  }, [again, parent]);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const onCopy = useCallback(() => {
    void Clipboard.setStringAsync(answer)
      .then(() => setCopied(true))
      .catch(() => setNotice('Couldn’t copy it.'));
  }, [answer]);

  const onGo = useCallback(() => {
    if (!run || pending) return;
    setPending('go');
    setNotice(null);
    void retryRun(run.id)
      .then((next) => {
        setRun(next);
        setWatch((count) => count + 1);
      })
      .catch((caught: unknown) => {
        if (caught instanceof AutomationRequestError && caught.runId) {
          openOther(caught.runId);
          return;
        }
        setNotice(said(caught, 'Couldn’t go on.'));
      })
      .finally(() => setPending(null));
  }, [openOther, pending, retryRun, run]);

  const onReply = useCallback(() => {
    if (!target?.botId) return;
    const botId = target.botId;
    const backendId = target.backendId ?? gateway.selectedBackendId ?? gateway.backends[0]?.id;
    void (async () => {
      try {
        if (target.sessionId) {
          if (!backendId) throw new Error('missing');
          const opened = await gateway.selectSession(target.sessionId, { backendId, botId });
          if (!opened) throw new Error('missing');
        }
        gateway.requestSurface({ kind: 'bot', botId });
        router.navigate('/chat');
      } catch {
        setNotice('Couldn’t open this conversation.');
      }
    })();
  }, [gateway, router, target]);

  const startedAt = run ? startedMs(run) : 0;
  const tookMs = run?.startedAt && run.endedAt ? Date.parse(run.endedAt) - Date.parse(run.startedAt) : undefined;
  const metaLine = startedAt > 0
    ? resultOccasion({
      at: startedAt,
      now,
      hour12,
      ...(tookMs !== undefined && tookMs >= 0 ? { tookMs } : {}),
    })
    : '';
  const metaBot = target?.botId || workingId || run?.id || 'result';
  const pauseLabel = run?.status === 'paused' ? 'Resume' : run?.status === 'pausing' ? 'Pausing' : 'Pause after this step';
  const stopLabel = run?.status === 'stopping' || pending === 'stop' ? 'Stopping' : 'Stop';
  const stopDisabled = !run || pending !== null || run.status === 'stopping';
  const pauseDisabled = !run || pending !== null || run.status === 'pausing' || run.status === 'stopping';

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
          trailing={run && !open && answer ? (
            <PressableScale
              onPress={onCopy}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={copied ? 'Copied' : 'Copy this result'}
              style={styles.back}>
              <Icon name={copied ? COPIED : COPY} size={20} color="textPrimary" />
            </PressableScale>
          ) : undefined}
          status={notice ? <Text color="secondary" style={styles.status}>{notice}</Text> : undefined}
        />
        {!run ? (
          <View style={styles.missing}>
            <Text color="secondary" style={styles.status}>
              {notice ?? 'Loading this result'}
            </Text>
          </View>
        ) : (
          <View style={styles.body}>
            <ScrollView
              {...SCROLL_FADE}
              onScroll={ambient.onScroll}
              scrollEventThrottle={16}
              contentContainerStyle={styles.content}>
              {open ? (
                <View>
                  <View accessible accessibilityRole="header">
                    <Text style={[styles.name, { color: tokens.textPrimary }]}>{run.name}</Text>
                  </View>
                  <Text color="secondary" style={styles.pace}>{pace(run, now)}</Text>
                  <StepChain steps={chain} />
                  <Text color="secondary" style={styles.keep}>
                    {run.status === 'paused'
                      ? `Paused on ${pc}.`
                      : `You can close the app. It keeps going on ${pc}.`}
                  </Text>
                </View>
              ) : (
                <View>
                  <ResultBody
                    title={heading.title}
                    botId={metaBot}
                    botName={replyName || 'Bot'}
                    metaName={heading.title === run.name ? (replyName || 'Bot') : run.name}
                    metaLine={metaLine}
                    body={heading.body}
                    reason={reasonFor(run)}
                    earlier={earlier}
                    onEarlier={openOther}
                  />
                  {run.steps.length > 1 ? (
                    <View style={styles.steps}>
                      <Text style={[styles.section, { color: tokens.textPrimary }]}>Steps</Text>
                      <StepChain steps={resultChain} />
                    </View>
                  ) : null}
                </View>
              )}
            </ScrollView>
            {open || failed || canAgain || target?.botId ? (
              open ? (
              <View style={styles.dock}>
                <View style={styles.dockRow}>
                  <DockButton
                    label={pauseLabel}
                    icon={run.status === 'paused' ? PLAY : PAUSE}
                    disabled={pauseDisabled}
                    onPress={onPause}
                    grow
                  />
                  <DockButton
                    label={stopLabel}
                    icon={STOP}
                    disabled={stopDisabled}
                    danger
                    onPress={onStop}
                    basis={narrow ? 96 : 108}
                  />
                </View>
              </View>
            ) : (
              <View style={styles.dock}>
                {failed && target?.botId ? (
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel={`Reply to ${replyName}`}
                    onPress={onReply}
                    style={styles.replyWide}>
                    <Text style={styles.replyText}>{`Reply to ${replyName}`}</Text>
                  </PressableScale>
                ) : null}
                <View style={styles.dockRow}>
                  {failed ? (
                    <DockButton
                      label={`Go on from step ${goOnStep(run.steps)}`}
                      icon={PLAY}
                      disabled={pending !== null}
                      onPress={onGo}
                      grow
                    />
                  ) : null}
                  {canAgain ? (
                    <DockButton
                      label="Run again"
                      icon={AGAIN}
                      disabled={pending !== null}
                      onPress={onAgain}
                      grow={!failed && !target?.botId}
                      basis={failed || target?.botId ? 136 : undefined}
                    />
                  ) : null}
                  {!failed && target?.botId ? (
                    <DockButton
                      label={`Reply to ${replyName}`}
                      disabled={pending !== null}
                      onPress={onReply}
                      grow
                      lit
                    />
                  ) : null}
                </View>
              </View>
              )
            ) : null}
          </View>
        )}
        <InputSheet
          name={asking && parent ? parent.name : null}
          onClose={() => setAsking(false)}
          onRun={(input) => {
            setAsking(false);
            again(input);
          }}
        />
      </BotFigureAnimationProvider>
    </Screen>
  );
}

function DockButton({
  label,
  icon,
  disabled,
  onPress,
  grow,
  basis,
  lit,
  danger,
}: {
  label: string;
  icon?: IconName;
  disabled: boolean;
  onPress: () => void;
  grow?: boolean;
  basis?: number;
  lit?: boolean;
  danger?: boolean;
}) {
  const tokens = useTokens();
  // Solid: the answer scrolls under these.
  const fill = lit && !disabled ? tokens.textPrimary : DOCK_GROUND;
  const iconColor = disabled ? 'textTertiary' : danger ? 'statusDisconnected' : lit ? 'textInverse' : 'textPrimary';
  const labelColor = disabled ? 'tertiary' : danger ? 'statusDisconnected' : lit ? 'inverse' : 'primary';
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.dockButton,
        { backgroundColor: fill },
        grow ? styles.dockGrow : null,
        basis !== undefined ? { flexBasis: basis, flexGrow: 0 } : null,
      ]}>
      {icon ? <Icon name={icon} size={16} color={iconColor} /> : null}
      <Text numberOfLines={2} color={labelColor} style={styles.dockLabel}>{label}</Text>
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
    paddingBottom: 140,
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
    marginTop: 14,
  },
  pace: {
    flexGrow: 1,
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 26,
  },
  keep: {
    flexGrow: 1,
    fontSize: 14.5,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
  },
  steps: {
    marginTop: 8,
  },
  section: {
    fontFamily: FontFamily.serif,
    fontSize: 25,
    lineHeight: 30,
    marginBottom: 14,
  },
  dock: {
    position: 'absolute',
    left: 22,
    right: 22,
    bottom: 26,
    gap: 10,
  },
  dockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  replyWide: {
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: DOCK_GROUND,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyText: {
    alignSelf: 'stretch',
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 16,
    lineHeight: 22,
    textAlign: 'center',
  },
  dockButton: {
    minHeight: 54,
    borderRadius: 27,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  dockGrow: {
    flexGrow: 1,
    flexShrink: 1,
  },
  dockLabel: {
    flexGrow: 1,
    flexShrink: 1,
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 16,
    lineHeight: 20,
    textAlign: 'center',
  },
});
