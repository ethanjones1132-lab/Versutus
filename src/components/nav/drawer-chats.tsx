/** Every Bot in the drawer with its newest chats under it, and what a held one can do. */
import { memo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { VersutusMark } from '@/components/brand/versutus-mark';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { HeldActions, SaidLine, unreadLine, useChatActions, useListNow } from '@/components/chat/chat-actions';
import { ChatRow, chatKey, chatWhen, type ChatRowState } from '@/components/chat/chat-row';
import { Icon, PressableScale, Text } from '@/components/ui';
import type { useAllChats } from '@/hooks/use-all-chats';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { chatsByBot, type AllChat } from '@/lib/gateway/all-chats';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

/** Whose chats these are. A press opens the rest of them. */
const BotHead = memo(function BotHead({
  botId,
  name,
  onPress,
}: {
  botId?: string;
  name: string;
  onPress: (botId?: string) => void;
}) {
  return (
    <PressableScale
      onPress={() => onPress(botId)}
      accessibilityRole="button"
      accessibilityLabel={`All of ${name}’s chats`}
      style={styles.head}>
      {botId ? <BotAvatar botId={botId} name={name} size={30} /> : <VersutusMark size={30} />}
      <Text variant="headline" numberOfLines={1} style={styles.name}>
        {name}
      </Text>
      <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={16} color="textTertiary" />
    </PressableScale>
  );
});

/** The Bot's own light, run down beside its chats. */
function Thread({ botId, name }: { botId?: string; name: string }) {
  const { tone } = useBotCrest(botId ?? '', name);
  return (
    <View
      pointerEvents="none"
      style={[
        styles.thread,
        glow(`linear-gradient(180deg, ${hexAlpha(tone.from, 0.6)} 0%, ${hexAlpha(tone.from, 0.06)} 100%)`),
      ]}
    />
  );
}

export function DrawerChats({
  open,
  gatewayId,
  list,
  states,
  botNames,
  backendNames,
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
  /** What a chat with no Bot runs on. */
  backendNames: ReadonlyMap<string, string>;
  openKey: string | undefined;
  heldKey: string | null;
  onHeld: (key: string | null) => void;
  /** False when the chat would not open. */
  onOpen: (chat: AllChat) => Promise<boolean>;
  /** Every chat, or one Bot's. */
  onAllChats: (botId?: string) => void;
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

  const pinned = chats.filter((chat) => chat.pinned);
  const groups = chatsByBot(chats);
  const shown = [...pinned, ...groups.flatMap((group) => group.chats)];
  const line = words ? <SaidLine words={words.words} /> : null;

  const row = (chat: AllChat, under: boolean) => {
    const key = chatKey(chat);
    const held = key === heldKey;
    return (
      <View key={key} style={heldKey && !held ? styles.far : undefined}>
        <ChatRow
          chat={chat}
          state={states.get(key)}
          lit={key === openKey}
          held={held}
          under={under}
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
  };

  return (
    <View>
      {words && !shown.some((chat) => chatKey(chat) === words.key) ? line : null}
      {pinned.length > 0 ? (
        <View style={styles.group}>
          <View accessible accessibilityRole="header" style={heldKey ? styles.far : undefined}>
            <Text variant="caption" color="tertiary">
              Pinned
            </Text>
          </View>
          {pinned.map((chat) => row(chat, false))}
        </View>
      ) : null}
      {groups.map(({ key, scope, chats: newest }) => {
        const name =
          (scope.botId ? botNames.get(scope.botId) : backendNames.get(scope.backendId)) ?? scope.botId ?? 'Direct chats';
        return (
          <View key={key} style={styles.group}>
            <View style={heldKey ? styles.far : undefined}>
              <BotHead botId={scope.botId} name={name} onPress={onAllChats} />
            </View>
            <View>
              <Thread botId={scope.botId} name={name} />
              {newest.map((chat) => row(chat, true))}
            </View>
          </View>
        );
      })}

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
        <PressableScale onPress={() => onAllChats()} accessibilityRole="button" accessibilityLabel="All chats" style={styles.more}>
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
  group: { marginBottom: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 13, minHeight: 44, paddingRight: 12 },
  name: { flex: 1, fontSize: 16, lineHeight: 21 },
  thread: { position: 'absolute', left: 14.25, top: 2, bottom: 8, width: 1.5, borderRadius: 1 },
  far: { opacity: 0.3 },
  line: { paddingVertical: 10, alignSelf: 'flex-start' },
  more: { minHeight: 44, justifyContent: 'center' },
});
