import { useEffect, useState } from 'react';
import { View, Pressable, useWindowDimensions, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { BaseSheet, Text, TextField } from '@/components/ui';
import { useTools } from '@/context/tools-provider';
import { useGateway } from '@/context/gateway-provider';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useBotHome } from '@/lib/gateway/bot-home-store';
import { workflowNeedsInput } from '@/lib/gateway/workflow-model';
import { buttonLine, keyText, unsettled, type ToolButton } from '@/lib/tools/buttons';
import { keyAction, columnsFor } from '@/lib/tools/key-actions';
import type { Seed } from './button-sheet';
import { ButtonKey, NewKey } from './button-key';
import { QuietLink, SectionHead } from './section-head';
import { BigButton, fieldLines, SHEET_PAD } from './tool-controls';
import { useFrontBot } from './use-front-bot';

/** How far a key's picture reaches past the page's column. */
const OVER = 14;

export function Deck({
  edit,
  output,
  workflow,
}: {
  edit: (initial?: Seed | ToolButton) => void;
  output: (run: string) => void;
  workflow: (id: string, gateRunId?: string) => void;
}) {
  const tools = useTools();
  const { buttons, connected, armedId, warning } = tools;
  const [editing, setEditing] = useState(false);
  const [inputButton, setInputButton] = useState<ToolButton>();
  const [input, type] = useState('');
  const [now, tick] = useState(Date.now);
  const roster = useBotRoster();
  const g = useGateway(),
    router = useRouter();
  const bots = roster.gatewayId === g.activeGateway?.id ? roster.bots.filter((b) => b.routable) : [];
  const fullRead = roster.gatewayId === g.activeGateway?.id && roster.fullRead;
  const { defaultId } = useBotHome(g.activeGateway?.id);
  const { tone } = useFrontBot();
  const { fontScale, width } = useWindowDimensions();
  const cols = columnsFor(fontScale);
  // Past the page's 24 by the light each key keeps at its own edge.
  const size = Math.floor((width - 48 + OVER * 2 - (cols - 1) * 2) / cols);
  const last = buttons.filter((b) => b.last).sort((a, b) => b.last!.startedAt - a.last!.startedAt)[0];
  const frontBot = bots.find((b) => b.id === defaultId) ?? bots.find((b) => b.routable);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const state = (b: ToolButton) => {
    const bot = b.kind === 'bot' ? bots.find((item) => item.id === b.botId) : undefined;
    const flow =
      b.kind === 'workflow' ? tools.workflows.workflows.find((w) => w.id === b.workflowId) : undefined;
    const botKnown = !fullRead || !!bot,
      workflowKnown = !tools.workflows.ready || !!flow;
    const missing = (b.kind === 'bot' && !botKnown) || (b.kind === 'workflow' && !workflowKnown);
    const line = buttonLine(b, now, { armed: b.id === armedId, botKnown, workflowKnown });
    return { line, missing, bot, flow };
  };
  const press = (b: ToolButton, value?: string) => {
    const result = tools.press(b, value);
    if (typeof result === 'object') tools.error(result.refused);
    else if (result !== 'armed' || value === undefined) setInputButton(undefined);
  };
  async function open(b: ToolButton) {
    const result = b.last;
    if (!result) return;
    if (b.kind === 'command') return output(result.runId);
    if (b.kind === 'workflow') {
      workflow(result.runId, result.gateRunId);
      if (result.state === 'done') void tools.markSeen(b.id);
      return;
    }
    if (['running', 'unknown', 'failed', 'stopped'].includes(result.state))
      return output(result.runId);
    if (!connected) return tools.error(tools.offline);
    const backendId = state(b).bot?.backendId ?? g.selectedBackendId ?? g.backends[0]?.id;
    if (!result.sessionId || !backendId) return output(result.runId);
    try {
      if (!(await g.selectSession(result.sessionId, { backendId, botId: b.botId }))) throw Error();
      g.requestSurface({ kind: 'bot', botId: b.botId });
      router.navigate('/chat');
      if (result.state === 'done') void tools.markSeen(b.id);
    } catch {
      tools.error('Couldn’t open that Bot’s conversation.');
    }
  }
  /** Whose stone a key carries: its Bot, or the Bot that opens its workflow. */
  const stoneOf = (b: ToolButton, flow?: { steps: { botId?: string }[] }) => {
    const id =
      b.kind === 'bot' ? b.botId : b.kind === 'workflow' && flow ? (flow.steps[0]?.botId ?? frontBot?.id) : '';
    if (!id) return undefined;
    return { id, name: bots.find((item) => item.id === id)?.displayName ?? id };
  };
  return (
    <View style={{ gap: 4 }}>
      <SectionHead
        title="Your buttons"
        link={
          buttons.length > 0
            ? {
                label: editing ? 'Done' : 'Edit',
                color: tone.from,
                onPress: () => {
                  tools.disarm();
                  setEditing(!editing);
                },
              }
            : undefined
        }
      />
      {tools.unreadable ? (
        <Text color="statusDisconnected">Couldn’t read your buttons. Nothing was changed.</Text>
      ) : (
        tools.ready && (
          <>
            <View style={styles.grid}>
              {buttons.map((b) => {
                const { line, bot, flow, missing } = state(b);
                const running = unsettled(b.last);
                const unread = b.kind !== 'command' && b.last?.state === 'done' && !b.last.seen;
                const action = keyAction({ editing, missing, running, unread });
                return (
                  <View key={b.id} style={{ width: size }}>
                    <ButtonKey
                      button={b}
                      owner={bot?.displayName ?? flow?.name ?? 'PC'}
                      stone={stoneOf(b, flow)}
                      line={line}
                      drawn={keyText(b, line, now)}
                      running={b.last?.state === 'running'}
                      armed={armedId === b.id}
                      editing={editing}
                      dim={missing || !connected}
                      onEdit={() => edit(b)}
                      onPress={() => {
                        if (action === 'edit') return edit(b);
                        if (action === 'open') return void open(b);
                        if (!connected) return tools.error(tools.offline);
                        if (flow && workflowNeedsInput(flow)) {
                          type('');
                          setInputButton(b);
                          return;
                        }
                        press(b);
                      }}
                    />
                  </View>
                );
              })}
              {(tools.canRunCommands || tools.canAsk) && (
                <View style={{ width: size }}>
                  <NewKey onPress={() => edit()} />
                </View>
              )}
            </View>
            {!buttons.length && (tools.canRunCommands || (tools.canAsk && frontBot)) && (
              <View style={{ gap: 4 }}>
                <Text variant="caption" color="secondary">
                  Start with a suggestion
                </Text>
                {tools.canRunCommands && (
                  <>
                    <Suggestion color={tone.from}
                      name="Run tests"
                      job="npm test"
                      onPress={() => edit({ kind: 'command', name: 'Run tests', command: 'npm test' })}
                    />
                    <Suggestion color={tone.from}
                      name="What’s changed"
                      job="git status -sb"
                      onPress={() =>
                        edit({ kind: 'command', name: 'What’s changed', command: 'git status -sb' })
                      }
                    />
                  </>
                )}
                {tools.canAsk && frontBot && (
                  <Suggestion color={tone.from}
                    name="Morning catch-up"
                    job={frontBot.displayName}
                    onPress={() =>
                      edit({
                        kind: 'bot',
                        botId: frontBot.id,
                        name: 'Morning catch-up',
                        prompt: 'Catch me up on recent work and what needs my attention today.',
                      })
                    }
                  />
                )}
              </View>
            )}
            {last && (
              <View style={styles.result}>
                {fontScale >= 1.5 ? (
                  <Text style={{ flex: 1 }} color="secondary">
                    {last.name} · {state(last).line?.text}
                  </Text>
                ) : (
                  // One line: a long name gives way, how it ended does not.
                  <View style={styles.lastRun}>
                    <Text style={{ flexShrink: 100, minWidth: 60 }} color="secondary" numberOfLines={1}>
                      {last.name}
                    </Text>
                    <Text style={{ flexShrink: 1 }} color="secondary" numberOfLines={1}>
                      {` · ${keyText(last, state(last).line, now) ?? ''}`}
                    </Text>
                  </View>
                )}
                <QuietLink
                  end
                  label={
                    last.kind === 'command'
                      ? 'See output'
                      : last.kind === 'bot' && unsettled(last.last)
                        ? 'Check run'
                        : 'Read it'
                  }
                  color={tone.from}
                  onPress={() =>
                    last.kind === 'bot' && last.last?.state === 'running'
                      ? output(last.last.runId)
                      : void open(last)
                  }
                />
              </View>
            )}
          </>
        )
      )}
      {!tools.canRunCommands && connected && <Text color="secondary">Update the Gate to run commands.</Text>}
      {!!warning && <Text color="statusDisconnected">{warning}</Text>}
      {inputButton && (
        <BaseSheet
          visible
          flush
          title={inputButton.name}
          tone={tone}
          onClose={() => {
            tools.disarm();
            setInputButton(undefined);
          }}
        >
          <View style={{ paddingHorizontal: SHEET_PAD, gap: 16, paddingBottom: 12 }}>
            <TextField
              value={input}
              onChangeText={type}
              placeholder="Input for this workflow"
              accessibilityLabel="Workflow input"
              multiline
              style={fieldLines}
            />
            <BigButton
              label={armedId === inputButton.id ? 'Tap to run' : 'Run'}
              tone={tone.from}
              disabled={!input.trim()}
              onPress={() => press(inputButton, input)}
            />
          </View>
        </BaseSheet>
      )}
    </View>
  );
}
function Suggestion({ name, job, color, onPress }: { name: string; job: string; color: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={styles.result}>
      <Text style={{ flex: 1 }}>{name}</Text>
      <Text variant="caption" color="secondary">
        {job}
      </Text>
      <Text style={{ color }}>＋</Text>
    </Pressable>
  );
}
const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 2, rowGap: 0, marginHorizontal: -OVER },
  lastRun: { flex: 1, flexDirection: 'row' },
  result: {
    borderBottomColor: '#ffffff12',
    borderBottomWidth: 1,
    paddingVertical: 6,
    minHeight: 48,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
});
