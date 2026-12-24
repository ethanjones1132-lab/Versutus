import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useState, useEffect, useRef } from 'react';
import { ScrollView, Platform, View } from 'react-native';
import { useStageHold } from '@/lib/stage/use-stage-hold';
import { AppHeader, BaseSheet, Screen, Text, Button } from '@/components/ui';
import { TerminalCard, connectionLine, type Origin } from './terminal-card';
import { TerminalFull } from './terminal-full';
import { ChatEmptyState } from '@/components/chat/chat-empty-state';
import { useTools } from '@/context/tools-provider';
import { folderFromPrompt } from '@/lib/terminal/typed-command';
import { NAME_MAX, type ToolButton } from '@/lib/tools/buttons';
import { Deck } from './deck';
import { ButtonSheet, type Seed } from './button-sheet';
import { RunOutputSheet } from './run-output-sheet';
import { BotTools } from './bot-tools';
import { COUNCIL_NOTE, CouncilPanel } from './council-panel';
import { WorkflowList } from './workflow-list';
import { FilesSection } from './files-section';
import { SpendCard } from './spend-card';
import { useFrontBot } from './use-front-bot';
import { useGateway } from '@/context/gateway-provider';
import { useHeaderScrolled } from '@/hooks/use-header-scrolled';
import { useTokens } from '@/hooks/use-tokens';
import { useAmbientParallaxScroll } from '@/lib/motion/ambient-parallax';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { TabBar } from '@/components/nav/tab-bar';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { describeShellUnavailable, resolveShellSupport } from '@/lib/terminal/shell-support';

export function ToolsPage() {
  const { scope } = useTools();
  return <Workbench key={scope} />;
}

type Panel =
  | { kind: 'edit'; initial?: Seed | ToolButton }
  | { kind: 'output'; runId: string }
  | { kind: 'council' }
  | { kind: 'workflows'; runId?: string };

function Workbench() {
  const router = useRouter();
  const focused = useIsFocused();
  const { open, run, pc } = useLocalSearchParams<{ open?: string; run?: string; pc?: string }>();
  const { activeGateway, status, settings, retryAutoConnect, capabilitySnapshot } = useGateway();
  const { setView, canRunCommands, canAsk, folders, workflows, error, ready, disarm } = useTools();
  const tokens = useTokens();
  const { tone } = useFrontBot();
  const ambient = useAmbientParallaxScroll();
  const { scrolled, onScroll } = useHeaderScrolled(ambient.onScroll);
  const hold = useStageHold(focused);
  const [from, setFrom] = useState<Origin>();
  const [panel, show] = useState<Panel>();
  const close = () => show(undefined);
  const [spendVisible, setSpendVisible] = useState(false);
  const viewport = useRef({ top: 0, height: 0, cardTop: Infinity, cardHeight: 0 });
  function measure(next: Partial<typeof viewport.current>) {
    const { top, height, cardTop, cardHeight } = Object.assign(viewport.current, next);
    setSpendVisible(top + height > cardTop && top < cardTop + cardHeight);
  }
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
      requestAnimationFrame(() => setFrom({ x: 20, y: 126, width: 300, height: 190 }));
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
  const name = settings.pcName || activeGateway.name;
  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} parallaxY={ambient.parallaxY}>
      <AppHeader
        variant="page"
        title="Tools"
        inset={20}
        leading={<DrawerMenuButton />}
        scrolled={scrolled}
        status={
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: connected ? '#63d7a6' : tokens.statusDisconnected,
              }}
            />
            <Text color="secondary" numberOfLines={1}>
              {connectionLine(name, connected)}
            </Text>
          </View>
        }
      />
      <ScrollView
        {...hold}
        onLayout={(event) => measure({ height: event.nativeEvent.layout.height })}
        onScroll={(event) => {
          hold.onScroll();
          onScroll(event);
          measure({ top: event.nativeEvent.contentOffset.y });
        }}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: 48 }}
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
          workflow={(runId) => show({ kind: 'workflows', runId })}
        />
        {(canAsk || workflows.workflows.length > 0 || workflows.runs.length > 0) && (
          <BotTools
            council={canAsk ? () => show({ kind: 'council' }) : undefined}
            workflows={() => show({ kind: 'workflows' })}
          />
        )}
        <FilesSection />
        <View
          onLayout={({ nativeEvent: { layout } }) =>
            measure({ cardTop: layout.y, cardHeight: layout.height })
          }
        >
          <SpendCard wanted={focused && spendVisible} tone={tone} />
        </View>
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
        <BaseSheet visible title="Council" note={COUNCIL_NOTE} tone={tone} onClose={close}>
          <CouncilPanel framed onClose={close} />
        </BaseSheet>
      )}
      {panel?.kind === 'workflows' && (
        <WorkflowList
          runId={panel.runId}
          onClose={close}
          onMake={(workflowId) => {
            const name = workflows.workflows.find((w) => w.id === workflowId)?.name.slice(0, NAME_MAX) ?? '';
            show({ kind: 'edit', initial: { kind: 'workflow', workflowId, name } });
          }}
        />
      )}
    </Screen>
  );
}
