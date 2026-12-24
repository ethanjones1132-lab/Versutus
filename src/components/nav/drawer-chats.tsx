/** Every Bot's chats in the drawer, by day, with what a held one can do. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, View } from 'react-native';

import { ChatRenameSheet } from '@/components/chat/chat-rename-sheet';
import { ChatRow, chatKey, chatWhen, type ChatAction, type ChatRowState } from '@/components/chat/chat-row';
import { ConfirmSheet, Icon, PressableScale, Text } from '@/components/ui';
import type { useAllChats } from '@/hooks/use-all-chats';
import { useTokens } from '@/hooks/use-tokens';
import { findChats, groupChats, type AllChat } from '@/lib/gateway/all-chats';
import { haptics } from '@/lib/haptics';
import { hexAlpha } from '@/lib/stage/composer-light';

/** What the drawer shows before "All chats". */
export const DRAWER_CHATS = 30;

function unreadLine(missing: string[]): string {
  if (missing.length === 1) return `Couldn’t reach ${missing[0]}’s chats.`;
  if (missing.length === 2) return `Couldn’t reach ${missing[0]}’s or ${missing[1]}’s chats.`;
  return 'Couldn’t reach some of your chats.';
}

type Asked = { gatewayId: string; chat: AllChat };
type Said = { gatewayId: string; key: string; words: string };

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
  const [renaming, setRenaming] = useState<Asked | null>(null);
  const [deleting, setDeleting] = useState<Asked | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const opening = useRef(false);
  // Days and times are told from when the list last changed or the drawer opened.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(tick);
  }, [chats, open]);

  // The rows' handlers never change, so they read the chats from here.
  const latest = useRef({ chats, list, heldKey, gatewayId, onOpen, onHeld });
  useEffect(() => {
    latest.current = { chats, list, heldKey, gatewayId, onOpen, onHeld };
  });
  const find = (key: string) => latest.current.chats.find((chat) => chatKey(chat) === key);

  const act = useCallback((key: string, action: ChatAction) => {
    const chat = find(key);
    if (!chat) return;
    latest.current.onHeld(null);
    const asked = { gatewayId: latest.current.gatewayId, chat };
    if (action === 'pin') latest.current.list.togglePin(chat);
    else if (action === 'rename') setRenaming(asked);
    else setDeleting(asked);
  }, []);
  const hold = useCallback((key: string) => latest.current.onHeld(key), []);
  const press = useCallback(async (key: string) => {
    // A press while one is held lets go of it, wherever it lands.
    if (latest.current.heldKey) return latest.current.onHeld(null);
    const chat = find(key);
    if (!chat || opening.current) return;
    opening.current = true;
    const asked = latest.current.gatewayId;
    setSaid(null);
    await haptics.selection();
    const opened = await latest.current.onOpen(chat);
    opening.current = false;
    if (!opened) setSaid({ gatewayId: asked, key, words: 'Couldn’t open that chat.' });
  }, []);

  useEffect(() => {
    if (!heldKey) return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onHeld(null);
      return true;
    });
    return () => back.remove();
  }, [heldKey, onHeld]);

  const newest = findChats(chats, '').slice(0, DRAWER_CHATS);
  const pinned = newest.filter((chat) => chat.pinned);
  const groups = [
    ...(pinned.length > 0 ? [{ title: 'Pinned', chats: pinned }] : []),
    ...groupChats(
      newest.filter((chat) => !chat.pinned),
      now,
    ),
  ];
  const remove = async ({ chat }: Asked) => {
    setDeleting(null);
    const asked = latest.current.gatewayId;
    const outcome = await latest.current.list.remove(chat);
    if (!outcome.ok) {
      setSaid({ gatewayId: asked, key: chatKey(chat), words: outcome.reason ?? 'Couldn’t delete that chat.' });
    }
  };
  const words = said && said.gatewayId === gatewayId ? said : null;
  const line = words ? (
    <View accessible accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.line}>
      <Text variant="caption" color="statusDisconnected">
        {words.words}
      </Text>
    </View>
  ) : null;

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

      {renaming && renaming.gatewayId === gatewayId ? (
        <ChatRenameSheet
          title={renaming.chat.title}
          onSave={(name) => list.rename(renaming.chat, name)}
          onClose={() => setRenaming(null)}
        />
      ) : null}
      <ConfirmSheet
        visible={deleting !== null && deleting.gatewayId === gatewayId}
        title="Delete chat?"
        message={`“${deleting?.chat.title ?? ''}” will be deleted from your PC.`}
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && void remove(deleting)}
      />
    </View>
  );
}

/** Pin, Rename and Delete, under the chat that is held. */
function HeldActions({ pinned, onAction }: { pinned: boolean; onAction: (action: ChatAction) => void }) {
  const tokens = useTokens();
  const actions = [
    { action: 'pin', label: pinned ? 'Unpin' : 'Pin', icon: { ios: 'pin', android: 'keep', web: 'keep' } },
    { action: 'rename', label: 'Rename', icon: { ios: 'pencil', android: 'edit', web: 'edit' } },
    { action: 'delete', label: 'Delete', icon: { ios: 'trash', android: 'delete', web: 'delete' } },
  ] as const;
  return (
    <View style={styles.acts}>
      {actions.map(({ action, label, icon }) => {
        const ink = action === 'delete' ? tokens.statusDisconnected : tokens.textPrimary;
        return (
          <PressableScale
            key={action}
            onPress={() => onAction(action)}
            accessibilityRole="button"
            accessibilityLabel={`${label} chat`}
            style={[styles.act, { backgroundColor: hexAlpha(tokens.accentDeep, 0.24) }]}>
            <Icon name={icon} size={21} color={ink} />
            <Text variant="caption" style={{ color: ink }}>
              {label}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  day: { marginTop: 14 },
  far: { opacity: 0.3 },
  line: { paddingVertical: 10, alignSelf: 'flex-start' },
  more: { minHeight: 44, justifyContent: 'center' },
  acts: { flexDirection: 'row', gap: 6, marginTop: 6, marginBottom: 12, marginLeft: -12 },
  act: { flex: 1, minHeight: 70, borderRadius: 20, alignItems: 'center', justifyContent: 'center', gap: 6 },
});
