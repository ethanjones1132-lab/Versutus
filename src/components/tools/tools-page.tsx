import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useState, useEffect } from 'react';
import { ScrollView, Platform, View } from 'react-native';
import { useStageHold } from '@/lib/stage/use-stage-hold';
import { AppHeader, BaseSheet, Screen, Text, Button } from '@/components/ui';
import { TerminalCard, connectionLine, type Origin } from './terminal-card';
import { TerminalFull } from './terminal-full';
import { Wash } from '@/components/material/wash';
import { ChatEmptyState } from '@/components/chat/chat-empty-state';
import { useTools } from '@/context/tools-provider';
import { folderFromPrompt } from '@/lib/terminal/typed-command';
import { type ToolButton } from '@/lib/tools/buttons';
import { Deck } from './deck';
import { ButtonSheet, type Seed } from './button-sheet';
import { RunOutputSheet } from './run-output-sheet';
import { BotTools } from './bot-tools';
import { COUNCIL_NOTE, CouncilPanel } from './council-panel';
import { FilesSection } from './files-section';
import { HealthCard } from './health-card';
import { MadeToday } from './made-today';
import { UsageCard } from './usage-card';
import { useFrontBot } from './use-front-bot';
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { TabBar } from '@/components/nav/tab-bar';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { describeShellUnavailable, resolveShellSupport } from '@/lib/terminal/shell-support';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';

export function ToolsPage() {
  const { scope } = useTools();
  return <Workbench key={scope} />;
}

type Panel =
  | { kind: 'edit'; initial?: Seed | ToolButton }
  | { kind: 'output'; runId: string }
  | { kind: 'council' };

function Workbench() {
  const router = useRouter();
  const focused = useIsFocused();
  const { open, run, pc } = useLocalSearchParams<{ open?: string; run?: string; pc?: string }>();
  const { activeGateway, status, retryAutoConnect, capabilitySnapshot } = useGateway();
  const { setView, canRunCommands, canAsk, folders, workflows, error, ready, disarm } = useTools();
  const tokens = useTokens();
  const { tone } = useFrontBot();
  const hold = useStageHold(focused);
  const [from, setFrom] = useState<Origin>();
  const [panel, show] = useState<Panel>();
  const close = () => show(undefined);
  const support = resolveShellSupport(capabilitySnapshot);
  const connected = status === 'connected';
  const output = panel?.kind === 'output';
  useEffect(() => {
    setView({ focused, output });
    return () => setView({ focused: false, output: false });
  }, [focused, output, setView]);
  useEffect(() => () => disarm(), [disarm, focused]);
  useEffect(() => {
    if (!focused || !run || !ready || !activeGateway) return;
    router.setParams({ run: undefined, pc: undefined });
    if (pc && pc !== activeGateway.id) {
      error('This result belongs to another Gate. Switch to that Gate to see it.');
      return;
    }
    requestAnimationFrame(() => show({ kind: 'output', runId: run }));
  }, [focused, run, pc, ready, activeGateway, error, router]);
  useEffect(() => {
    if (focused && open === 'terminal' && connected && support === 'ready') {
      router.setParams({ open: undefined });
      requestAnimationFrame(() => setFrom({ x: 24, y: 176, width: 336, height: 216 }));
    }
  }, [focused, open, connected, support, router]);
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
  const name = gatewayName(activeGateway);
  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} ambient={false}>
      <Wash ink={tone} at="50% 40%" reach="110% 40%" strength={0.46} />
      <AppHeader
        variant="page"
        title="Tools"
        inset={24}
        leading={<DrawerMenuButton />}
        status={
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: connected ? '#5fd39a' : tokens.statusDisconnected,
                boxShadow: connected ? '0px 0px 10px #5fd39a' : undefined,
              }}
            />
            <Text color="secondary" numberOfLines={1} style={{ fontSize: 15.5, lineHeight: 21 }}>
              {connectionLine(name, connected)}
            </Text>
          </View>
        }
      />
      <ScrollView
        {...SCROLL_FADE}
        {...hold}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 14, paddingBottom: 48 }}
      >
        {!connected && <Button label="Reconnect" onPress={() => void retryAutoConnect()} />}
        <TerminalCard
          onOpen={setFrom}
          tone={tone}
          unavailable={
            !connected
              ? connectionLine(name, false)
              : support === 'ready'
                ? undefined
                : describeShellUnavailable(support, name).title
          }
        />
        <Deck
          edit={(initial) => show({ kind: 'edit', initial })}
          output={(runId) => show({ kind: 'output', runId })}
          workflow={(_runId, gateRunId) => {
            if (gateRunId) router.push({ pathname: '/routines/run/[runId]', params: { runId: gateRunId } });
            else router.push('/routines');
          }}
        />
        {(canAsk || workflows.workflows.length > 0 || workflows.runs.length > 0) && (
          <BotTools
            council={canAsk ? () => show({ kind: 'council' }) : undefined}
            workflows={() => router.push('/routines')}
          />
        )}
        <FilesSection />
        <MadeToday active={focused} />
        <HealthCard active={focused} />
        <UsageCard active={focused} tone={tone} />
      </ScrollView>
      <TabBar active="tools" />
      {from && (
        <TerminalFull
          from={from}
          tone={tone}
          onClose={() => setFrom(undefined)}
          onMake={
            canRunCommands
              ? (echo) => {
                  setFrom(undefined);
                  show({
                    kind: 'edit',
                    initial: {
                      kind: 'command',
                      command: echo.command,
                      location: folderFromPrompt(echo.prompt, folders),
                    },
                  });
                }
              : undefined
          }
        />
      )}
      {panel?.kind === 'edit' && <ButtonSheet initial={panel.initial} onClose={close} />}
      {panel?.kind === 'output' && <RunOutputSheet key={panel.runId} runId={panel.runId} onClose={close} />}
      {panel?.kind === 'council' && (
        <BaseSheet visible flush title="Council" note={COUNCIL_NOTE} tone={tone} onClose={close}>
          <CouncilPanel framed onClose={close} />
        </BaseSheet>
      )}
    </Screen>
  );
}
