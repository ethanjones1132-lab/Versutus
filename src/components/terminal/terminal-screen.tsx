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
import { FilesPane } from '@/components/terminal/files-pane';
import { FullTerminal, initialTerminalSize } from '@/components/terminal/full-terminal';
import { TerminalOutput } from '@/components/terminal/terminal-output';
import {
  AppHeader,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorCard,
  Screen,
  Text,
  TextField,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useShell } from '@/context/shell-provider';
import { useHeaderScrolled } from '@/hooks/use-header-scrolled';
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
import { TabBar } from '@/components/nav/tab-bar';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { ansiPlainText } from '@/lib/terminal/ansi';
import { rowText } from '@/lib/terminal/screen';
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
    status,
    statusDetail,
    settings,
    retryAutoConnect,
    gatewayRequest,
    gatewayFetch,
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
  const [commandOutput, setCommandOutput] = useState('');
  const [input, setInput] = useState('');
  const [inputHistory, setInputHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [terminalError, setTerminalError] = useState<string | null>(null);
  const [lastFailedCommand, setLastFailedCommand] = useState<GatewayCommand | null>(null);
  const [runningCommandId, setRunningCommandId] = useState<string | null>(null);
  const [commandLog, setCommandLog] = useState('');
  const [logSheetVisible, setLogSheetVisible] = useState(false);
  const [outputCopied, setOutputCopied] = useState(false);
  const outputCopiedResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ambient = useAmbientParallaxScroll();
  const { scrolled, onScroll } = useHeaderScrolled(ambient.onScroll);
  const insets = useSafeAreaInsets();
  // The shell lives above the screens; this page only draws it.
  const shell = useShell();
  const { open: openShell, send: sendKeys, resize: resizeShell, history: loadShellHistory, screen, lines: terminalLines } = shell;
  const shellKind = shell.mode;
  const terminalConnected = shell.phase === 'live';
  // The note that a shell ended takes the error's place, so there is a way on.
  const errorText = mode === 'shell' ? shell.error ?? shell.endedNote ?? null : terminalError;

  const startTerminal = useCallback(async () => {
    if (status !== 'connected' || !shellReady) return;
    // A first guess at the size; the view sends the size it really has once
    // it is laid out.
    await openShell(initialTerminalSize());
  }, [openShell, shellReady, status]);

  const gatewayId = activeGateway?.id ?? null;
  // The Gate whose Shell tab the person is looking at.
  const shownRef = useRef<string | null>(null);

  // Choosing Shell opens the shell, or takes back one that is waiting. After
  // that a status change only replaces one that failed or ended: the store
  // brings back a dropped one, and one another stream took stays taken.
  useEffect(() => {
    if (mode !== 'shell') shownRef.current = null;
    if (!gatewayId || status !== 'connected' || !shellReady || mode !== 'shell') return;
    const arriving = shownRef.current !== gatewayId;
    shownRef.current = gatewayId;
    const { phase, endedNote } = shell;
    if (!endedNote && (arriving || phase === 'failed' || phase === 'none')) void startTerminal();
    // The shell's phase is read, not watched: a change of phase must not reopen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gatewayId, mode, shellReady, startTerminal, status]);

  // The feel of an open landing or failing, for one started from this page.
  const phaseRef = useRef(shell.phase);
  useEffect(() => {
    const before = phaseRef.current;
    phaseRef.current = shell.phase;
    if (before !== 'opening') return;
    if (shell.phase === 'live') void haptics.success();
    else if (shell.phase === 'failed') void haptics.error();
  }, [shell.phase]);

  // Same copy contract as the RPC/Agent CommandLogSheet: the visible lines go
  // to the clipboard as plain text (ANSI stripped), with a copied flash.
  const copyTerminalOutput = useCallback(async () => {
    await haptics.success();
    await Clipboard.setStringAsync(shellKind === 'pty'
      ? screen.lines.map(rowText).join('\n').replace(/\s+$/, '')
      : terminalLines.map((line) => ansiPlainText(line.text)).join('\n'));
    setOutputCopied(true);
    if (outputCopiedResetRef.current) clearTimeout(outputCopiedResetRef.current);
    outputCopiedResetRef.current = setTimeout(() => setOutputCopied(false), 2000);
  }, [screen, shellKind, terminalLines]);

  const sendToTerminal = useCallback(async () => {
    const value = input.trimEnd();
    if (!terminalConnected || !value) return;
    const payload = value.endsWith('\n') ? value : `${value}\n`;
    setInput('');
    setHistoryIndex(-1);
    setInputHistory((previous) => [value, ...previous.filter((item) => item !== value)].slice(0, HISTORY_LIMIT));
    await haptics.light();
    if (await sendKeys(payload)) return;
    // Restore the text the failed send cleared, but only while the field is
    // still empty: anything typed during the round-trip belongs to the
    // operator and must not be overwritten.
    setInput((current) => (current.length === 0 ? value : current));
  }, [input, sendKeys, terminalConnected]);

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
          if (!command.method) throw new Error('This command is not available on this gateway.');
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
          description="Connect to your PC to use its tools."
          onConnect={() => void retryAutoConnect()}
          onGateways={() => router.push('/gateway/setup')}
        />
        <TabBar active="tools" />
      </Screen>
    );
  }

  const modeLabel = mode === 'shell' ? 'Shell' : mode === 'files' ? 'Files' : mode === 'rpc' ? 'Commands' : 'Agent';

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} parallaxY={ambient.parallaxY}>
      <AppHeader
        variant="page"
        title="Tools"
        inset={Spacing.four - 4}
        leading={<DrawerMenuButton />}
        scrolled={scrolled}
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

      <View style={styles.modePicker}>
        <TerminalModePicker mode={mode} onModeChange={setMode} />
      </View>

      {/* One ErrorCard per failure in every mode: shell keeps its session
          retry, RPC/Agent re-runs the command that failed — the old
          shell-only gate left the default modes with caption text and no
          guidance. */}
      {errorText ? (
        <View style={styles.bannerWrap}>
          {mode === 'shell' ? (
            <ErrorCard
              cause={errorText}
              affected="Terminal"
              next="Reconnect, then try again."
              retryLabel="Reconnect"
              onRetry={() => void startTerminal()}
            />
          ) : (
            <ErrorCard
              cause={errorText}
              affected="Command"
              next="Check the connection, then try again."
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
            actionLabel="Use Commands"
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
              // A real terminal draws its own screen below; the pane keeps
              // only its status line.
              shellKind === 'pty' ? styles.terminalPaneBanner : null,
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
                  ? 'Connected'
                  : shell.error
                    ? "Couldn't start"
                    : 'Starting…'}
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
            {shellKind === 'pty' ? null : <TerminalOutput lines={terminalLines} onScroll={onScroll} />}
          </View>

          {shellKind === 'pty' ? (
            <View style={styles.fullTerminal}>
              <FullTerminal
                screen={screen}
                connected={terminalConnected}
                onKeys={sendKeys}
                onResize={resizeShell}
                loadHistory={loadShellHistory}
              />
            </View>
          ) : (() => {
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
                    placeholder="Enter a command"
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
      ) : mode === 'files' ? (
        <View style={styles.filesPane}>
          <FilesPane gatewayFetch={gatewayFetch} connected={status === 'connected'} />
        </View>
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
              title={mode === 'rpc' ? 'Commands' : 'Bot commands'}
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
                title="Choose a command above"
              />
            ) : (
              // Same shape as the Activity 'Connect to start runs' empty: the
              // saved-gateway-but-disconnected case names the wait and offers
              // the retry, instead of a caption with no tap anywhere.
              <EmptyState
                icon={{ ios: 'terminal', android: 'terminal', web: 'terminal' }}
                title="Gateway offline"
                description="Reconnect to run a command."
                actionLabel="Reconnect"
                onAction={() => void retryAutoConnect()}
              />
            )
          }
        />
      )}

      <TabBar active="tools" />
      <CommandLogSheet visible={logSheetVisible} log={commandLog} onClose={() => setLogSheetVisible(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  filesPane: { flex: 1 },
  fullTerminal: { flex: 1, minHeight: 240, paddingHorizontal: Spacing.four, paddingTop: Spacing.two, paddingBottom: Spacing.two },
  terminalPaneBanner: { flex: 0, minHeight: 0 },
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
