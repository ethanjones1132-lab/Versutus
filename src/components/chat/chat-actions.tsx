/**
 * What a list of chats does, shared by the drawer, the Chats page and a Bot's
 * chats sheet: open, hold for Pin, Rename and Delete, and say what went wrong.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { ChatRenameSheet } from '@/components/chat/chat-rename-sheet';
import { chatKey, type ChatAction, type ChatRowState } from '@/components/chat/chat-row';
import { ConfirmSheet, Icon, PressableScale, Text } from '@/components/ui';
import { useTokens } from '@/hooks/use-tokens';
import type { AllChat } from '@/lib/gateway/all-chats';
import type { AgentQuestion } from '@/lib/gateway/questions';
import { haptics } from '@/lib/haptics';
import { hexAlpha } from '@/lib/stage/composer-light';

/** The one quiet line about lists that could not be read. */
export function unreadLine(missing: string[]): string {
  if (missing.length === 1) return `Couldn’t reach ${missing[0]}’s chats.`;
  if (missing.length === 2) return `Couldn’t reach ${missing[0]}’s or ${missing[1]}’s chats.`;
  return 'Couldn’t reach some of your chats.';
}

/** By chat key: only what can be tied to one chat marks it. */
export function chatRowStates(
  chats: readonly AllChat[],
  questions: readonly AgentQuestion[],
  turns: readonly { sessionId?: string; botId?: string | null; status?: string }[] | null | undefined,
  offline: boolean,
): ReadonlyMap<string, ChatRowState> {
  const marked = new Map<string, ChatRowState>();
  for (const chat of chats) {
    const about = (item: { sessionId?: string; botId?: string | null }) =>
      item.sessionId === chat.id && (!item.botId || item.botId === chat.scope.botId);
    if (questions.some(about)) marked.set(chatKey(chat), 'waiting');
    else if (!offline && turns?.some((turn) => turn.status === 'running' && about(turn))) {
      marked.set(chatKey(chat), 'working');
    }
  }
  return marked;
}

/** Grok and Antigravity (ACP) have no delete: the chat only leaves these lists. */
export function deleteWords(chat: AllChat): string {
  return chat.scope.botId?.startsWith('acp:')
    ? `“${chat.title}” will leave your lists. Its copy on your PC is kept.`
    : `“${chat.title}” will be deleted from your PC.`;
}

/** Days and times are told from when the list last changed or came to the front. */
export function useListNow(chats: unknown, open: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(tick);
  }, [chats, open]);
  return now;
}

type Asked = { gatewayId: string; chat: AllChat };
type Said = { gatewayId: string; key: string; words: string };

export function useChatActions(input: {
  gatewayId: string;
  chats: readonly AllChat[];
  heldKey: string | null;
  onHeld: (key: string | null) => void;
  /** False when the chat would not open. */
  onOpen: (chat: AllChat) => Promise<boolean>;
  /** A Bot's light for its own list; the house violet otherwise. */
  tone?: { from: string; to: string };
  rename: (chat: AllChat, name: string) => void;
  togglePin: (chat: AllChat) => void;
  remove: (chat: AllChat) => Promise<{ ok: boolean; reason?: string }>;
}) {
  const { gatewayId, heldKey, onHeld } = input;
  const [renaming, setRenaming] = useState<Asked | null>(null);
  const [deleting, setDeleting] = useState<Asked | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const opening = useRef(false);

  // The rows' handlers never change, so they read the chats from here.
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });
  const find = (key: string) => latest.current.chats.find((chat) => chatKey(chat) === key);

  const act = useCallback((key: string, action: ChatAction) => {
    const chat = find(key);
    if (!chat) return;
    latest.current.onHeld(null);
    const asked = { gatewayId: latest.current.gatewayId, chat };
    if (action === 'pin') latest.current.togglePin(chat);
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

  const remove = async ({ chat }: Asked) => {
    setDeleting(null);
    const asked = latest.current.gatewayId;
    const outcome = await latest.current.remove(chat);
    if (!outcome.ok) {
      setSaid({ gatewayId: asked, key: chatKey(chat), words: outcome.reason ?? 'Couldn’t delete that chat.' });
    }
  };

  const dialogs = (
    <>
      {renaming && renaming.gatewayId === gatewayId ? (
        <ChatRenameSheet
          title={renaming.chat.title}
          tone={input.tone}
          onSave={(name) => latest.current.rename(renaming.chat, name)}
          onClose={() => setRenaming(null)}
        />
      ) : null}
      <ConfirmSheet
        visible={deleting !== null && deleting.gatewayId === gatewayId}
        title="Delete chat?"
        message={deleting ? deleteWords(deleting.chat) : ''}
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && void remove(deleting)}
      />
    </>
  );

  return { act, hold, press, dialogs, said: said && said.gatewayId === gatewayId ? said : null };
}

export function SaidLine({ words }: { words: string }) {
  return (
    <View accessible accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.line}>
      <Text variant="caption" color="statusDisconnected">
        {words}
      </Text>
    </View>
  );
}

/** Pin, Rename and Delete, under the chat that is held. */
export function HeldActions({
  pinned,
  tone,
  onAction,
}: {
  pinned: boolean;
  tone?: string;
  onAction: (action: ChatAction) => void;
}) {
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
            accessibilityHint={
              action === 'delete' ? 'Opens a confirmation, then deletes this chat from your PC.' : undefined
            }
            style={[styles.act, { backgroundColor: hexAlpha(tone ?? tokens.accentDeep, 0.24) }]}>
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
  line: { paddingVertical: 10, alignSelf: 'flex-start' },
  acts: { flexDirection: 'row', gap: 6, marginTop: 6, marginBottom: 12, marginLeft: -12 },
  act: { flex: 1, minHeight: 70, borderRadius: 20, alignItems: 'center', justifyContent: 'center', gap: 6 },
});
