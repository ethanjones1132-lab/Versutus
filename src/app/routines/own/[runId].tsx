import * as Clipboard from 'expo-clipboard';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';

import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { DockShade, RoundKey, WideKey } from '@/components/material/keys';
import { Wash } from '@/components/material/wash';
import { BACK, HeaderIcon } from '@/components/nav/header-icon';
import { InputSheet } from '@/components/routines/input-sheet';
import { Fold, OwnSteps, ResultBody, ResultHead, type EarlierResult, type ResultFact } from '@/components/routines/result-body';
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
import { backendScope, homeBotId } from '@/lib/routines/routine-list';
import { itemAsks } from '@/lib/routines/save-plan';
import { nextCronRun } from '@/lib/routines/schedule';

const COPY = { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' } as const;
const COPIED = { ios: 'checkmark', android: 'check', web: 'check' } as const;
const PLAY = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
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
  const { state, routines, runRoutine } = useRoutines();
  const item = routines.find((row) => row.key === id);
  const { detail } = useBackendRoutine(item, focused);
  const run = detail.runs.find((row) => row.id === runId);
  const verdict = run ? cronRunVerdict(run) : undefined;
  const going = verdict?.tone === 'running';
  const scope = useMemo(() => (item ? backendScope(item) : undefined), [item]);
  const { turns, error } = useRunTranscript(runId, scope, focused, going);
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

  const botId = item ? homeBotId(item) : '';
  const botName = roster?.bots.find((bot) => bot.id === botId)?.displayName ?? 'Bot';
  const { tone } = useBotCrest(botId, botName);
  const result = useMemo(() => ownResult(turns ?? [], going), [turns, going]);
  const startedAt = run?.startedAt ?? 0;
  const tookMs = run?.startedAt && run.finishedAt ? run.finishedAt - run.startedAt : undefined;
  const failed = verdict?.tone === 'failed';
  const heading = result.answer
    ? resultTitle({ name: item?.name ?? '', answer: result.answer })
    : { title: failed ? 'It did not finish.' : 'It left no answer.', body: '' };
  const named = heading.title === item?.name;
  const occasion = startedAt
    ? resultOccasion({ at: startedAt, now, hour12, ...(tookMs !== undefined && tookMs >= 0 ? { tookMs } : {}) })
    : '';

  const facts = useMemo<ResultFact[]>(() => {
    const next = item && !item.paused && item.when.kind === 'cron' ? nextCronRun(item.when.cron, new Date(now)) : null;
    const usual = usualSpan(
      detail.runs.map((row) => ({ id: row.id, from: row.startedAt ?? 0, to: row.finishedAt ?? 0, failed: false })),
    );
    return [
      ...(result.toolsUsed > 0 ? [{ label: 'Tools used', value: result.toolsUsed === 1 ? 'Once' : `${result.toolsUsed} times` }] : []),
      ...(usual ? [{ label: 'Usually takes', value: usual }] : []),
      ...(next ? [{ label: 'Next look', value: nextLook(next.getTime(), now, hour12) }] : []),
    ];
  }, [detail.runs, hour12, item, now, result.toolsUsed]);

  const earlier = useMemo<EarlierResult[]>(
    () =>
      detail.runs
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
        }),
    [detail.runs, hour12, now, runId, startedAt],
  );

  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/routines');
  }, [router]);
  const openEarlier = useCallback(
    (other: string) => router.replace({ pathname: '/routines/own/[runId]', params: { runId: other, id } }),
    [id, router],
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
  const onReply = () => {
    const backendId = item?.backendId ?? gateway.selectedBackendId ?? gateway.backends[0]?.id;
    void (async () => {
      try {
        // The Bot keeps each run as a chat of its own.
        if (!backendId || !(await gateway.selectSession(runId, { backendId, botId }))) throw new Error('missing');
        gateway.requestSurface({ kind: 'bot', botId });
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
  const reading = turns === null && !error;
  const steps = result.steps.length;
  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} ambient={false}>
      {item ? <Wash ink={tone} at="22% 18%" reach="120% 46%" strength={0.62} /> : null}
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
        {!item ? (
          <Text color="secondary" style={[styles.status, styles.missing]}>
            {state === 'loading' ? 'Loading this result' : 'This routine is not on this PC.'}
          </Text>
        ) : (
          <View style={styles.fill}>
            <ScrollView {...SCROLL_FADE} contentContainerStyle={styles.content}>
              {reading || going || (error && !turns) ? (
                <View>
                  <ResultHead
                    botId={botId}
                    botName={botName}
                    name={item.name}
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
                  metaName={named ? botName : item.name}
                  metaLine={occasion}
                  body={heading.body}
                  reason={failed ? (verdict?.detail ?? 'Failed') : undefined}
                  facts={facts}
                  earlier={earlier}
                  onEarlier={openEarlier}
                  active={focused}>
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
            <DockShade />
            <View style={styles.dock}>
              <WideKey label={`Reply to ${botName}`} icon={CHAT} ink={tone} disabled={going || reading} onPress={onReply} style={styles.grow} />
              {item.can.run ? (
                <RoundKey
                  label="Run again"
                  icon={PLAY}
                  disabled={!canRun || busy || going}
                  onPress={() => (itemAsks(item) ? setAsking(true) : again())}
                />
              ) : null}
            </View>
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
