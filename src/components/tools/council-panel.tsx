import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { EmptyState, ErrorCard, Icon, PressableScale, Skeleton, Text, TextField, Button } from '@/components/ui';
import { SheetFooter } from '@/components/ui/SheetFooter';
import { FontFamily, Palette } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { canAskBots, type GateFetch } from '@/lib/gateway/ask-bot';
import { COUNCIL_OFFLINE_COPY, councilPromptIssue, councilRoomLedger, sweepPendingRooms } from '@/lib/gateway/council';
import { createCouncil, isPending, type CouncilAsk, type CouncilRound } from '@/lib/gateway/council-round';
import { useStageHold } from '@/lib/stage/use-stage-hold';
import { keyValueStorage } from '@/lib/storage/key-value';
import { useDeviceScope } from '@/lib/tools/use-device-scope';
import { needsInput } from '@/lib/tools/pending-input';
import { BotPick } from './bot-pick';
import { QuietLink } from './section-head';
import { BigButton, fieldLines, FieldLabel, SHEET_PAD } from './tool-controls';
import { TopLight } from './top-light';
import { useToolBots } from './use-tool-bots';

const storage = councilRoomLedger(keyValueStorage, Platform.OS === 'web' ? () => globalThis.localStorage : undefined);
type Props = {
  onClose?: () => void;
  /** Inside a sheet that already carries the title and the close. */
  framed?: boolean;
};

export const COUNCIL_NOTE = 'One question, every Bot’s answer side by side';

/** The picks the person made, per Gate, for as long as the app is open. */
const madePicks = new Map<string, string[]>();

/**
 * One Council per Gate and device, outside the panel: closed just after Ask and
 * opened again, it is the same round with the same requests still on their way.
 */
function keptCouncil(scope: string) {
  let kept = councils.get(scope);
  if (!kept) {
    const listeners = new Set<(round: CouncilRound) => void>();
    const gate: { fetch: GateFetch; freshSessions?: boolean } = { fetch: () => Promise.reject(new Error('Gateway not connected')) };
    const council = createCouncil({
      scope, storage,
      fetch: (path, init) => gate.fetch(path, init),
      get freshSessions() { return gate.freshSessions; },
      changed: round => listeners.forEach(listener => listener(round)),
    });
    councils.set(scope, kept = {
      council, listeners,
      link: (fetch, freshSessions) => Object.assign(gate, { fetch, freshSessions }),
    });
  }
  return kept;
}
const councils = new Map<string, {
  council: ReturnType<typeof createCouncil>;
  /** The mounted panel's way to the Gate, for this and later requests. */
  link: (fetch: GateFetch, freshSessions?: boolean) => void;
  listeners: Set<(round: CouncilRound) => void>;
}>();
export const forgetCouncilPicks = () => {
  madePicks.clear();
  councils.clear();
};

export function CouncilPanel(props: Props) {
  const scope = useDeviceScope();
  return <Panel key={scope} scope={scope} {...props} />;
}

function Panel({ scope, onClose, framed }: Props & { scope?: string }) {
  const gateway = useGateway();
  const { gatewayFetch, activeManifest, botGroups, selectSession, requestSurface, selectedBackendId, backends } = gateway;
  const { bots, front, online, error, retry } = useToolBots();
  const router = useRouter();
  const hold = useStageHold();
  const [round, setRound] = useState<CouncilRound | null>();
  // Undefined until the person changes the picks: the default Bot and the next two stand in.
  const [chosen, choose] = useState<string[] | undefined>(() => madePicks.get(scope ?? ''));
  const [question, edit] = useState('');
  const [notice, tell] = useState('');
  const [copied, mark] = useState('');
  const freshSessions = activeManifest?.capabilities?.freshSessions;
  const { council, link, listeners } = useMemo(() => keptCouncil(scope ?? ''), [scope]);
  // Before the effects below, so a check never goes out on a closed panel's link.
  useLayoutEffect(() => {
    link(gatewayFetch, freshSessions);
  }, [link, gatewayFetch, freshSessions]);
  useEffect(() => {
    listeners.add(setRound);
    return () => { listeners.delete(setRound); };
  }, [listeners]);
  const slots = round ? [...round.asks, ...(round.summary ? [round.summary] : [])] : [];
  const pending = slots.some(isPending);
  const supported = canAskBots(activeManifest);
  const ready = round !== undefined && supported && online && !!scope;
  const issue = councilPromptIssue(question);
  const crest = useBotCrest(front?.id ?? '', front?.displayName);
  const light = front ? crest.tone.from : Palette.accent;
  const usual = front
    ? [front, ...(bots ?? []).filter(b => b.id !== front.id)].slice(0, 3).map(b => b.id)
    : [];
  // After a restart the saved round's Bots stand in, so it reads as unchanged.
  const picked = chosen ?? (round ? round.asks.map(a => a.botId) : usual);
  const picks = picked.flatMap(id => {
    const bot = bots?.find(b => b.id === id);
    return bot ? [{ botId: id, label: bot.displayName }] : [];
  });
  const toggle = (id: string) => choose(ids => {
    const current = (ids ?? picked).filter(one => bots?.some(b => b.id === one));
    const next = current.includes(id) ? current.filter(one => one !== id)
      : current.length < 3 ? [...current, id] : current;
    madePicks.set(scope ?? '', next);
    return next;
  });
  useEffect(() => {
    if (!scope) return;
    let live = true;
    void council.load().then(value => {
      if (!live) return;
      setRound(value);
      if (value) edit(typed => typed || value.question);
    }, () => {
      if (live) tell('Could not read the last Council. Nothing was changed.');
    });
    return () => { live = false; };
  }, [council, scope]);
  useEffect(() => {
    if (online && botGroups) void sweepPendingRooms(storage, id => botGroups.deleteGroup(id), Date.now(), 8000);
  }, [online, botGroups]);
  useEffect(() => {
    if (!ready || !pending) return;
    const check = () => void council.checkRound().catch(() => tell('Could not save this answer.'));
    check();
    const timer = setInterval(check, 2200);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { clearInterval(timer); listener.remove(); };
  }, [ready, pending, council]);

  function run(action: () => Promise<void>) {
    tell('');
    void action().catch(e => tell(e instanceof Error ? e.message : 'Council could not finish.'));
  }
  async function open(ask: CouncilAsk) {
    const backendId = bots?.find(b => b.id === ask.botId)?.backendId ?? selectedBackendId ?? backends?.[0]?.id;
    if (!backendId || !ask.sessionId || !await selectSession(ask.sessionId, { backendId, botId: ask.botId })) {
      throw new Error('Could not open this chat.');
    }
    requestSurface({ kind: 'bot', botId: ask.botId });
    onClose?.();
    router.navigate('/chat');
  }
  const answer = (ask: CouncilAsk) => (
    <AnswerCard
      key={ask.turnId}
      botId={ask.botId}
      label={ask.label}
      title={ask === round?.summary ? `Summary · ${ask.label}` : ask.label}
      text={isPending(ask) && needsInput(gateway, ask) ? 'Waiting on you' : ask.error || ask.text || ({
        stopped: 'Stopped', silent: 'No answer', waiting: 'Waiting for the Gate', running: 'Thinking…',
        answered: 'No answer', failed: 'Could not answer',
      })[ask.state]}
    >
      {!!ask.text && <QuietLink color={Palette.textSecondary} label={copied === ask.turnId ? 'Copied' : 'Copy'} onPress={() =>
        run(async () => { await Clipboard.setStringAsync(ask.text!); mark(ask.turnId); })} />}
      {!!ask.sessionId && <QuietLink color={Palette.textSecondary} label="Open the chat" disabled={!online} onPress={() => run(() => open(ask))} />}
    </AnswerCard>
  );
  // A round that has answered and has not been changed wants summing, not asking again.
  const answered = !!round && !pending && round.asks.filter(a => a.state === 'answered').length >= 2;
  const unchanged = answered && round.question === question.trim() && picks.length === round.asks.length
    && round.asks.every(a => picks.some(p => p.botId === a.botId));
  const action = !online ? null : pending ? <BigButton label="Stop" onPress={() => run(council.stopRound)} />
    : !unchanged ? <BigButton label={picks.length < 2 ? 'Pick at least two Bots' : `Ask ${picks.length} Bots`} tone={light}
        disabled={!ready || picks.length < 2 || !question.trim() || !!issue}
        onPress={() => run(() => council.startRound(question.trim(), picks))} />
    : !round.summary ? <BigButton label="Sum it up for me" disabled={!ready || !front}
        onPress={() => front && run(() => council.sumUp({ botId: front.id, label: front.displayName }))} />
    : null;
  return (
    <>
    <ScrollView {...hold} keyboardShouldPersistTaps="handled" style={framed ? styles.fit : styles.fill} contentContainerStyle={styles.content}>
      {!framed && (
        <View style={styles.head}>
          <Text variant="title" style={styles.title}>Council</Text>
          <Text variant="callout" color="secondary" style={styles.note}>{COUNCIL_NOTE}</Text>
          {onClose && (
            <PressableScale onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
              <Icon name={{ ios: 'xmark', android: 'close', web: 'close' }} size={16} color="textSecondary" />
            </PressableScale>
          )}
        </View>
      )}
      {!online ? <EmptyState icon={{ ios: 'wifi.slash', android: 'wifi_off', web: 'wifi_off' }} title="Not connected" description={COUNCIL_OFFLINE_COPY} /> : <>
        {!supported && <Text>Update the Gate to ask Bots independently.</Text>}
        {!bots && !error && <Skeleton height={86} />}
        {bots && bots.length < 2 && <Text>Set up at least two Bots to compare answers.</Text>}
        {!!bots?.length && (
          <BotPick
            bots={bots}
            multiple
            selected={picks.map(p => p.botId)}
            disabled={id => pending || (!picked.includes(id) && picks.length >= 3)}
            onPress={toggle}
          />
        )}
        {error && (bots ? <><Text>Couldn&apos;t refresh the Bot list</Text><Button label="Retry" variant="ghost" onPress={retry} /></>
          : <ErrorCard cause={error} onRetry={retry} />)}
        <FieldLabel>Your question</FieldLabel>
        <TextField multiline accessibilityLabel="Your question" placeholder="Ask each Bot the same question"
          value={question} onChangeText={edit} editable={!pending} style={fieldLines} />
        {issue && <Text>{issue}</Text>}
      </>}
      {!!notice && <Text>{notice}</Text>}
      {round && round.question !== question.trim() && <Text variant="headline">{round.question}</Text>}
      {round?.summary && answer(round.summary)}
      {round?.asks.map(answer)}
    </ScrollView>
    {action && <SheetFooter>{action}</SheetFooter>}
    </>
  );
}

function AnswerCard({ botId, label, title, text, children }: {
  botId: string; label: string; title: string; text: string; children: ReactNode;
}) {
  const { tone } = useBotCrest(botId, label);
  return (
    <View style={styles.card}>
      <TopLight color={tone.to} above={0} x={8} reachX={70} reachY={130} />
      <BotAvatar botId={botId} name={label} size={38} animated={false} />
      <View style={styles.words}>
        <Text style={styles.name}>{title}</Text>
        <Text selectable style={styles.answer}>{text}</Text>
        <View style={styles.links}>{children}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SHEET_PAD, paddingBottom: 24, gap: 10 },
  head: { paddingTop: 12, paddingBottom: 8, paddingHorizontal: 44, gap: 4 },
  title: { textAlign: 'center', lineHeight: 36 },
  note: { textAlign: 'center' },
  close: { position: 'absolute', top: 8, right: -8, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  fit: { flexGrow: 0, flexShrink: 1 },
  fill: { flex: 1 },
  card: {
    flexDirection: 'row', gap: 13, paddingTop: 14, paddingBottom: 2, paddingHorizontal: 16,
    borderRadius: 26, overflow: 'hidden', backgroundColor: '#131317', borderWidth: 1, borderColor: '#ffffff0b',
  },
  words: { flex: 1 },
  name: { fontFamily: FontFamily.sansSemiBold, fontSize: 15, lineHeight: 20 },
  answer: { fontSize: 15.5, lineHeight: 22 },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 18, minHeight: 12 },
});
