import * as Clipboard from 'expo-clipboard';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';

import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { DockShade, RoundKey, WideKey } from '@/components/material/keys';
import { Wash } from '@/components/material/wash';
import { BACK, HeaderIcon } from '@/components/nav/header-icon';
import { InputSheet } from '@/components/routines/input-sheet';
import { Fold, ResultBody, ResultHead, saidLabel, type EarlierResult, type ResultFact } from '@/components/routines/result-body';
import { StepChain, type ChainStep } from '@/components/routines/step-chain';
import { AppHeader, Screen, Text } from '@/components/ui';
import { useBotRosterIfAny } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { AutomationRequestError } from '@/lib/routines/automation-client';
import { isOpenRun, type AutomationRun, type RunStep } from '@/lib/routines/automation-types';
import { deviceHour12, nextLook, resultWhen } from '@/lib/routines/day-words';
import {
  finalAnswer,
  goOnStep,
  resultListTitle,
  resultOccasion,
  resultTitle,
  runningPace,
  startedMs,
  stepMark,
  usualSpan,
} from '@/lib/routines/result-copy';
import { resultWords, splitHeadline, type ResultRow } from '@/lib/routines/results';
import { itemAsks } from '@/lib/routines/save-plan';
import { nextCronRun } from '@/lib/routines/schedule';

const PLAY = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
const PAUSE = { ios: 'pause.fill', android: 'pause', web: 'pause' } as const;
const STOP = { ios: 'stop.fill', android: 'stop', web: 'stop' } as const;
const COPY = { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' } as const;
const COPIED = { ios: 'checkmark', android: 'check', web: 'check' } as const;
const CHAT = { ios: 'bubble.left', android: 'chat_bubble', web: 'chat_bubble' } as const;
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
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ runId?: string | string[] }>();
  const runId = oneParam(params.runId);
  const roster = useBotRosterIfAny();
  const gateway = useGateway();
  const {
    routines,
    results,
    everyResult,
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
  const storedRow = useMemo<ResultRow | undefined>(() => {
    if (!Array.isArray(everyResult)) return undefined;
    const opened = everyResult.filter((row) => row.open?.page === 'run' && row.open.id === runId);
    const routine = run?.routineId ? `gate:${run.routineId}` : '';
    return opened.find((row) => !routine || row.routine === routine)
      ?? opened[0]
      ?? (routine ? everyResult.find((row) => row.routine === routine && row.id === runId) : undefined);
  }, [everyResult, run, runId]);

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
  }, [focused, gateId, readRun, runId, setRunningPage, watch]);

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
  const legacyHeading = run ? resultTitle({ name: run.name, answer }) : { title: '', body: '' };
  const split = answer.trim() ? splitHeadline(answer) : null;
  let heading = legacyHeading;
  if (storedRow) {
    if (storedRow.says === 'nothing') {
      heading = { title: storedRow.headline ?? 'Nothing to report', body: split?.body ?? '' };
    } else if (storedRow.headline) {
      heading = { title: storedRow.headline, body: split?.body ?? '' };
    } else if (split?.title) {
      heading = { title: split.title, body: split.body };
    }
  }
  const articleStepId = run && run.steps.length > 1
    ? [...run.steps].reverse().find((step) => step.text?.trim() === answer)?.id
    : undefined;
  const resultChain = useMemo(
    () => chain.map((step) => (step.id === articleStepId ? { ...step, text: undefined } : step)),
    [articleStepId, chain],
  );
  const earlier = useMemo<EarlierResult[]>(() => {
    if (Array.isArray(everyResult)) {
      const routine = storedRow?.routine ?? (run?.routineId ? `gate:${run.routineId}` : '');
      if (!routine) return [];
      const at = storedRow?.startedAt ?? (run ? startedMs(run) : 0);
      return everyResult
        .filter((row) => row.routine === routine
          && row.id !== storedRow?.id
          && !(row.open?.page === 'run' && row.open.id === runId)
          && row.startedAt <= at)
        .slice()
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, 12)
        .map((row) => ({
          id: row.open?.page === 'run' ? row.open.id : (row.open?.id ?? row.id),
          title: resultWords(row, now, hour12).title,
          when: row.startedAt ? resultWhen(row.startedAt, now, hour12) : '',
        }));
    }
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
  }, [everyResult, hour12, now, results, run, runId, storedRow]);

  const workingId = run?.steps.find((step) => step.status === 'running')?.botId
    ?? run?.steps.find((step) => step.botId)?.botId;
  const pc = gatewayName(gateway.activeGateway);
  const target = run ? replyTarget(run) : undefined;
  const replyName = target?.botId ? (names.get(target.botId) ?? 'Bot') : '';
  const storedFailed = Boolean(storedRow && (storedRow.end !== 'finished' || storedRow.why?.text));
  const failed = storedRow
    ? storedFailed
    : run ? run.status === 'failed' || run.status === 'stopped' || run.status === 'interrupted' : false;
  const note = storedRow?.says === 'could-not' ? 'It says it couldn’t do this.' : undefined;
  const quiet = storedRow?.says === 'nothing';
  const raw = storedRow?.why?.raw;
  const saidBackend = storedRow?.backendId && storedRow.backendId !== 'gate'
    ? storedRow.backendId
    : (target?.backendId
      ?? run?.steps.find((step) => step.backendId)?.backendId
      ?? parent?.steps?.find((step) => step.backendId)?.backendId
      ?? gateway.activeManifest?.backends?.find((backend) => backend.adapterId === 'hermes')?.id
      ?? 'hermes');
  const rawLabel = saidLabel(saidBackend, gateway.activeManifest?.backends);
  const reason = storedRow
    ? (failed
      ? (storedRow.why?.text
        ?? (storedRow.end === 'cut-off' ? 'Cut off before it finished'
          : storedRow.end === 'stopped' ? 'Stopped'
            : storedRow.end === 'failed' ? 'It failed.' : undefined))
      : undefined)
    : (run ? reasonFor(run) : undefined);
  // With no words of its own to lead with, a run that did not work leads with why.
  const why = storedRow && !storedRow.headline && !answer.trim() ? reason : undefined;
  if (why) heading = { title: why, body: '' };
  const canAgain = Boolean(parent?.can.run);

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

  const startedAt = storedRow?.startedAt ?? (run ? startedMs(run) : 0);
  const tookMs = storedRow?.endedAt !== undefined && storedRow.endedAt >= storedRow.startedAt
    ? storedRow.endedAt - storedRow.startedAt
    : run?.startedAt && run.endedAt ? Date.parse(run.endedAt) - Date.parse(run.startedAt) : undefined;
  const metaLine = startedAt > 0
    ? resultOccasion({
      at: startedAt,
      now,
      hour12,
      ...(tookMs !== undefined && tookMs >= 0 ? { tookMs } : {}),
    })
    : '';
  const metaBot = target?.botId || workingId || run?.id || 'result';
  const { tone } = useBotCrest((open ? workingId : metaBot) || metaBot, open ? names.get(workingId ?? '') : replyName);
  const routineKey = storedRow?.routine ?? (run?.routineId ? `gate:${run.routineId}` : '');
  const lastGood = useMemo(() => {
    if (!failed || !storedRow || !Array.isArray(everyResult) || !routineKey) return undefined;
    return everyResult
      .filter((row) => row.routine === routineKey
        && row.id !== storedRow.id
        && row.startedAt < storedRow.startedAt
        && row.end === 'finished'
        && row.says !== 'could-not'
        && !row.why?.text)
      .sort((a, b) => b.startedAt - a.startedAt)[0];
  }, [everyResult, failed, routineKey, storedRow]);
  const facts = useMemo<ResultFact[]>(() => {
    const next = parent && !parent.paused && parent.when.kind === 'cron'
      ? nextCronRun(parent.when.cron, new Date(now))
      : null;
    const usual = parent
      ? usualSpan(
        results
          .filter((row) => row.routineId === parent.id)
          .map((row) => ({ id: row.id, from: startedMs(row), to: row.endedAt ? Date.parse(row.endedAt) : 0, failed: false })),
      )
      : '';
    return [
      ...(failed && lastGood ? [{ label: 'Last worked', value: resultOccasion({ at: lastGood.startedAt, now, hour12 }) }] : []),
      ...(usual ? [{ label: 'Usually takes', value: usual }] : []),
      ...(next ? [{ label: storedRow && failed ? 'Next try' : 'Next look', value: nextLook(next.getTime(), now, hour12) }] : []),
    ];
  }, [failed, hour12, lastGood, now, parent, results, storedRow]);
  const asked = run?.steps.length === 1 ? run.steps[0].prompt?.trim() : '';
  const pauseLabel = run?.status === 'paused' ? 'Resume' : run?.status === 'pausing' ? 'Pausing' : 'Pause after this step';
  const stopLabel = run?.status === 'stopping' || pending === 'stop' ? 'Stopping' : 'Stop';
  const stopDisabled = !run || pending !== null || run.status === 'stopping';
  const pauseDisabled = !run || pending !== null || run.status === 'pausing' || run.status === 'stopping';

  return (
    <Screen
      edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })}
      ambient={false}>
      {run ? <Wash ink={tone} at="22% 18%" reach="120% 46%" strength={0.62} /> : null}
      <BotFigureAnimationProvider active={focused}>
        <AppHeader
          variant="page"
          titleHidden
          inset={24}
          leading={<HeaderIcon name={BACK} label="Back" onPress={back} />}
          trailing={run && !open && answer ? (
            <HeaderIcon name={copied ? COPIED : COPY} label={copied ? 'Copied' : 'Copy this result'} onPress={onCopy} />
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
              contentContainerStyle={styles.content}>
              {open ? (
                <View>
                  <ResultHead
                    botId={workingId || metaBot}
                    botName={names.get(workingId ?? '') ?? 'Bot'}
                    name={run.name}
                    line={pace(run, now)}
                    mood={run.status === 'paused' ? 'idle' : 'thinking'}
                    active={focused}
                  />
                  <StepChain steps={chain} />
                  <Text color="secondary" style={styles.keep}>
                    {run.status === 'paused'
                      ? `Paused on ${pc}.`
                      : `You can close the app. It keeps going on ${pc}.`}
                  </Text>
                </View>
              ) : (
                <ResultBody
                  title={heading.title}
                  named={heading.title === run.name}
                  botId={metaBot}
                  botName={replyName || 'Bot'}
                  metaName={heading.title === run.name ? (replyName || 'Bot') : run.name}
                  metaLine={metaLine}
                  body={heading.body}
                  reason={why ? undefined : reason}
                  amber={Boolean(why)}
                  note={note}
                  quiet={quiet}
                  raw={raw}
                  rawLabel={rawLabel}
                  facts={facts}
                  earlier={earlier}
                  onEarlier={openOther}
                  active={focused}>
                  {run.steps.length > 1 ? (
                    <Fold label="How it got there" note={`${run.steps.length} steps`}>
                      <StepChain steps={resultChain} />
                    </Fold>
                  ) : null}
                  {asked ? (
                    <Fold label="What it was asked">
                      <MarkdownText text={asked} />
                    </Fold>
                  ) : null}
                </ResultBody>
              )}
            </ScrollView>
            {open || failed || canAgain || target?.botId ? <DockShade /> : null}
            {open ? (
              <View style={styles.dock}>
                <WideKey
                  label={pauseLabel}
                  icon={run.status === 'paused' ? PLAY : PAUSE}
                  disabled={pauseDisabled}
                  onPress={onPause}
                  style={styles.grow}
                />
                <WideKey label={stopLabel} icon={STOP} danger disabled={stopDisabled} onPress={onStop} />
              </View>
            ) : failed || canAgain || target?.botId ? (
              <View style={styles.dock}>
                {failed ? (
                  <WideKey
                    label={`Go on from step ${goOnStep(run.steps)}`}
                    icon={PLAY}
                    ink={tone}
                    disabled={pending !== null}
                    onPress={onGo}
                    style={styles.grow}
                  />
                ) : target?.botId ? (
                  <WideKey
                    label={`Reply to ${replyName}`}
                    icon={CHAT}
                    ink={tone}
                    disabled={pending !== null}
                    onPress={onReply}
                    style={styles.grow}
                  />
                ) : (
                  <WideKey label="Run again" icon={AGAIN} ink={tone} disabled={pending !== null} onPress={onAgain} style={styles.grow} />
                )}
                {failed && target?.botId ? (
                  <RoundKey label={`Reply to ${replyName}`} icon={CHAT} disabled={pending !== null} onPress={onReply} />
                ) : null}
                {canAgain && (failed || target?.botId) ? (
                  <RoundKey label="Run again" icon={failed ? AGAIN : PLAY} disabled={pending !== null} onPress={onAgain} />
                ) : null}
              </View>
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

const styles = StyleSheet.create({
  body: { flex: 1 },
  missing: { flex: 1, paddingHorizontal: 24, paddingTop: 24 },
  content: { paddingHorizontal: 24, paddingBottom: 130 },
  status: { fontSize: 14.5, lineHeight: 20 },
  keep: { fontSize: 14.5, lineHeight: 20, marginTop: 8 },
  dock: { position: 'absolute', left: 24, right: 24, bottom: 26, flexDirection: 'row', gap: 12 },
  grow: { flex: 1 },
});
