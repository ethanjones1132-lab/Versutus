/**
 * The chats of the Bot on screen, or your own where there is none: find, open,
 * start one, and hold one to pin, rename or delete it. It reads the provider's
 * list for the chat's own scope, which was asked for as the sheet opened.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, SectionList, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { chatRowStates, HeldActions, SaidLine, useChatActions, useListNow } from '@/components/chat/chat-actions';
import { ChatRow, chatKey, chatWhen } from '@/components/chat/chat-row';
import { FindPill } from '@/components/chat/find-pill';
import { FolderChooser } from '@/components/work/folder-chooser';
import { BaseSheet, Button, PressableScale, Text, TextField } from '@/components/ui';
import { useKeyboardHeight } from '@/components/ui/BaseSheet';
import { useGateway } from '@/context/gateway-provider';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useGatewayTurns } from '@/hooks/use-gateway-turns';
import { useSessionLabels } from '@/hooks/use-session-labels';
import { useTokens } from '@/hooks/use-tokens';
import { chatSections, type AllChat } from '@/lib/gateway/all-chats';
import { allChatsStore, scopeKey } from '@/lib/gateway/all-chats-store';
import { sessionBotChatBadge } from '@/lib/gateway/bots';
import { sessionLabelKey, sessionLabelTitle } from '@/lib/gateway/session-labels';
import {
  filterSessions,
  sessionCreateTitle,
  sessionListWindowCopy,
  type SessionItem,
} from '@/lib/gateway/session-list';
import { folderBotKey, folderChoice, folderMemory } from '@/lib/work/folder-memory';
import { openSessionByIdFailureText } from '@/lib/gateway/session-open-by-id';
import type { ThreadSwitchValidation } from '@/lib/gateway/thread-switch';
import { formatCost, formatTokenCount } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { threadConfigListMaxHeight } from '@/lib/motion/thread-config-list-height';
import { hexAlpha, LIT_INK } from '@/lib/stage/composer-light';

const NONE: never[] = [];
const BLANK = { query: '', name: '', naming: false, more: false, id: '', idError: '' };

export type BotChatsSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Present when this was opened from This chat: back returns there. */
  onBack?: () => void;
  /** True while This chat is up again, so what was typed waits for the return. */
  keepDrafts?: boolean;
  /** The Bot this chat is with; it names the sheet and lends it its colour. */
  bot?: { id: string; name: string };
  sessions?: SessionItem[];
  /** The exact-id read behind "Open by id"; absent hides it. */
  onOpenById?: (sessionId: string) => Promise<ThreadSwitchValidation>;
};

/** A quiet text action, a full target tall. */
function QuietRow({ words, onPress, busy }: { words: string; onPress: () => void; busy?: boolean }) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={words}
      accessibilityState={busy === undefined ? undefined : { busy, disabled: busy }}
      style={styles.more}>
      <Text variant="callout" color="secondary">
        {words}
      </Text>
    </PressableScale>
  );
}

export function BotChatsSheet({
  visible,
  onClose,
  onBack,
  keepDrafts = false,
  bot,
  sessions = NONE,
  onOpenById,
}: BotChatsSheetProps) {
  const tokens = useTokens();
  const crest = useBotCrest(bot?.id ?? '', bot?.name);
  const tone = bot ? crest.tone : undefined;
  const {
    status,
    activeGateway,
    selectedBotId,
    selectedBackendId,
    currentSessionId,
    sessionListLoaded,
    sessionListError,
    sessionListHasOlder,
    loadingOlderSessions,
    pendingQuestions = NONE,
    selectSession,
    createNewSession,
    deleteSessionById,
    openSessionSelector,
    loadOlderSessions,
    backends = NONE,
  } = useGateway();
  const gatewayId = activeGateway?.id ?? '';
  // The folder a new chat would work in, shown and changeable before it starts.
  useSyncExternalStore(folderMemory.subscribe, folderMemory.getVersion, folderMemory.getVersion);
  const newFolder = folderChoice(folderMemory, {
    gatewayId: activeGateway?.id,
    botId: selectedBotId ?? undefined,
    backendId: selectedBackendId ?? undefined,
    adapterId: backends.find((backend) => backend.id === selectedBackendId)?.adapterId,
  });
  const [choosingFolder, setChoosingFolder] = useState(false);
  const { labels, update } = useSessionLabels();
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();

  // Another PC while this is up: its chats are not these, so the sheet goes.
  const [opened, setOpened] = useState<{ gatewayId: string; open: boolean } | null>(null);
  if (visible && !opened?.open) setOpened({ gatewayId, open: true });
  if (!visible && !keepDrafts && opened?.open) setOpened({ ...opened, open: false });
  const stale = opened?.open === true && opened.gatewayId !== gatewayId;
  const up = visible && !stale;
  useEffect(() => {
    if (visible && stale) onClose();
  }, [visible, stale, onClose]);

  // What was typed belongs to one PC, one Bot and one visit.
  const inUse = visible || keepDrafts;
  const [visit, setVisit] = useState({ inUse, count: 0 });
  if (visit.inUse !== inUse) setVisit({ inUse, count: inUse ? visit.count : visit.count + 1 });
  const scopeOfDrafts = `${gatewayId}:${bot?.id ?? ''}:${visit.count}`;
  const [drafts, setDrafts] = useState({ of: scopeOfDrafts, ...BLANK });
  if (drafts.of !== scopeOfDrafts) setDrafts({ of: scopeOfDrafts, ...BLANK });
  const type = (patch: Partial<typeof BLANK>) => setDrafts((previous) => ({ ...previous, ...patch }));
  const { query, name, naming, more, id, idError } = drafts;

  const [held, setHeld] = useState<string | null>(null);
  if (held && !up) setHeld(null);
  const heldKey = up ? held : null;

  const chats = useMemo(
    () =>
      (stale ? NONE : sessions).map((session: SessionItem): AllChat => {
        const label = labels[sessionLabelKey(gatewayId, session.id)];
        return {
          id: session.id,
          scope: { backendId: selectedBackendId ?? '', ...(selectedBotId ? { botId: selectedBotId } : {}) },
          title: sessionLabelTitle(session.title, label),
          lastActive: session.updatedAt ?? 0,
          ...(session.numMessages !== undefined ? { messageCount: session.numMessages } : {}),
          pinned: label?.pinned === true,
        };
      }),
    [sessions, stale, labels, gatewayId, selectedBackendId, selectedBotId],
  );
  const extras = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);

  const open = useCallback(
    async (chat: AllChat) => {
      await selectSession(chat.id);
      return true;
    },
    [selectSession],
  );
  const actions = useChatActions({
    gatewayId,
    chats,
    heldKey,
    onHeld: setHeld,
    tone,
    onOpen: open,
    rename: (chat, label) => update(sessionLabelKey(gatewayId, chat.id), { label }),
    togglePin: (chat) => update(sessionLabelKey(gatewayId, chat.id), { pinned: !chat.pinned }),
    // Its own scope and PC, and a second Delete shares the first one's request.
    remove: (chat) =>
      allChatsStore.once(`${gatewayId}:${scopeKey(chat.scope)}:${chat.id}`, () =>
        deleteSessionById(chat.id, { ...chat.scope, gatewayId }),
      ),
  });
  const { act, hold, press, said } = actions;

  const journal = useGatewayTurns(up);
  const states = useMemo(
    () => chatRowStates(chats, pendingQuestions, journal.turns, status !== 'connected'),
    [chats, pendingQuestions, journal.turns, status],
  );
  const now = useListNow(chats, up);
  const needle = query.trim();
  const sections = useMemo(() => {
    // The preview and the id are searched too, under either name.
    const matching = new Set(
      [
        ...filterSessions(sessions, needle),
        ...filterSessions(
          chats.map((chat) => ({ id: chat.id, title: chat.title })),
          needle,
        ),
      ].map((item) => item.id),
    );
    return chatSections(
      chats.filter((chat) => matching.has(chat.id)),
      now,
    ).map(({ title, chats: data }) => ({ title, data }));
  }, [sessions, chats, needle, now]);

  const creating = useRef(false);
  const openingById = useRef(false);
  useEffect(() => {
    if (visible) creating.current = false;
  }, [visible]);
  const startChat = async () => {
    if (creating.current) return;
    creating.current = true;
    await haptics.light();
    await createNewSession(sessionCreateTitle(name));
  };
  const openById = async () => {
    const wanted = id.trim();
    if (!onOpenById || !wanted || openingById.current) return;
    openingById.current = true;
    type({ idError: '' });
    await haptics.light();
    try {
      const result = await onOpenById(wanted);
      if (result.ok) await selectSession(wanted);
      else type({ idError: openSessionByIdFailureText(wanted, result.error) });
    } catch (cause: unknown) {
      type({ idError: openSessionByIdFailureText(wanted, cause instanceof Error ? cause.message : String(cause)) });
    } finally {
      openingById.current = false;
    }
  };

  if (opened === null) return null;

  const listMaxHeight = threadConfigListMaxHeight({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    keyboardHeight,
  });
  const light = tone?.from ?? tokens.accent;
  const windowCopy = sessionListWindowCopy(sessions.length);

  return (
    <>
    <BaseSheet
      visible={up && !choosingFolder}
      title={bot ? `Chats with ${bot.name}` : 'Your chats'}
      tone={tone}
      onBack={onBack}
      onClose={onClose}
      closeLabel="Done"
      position="bottom"
      footer={
        <>
          {naming ? (
            <TextField
              value={name}
              onChangeText={(text) => type({ name: text })}
              placeholder="Chat name"
              accessibilityLabel="Chat name"
              autoCapitalize="sentences"
              returnKeyType="done"
              onSubmitEditing={() => void startChat()}
              style={styles.input}
            />
          ) : null}
          {newFolder ? (
            <QuietRow words={`Works in ${newFolder.label}. Change folder`} onPress={() => setChoosingFolder(true)} />
          ) : null}
          <Button label="New chat" colors={{ fill: light, ink: LIT_INK }} onPress={() => void startChat()} />
        </>
      }>
      <View style={styles.find}>
        <FindPill value={query} onChangeText={(text) => type({ query: text })} fill={hexAlpha(tokens.background, 0.28)} />
      </View>
      {sessionListError && sessions.length > 0 ? (
        <Text variant="caption" color="secondary">
          {sessionListError}
        </Text>
      ) : null}
      {said && !chats.some((chat) => chatKey(chat) === said.key) ? <SaidLine words={said.words} /> : null}
      <SectionList
        sections={sections}
        keyExtractor={chatKey}
        style={[styles.list, { maxHeight: listMaxHeight }]}
        contentContainerStyle={styles.rows}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        renderSectionHeader={({ section }) => (
          <View accessible accessibilityRole="header" style={[styles.day, heldKey ? styles.far : null]}>
            <Text variant="caption" color="tertiary">
              {section.title}
            </Text>
          </View>
        )}
        renderItem={({ item }) => {
          const key = chatKey(item);
          const isHeld = key === heldKey;
          const extra = extras.get(item.id);
          const badge = sessionBotChatBadge(extra ?? {});
          const count = item.messageCount;
          const detail = [
            badge && badge !== item.title ? badge : undefined,
            item.pinned ? 'Pinned' : count ? `${count} ${count === 1 ? 'message' : 'messages'}` : undefined,
          ]
            .filter(Boolean)
            .join(' · ');
          const spent = [
            extra?.totalTokens ? `${formatTokenCount(extra.totalTokens)} tok` : undefined,
            extra?.costUsd ? formatCost(extra.costUsd) : undefined,
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <View style={heldKey && !isHeld ? styles.far : undefined}>
              <ChatRow
                bare
                chat={item}
                state={states.get(key)}
                lit={item.id === currentSessionId}
                held={isHeld}
                tone={tone?.from}
                detail={detail}
                when={chatWhen(item.lastActive, now)}
                onPress={press}
                onHold={hold}
                onAction={act}
              />
              {isHeld && extra?.preview ? (
                <Text variant="caption" color="secondary" numberOfLines={2}>
                  {extra.preview}
                </Text>
              ) : null}
              {isHeld && spent ? (
                <Text variant="caption" color="tertiary">
                  {spent}
                </Text>
              ) : null}
              {isHeld ? (
                <HeldActions pinned={item.pinned} tone={tone?.from} onAction={(action) => act(key, action)} />
              ) : null}
              {said?.key === key ? <SaidLine words={said.words} /> : null}
            </View>
          );
        }}
        ListEmptyComponent={
          needle && sessions.length > 0 ? (
            <View>
              <Text variant="callout" color="secondary">
                {`No chats match “${needle}”.`}
              </Text>
              <QuietRow words="Clear" onPress={() => type({ query: '' })} />
            </View>
          ) : sessionListError ? (
            <View>
              <Text variant="callout" color="secondary">
                {sessionListError}
              </Text>
              <QuietRow words="Try again" onPress={() => void openSessionSelector()} />
            </View>
          ) : !sessionListLoaded ? (
            <ActivityIndicator accessibilityLabel="Reading your chats" style={styles.more} />
          ) : (
            <Text variant="callout" color="tertiary">
              No chats yet. Start one, or send a message.
            </Text>
          )
        }
        ListFooterComponent={
          <View>
            {sessionListHasOlder ? (
              <QuietRow
                words={loadingOlderSessions ? 'Loading older…' : 'Show older'}
                onPress={() => void loadOlderSessions()}
                busy={loadingOlderSessions}
              />
            ) : windowCopy ? (
              <Text variant="caption" color="tertiary">
                {windowCopy}
              </Text>
            ) : null}
            <PressableScale
              onPress={() => type({ more: !more })}
              accessibilityRole="button"
              accessibilityLabel="More"
              accessibilityState={{ expanded: more }}
              style={styles.more}>
              <Text variant="callout" color="secondary">
                More
              </Text>
            </PressableScale>
            {more ? (
              <>
                {naming ? null : <QuietRow words="Name it" onPress={() => type({ naming: true })} />}
                {onOpenById ? (
                  <View style={styles.byId}>
                    <TextField
                      value={id}
                      onChangeText={(text) => type({ id: text, idError: '' })}
                      placeholder="Chat id"
                      accessibilityLabel="Chat id"
                      autoCapitalize="none"
                      returnKeyType="go"
                      onSubmitEditing={() => void openById()}
                      style={[styles.input, styles.idField]}
                    />
                    <QuietRow words="Open" onPress={() => void openById()} />
                  </View>
                ) : null}
                {idError ? (
                  <Text variant="caption" color="statusDisconnected">
                    {idError}
                  </Text>
                ) : null}
                <QuietRow words="Refresh chats" onPress={() => void openSessionSelector()} />
              </>
            ) : null}
          </View>
        }
      />
      {actions.dialogs}
    </BaseSheet>
    {up && choosingFolder && newFolder ? (
      <FolderChooser
        botName={bot?.name ?? 'This tool'}
        botKey={folderBotKey(selectedBotId ?? undefined, selectedBackendId ?? undefined)}
        choice={newFolder}
        onClose={() => setChoosingFolder(false)}
      />
    ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  find: { marginBottom: 8 },
  input: { marginBottom: 0 },
  // Gives way to the header and New chat on a short window.
  list: { flexGrow: 0, flexShrink: 1 },
  // The rows reach 12 left of their words; a held one gets as much room on the right.
  rows: { paddingHorizontal: 12 },
  day: { paddingTop: 10, paddingBottom: 2 },
  far: { opacity: 0.3 },
  more: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  byId: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  idField: { flex: 1, minWidth: 0 },
});
