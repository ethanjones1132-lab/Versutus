/** Every Bot's chats in the drawer, by day, with what a held one can do. */
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { HeldActions, SaidLine, unreadLine, useChatActions, useListNow } from '@/components/chat/chat-actions';
import { ChatRow, chatKey, chatWhen, type ChatRowState } from '@/components/chat/chat-row';
import { PressableScale, Text } from '@/components/ui';
import type { useAllChats } from '@/hooks/use-all-chats';
import { chatSections, findChats, type AllChat } from '@/lib/gateway/all-chats';

/** What the drawer shows before "All chats". */
export const DRAWER_CHATS = 30;

export function DrawerChats({
  open,
  gatewayId,
  list,
  states,
  botNames,
  openKey,
  heldKey,
  onHeld,
  onOpen,
  onAllChats,
}: {
  /** The drawer is in front. */
  open: boolean;
  gatewayId: string;
  list: ReturnType<typeof useAllChats>;
  /** By chat key; a chat nothing is known about has none. */
  states: ReadonlyMap<string, ChatRowState>;
  botNames: ReadonlyMap<string, string>;
  openKey: string | undefined;
  heldKey: string | null;
  onHeld: (key: string | null) => void;
  /** False when the chat would not open. */
  onOpen: (chat: AllChat) => Promise<boolean>;
  onAllChats: () => void;
}) {
  const { chats, reading, missing } = list;
  const now = useListNow(chats, open);
  const { act, hold, press, dialogs, said: words } = useChatActions({
    gatewayId,
    chats,
    heldKey,
    onHeld,
    onOpen,
    rename: list.rename,
    togglePin: list.togglePin,
    remove: list.remove,
  });

  const newest = findChats(chats, '').slice(0, DRAWER_CHATS);
  const groups = chatSections(newest, now);
  const line = words ? <SaidLine words={words.words} /> : null;

  return (
    <View>
      {words && !newest.some((chat) => chatKey(chat) === words.key) ? line : null}
      {groups.map((group, index) => (
        <View key={group.title} style={index > 0 && styles.day}>
          <View accessible accessibilityRole="header" style={heldKey ? styles.far : undefined}>
            <Text variant="caption" color="tertiary">
              {group.title}
            </Text>
          </View>
          {group.chats.map((chat) => {
            const key = chatKey(chat);
            const held = key === heldKey;
            return (
              <View key={key} style={heldKey && !held ? styles.far : undefined}>
                <ChatRow
                  chat={chat}
                  state={states.get(key)}
                  lit={key === openKey}
                  held={held}
                  botName={chat.scope.botId ? botNames.get(chat.scope.botId) : undefined}
                  when={chatWhen(chat.lastActive, now)}
                  onPress={press}
                  onHold={hold}
                  onAction={act}
                />
                {held ? <HeldActions pinned={chat.pinned} onAction={(action) => act(key, action)} /> : null}
                {words?.key === key ? line : null}
              </View>
            );
          })}
        </View>
      ))}

      {chats.length === 0 && missing.length === 0 ? (
        reading ? (
          <ActivityIndicator accessibilityLabel="Reading your chats" style={styles.line} />
        ) : (
          <Text variant="callout" color="tertiary" style={styles.line}>
            Your chats will show up here.
          </Text>
        )
      ) : null}
      {missing.length > 0 ? (
        <PressableScale
          onPress={() => list.refresh()}
          accessibilityRole="button"
          accessibilityLabel={`${unreadLine(missing)} Try again`}
          style={styles.more}>
          <Text variant="caption" color="secondary">
            {unreadLine(missing)} Try again
          </Text>
        </PressableScale>
      ) : null}
      {chats.length > 0 ? (
        <PressableScale onPress={onAllChats} accessibilityRole="button" accessibilityLabel="All chats" style={styles.more}>
          <Text variant="callout" color="secondary">
            All chats
          </Text>
        </PressableScale>
      ) : null}

      {dialogs}
    </View>
  );
}

const styles = StyleSheet.create({
  day: { marginTop: 14 },
  far: { opacity: 0.3 },
  line: { paddingVertical: 10, alignSelf: 'flex-start' },
  more: { minHeight: 44, justifyContent: 'center' },
});
