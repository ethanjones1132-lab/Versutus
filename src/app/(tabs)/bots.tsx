import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { AddSheet } from '@/components/bots/add-sheet';
import { BotSheets, type BotSheetsHandle } from '@/components/bots/bot-sheets';
import { BotsPage } from '@/components/bots/bots-page';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { TabBar } from '@/components/nav/tab-bar';
import { AppHeader, Screen } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useCallBot } from '@/hooks/use-call-bot';
import { useOpenBotChat } from '@/hooks/use-open-bot-chat';
import { botStates } from '@/lib/activity/bot-state';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { useBotHome } from '@/lib/gateway/bot-home-store';
import { groupsListCopy } from '@/lib/gateway/groups';
import type { TurnMeta } from '@/lib/gateway/turns';
import { screenEdgesFor } from '@/lib/motion/screen-edges';

const NO_TURNS: TurnMeta[] = [];

/**
 * Every Bot this Gate has, what each one is doing, and the ways to add one.
 * Opening something here hands over to Chat, which owns every conversation.
 */
export default function BotsScreen() {
  const router = useRouter();
  const {
    activeGateway,
    settings,
    status,
    hasBotManagement,
    hasGroupRooms,
    clearBot,
    requestSurface,
    activityRunsForActiveGateway,
    pendingQuestions,
    pendingApprovals,
    activityFeed,
  } = useGateway();
  const { bots, rows, loading, error, groups, refresh, revalidate } = useBotRoster();
  const { defaultId } = useBotHome(activeGateway?.id);
  const sheets = useRef<BotSheetsHandle>(null);
  const [adding, setAdding] = useState(false);
  const openBotChat = useOpenBotChat();
  const callBot = useCallBot();
  const focused = useIsFocused();
  const connected = status === 'connected';
  const canHostGroups = connected && hasGroupRooms;

  useFocusEffect(useCallback(() => revalidate(), [revalidate]));

  // The journal's turns, kept with the gateway that answered.
  const gatewayId = activeGateway?.id;
  const [journal, setJournal] = useState<{ gatewayId?: string; turns: TurnMeta[] }>({ turns: [] });
  const readTurns = useCallback(async () => {
    try {
      const turns = await activityFeed?.readTurns();
      setJournal({ gatewayId, turns: turns ?? [] });
    } catch {
      // A read that failed keeps what was last known.
    }
  }, [activityFeed, gatewayId]);
  useFocusEffect(
    useCallback(() => {
      if (connected) void readTurns();
    }, [connected, readTurns]),
  );
  const turns = journal.gatewayId === gatewayId ? journal.turns : NO_TURNS;

  const states = useMemo(
    () =>
      botStates({
        bots,
        runs: activityRunsForActiveGateway,
        turns,
        questions: pendingQuestions,
        approvals: pendingApprovals,
      }),
    [bots, activityRunsForActiveGateway, turns, pendingQuestions, pendingApprovals],
  );
  const openGroup = useCallback(
    (groupId: string) => {
      requestSurface({ kind: 'group', groupId });
      router.navigate('/chat');
    },
    [requestSurface, router],
  );
  const openDirect = useCallback(() => {
    clearBot();
    requestSurface({ kind: 'configurable' });
    router.navigate('/chat');
  }, [clearBot, requestSurface, router]);

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} room={{ kind: 'lobby' }}>
      <BotFigureAnimationProvider active={focused}>
        <AppHeader
          variant="page"
          title="Bots"
          inset={Spacing.four - 4}
          leading={<DrawerMenuButton />}
          onTrailingPress={hasBotManagement || canHostGroups ? () => setAdding(true) : undefined}
          trailingIcon={{ ios: 'plus', android: 'add', web: 'add' }}
          trailingLabel="Add to your team"
        />
        <BotsPage
          rows={rows}
          defaultBotId={resolveDefaultBot(defaultId, bots)?.id}
          states={states}
          active={focused}
          loading={loading && connected}
          error={error}
          connected={connected}
          groups={groups.rooms}
          groupsError={groupsListCopy(groups)}
          gatewayName={settings.pcName ?? activeGateway?.name}
          status={status}
          onGatePress={() => router.push('/gateway/setup')}
          onSelectConfigurable={openDirect}
          onSelectBot={(bot) => openBotChat(bot.id)}
          onCallBot={callBot ? (bot) => callBot(bot.id) : undefined}
          onBotDetail={(bot) => sheets.current?.detail(bot)}
          onSelectGroup={(group) => openGroup(group.id)}
          onGroupDetail={(group) => sheets.current?.groupDetail(group)}
          onNewAgent={hasBotManagement ? () => sheets.current?.newBot() : undefined}
          canManageAgents={hasBotManagement}
          canHostGroups={canHostGroups}
          onRefresh={connected ? () => Promise.all([refresh(), readTurns()]).then(() => undefined) : undefined}
        />
        <TabBar active="bots" />
        <AddSheet
          visible={adding}
          onClose={() => setAdding(false)}
          onNewAgent={hasBotManagement ? () => sheets.current?.newBot() : undefined}
          onNewGroup={canHostGroups ? () => sheets.current?.newGroup() : undefined}
          onImportAgent={hasBotManagement ? () => router.push('/gateway/import') : undefined}
        />
        <BotSheets ref={sheets} onOpenBot={openBotChat} onOpenGroup={openGroup} />
      </BotFigureAnimationProvider>
    </Screen>
  );
}
