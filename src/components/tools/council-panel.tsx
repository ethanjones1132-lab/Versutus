import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { Button, Card, Chip, EmptyState, ErrorCard, Skeleton, Text, TextField } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import { canAskBots } from '@/lib/gateway/ask-bot';
import { COUNCIL_OFFLINE_COPY, councilPromptIssue, councilRoomLedger, sweepPendingRooms } from '@/lib/gateway/council';
import { createCouncil, isPending, type CouncilAsk, type CouncilRound } from '@/lib/gateway/council-round';
import { useStageHold } from '@/lib/stage/use-stage-hold';
import { keyValueStorage } from '@/lib/storage/key-value';
import { useDeviceScope } from '@/lib/tools/use-device-scope';
import { needsInput } from '@/lib/tools/pending-input';
import { useToolBots } from './use-tool-bots';

const storage = councilRoomLedger(keyValueStorage, Platform.OS === 'web' ? () => globalThis.localStorage : undefined);
type Props = { onClose?: () => void };

export function CouncilPanel(props: Props) {
  const scope = useDeviceScope();
  return <Panel key={scope} scope={scope} {...props} />;
}

function Panel({ scope, onClose }: Props & { scope?: string }) {
  const gateway = useGateway();
  const { gatewayFetch, activeManifest, botGroups, selectSession, requestSurface, selectedBackendId, backends } = gateway;
  const { bots, front, online, error, retry } = useToolBots();
  const router = useRouter();
  const hold = useStageHold();
  const [round, setRound] = useState<CouncilRound | null>();
  const [chosen, choose] = useState<string[]>([]);
  const [question, edit] = useState('');
  const [notice, tell] = useState('');
  const [copied, mark] = useState('');
  const freshSessions = activeManifest?.capabilities?.freshSessions;
  const council = useMemo(() => createCouncil({
    scope: scope ?? '', storage, fetch: gatewayFetch, freshSessions, changed: setRound,
  }), [scope, gatewayFetch, freshSessions]);
  const slots = round ? [...round.asks, ...(round.summary ? [round.summary] : [])] : [];
  const pending = slots.some(isPending);
  const supported = canAskBots(activeManifest);
  const ready = round !== undefined && supported && online && !!scope;
  const issue = councilPromptIssue(question);
  const picks = chosen.flatMap(id => {
    const bot = bots?.find(b => b.id === id);
    return bot ? [{ botId: id, label: bot.displayName }] : [];
  });
  useEffect(() => {
    if (!scope) return;
    let live = true;
    void council.load().then(value => { if (live) setRound(value); }, () => {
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
  return (
    <ScrollView {...hold} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <View style={styles.row}>
        <Text variant="title" style={styles.grow}>Council</Text>
        {onClose && <Button label="Close" variant="ghost" onPress={onClose} />}
      </View>
      {!online ? <EmptyState icon={{ ios: 'wifi.slash', android: 'wifi_off', web: 'wifi_off' }} title="Not connected" description={COUNCIL_OFFLINE_COPY} /> : <>
        {!supported && <Text>Update the Gate to ask Bots independently.</Text>}
        <Text variant="headline">{`Bots to compare (${picks.length}/3)`}</Text>
        {!bots && !error && <Skeleton height={44} />}
        {bots && bots.length < 2 && <Text>Set up at least two Bots to compare answers.</Text>}
        <View style={styles.row}>
          {bots?.map(bot => {
            const selected = chosen.includes(bot.id);
            return <Chip key={bot.id} label={bot.displayName} selected={selected}
              style={styles.chip} disabled={pending || (!selected && picks.length >= 3)}
              onPress={() => choose(ids => {
                const current = ids.filter(id => bots.some(b => b.id === id));
                if (current.includes(bot.id)) return current.filter(id => id !== bot.id);
                return current.length < 3 ? [...current, bot.id] : current;
              })} />;
          })}
        </View>
        {error && (bots ? <><Text>Couldn&apos;t refresh the Bot list</Text><Button label="Retry" onPress={retry} /></>
          : <ErrorCard cause={error} onRetry={retry} />)}
        <TextField multiline placeholder="Ask each Bot the same question" value={question} onChangeText={edit} editable={!pending} />
        {issue && <Text>{issue}</Text>}
        {pending ? <Button label="Stop" onPress={() => run(council.stopRound)} />
          : <Button label="Compare" disabled={!ready || picks.length < 2 || !question.trim() || !!issue}
              onPress={() => run(() => council.startRound(question.trim(), picks))} />}
      </>}
      {!!notice && <Text>{notice}</Text>}
      {round && <Text variant="headline">{round.question}</Text>}
      {slots.map(ask => (
        <Card key={ask.turnId}>
          <View style={styles.row}>
            <BotAvatar botId={ask.botId} name={ask.label} size={44} />
            <Text variant="headline" style={styles.grow}>{ask === round?.summary ? 'Summary · ' : ''}{ask.label}</Text>
          </View>
          <Text selectable style={styles.answer}>{isPending(ask)&&needsInput(gateway,ask)?'Waiting on you':ask.error || ask.text || ({
            stopped: 'Stopped', silent: 'No answer', waiting: 'Waiting for the Gate', running: 'Thinking…',
            answered: 'No answer', failed: 'Could not answer',
          })[ask.state]}</Text>
          <View style={styles.row}>
            {!!ask.text && <Button variant="ghost" label={copied === ask.turnId ? 'Copied' : 'Copy'} onPress={() =>
              run(async () => { await Clipboard.setStringAsync(ask.text!); mark(ask.turnId); })} />}
            {!!ask.sessionId && <Button variant="ghost" label="Open the chat" disabled={!online} onPress={() => run(() => open(ask))} />}
          </View>
        </Card>
      ))}
      {round && round.asks.filter(a => a.state === 'answered').length >= 2 && !round.summary &&
        <Button label="Sum it up for me" disabled={!ready || !front}
          onPress={() => front && run(() => council.sumUp({ botId: front.id, label: front.displayName }))} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 18, paddingBottom: 48, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  grow: { flex: 1 },
  chip: { minHeight: 44 },
  answer: { marginVertical: 12 },
});
