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
import { useGatewayTurns } from '@/hooks/use-gateway-turns';
import { useOpenBotChat } from '@/hooks/use-open-bot-chat';
import { usePcHealth } from '@/context/pc-health-provider';
import { botStates } from '@/lib/activity/bot-state';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { useBotHome } from '@/lib/gateway/bot-home-store';
import { groupsListCopy } from '@/lib/gateway/groups';
import type { PublicBot, RosterRow } from '@/lib/gateway/bots';
import type { TurnMeta } from '@/lib/gateway/turns';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { gatewayName } from '@/lib/gateway/gateway-name';

const NO_TURNS: TurnMeta[] = [];
const NO_BOTS: PublicBot[] = [];
const NO_ROWS: RosterRow[] = [];

/**
 * Every Bot this Gate has, what each one is doing, and the ways to add one.
 * Opening something here hands over to Chat, which owns every conversation.
 */
export default function BotsScreen() {
  const router = useRouter();
  const {
    activeGateway,
    status,
    hasBotManagement,
    hasGroupRooms,
    clearBot,
    requestSurface,
    activityRunsForActiveGateway,
    pendingQuestions,
    pendingApprovals,
  } = useGateway();
  const roster = useBotRoster();
  const owned = !roster.gatewayId || roster.gatewayId === activeGateway?.id;
  const bots = owned ? roster.bots : NO_BOTS;
  const rows = owned ? roster.rows : NO_ROWS;
  const { groups, refresh, revalidate } = roster;
  const loading = !owned || roster.loading;
  const error = owned ? roster.error : undefined;
  const fullRead = owned && roster.fullRead;
  const { defaultId } = useBotHome(activeGateway?.id);
  const sheets = useRef<BotSheetsHandle>(null);
  const [adding, setAdding] = useState(false);
  const openBotChat = useOpenBotChat();
  const callBot = useCallBot();
  const focused = useIsFocused();
  const connected = status === 'connected';
  const canHostGroups = connected && hasGroupRooms;

  useFocusEffect(useCallback(() => revalidate(), [revalidate]));

  const { hermesFor } = usePcHealth(focused);
  const journal = useGatewayTurns(focused);
  const turns = journal.turns ?? NO_TURNS;

  const states = useMemo(
    () =>
      botStates({
        bots,
        runs: activityRunsForActiveGateway,
        turns,
        questions: pendingQuestions,
        approvals: pendingApprovals,
        hermesFor,
        offline: !connected,
      }),
    [bots, activityRunsForActiveGateway, turns, pendingQuestions, pendingApprovals, connected, hermesFor],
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
          rosterRead={fullRead}
          connected={connected}
          groups={groups.rooms}
          groupsError={groupsListCopy(groups)}
          groupsHeld={groups.loaded}
          gatewayName={activeGateway ? gatewayName(activeGateway) : undefined}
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
          onRefresh={connected ? () => Promise.all([refresh(), journal.refresh()]).then(() => undefined) : undefined}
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
