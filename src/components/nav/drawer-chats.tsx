/** Every Bot in the drawer with its newest chats under it, and what a held one can do. */
import { memo, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { VersutusMark } from '@/components/brand/versutus-mark';
import { HeldActions, SaidLine, unreadLine, useChatActions, useListNow } from '@/components/chat/chat-actions';
import { ChatRow, chatKey, chatWhen, type ChatRowState } from '@/components/chat/chat-row';
import { litGround } from '@/components/material/ground';
import { StandingGem } from '@/components/material/standing-gem';
import { Icon, PressableScale, Text } from '@/components/ui';
import type { useAllChats } from '@/hooks/use-all-chats';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { FontFamily } from '@/constants/tokens';
import { chatsByBot, type AllChat } from '@/lib/gateway/all-chats';

const GEM = 62;
/** The ground of chats that no Bot holds. */
const NO_BOT = { from: '#B9BCCB', to: '#4A4D5C' };

/** The stone on its card, drawn again only when it is another Bot's. */
const CardGem = memo(function CardGem({ botId, name }: { botId?: string; name: string }) {
  return (
    <View pointerEvents="none" style={styles.gem}>
      {botId ? <StandingGem botId={botId} name={name} size={GEM} pool={0.75} mirror={0.22} /> : <VersutusMark size={GEM - 8} />}
    </View>
  );
});

/** One Bot's card: its stone in its own light, its name, and its newest chats. The name opens the rest of them. */
function BotCard({
  botId,
  name,
  far,
  onPress,
  children,
}: {
  botId?: string;
  name: string;
  /** A held chat stands in front of it. */
  far: boolean;
  onPress: (botId?: string) => void;
  children: ReactNode;
}) {
  const { tone } = useBotCrest(botId ?? '', name);
  return (
    <View style={[styles.card, litGround(botId ? tone : NO_BOT, 0.9)]}>
      <View style={far ? styles.far : undefined}>
        <CardGem botId={botId} name={name} />
        <PressableScale
          onPress={() => onPress(botId)}
          accessibilityRole="button"
          accessibilityLabel={`All of ${name}’s chats`}
          style={styles.head}>
          <Text numberOfLines={1} style={styles.name}>
            {name}
          </Text>
          <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={18} color="textTertiary" />
        </PressableScale>
      </View>
      {children}
    </View>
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

  const row = (chat: AllChat, under: boolean, quiet = false) => {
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
          quiet={quiet}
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
          <BotCard key={key} botId={scope.botId} name={name} far={heldKey !== null} onPress={onAllChats}>
            {newest.map((chat, index) => row(chat, true, index > 0))}
          </BotCard>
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
  // Tall enough for the stone and the light under it, whatever is beside them.
  card: { minHeight: 128, borderRadius: 26, marginBottom: 12, paddingLeft: 100, paddingRight: 16, paddingTop: 6, paddingBottom: 10, overflow: 'hidden' },
  gem: { position: 'absolute', left: 18 - 100, top: 27 - 6, width: GEM, height: GEM, alignItems: 'center', justifyContent: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 },
  name: { flex: 1, fontFamily: FontFamily.serif, fontSize: 23, lineHeight: 28 },
  far: { opacity: 0.3 },
  line: { paddingVertical: 10, alignSelf: 'flex-start' },
  more: { minHeight: 44, justifyContent: 'center' },
});
