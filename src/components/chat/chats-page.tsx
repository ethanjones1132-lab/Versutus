/** Every chat, found by word or by Bot. The drawer's search and "All chats" land here. */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, SectionList, StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { chatRowStates, HeldActions, SaidLine, unreadLine, useChatActions, useListNow } from '@/components/chat/chat-actions';
import { ChatRow, chatKey, chatWhen } from '@/components/chat/chat-row';
import { FindPill } from '@/components/chat/find-pill';
import { Icon, PressableScale, Screen, Text } from '@/components/ui';
import { useKeyboardHeight } from '@/components/ui/BaseSheet';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { DeskCard } from '@/components/work/desk-card';
import { atDesk } from '@/lib/work/work';
import { useAllChats } from '@/hooks/use-all-chats';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useGatewayTurns } from '@/hooks/use-gateway-turns';
import { useOpenChat } from '@/hooks/use-open-chat';
import { useTokens } from '@/hooks/use-tokens';
import { chatSections, findChats, type AllChat } from '@/lib/gateway/all-chats';
import { haptics } from '@/lib/haptics';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

const NO_BOTS: never[] = [];
const NONE: never[] = [];

/** One filter: All, or a Bot's gem. The chosen one stands in a pool of its own light. */
const FilterGem = memo(function FilterGem({
  botId,
  name,
  selected,
  onPick,
}: {
  botId?: string;
  name?: string;
  selected: boolean;
  onPick: (botId: string | undefined) => void;
}) {
  const tokens = useTokens();
  const { tone } = useBotCrest(botId ?? '', name);
  const light = botId ? tone.from : tokens.accent;
  return (
    <PressableScale
      onPress={async () => {
        await haptics.selection();
        onPick(botId);
      }}
      accessibilityRole="button"
      accessibilityLabel={botId ? `Only ${name}’s chats` : 'All chats'}
      accessibilityState={{ selected }}
      style={[
        styles.filter,
        selected && glow(`radial-gradient(50% 50% at 50% 50%, ${hexAlpha(light, 0.55)} 0%, ${hexAlpha(light, 0)} 100%)`),
      ]}>
      {botId ? (
        <BotAvatar botId={botId} name={name} size={40} />
      ) : (
        <Text variant="callout" color={selected ? 'primary' : 'secondary'}>
          All
        </Text>
      )}
    </PressableScale>
  );
});

const ON_PC = 'On your PC now';

export function ChatsPage() {
  const router = useRouter();
  const tokens = useTokens();
  const { search, bot: from } = useLocalSearchParams<{ search?: string; bot?: string }>();
  const { activeGateway, status, currentSessionId, selectedBotId, pendingQuestions = NONE } = useGateway();
  const gatewayId = activeGateway?.id ?? '';
  const roster = useBotRoster();
  const bots = roster.gatewayId === activeGateway?.id ? roster.bots : NO_BOTS;
  const list = useAllChats(true);
  const { chats, reading, missing } = list;
  const journal = useGatewayTurns(true);
  const now = useListNow(chats, true);
  const keyboard = useKeyboardHeight();

  const [query, setQuery] = useState('');
  // A filter and a held chat belong to the PC they were chosen on.
  const [chosen, setChosen] = useState<{ gatewayId: string; botId?: string }>({ gatewayId, botId: from });
  const botId =
    chosen.gatewayId === gatewayId && bots.some((bot) => bot.id === chosen.botId) ? chosen.botId : undefined;
  const [heldOn, setHeldOn] = useState<{ gatewayId: string; key: string } | null>(null);
  const heldKey = heldOn?.gatewayId === gatewayId ? heldOn.key : null;
  const hold = useCallback((key: string | null) => setHeldOn(key ? { gatewayId, key } : null), [gatewayId]);
  const pick = useCallback(
    (next: string | undefined) => {
      setHeldOn(null);
      setChosen({ gatewayId, botId: next });
    },
    [gatewayId],
  );

  const leave = useCallback(() => router.dismissTo('/chat'), [router]);
  const open = useOpenChat(leave);
  const actions = useChatActions({
    gatewayId,
    chats,
    heldKey,
    onHeld: hold,
    onOpen: open,
    rename: list.rename,
    togglePin: list.togglePin,
    remove: list.remove,
  });
  const { act, hold: onHold, press, said } = actions;

  const botNames = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.displayName])), [bots]);
  const states = useMemo(
    () => chatRowStates(chats, pendingQuestions, journal.turns, status !== 'connected'),
    [chats, pendingQuestions, journal.turns, status],
  );
  const openChat = chats.find(
    (chat) => chat.id === currentSessionId && (chat.scope.botId ?? '') === (selectedBotId ?? ''),
  );
  const openKey = openChat ? chatKey(openChat) : undefined;
  // What is running or open at the desk goes on top, and is not listed again.
  const found = useMemo(() => findChats(chats, query, botId), [chats, query, botId]);
  const live = useMemo(() => new Set(atDesk(found)), [found]);
  const sections = useMemo(
    () => [
      ...(live.size ? [{ title: ON_PC, data: [...live] }] : []),
      ...chatSections(found.filter((chat) => !live.has(chat)), now).map(({ title, chats: data }) => ({ title, data })),
    ],
    [found, live, now],
  );

  const saidKey = said?.key;
  const saidWords = said?.words;
  const renderItem = useCallback(
    ({ item }: { item: AllChat }) => {
      const key = chatKey(item);
      const held = key === heldKey;
      const botName = item.scope.botId ? botNames.get(item.scope.botId) : undefined;
      if (live.has(item)) {
        return (
          <View style={heldKey ? [styles.live, styles.far] : styles.live}>
            <DeskCard chat={item} onOpen={(chat) => void open(chat)} />
          </View>
        );
      }
      return (
        <View style={heldKey && !held ? styles.far : undefined}>
          <ChatRow
            chat={item}
            state={states.get(key)}
            lit={key === openKey}
            held={held}
            botName={botName}
            detail={item.folder ? `${botName ?? 'Direct chat'}, ${item.folder.name}` : undefined}
            when={chatWhen(item.lastActive, now)}
            onPress={press}
            onHold={onHold}
            onAction={act}
          />
          {held ? <HeldActions pinned={item.pinned} onAction={(action) => act(key, action)} /> : null}
          {saidKey === key && saidWords ? <SaidLine words={saidWords} /> : null}
        </View>
      );
    },
    [heldKey, states, openKey, botNames, now, press, onHold, act, saidKey, saidWords, live, open],
  );

  const needle = query.trim();
  const shownSaid = said && !sections.some((section) => section.data.some((chat) => chatKey(chat) === said.key));
  const loadingOlder = botId ? list.loadingOlder(botId) : false;

  return (
    <Screen>
      <View style={styles.top}>
        <FindPill grow value={query} onChangeText={setQuery} autoFocus={search === '1'} fill={tokens.stageGlass} />
        <PressableScale
          onPress={async () => {
            await haptics.selection();
            if (router.canGoBack()) router.back();
            else router.replace('/chat');
          }}
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={[styles.round, { backgroundColor: tokens.stageGlass }]}>
          <Icon name={{ ios: 'xmark', android: 'close', web: 'close' }} size={18} color="textPrimary" />
        </PressableScale>
      </View>
      {bots.length > 0 ? (
        <View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.filters}>
            <FilterGem selected={!botId} onPick={pick} />
            {bots.map((bot) => (
              <FilterGem key={bot.id} botId={bot.id} name={bot.displayName} selected={bot.id === botId} onPick={pick} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      {shownSaid ? <SaidLine words={said.words} /> : null}
      <SectionList
        sections={sections}
        keyExtractor={chatKey}
        renderItem={renderItem}
        renderSectionHeader={({ section }) => (
          <View accessible accessibilityRole="header" style={[styles.day, heldKey ? styles.far : null]}>
            <Text variant="caption" color="tertiary">
              {section.title}
            </Text>
          </View>
        )}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={styles.list}
        contentContainerStyle={[styles.rows, { paddingBottom: keyboard + 24 }]}
        ListEmptyComponent={
          needle ? (
            <View style={styles.empty}>
              <Text variant="callout" color="secondary">
                {`No chats match “${needle}”.`}
              </Text>
              <PressableScale
                onPress={() => setQuery('')}
                accessibilityRole="button"
                accessibilityLabel="Clear"
                style={styles.more}>
                <Text variant="callout" color="accent">
                  Clear
                </Text>
              </PressableScale>
            </View>
          ) : reading ? (
            <ActivityIndicator accessibilityLabel="Reading your chats" style={styles.empty} />
          ) : missing.length === 0 ? (
            <Text variant="callout" color="tertiary" style={styles.empty}>
              Your chats will show up here.
            </Text>
          ) : null
        }
        ListFooterComponent={
          <View>
            {botId && list.hasOlder(botId) ? (
              <PressableScale
                onPress={() => list.showOlder(botId)}
                disabled={loadingOlder}
                accessibilityRole="button"
                accessibilityLabel={loadingOlder ? 'Loading older…' : 'Show older'}
                accessibilityState={{ busy: loadingOlder, disabled: loadingOlder }}
                style={styles.more}>
                <Text variant="callout" color="secondary">
                  {loadingOlder ? 'Loading older…' : 'Show older'}
                </Text>
              </PressableScale>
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
          </View>
        }
      />
      {actions.dialogs}
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 8 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  filters: { gap: 6, paddingHorizontal: 14, paddingVertical: 10 },
  filter: { width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center' },
  list: { flex: 1 },
  // The rows reach 12 left of their words (chat-row.tsx).
  rows: { paddingLeft: 32, paddingRight: 20 },
  day: { paddingTop: 14, paddingBottom: 2 },
  live: { marginLeft: -12, marginTop: 8 },
  far: { opacity: 0.3 },
  empty: { paddingVertical: 16, alignSelf: 'flex-start' },
  more: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
});
