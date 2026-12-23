import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';
import { Platform } from 'react-native';

import { BotSheets, type BotSheetsHandle } from '@/components/bots/bot-sheets';
import { ChatRoster } from '@/components/chat/chat-roster';
import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { TabBar } from '@/components/nav/tab-bar';
import { AppHeader, Screen } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useOpenBotChat } from '@/hooks/use-open-bot-chat';
import { groupsListCopy } from '@/lib/gateway/groups';
import { screenEdgesFor } from '@/lib/motion/screen-edges';

/** Every Bot and group room on this Gate. */
export default function BotsScreen() {
  const router = useRouter();
  const { activeGateway, settings, status, hasBotManagement, hasGroupRooms, clearBot, requestSurface } =
    useGateway();
  const { rows, loading, error, groups, refresh, revalidate } = useBotRoster();
  const sheets = useRef<BotSheetsHandle>(null);
  const openBotChat = useOpenBotChat();
  const connected = status === 'connected';
  const canHostGroups = connected && hasGroupRooms;

  useFocusEffect(useCallback(() => revalidate(), [revalidate]));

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
      <AppHeader variant="page" title="Bots" inset={Spacing.four - 4} leading={<DrawerMenuButton />} />
      <ChatRoster
        rows={rows}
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
        onBotDetail={(bot) => sheets.current?.detail(bot)}
        onSelectGroup={(group) => openGroup(group.id)}
        onGroupDetail={(group) => sheets.current?.groupDetail(group)}
        onNewAgent={hasBotManagement ? () => sheets.current?.newBot() : undefined}
        onImportAgent={hasBotManagement ? () => router.push('/gateway/import') : undefined}
        onNewGroup={canHostGroups ? () => sheets.current?.newGroup() : undefined}
        canManageAgents={hasBotManagement}
        canHostGroups={canHostGroups}
        onRefresh={connected ? () => refresh().then(() => undefined) : undefined}
      />
      <TabBar active="bots" />
      <BotSheets ref={sheets} onOpenBot={openBotChat} onOpenGroup={openGroup} />
    </Screen>
  );
}
