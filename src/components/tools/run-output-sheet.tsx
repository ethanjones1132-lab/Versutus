import { useEffect, useState } from 'react';
import { ScrollView, Text as NativeText, View } from 'react-native';
import { BaseSheet, Button, Text } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import { useTools } from '@/context/tools-provider';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { CommandError, commandResult, readCommand, type CommandRun } from '@/lib/tools/commands-client';
import { ansiPlainText } from '@/lib/terminal/ansi';
import { FontFamily } from '@/constants/tokens';
import { buttonLine, unsettled } from '@/lib/tools/buttons';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useRouter } from 'expo-router';

export function RunOutputSheet({ runId, onClose }: { runId: string; onClose: () => void }) {
  const gateway = useGateway(),
    tools = useTools();
  const { gatewayFetch } = gateway;
  const router = useRouter();
  const { bots } = useBotRoster();
  const button = tools.buttons.find((b) => b.last?.runId === runId);
  const isCommand = !button || button.kind === 'command';
  const front = useAppForeground();
  const [result, set] = useState<{ text: string; run: CommandRun; dropped: boolean }>();
  const [error, fail] = useState('');
  const [openedAt] = useState(Date.now);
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
        text = (text + next.output).slice(-262144);
        cursor = next.next;
        dropped = dropped || next.dropped;
        set({ run: next.run, text, dropped });
        fail('');
        if (next.run.status !== 'running') return;
      } catch (e) {
        if (!alive) return;
        if (e instanceof CommandError && e.status === 404) {
          fail('This output is no longer available.');
          return;
        }
        fail('Couldn’t read this run.');
      }
      if (alive) timer = setTimeout(check, 1000);
    }
    void check();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [gatewayFetch, runId, isCommand, front, tools.connected]);
  const active = result ? result.run.status === 'running' : unsettled(button?.last);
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
  const status =
    button && !isCommand
      ? buttonLine(button, openedAt, {})?.text
      : result?.run.status === 'done' && result.run.exitCode === 0
        ? 'Done'
        : result?.run.status === 'stopped'
          ? 'Stopped'
          : result?.run.status === 'unknown'
            ? 'Not known'
            : result && result.run.status !== 'running'
              ? 'Failed'
              : active
                ? 'Running'
                : 'Checking…';
  return (
    <BaseSheet visible title={button?.name ?? result?.run.name ?? 'Run output'} onClose={onClose}>
      <View style={{ gap: 12, flexShrink: 1 }}>
        <Text color="secondary">
          {!tools.connected ? tools.offline : error || status}
          {result?.run.exitCode != null ? ' · Exit ' + result.run.exitCode : ''}
        </Text>
        {!!reason && <Text>{reason}</Text>}
        {result?.dropped && <Text color="secondary">Earlier output is no longer available.</Text>}
        {result && (
          <ScrollView
            style={{ maxHeight: 420, backgroundColor: '#08080b', borderRadius: 16 }}
            contentContainerStyle={{ padding: 14 }}
          >
            <NativeText selectable style={{ fontFamily: FontFamily.mono, color: '#c9ceda', fontSize: 12 }}>
              {ansiPlainText(result.text) || 'No output'}
            </NativeText>
          </ScrollView>
        )}
        {button?.kind === 'bot' && button.last?.sessionId && (
          <Button label="Open the chat" disabled={!tools.connected} onPress={() => void openChat()} />
        )}
        {button && active && (
          <Button
            label="Stop"
            disabled={!tools.connected}
            variant="destructive"
            onPress={() => void tools.stop(button.id)}
          />
        )}
        {!!tools.warning && <Text color="statusDisconnected">{tools.warning}</Text>}
      </View>
    </BaseSheet>
  );
}
