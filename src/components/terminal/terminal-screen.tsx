import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatEmptyState } from '@/components/chat/chat-empty-state';
import { ComposerKeyboardLift } from '@/components/layout/ComposerKeyboardLift';
import { PulsingDot, statusColor, statusLabel } from '@/components/connection-badge';
import { GatewayCommandPanel } from '@/components/gateway/gateway-command-panel';
import { CommandLogSheet } from '@/components/terminal/command-log-sheet';
import { CommandResultView } from '@/components/terminal/command-result-view';
import { TerminalModePicker, type TerminalMode } from '@/components/terminal/mode-picker';
import { TerminalOutput } from '@/components/terminal/terminal-output';
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorCard,
  PageTitle,
  Screen,
  Text,
  TextField,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import {
  agentCommands,
  filterExecutableCommands,
  homeQuickCommands,
  summarizeCommandResult,
  type GatewayCommand,
} from '@/lib/gateway/dashboard';
import { useAmbientParallaxScroll } from '@/lib/motion/ambient-parallax';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { appendTerminalChunk, type TerminalLine } from '@/lib/terminal/output';
import { ansiPlainText } from '@/lib/terminal/ansi';
import { openTerminalSession, sendTerminalInput, type TerminalSession } from '@/lib/terminal/client';
import { describeShellUnavailable, resolveShellSupport } from '@/lib/terminal/shell-support';
import { terminalKeyboardBehavior } from '@/lib/terminal/keyboard-behavior';
import { terminalRpcContentPaddingBottom } from '@/lib/terminal/rpc-insets';
import { haptics } from '@/lib/haptics';

const HISTORY_LIMIT = 40;

export function TerminalScreen() {
  const router = useRouter();
  const tokens = useTokens();
  const {
    activeGateway,
    activeHello,
    status,
    statusDetail,
    settings,
    retryAutoConnect,
    gatewayRequest,
    runAgentCommand,
    capabilitySnapshot,
  } = useGateway();
  // Hermes exposes no terminal endpoint; attempting the stream just 404s and
  // surfaces as a connection error. The snapshot decides — but a snapshot
  // that has not finished its first fetch must read as "unknown", never as
  // "this gateway has no shell".
  const shellSupport = resolveShellSupport(capabilitySnapshot);
  const shellReady = shellSupport === 'ready';
  // Default to RPC so Tools never OPENS on a dead shell. Choosing Shell on a
  // gateway without one is honored as a choice: the honest no-shell notice
  // renders below instead of the old silent substitution of RPC.
  const [mode, setMode] = useState<TerminalMode>('rpc');
  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>([]);
  const [commandOutput, setCommandOutput] = useState('');
  const [input, setInput] = useState('');
  const [inputHistory, setInputHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [terminalError, setTerminalError] = useState<string | null>(null);
  const [lastFailedCommand, setLastFailedCommand] = useState<GatewayCommand | null>(null);
  const [terminalConnected, setTerminalConnected] = useState(false);
  const [runningCommandId, setRunningCommandId] = useState<string | null>(null);
  const [commandLog, setCommandLog] = useState('');
  const [logSheetVisible, setLogSheetVisible] = useState(false);
  const [outputCopied, setOutputCopied] = useState(false);
  const outputCopiedResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { parallaxY, onScroll } = useAmbientParallaxScroll();
  const insets = useSafeAreaInsets();
  const sessionRef = useRef<TerminalSession | null>(null);
  // Which start owns the ref. `openTerminalSession` can take up to 5 s to
  // resolve (it polls for the session id), so two starts — a retry tap, a
  // status blip, a gateway switch — used to both see `sessionRef.current ===
  // null`, both await, and the later one overwrote the first without closing
  // it: a leaked stream whose handlers then nulled the healthy session's ref.
  // A generation makes a superseded start discard and close its own result.
  const startTokenRef = useRef(0);

  const appendOutput = useCallback((chunk: string) => {
    setTerminalLines((previous) => appendTerminalChunk(previous, chunk));
  }, []);

  const startTerminal = useCallback(async () => {
    if (!activeGateway || status !== 'connected' || !shellReady) return;
    const token = ++startTokenRef.current;
    const gatewayUrl = activeGateway.url;
    sessionRef.current?.close();
    sessionRef.current = null;
    setTerminalLines([]);
    setTerminalError(null);
    setTerminalConnected(false);

    const ownsRef = () => startTokenRef.current === token;
    try {
      const session = await openTerminalSession(
        gatewayUrl,
        {
          onOutput: appendOutput,
          onError: (message) => {
            if (!ownsRef()) return;
            setTerminalError(message);
            setTerminalConnected(false);
          },
          onExit: (code) => {
            if (!ownsRef()) return;
            appendOutput(`\n[exit ${code}]\n`);
            sessionRef.current = null;
            setTerminalConnected(false);
          },
          onClose: () => {
            if (!ownsRef()) return;
            setTerminalError('Terminal stream closed');
            sessionRef.current = null;
            setTerminalConnected(false);
          },
        },
        activeGateway.token,
      );
      // A newer start claimed the ref while this one was opening: close what
      // this one opened instead of installing it, or it would never be closed.
      if (!ownsRef()) {
        session.close();
        return;
      }
      sessionRef.current = session;
      setTerminalConnected(true);
      await haptics.success();
    } catch (error) {
      if (!ownsRef()) return;
      const message = error instanceof Error ? error.message : String(error);
      setTerminalError(message);
      await haptics.error();
    }
  }, [activeGateway, appendOutput, shellReady, status]);

  const gatewayId = activeGateway?.id ?? null;

  // Keep the shell session alive while switching between Shell/RPC/Agent. Only
  // gateway changes or unmount close the live session — a status blip
  // (reconnecting -> connected) must not kill a healthy stream.
  useEffect(() => {
    return () => {
      // Retire any start still opening, so a session begun against the gateway
      // the operator just left cannot land after the switch and be installed.
      startTokenRef.current += 1;
      sessionRef.current?.close();
      sessionRef.current = null;
      setTerminalConnected(false);
    };
  }, [gatewayId]);

  useEffect(() => {
    if (gatewayId && status === 'connected' && shellReady && mode === 'shell' && !sessionRef.current) {
      // Deliberately establish the session from the effect when the gateway is
      // ready; callbacks settle the connected state asynchronously.
      void startTerminal();
    }
  }, [gatewayId, mode, shellReady, startTerminal, status]);

  // Same copy contract as the RPC/Agent CommandLogSheet: the visible lines go
  // to the clipboard as plain text (ANSI stripped), with a copied flash.
  const copyTerminalOutput = useCallback(async () => {
    await haptics.success();
    await Clipboard.setStringAsync(terminalLines.map((line) => ansiPlainText(line.text)).join('\n'));
    setOutputCopied(true);
    if (outputCopiedResetRef.current) clearTimeout(outputCopiedResetRef.current);
    outputCopiedResetRef.current = setTimeout(() => setOutputCopied(false), 2000);
  }, [terminalLines]);

  const sendToTerminal = useCallback(async () => {
    const session = sessionRef.current;
    const gateway = activeGateway;
    const value = input.trimEnd();
    if (!session || !gateway || !value) return;
    const payload = value.endsWith('\n') ? value : `${value}\n`;
    setInput('');
    setHistoryIndex(-1);
    setInputHistory((previous) => [value, ...previous.filter((item) => item !== value)].slice(0, HISTORY_LIMIT));
    await haptics.light();
    try {
      await sendTerminalInput(gateway.url, session.sid, payload, gateway.token);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Restore the typed text so a failed send does not lose the input.
      setInput(value);
      setTerminalError(message);
      // A 404 means the gateway no longer knows this session — the stream is
      // gone. Any other failure (network blip, 500) leaves the session alive.
      if (message.includes('404')) {
        setTerminalConnected(false);
      }
    }
  }, [activeGateway, input]);

  const handleInputKeyPress = useCallback(
    (event: { nativeEvent: { key: string } }) => {
      if (event.nativeEvent.key === 'ArrowUp' && inputHistory.length > 0) {
        const nextIndex = Math.min(historyIndex + 1, inputHistory.length - 1);
        setHistoryIndex(nextIndex);
        setInput(inputHistory[nextIndex] ?? '');
      } else if (event.nativeEvent.key === 'ArrowDown' && historyIndex >= 0) {
        const nextIndex = historyIndex - 1;
        setHistoryIndex(nextIndex);
        setInput(nextIndex >= 0 ? inputHistory[nextIndex] ?? '' : '');
      }
    },
    [historyIndex, inputHistory],
  );

  const runGatewayCommand = useCallback(
    async (command: GatewayCommand) => {
      if (status !== 'connected') return;
      setRunningCommandId(command.id);
      setTerminalError(null);
      try {
        if (command.transport === 'agent') {
          const agentInput = command.agentCommand ?? command.slash ?? command.label;
          await runAgentCommand(agentInput);
          const summary = summarizeCommandResult(command, { ok: true });
          setCommandOutput(summary);
          setCommandLog(summary);
        } else {
          if (!command.method) throw new Error('Command has no RPC method');
          const result = await gatewayRequest(command.method, command.params ?? {});
          const summary = summarizeCommandResult(command, result);
          setCommandOutput(summary);
          setCommandLog(JSON.stringify(result, null, 2));
        }
        await haptics.success();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setTerminalError(message);
        setLastFailedCommand(command);
        setCommandOutput(`Command failed: ${message}`);
        setCommandLog(message);
        await haptics.error();
      } finally {
        setRunningCommandId(null);
      }
    },
    [gatewayRequest, runAgentCommand, status],
  );

  // One filter, keyed on what the connected gateway says it dispatches. The
  // old two-stage version guessed from the gateway's kind first, which emptied
  // this tab on any non-Hermes gateway regardless of what it could answer.
  const commandList = filterExecutableCommands(
    mode === 'rpc' ? homeQuickCommands() : mode === 'agent' ? agentCommands() : [],
    capabilitySnapshot.methods,
  );

  if (!activeGateway) {
    return (
      <Screen>
        <ChatEmptyState
          title="Tools"
          description="Connect to your PC first — terminal and commands unlock automatically."
          onConnect={() => void retryAutoConnect()}
          onGoHome={() => router.replace('/home')}
        />
      </Screen>
    );
  }

  const modeLabel = mode === 'shell' ? 'Shell' : mode === 'rpc' ? 'Gateway RPC' : 'Agent';

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} parallaxY={parallaxY}>
      <View style={styles.header}>
        <PageTitle
          title="Tools"
          leading={<DrawerMenuButton />}
          status={
            <>
              <PulsingDot
                color={statusColor(tokens, status)}
                active={status === 'connecting' || status === 'reconnecting'}
              />
              <Text variant="caption" color="secondary" numberOfLines={1} style={styles.headerKicker}>
                {settings.pcName ?? activeGateway.name} · {modeLabel} ·{' '}
                {mode === 'shell' && shellReady ? (terminalConnected ? 'live' : 'starting…') : statusLabel(status)}
                {status !== 'connected' && statusDetail ? ` · ${statusDetail}` : ''}
              </Text>
            </>
          }
        />
      </View>

      <View style={styles.modePicker}>
        <TerminalModePicker mode={mode} onModeChange={setMode} />
      </View>

      {/* One ErrorCard per failure in every mode: shell keeps its session
          retry, RPC/Agent re-runs the command that failed — the old
          shell-only gate left the default modes with caption text and no
          guidance. */}
      {terminalError ? (
        <View style={styles.bannerWrap}>
          {mode === 'shell' ? (
            <ErrorCard
              cause={terminalError}
              affected={`${modeLabel.toLowerCase()} session`}
              next="Retry the session or ensure the gateway is connected."
              retryLabel="Retry terminal"
              onRetry={() => void startTerminal()}
            />
          ) : (
            <ErrorCard
              cause={terminalError}
              affected={`${modeLabel.toLowerCase()} command`}
              next="Check the gateway, then run the command again."
              retryLabel="Retry command"
              onRetry={lastFailedCommand ? () => void runGatewayCommand(lastFailedCommand) : undefined}
            />
          )}
        </View>
      ) : null}

      {mode === 'shell' && shellSupport !== 'ready' ? (
        <View style={styles.commandContent}>
          <EmptyState
            icon={{ ios: 'terminal', android: 'terminal', web: 'terminal' }}
            {...describeShellUnavailable(shellSupport, activeGateway.name)}
            actionLabel="Use Gateway RPC"
            onAction={() => setMode('rpc')}
          />
        </View>
      ) : mode === 'shell' ? (
        <>
          <View
            style={[
              styles.terminalPane,
              {
                backgroundColor: tokens.backgroundInset,
                borderColor: tokens.border,
              },
            ]}>
            <View style={[styles.terminalBanner, { borderBottomColor: tokens.border }]}>
              <View
                style={[
                  styles.terminalBannerDot,
                  { backgroundColor: terminalConnected ? tokens.statusConnected : tokens.statusConnecting },
                ]}
              />
              <Text variant="caption" color={terminalConnected ? 'statusConnected' : 'secondary'}>
                {terminalConnected
                  ? 'connected'
                  : terminalError
                    ? 'session error'
                    : 'starting…'}
                {terminalConnected && activeHello?.server?.version ? ` · v${activeHello.server.version}` : ''}
              </Text>
              <Pressable
                style={styles.terminalBannerCopy}
                onPress={() => void copyTerminalOutput()}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={outputCopied ? 'Output copied' : 'Copy terminal output'}>
                <Text variant="caption" color="accent">
                  {outputCopied ? 'Copied' : 'Copy'}
                </Text>
              </Pressable>
            </View>
            <TerminalOutput lines={terminalLines} onScroll={onScroll} />
          </View>

          {(() => {
            const terminalComposerInner = (
              <ComposerKeyboardLift>
                {inputHistory.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    style={styles.historyScroll}
                    contentContainerStyle={styles.historyRow}>
                    {inputHistory.map((command) => (
                      <Chip
                        key={command}
                        label={command}
                        onPress={() => setInput(command)}
                        style={styles.historyChip}
                      />
                    ))}
                  </ScrollView>
                ) : null}
                <Card
                  padding={Spacing.two}
                  style={[styles.inputCard, { borderColor: tokens.border }]}
                >
                  <TextField
                    value={input}
                    onChangeText={setInput}
                    onKeyPress={handleInputKeyPress}
                    placeholder="Shell input (Enter sends)"
                    onSubmitEditing={() => void sendToTerminal()}
                    returnKeyType="send"
                    accessibilityLabel="Terminal input"
                    style={styles.input}
                  />
                  <Button label="Send" size="sm" onPress={() => void sendToTerminal()} />
                </Card>
              </ComposerKeyboardLift>
            );
            if (terminalKeyboardBehavior(Platform.OS) === 'padding') {
              return (
                <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top}>
                  {terminalComposerInner}
                </KeyboardAvoidingView>
              );
            }
            return terminalComposerInner;
          })()}
        </>
      ) : (
        <FlatList
          style={styles.commandContent}
          contentContainerStyle={[
            styles.commandScroll,
            { paddingBottom: terminalRpcContentPaddingBottom({ platform: Platform.OS, insetBottom: insets.bottom }) },
          ]}
          onScroll={onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          data={commandLog ? [commandLog] : []}
          keyExtractor={() => 'result'}
          ListHeaderComponent={
            <GatewayCommandPanel
              title={mode === 'rpc' ? 'Gateway RPC' : 'Agent commands'}
              commands={commandList}
              runningCommandId={runningCommandId}
              lastSummary={commandOutput || undefined}
              onRun={(command) => void runGatewayCommand(command)}
              onOpenOutput={() => setLogSheetVisible(true)}
            />
          }
          renderItem={({ item }) => (
            <Card padding={Spacing.two} style={[styles.resultCard, { borderColor: tokens.border }]}>
              {commandOutput && commandOutput !== item ? (
                <Text variant="caption" color="secondary" style={styles.resultSummary}>
                  {commandOutput}
                </Text>
              ) : null}
              <CommandResultView log={item} preview />
            </Card>
          )}
          ListEmptyComponent={
            status === 'connected' ? (
              <EmptyState
                icon={{ ios: 'terminal', android: 'terminal', web: 'terminal' }}
                title="No commands yet"
                description="Run a command to inspect or control the live gateway."
              />
            ) : (
              // Same shape as the Activity 'Connect to start runs' empty: the
              // saved-gateway-but-disconnected case names the wait and offers
              // the retry, instead of a caption with no tap anywhere.
              <EmptyState
                icon={{ ios: 'terminal', android: 'terminal', web: 'terminal' }}
                title="Connect to run commands"
                description="Connect to the gateway to run commands."
                actionLabel="Reconnect"
                onAction={() => void retryAutoConnect()}
              />
            )
          }
        />
      )}

      <CommandLogSheet visible={logSheetVisible} log={commandLog} onClose={() => setLogSheetVisible(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: Spacing.four - 4,
    paddingTop: Spacing.two,
  },
  headerKicker: {
    flexShrink: 1,
  },
  modePicker: {
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.two,
  },
  bannerWrap: {
    marginHorizontal: Spacing.four,
    marginBottom: Spacing.two,
  },
  terminalPane: {
    flex: 1,
    marginHorizontal: Spacing.four,
    minHeight: 180,
    borderRadius: Radius.lg,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  terminalBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    borderBottomWidth: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(0,0,0,0.18)',
  },
  terminalBannerCopy: {
    marginLeft: 'auto',
  },
  terminalBannerDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  historyRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.one,
  },
  historyScroll: {
    flexGrow: 0,
  },
  historyChip: {
    maxWidth: 160,
  },
  inputCard: {
    marginHorizontal: Spacing.four,
    marginBottom: Spacing.two,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.two,
    borderRadius: Radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 140,
    fontSize: 14,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    // The input card owns the chrome (accent border, Radius.xl); the kit
    // field renders bare inside it, same idiom as the chat composer.
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
  },
  commandContent: {
    flex: 1,
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.four,
  },
  commandScroll: {
    gap: Spacing.three,
    paddingBottom: Spacing.four,
  },
  resultCard: {
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: Spacing.two,
  },
  resultSummary: {
    marginBottom: Spacing.one,
  },
});
