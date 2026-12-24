import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text as NativeText, View } from 'react-native';
import { BaseSheet, Text } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import { useTools } from '@/context/tools-provider';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { CommandError, commandResult, readCommand, type CommandRun } from '@/lib/tools/commands-client';
import { ansiPlainText } from '@/lib/terminal/ansi';
import { FontFamily } from '@/constants/tokens';
import { unsettled } from '@/lib/tools/buttons';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useRouter } from 'expo-router';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { PC_TONE } from '@/lib/tools/tones';
import { BigButton, SHEET_PAD } from './tool-controls';

const outputLimit = 256 * 1024;
const shownLines = 400;
const shownChars = 32000;

function latestOutput(text: string) {
  const plain = ansiPlainText(text);
  const lines = plain.split('\n');
  let clipped = lines.length > shownLines;
  let shown = clipped ? lines.slice(-shownLines).join('\n') : plain;
  if (shown.length > shownChars) {
    clipped = true;
    shown = shown.slice(-shownChars);
    const newline = shown.indexOf('\n');
    if (newline >= 0) shown = shown.slice(newline + 1);
  }
  return { text: shown, clipped };
}

/** What a Bot's answer is doing, in the result's one status line. */
const BOT_STATES = {
  running: 'Running',
  waiting: 'Waiting on you',
  paused: 'Paused',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  unknown: 'Not known',
} as const;

export function RunOutputSheet({ runId, onClose }: { runId: string; onClose: () => void }) {
  const gateway = useGateway(),
    tools = useTools();
  const { gatewayFetch } = gateway;
  const router = useRouter();
  const { bots } = useBotRoster();
  const button = tools.buttons.find((b) => b.last?.runId === runId);
  const isCommand = !button || button.kind === 'command';
  const pending = unsettled(button?.last);
  const botId = button?.kind === 'bot' ? button.botId : '';
  const crest = useBotCrest(botId, bots.find((b) => b.id === botId)?.displayName);
  const tone = botId ? crest.tone : PC_TONE;
  const front = useAppForeground();
  const [result, set] = useState<{ text: string; run: CommandRun; dropped: boolean }>();
  const [error, fail] = useState('');
  useEffect(() => {
    if (!tools.connected || !front || !isCommand) return;
    let alive = true,
      cursor = 0,
      text = '',
      dropped = false,
      timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const next = await readCommand(gatewayFetch, runId, cursor);
        if (!alive) return;
        // A gap in the Gate buffer breaks continuity. Don't join unrelated lines.
        const combined = next.dropped ? next.output : text + next.output;
        dropped = dropped || next.dropped || combined.length > outputLimit;
        text = combined.slice(-outputLimit);
        cursor = next.next;
        set({ run: next.run, text, dropped });
        fail('');
        if (next.run.status !== 'running') return;
      } catch (e) {
        if (!alive) return;
        if (e instanceof CommandError && e.status === 404) {
          // A fast tap can open the locally saved run before its POST reaches the Gate.
          if (!pending) {
            fail('This output is no longer available.');
            return;
          }
          fail('Waiting for the Gate to confirm this run.');
        } else fail('Couldn’t read this run.');
      }
      if (alive) timer = setTimeout(check, 1000);
    }
    void check();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [gatewayFetch, runId, isCommand, front, tools.connected, pending]);
  const active = result ? result.run.status === 'running' : pending;
  const displayed = useMemo(() => latestOutput(result?.text ?? ''), [result?.text]);
  const reason = result ? commandResult(result.run, false).line : button?.last?.line;
  async function openChat() {
    if (button?.kind !== 'bot' || !button.last?.sessionId) return;
    const botId = button.botId;
    const backendId =
      bots.find((b) => b.id === botId)?.backendId ?? gateway.selectedBackendId ?? gateway.backends[0]?.id;
    try {
      if (!backendId || !(await gateway.selectSession(button.last.sessionId, { backendId, botId })))
        throw Error();
      if (button.last.state === 'done') void tools.markSeen(button.id);
      gateway.requestSurface({ kind: 'bot', botId });
      onClose();
      router.navigate('/chat');
    } catch {
      fail('Couldn’t open this conversation.');
    }
  }
  const exit = result?.run.exitCode;
  const status =
    button && !isCommand
      ? button.last && BOT_STATES[button.last.state]
      : result?.run.status === 'done' && exit === 0
        ? 'Done'
        : result?.run.status === 'stopped'
          ? 'Stopped'
          : result?.run.status === 'unknown'
            ? 'Not known'
            : result && result.run.status !== 'running'
              ? 'Failed' + (exit != null ? ' · Exit ' + exit : '')
              : active
                ? 'Running'
                : 'Checking…';
  const line = !tools.connected ? tools.offline : error || status;
  return (
    <BaseSheet visible flush title={button?.name ?? result?.run.name ?? 'Run output'} tone={tone} onClose={onClose}>
      <View style={{ gap: 12, flexShrink: 1, paddingHorizontal: SHEET_PAD, paddingBottom: 12 }}>
        <Text color="secondary" style={{ textAlign: 'center' }}>
          {line}
        </Text>
        {!!reason && reason !== status && <Text>{reason}</Text>}
        {result?.dropped && <Text color="secondary">Earlier output is no longer available.</Text>}
        {!!result && displayed.clipped && <Text color="secondary">Showing the latest output only.</Text>}
        {result && (
          <ScrollView
            style={{ maxHeight: 420, backgroundColor: '#08080b', borderRadius: 16 }}
            contentContainerStyle={{ padding: 14 }}
          >
            <NativeText selectable style={{ fontFamily: FontFamily.mono, color: '#c9ceda', fontSize: 12.5, lineHeight: 20 }}>
              {displayed.text || 'No output'}
            </NativeText>
          </ScrollView>
        )}
        {button?.kind === 'bot' && button.last?.sessionId && (
          <BigButton
            label="Open the chat"
            tone={tone.from}
            disabled={!tools.connected}
            onPress={() => void openChat()}
          />
        )}
        {button && active && (
          <BigButton label="Stop" disabled={!tools.connected} onPress={() => void tools.stop(button.id)} />
        )}
        {!!tools.warning && <Text color="statusDisconnected">{tools.warning}</Text>}
      </View>
    </BaseSheet>
  );
}
