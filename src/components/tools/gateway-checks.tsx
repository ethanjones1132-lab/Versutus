import { useCallback, useState } from 'react';
import { FlatList, Platform, Modal, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GatewayCommandPanel } from '@/components/gateway/gateway-command-panel';
import { CommandLogSheet } from '@/components/terminal/command-log-sheet';
import { CommandResultView } from '@/components/terminal/command-result-view';
import { Button, Card, EmptyState, ErrorCard, Screen, Text } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import {
  filterExecutableCommands,
  homeQuickCommands,
  summarizeCommandResult,
  type GatewayCommand,
} from '@/lib/gateway/dashboard';
import { terminalRpcContentPaddingBottom } from '@/lib/terminal/rpc-insets';
import { haptics } from '@/lib/haptics';

export function GatewayChecks() {
  const [visible, show] = useState(false);
  return (
    <>
      <Button label="Gateway checks" variant="secondary" onPress={() => show(true)} />
      {visible && <ChecksModal close={() => show(false)} />}
    </>
  );
}

function ChecksModal({ close }: { close: () => void }) {
  const { gatewayRequest, capabilitySnapshot, retryAutoConnect, status } = useGateway();
  const tokens = useTokens();
  const insets = useSafeAreaInsets();
  const [commandOutput, setCommandOutput] = useState('');
  const [terminalError, setTerminalError] = useState<string | null>(null);
  const [lastFailedCommand, setLastFailedCommand] = useState<GatewayCommand | null>(null);
  const [runningCommandId, setRunningCommandId] = useState<string | null>(null);
  const [commandLog, setCommandLog] = useState('');
  const [logSheetVisible, setLogSheetVisible] = useState(false);
  const runGatewayCommand = useCallback(
    async (command: GatewayCommand) => {
      if (status !== 'connected') return;
      setRunningCommandId(command.id);
      setTerminalError(null);
      try {
        if (!command.method) throw new Error('This command is not available on this gateway.');
        const result = await gatewayRequest(command.method, command.params ?? {});
        const summary = summarizeCommandResult(command, result);
        setCommandOutput(summary);
        setCommandLog(JSON.stringify(result, null, 2));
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
    [gatewayRequest, status],
  );
  const commandList = filterExecutableCommands(homeQuickCommands(), capabilitySnapshot.methods);
  return (
    <Modal visible onRequestClose={close}>
      <Screen>
        <Button label="Back to Diagnostics" variant="ghost" onPress={close} />
        {terminalError && (
          <ErrorCard
            cause={terminalError}
            affected="Command"
            next="Check the connection, then try again."
            retryLabel="Retry command"
            onRetry={lastFailedCommand ? () => void runGatewayCommand(lastFailedCommand) : undefined}
          />
        )}
        <FlatList
          style={styles.commandContent}
          contentContainerStyle={[
            styles.commandScroll,
            {
              paddingBottom: terminalRpcContentPaddingBottom({
                platform: Platform.OS,
                insetBottom: insets.bottom,
              }),
            },
          ]}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          data={commandLog ? [commandLog] : []}
          keyExtractor={() => 'result'}
          ListHeaderComponent={
            <GatewayCommandPanel
              title="Gateway checks"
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
        <CommandLogSheet
          visible={logSheetVisible}
          log={commandLog}
          onClose={() => setLogSheetVisible(false)}
        />
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
