import * as Clipboard from 'expo-clipboard';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';

import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { DockShade, RoundKey, WideKey } from '@/components/material/keys';
import { Wash } from '@/components/material/wash';
import { BACK, HeaderIcon } from '@/components/nav/header-icon';
import { InputSheet } from '@/components/routines/input-sheet';
import { Fold, OwnSteps, ResultBody, ResultHead, saidLabel, type EarlierResult, type ResultFact } from '@/components/routines/result-body';
import { AppHeader, Screen, Skeleton, Text } from '@/components/ui';
import { useBotRosterIfAny } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useBackendRoutine } from '@/hooks/use-backend-routine';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useRunTranscript } from '@/hooks/use-run-transcript';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { cronRunVerdict } from '@/lib/gateway/cron';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { deviceHour12, nextLook, resultWhen } from '@/lib/routines/day-words';
import { ownResult } from '@/lib/routines/own-run';
import { resultOccasion, resultTitle, spanWords, usualSpan } from '@/lib/routines/result-copy';
import { resultWords, splitHeadline, type ResultRow } from '@/lib/routines/results';
import { backendScope, homeBotId } from '@/lib/routines/routine-list';
import { itemAsks } from '@/lib/routines/save-plan';
import { nextCronRun } from '@/lib/routines/schedule';

const COPY = { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' } as const;
const COPIED = { ios: 'checkmark', android: 'check', web: 'check' } as const;
const PLAY = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
const EDIT = { ios: 'pencil', android: 'edit', web: 'edit' } as const;
const CHAT = { ios: 'bubble.left', android: 'chat_bubble', web: 'chat_bubble' } as const;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? '';

/** What a Bot's own routine came to, from the turns the Bot keeps. */
export default function OwnRunPage() {
  const router = useRouter();
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ runId?: string | string[]; id?: string | string[] }>();
  const runId = one(params.runId);
  const id = one(params.id);
  const roster = useBotRosterIfAny();
  const gateway = useGateway();
  const { state, routines, runRoutine, everyResult, resultsRead } = useRoutines();
  const item = routines.find((row) => row.key === id);
  const { detail } = useBackendRoutine(item, focused);
  const storedRow = useMemo<ResultRow | undefined>(() => {
    if (!Array.isArray(everyResult)) return undefined;
    const matches = everyResult.filter((row) => !id || row.routine === id);
    return matches.find((row) => row.open?.page === 'own' && row.open.id === runId)
      ?? matches.find((row) => row.id === runId);
  }, [everyResult, id, runId]);
  const recordOnly = storedRow
    ? !storedRow.open || storedRow.open.id === storedRow.id
    : runId.startsWith(`${id}:record:`);
  const name = storedRow?.name ?? item?.name;
  const scope = storedRow?.backendId
    ? { backendId: storedRow.backendId, botId: storedRow.scopeBotId ?? null }
    : item ? backendScope(item) : undefined;
  const hasChat = !recordOnly && Boolean(runId && scope);
  const run = detail.runs.find((row) => row.id === runId);
  const verdict = run ? cronRunVerdict(run) : undefined;
  const going = hasChat && verdict?.tone === 'running';
  const { turns, error } = useRunTranscript(hasChat ? runId : '', scope, focused && hasChat, going);
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState(false);
  const hour12 = deviceHour12();

  useEffect(() => {
    if (!focused) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [focused]);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const botId = storedRow?.botId ?? (item ? homeBotId(item) : '');
  const botName = roster?.bots.find((bot) => bot.id === botId)?.displayName ?? 'Bot';
  const { tone } = useBotCrest(botId, botName);
  const result = useMemo(() => ownResult(hasChat ? turns ?? [] : [], going), [going, hasChat, turns]);
  const startedAt = storedRow?.startedAt ?? run?.startedAt ?? 0;
  const tookMs = storedRow?.endedAt !== undefined && storedRow.endedAt >= storedRow.startedAt
    ? storedRow.endedAt - storedRow.startedAt
    : run?.startedAt && run.finishedAt ? run.finishedAt - run.startedAt : undefined;
  const storedFailed = Boolean(storedRow && (storedRow.end !== 'finished' || storedRow.why?.text));
  const failed = storedRow ? storedFailed : verdict?.tone === 'failed';
  const legacyHeading = result.answer
    ? resultTitle({ name: name ?? '', answer: result.answer })
    : { title: failed ? 'It did not finish.' : error ? 'Result' : 'It left no answer.', body: '' };
  const split = result.answer.trim() ? splitHeadline(result.answer) : null;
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
  const note = storedRow?.says === 'could-not' ? 'It says it couldn’t do this.' : undefined;
  const quiet = storedRow?.says === 'nothing';
  const reason = storedRow
    ? (failed
      ? (storedRow.why?.text
        ?? (storedRow.end === 'cut-off' ? 'Cut off before it finished'
          : storedRow.end === 'stopped' ? 'Stopped'
            : storedRow.end === 'failed' ? 'It failed.' : undefined))
      : undefined)
    : (failed ? (verdict?.detail ?? 'Failed') : undefined);
  // With no words of its own to lead with, a run that did not work leads with why.
  const why = storedRow && !storedRow.headline && !result.answer ? reason : undefined;
  if (why) heading = { title: why, body: '' };
  const named = heading.title === name;
  const raw = storedRow?.why?.raw;
  const rawLabel = saidLabel(
    storedRow?.backendId ?? item?.backendId,
    gateway.activeManifest?.backends,
  );
  const occasion = startedAt
    ? resultOccasion({ at: startedAt, now, hour12, ...(tookMs !== undefined && tookMs >= 0 ? { tookMs } : {}) })
    : '';

  const lastGood = useMemo(() => {
    if (!failed || !storedRow || !Array.isArray(everyResult)) return undefined;
    return everyResult
      .filter((row) => row.routine === storedRow.routine
        && row.id !== storedRow.id
        && row.startedAt < storedRow.startedAt
        && row.end === 'finished'
        && row.says !== 'could-not'
        && !row.why?.text)
      .sort((a, b) => b.startedAt - a.startedAt)[0];
  }, [everyResult, failed, storedRow]);

  const facts = useMemo<ResultFact[]>(() => {
    const next = item && !item.paused && item.when.kind === 'cron' ? nextCronRun(item.when.cron, new Date(now)) : null;
    const usual = usualSpan(
      detail.runs.map((row) => ({ id: row.id, from: row.startedAt ?? 0, to: row.finishedAt ?? 0, failed: false })),
    );
    return [
      ...(result.toolsUsed > 0 ? [{ label: 'Tools used', value: result.toolsUsed === 1 ? 'Once' : `${result.toolsUsed} times` }] : []),
      ...(failed && lastGood ? [{ label: 'Last worked', value: resultOccasion({ at: lastGood.startedAt, now, hour12 }) }] : []),
      ...(usual ? [{ label: 'Usually takes', value: usual }] : []),
      ...(next ? [{ label: storedRow && failed ? 'Next try' : 'Next look', value: nextLook(next.getTime(), now, hour12) }] : []),
    ];
  }, [detail.runs, failed, hour12, item, lastGood, now, result.toolsUsed, storedRow]);

  const earlier = useMemo<EarlierResult[]>(() => {
    if (Array.isArray(everyResult) && storedRow) {
      return everyResult
        .filter((row) => row.routine === storedRow.routine && row.open?.page === 'own'
          && row.id !== storedRow.id && row.startedAt <= storedRow.startedAt)
        .slice()
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, 8)
        .map((row) => ({
          id: row.open?.id ?? row.id,
          title: resultWords(row, now, hour12).title,
          when: row.startedAt ? resultWhen(row.startedAt, now, hour12) : '',
        }));
    }
    return detail.runs
      .filter((row) => row.id !== runId && (row.startedAt ?? 0) <= startedAt && startedAt > 0)
      .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
      .slice(0, 8)
      .map((row) => {
        const took = row.startedAt && row.finishedAt ? spanWords(row.finishedAt - row.startedAt) : '';
        const ended = cronRunVerdict(row).tone === 'failed' ? 'Failed' : 'Finished';
        return {
          id: row.id,
          title: took ? `${ended}${ended === 'Failed' ? ' after' : ' in'} ${took}` : ended,
          when: row.startedAt ? resultWhen(row.startedAt, now, hour12) : '',
        };
      });
  }, [detail.runs, everyResult, hour12, now, runId, startedAt, storedRow]);

  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/routines');
  }, [router]);
  const openEarlier = useCallback(
    (other: string) => router.replace({ pathname: '/routines/own/[runId]', params: { runId: other, id: storedRow?.routine ?? id } }),
    [id, router, storedRow?.routine],
  );
  const again = (input?: string) => {
    if (!item || busy) return;
    setBusy(true);
    setNotice(null);
    void runRoutine(item, input)
      // The Bot takes it up when it next looks, so the routine's page is where it will show.
      .then(back)
      .catch((caught: unknown) => setNotice(caught instanceof Error && caught.message ? caught.message : 'Couldn’t run it.'))
      .finally(() => setBusy(false));
  };
  const runAgain = () => {
    if (item && itemAsks(item)) setAsking(true);
    else again();
  };
  const onReply = () => {
    const backendId = scope?.backendId ?? gateway.selectedBackendId ?? gateway.backends[0]?.id;
    const scopeBot = storedRow ? scope?.botId : item?.scopeBotId === undefined ? botId : item.scopeBotId;
    void (async () => {
      try {
        // The Bot keeps each run as a chat of its own, in the home that ran it.
        if (!backendId || !hasChat) throw new Error('missing');
        const opened = await gateway.selectSession(runId, {
          backendId,
          ...(scopeBot ? { botId: scopeBot } : {}),
        });
        if (!opened) throw new Error('missing');
        gateway.requestSurface({ kind: 'bot', botId: botId || scopeBot || '' });
        router.navigate('/chat');
      } catch {
        setNotice('Couldn’t open this conversation.');
      }
    })();
  };
  const onCopy = () => {
    void Clipboard.setStringAsync(result.answer)
      .then(() => setCopied(true))
      .catch(() => setNotice('Couldn’t copy it.'));
  };

  const canRun = Boolean(item?.can.run) && state !== 'offline' && state !== 'loading';
  const reading = hasChat && turns === null && !error;
  const waiting = !storedRow && (reading || going || Boolean(error && !turns));
  const steps = result.steps.length;
  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} ambient={false}>
      {name ? <Wash ink={tone} at="22% 18%" reach="120% 46%" strength={0.62} /> : null}
      <BotFigureAnimationProvider active={focused}>
        <AppHeader
          variant="page"
          titleHidden
          inset={24}
          leading={<HeaderIcon name={BACK} label="Back" onPress={back} />}
          trailing={
            result.answer ? (
              <HeaderIcon name={copied ? COPIED : COPY} label={copied ? 'Copied' : 'Copy this result'} onPress={onCopy} />
            ) : undefined
          }
          status={notice ? <Text color="secondary" style={styles.status}>{notice}</Text> : undefined}
        />
        {!name || (recordOnly && !storedRow) ? (
          <Text color="secondary" style={[styles.status, styles.missing]}>
            {state === 'loading' || (recordOnly && resultsRead === 'loading' && state !== 'offline') ? 'Loading this result' : recordOnly ? 'This result is not on this PC.' : 'This routine is not on this PC.'}
          </Text>
        ) : (
          <View style={styles.fill}>
            <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
              {waiting ? (
                <View>
                  <ResultHead
                    botId={botId}
                    botName={botName}
                    name={name}
                    line={going ? 'Working on it now' : occasion}
                    mood={going ? 'thinking' : 'idle'}
                    active={focused}
                  />
                  {error && !turns ? <Text color="secondary" style={styles.status}>{error}</Text> : null}
                  {reading ? (
                    <View accessible accessibilityLabel="Loading this result" style={styles.waiting}>
                      <Skeleton width="78%" height={40} />
                      <Skeleton width="52%" height={40} />
                    </View>
                  ) : null}
                  {going ? <OwnSteps steps={result.steps} /> : null}
                </View>
              ) : (
                <ResultBody
                  title={heading.title}
                  named={named}
                  botId={botId}
                  botName={botName}
                   metaName={named ? botName : name}
                  metaLine={occasion}
                  body={heading.body}
                  reason={why ? undefined : reason}
                  amber={Boolean(why)}
                  note={note}
                  quiet={quiet}
                  raw={raw}
                  rawLabel={rawLabel}
                  facts={facts}
                  earlier={earlier}
                  onEarlier={openEarlier}
                   active={focused}>
                   {hasChat && error && !turns ? <Text color="secondary" style={styles.status}>{error}</Text> : null}
                  {steps > 0 ? (
                    <Fold label="How it got there" note={steps === 1 ? '1 step' : `${steps} steps`}>
                      <OwnSteps steps={result.steps} />
                    </Fold>
                  ) : null}
                  {result.asked ? (
                    <Fold label="What it was asked">
                      <MarkdownText text={result.asked} />
                    </Fold>
                  ) : null}
                </ResultBody>
              )}
            </ScrollView>
            {hasChat || item?.can.run ? (
              <>
                <DockShade />
                <View style={styles.dock}>
                  {hasChat ? (
                    <WideKey label={`Reply to ${botName}`} icon={CHAT} ink={tone} disabled={going || reading} onPress={onReply} style={styles.grow} />
                  ) : item?.can.run ? (
                    <WideKey
                      label="Run it again"
                      icon={PLAY}
                      pale
                      disabled={!canRun || busy}
                      onPress={runAgain}
                      style={styles.grow}
                    />
                  ) : null}
                  {!hasChat && item?.can.edit ? (
                    <RoundKey
                      label="Edit"
                      icon={EDIT}
                      disabled={!canRun || busy}
                      onPress={() => router.push({ pathname: '/routines/edit', params: { id: item.key } })}
                    />
                  ) : null}
                  {hasChat && item?.can.run ? (
                    <RoundKey
                      label="Run again"
                      icon={PLAY}
                      disabled={!canRun || busy || going}
                      onPress={runAgain}
                    />
                  ) : null}
                </View>
              </>
            ) : null}
          </View>
        )}
        <InputSheet
          name={asking && item ? item.name : null}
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
  fill: { flex: 1 },
  status: { fontSize: 14.5, lineHeight: 20 },
  missing: { paddingHorizontal: 24, paddingTop: 24 },
  content: { paddingHorizontal: 24, paddingBottom: 130 },
  waiting: { gap: 12 },
  dock: { position: 'absolute', left: 24, right: 24, bottom: 26, flexDirection: 'row', gap: 12 },
  grow: { flex: 1 },
});
