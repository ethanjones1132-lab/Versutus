import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, Platform, RefreshControl, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BotAvatar, GroupAvatar } from '@/components/chat/bot-avatar';
import { PulsingDot, statusColor } from '@/components/connection-badge';
import { Button, EmptyState, Icon, PressableScale, Skeleton, Text, TextField } from '@/components/ui';
import { BACKEND_FILTER_SLOT_HEIGHT, BackendFilterRow } from '@/components/ui/backend-filter-row';
import { Radius, Spacing } from '@/constants/tokens';
import { useNow } from '@/hooks/use-now';
import { useScrollClamp } from '@/hooks/use-scroll-clamp';
import { useTokens } from '@/hooks/use-tokens';
import type { BotState } from '@/lib/activity/bot-state';
import {
  botInventoryAvailable,
  botRowSubtitle,
  filterRosterRows,
  rosterCapabilityNotes,
  rosterEmptyView,
  subscribeBotInventoryAvailable,
  type PublicBot,
  type RosterRow,
} from '@/lib/gateway/bots';
import { useStageHold } from '@/lib/stage/use-stage-hold';
import { lastSeenLine } from '@/lib/gateway/roster-gaps';
import { filterGroupRooms, groupMemberLine, type BotGroupRoom } from '@/lib/gateway/groups';
import { humanizeGatewayError } from '@/lib/gateway/error-humanizer';
import { filterRosterBots, rosterBackendFilters } from '@/lib/gateway/roster-filter';
import { groupRosterRows } from '@/lib/gateway/roster-sections';
import { botReportedRoutable } from '@/lib/gateway/roster-tap';
import type { ConnectionStatus } from '@/lib/gateway/types';
import { haptics } from '@/lib/haptics';
import { gateLineFor } from '@/lib/home/greeting';
import { TAB_ROSTER_BASE_PADDING, tabContentPaddingBottom } from '@/lib/motion/tab-insets';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';

import { BotCard, NewBotCard } from './bot-card';
import { DefaultBotCard } from './default-bot-card';

/** What the page says when a re-read failed and the last list is still up. */
function staleListLine(error: string | undefined): string {
  const cause = error ? humanizeGatewayError(error).cause : undefined;
  return cause === 'Your PC did not answer.'
    ? `${cause} Showing the last list.`
    : 'Could not refresh. Showing the last list.';
}

export type BotsPageProps = {
  rows: RosterRow[];
  /** The Bot Chat opens on. It has the wide card, unless the list is searched or filtered. */
  defaultBotId?: string;
  /** What each Bot is doing; a Bot without one is ready. */
  states?: ReadonlyMap<string, BotState>;
  /** The page is in front. Its live stone and its clock run only then. */
  active?: boolean;
  loading?: boolean;
  error?: string;
  /** This Gate's Bots have been read in full once, so no late chip is coming. */
  rosterRead?: boolean;
  /**
   * Whether the gateway is connected — the roster read is gated on a live
   * connection, so `false` means the read has not run. The footer must then
   * wait for it instead of reporting a count nobody measured.
   */
  connected: boolean;
  /** Gate-owned group rooms; absent on gateways that do not advertise them. */
  groups?: BotGroupRoom[];
  /** Why the rooms are old or unread. A rooms blip must not look like the Bots failed. */
  groupsError?: string;
  /** Rooms were read once, so a failed re-read still has a list to show. */
  groupsHeld?: boolean;
  gatewayName?: string;
  status?: ConnectionStatus;
  /** Opens the Gate's own screen from the line that says it is not connected. */
  onGatePress?: () => void;
  onSelectConfigurable: () => void;
  onSelectBot: (bot: PublicBot) => void;
  /** Everything about a Bot. Also what pressing one that needs setup opens, since the fix is there. */
  onBotDetail?: (bot: PublicBot) => void;
  /** Absent where a call cannot start. */
  onCallBot?: (bot: PublicBot) => void;
  onSelectGroup?: (group: BotGroupRoom) => void;
  onGroupDetail?: (group: BotGroupRoom) => void;
  /** Present only when this Gate can create Bots. */
  onNewAgent?: () => void;
  /** Whether this Gate can manage Bots and host rooms; each one missing is explained in a line. */
  canManageAgents?: boolean;
  canHostGroups?: boolean;
  /** Re-reads the Bots and rooms. Absent while there is nothing to read from. */
  onRefresh?: () => Promise<void> | void;
};

type PageItem =
  | { key: string; kind: 'default'; bot: PublicBot }
  | { key: string; kind: 'cards'; bots: PublicBot[]; empty: 'new' | 'space' | null }
  | { key: string; kind: 'group'; group: BotGroupRoom; showSectionLabel: boolean }
  | { key: string; kind: 'direct' }
  | { key: string; kind: 'unset'; count: number }
  | { key: string; kind: 'unset-bot'; bot: PublicBot };

const PAGE_INSET = Spacing.four - 4;
const NO_STATES: ReadonlyMap<string, BotState> = new Map();
/** From this text size a name no longer fits half the screen. */
const ONE_COLUMN_FROM = 1.5;

/** A room, or a Bot that needs setup: who it is, and one line about it. */
function PageRow({
  leading,
  title,
  subtitle,
  attention = false,
  onPress,
  onLongPress,
}: {
  leading: React.ReactNode;
  title: string;
  subtitle: string;
  attention?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
}) {
  const felt = (act: (() => void) | undefined) =>
    act
      ? async () => {
          await haptics.selection();
          act();
        }
      : undefined;
  return (
    <PressableScale
      onPress={felt(onPress)}
      onLongPress={felt(onLongPress)}
      disabled={!onPress && !onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${subtitle}`}
      style={styles.row}>
      {leading}
      <View style={styles.rowText}>
        <Text variant="callout" numberOfLines={1} style={styles.rowName}>
          {title}
        </Text>
        <Text variant="caption" color={attention ? 'statusConnecting' : 'secondary'} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
    </PressableScale>
  );
}

function BotsPageImpl({
  rows,
  defaultBotId,
  states = NO_STATES,
  active = true,
  loading = false,
  error,
  rosterRead = false,
  connected,
  groups = [],
  groupsError: roomsFailed,
  groupsHeld = false,
  gatewayName,
  status,
  onGatePress,
  onSelectConfigurable,
  onSelectBot,
  onBotDetail,
  onCallBot,
  onSelectGroup,
  onGroupDetail,
  onNewAgent,
  canManageAgents = false,
  canHostGroups = false,
  onRefresh,
}: BotsPageProps) {
  const [query, setQuery] = useState('');
  // The backend chip a user picked, remembered with the gateway it was picked on: a
  // different gateway reads as "All" without resetting state in an effect.
  const [backendSelection, setBackendSelection] = useState<{ gateway: typeof gatewayName; runtime: string | null }>(
    () => ({ gateway: gatewayName, runtime: null }),
  );
  const [refreshing, setRefreshing] = useState(false);
  // Shut on first paint: the first screen belongs to the Bots that can take work.
  const [unsetExpanded, setUnsetExpanded] = useState(false);
  const tokens = useTokens();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const columns = fontScale >= ONE_COLUMN_FROM ? 1 : 2;
  // "12 min ago" has to keep up while the page is being looked at.
  const now = useNow(30_000, active);
  const stageHold = useStageHold(active);
  const list = useRef<FlatList<PageItem>>(null);
  const scrollTo = useCallback((offset: number) => list.current?.scrollToOffset({ offset, animated: false }), []);
  // A client with no roster call answers `[]`, which must read as "cannot say"
  // and never as "no Bots" (see rosterEmptyView).
  const inventoryAvailable = useSyncExternalStore(
    subscribeBotInventoryAvailable,
    botInventoryAvailable,
    botInventoryAvailable,
  );

  const backendFilters = rosterBackendFilters(rows.flatMap((row) => row.kind === 'bot' ? [row.bot] : []));
  const activeRuntime =
    backendSelection.gateway === gatewayName &&
    backendFilters.length > 1 &&
    backendFilters.some((filter) => filter.id === backendSelection.runtime)
      ? backendSelection.runtime
      : null;
  const selectRuntime = (runtime: string | null) => setBackendSelection({ gateway: gatewayName, runtime });
  // The chips' place is given up once none can arrive late, at a moment when
  // nothing is under a finger. It stays given up until another Gate is read.
  const [stripGone, setStripGone] = useState(false);
  const eligible = rosterRead && backendFilters.length < 2;
  if (stripGone && !eligible) setStripGone(false);
  // Where the finger and the list are is kept in refs: a touch must not redraw the page.
  const touched = useRef(false);
  const dragged = useRef(false);
  const away = useRef(false);
  const giveUpStrip = useCallback(() => {
    if (stripGone || !eligible) return;
    if (touched.current || dragged.current || away.current) return;
    setStripGone(true);
  }, [eligible, stripGone]);
  useEffect(() => giveUpStrip(), [giveUpStrip]);
  const moved = useCallback(
    (offset: number) => {
      away.current = offset > 0;
      giveUpStrip();
    },
    [giveUpStrip],
  );
  const clamp = useScrollClamp({ scrollTo, onMoved: moved });
  const touchEnded = () => {
    touched.current = false;
    giveUpStrip();
  };

  // The spinner holds for a beat even on fast reads so the gesture always
  // feels acknowledged — same floor as the thread surface's refresh.
  const handleRefresh = onRefresh
    ? () => {
        setRefreshing(true);
        const started = Date.now();
        void Promise.resolve(onRefresh())
          .catch(() => undefined)
          .finally(() => {
            const elapsed = Date.now() - started;
            setTimeout(() => setRefreshing(false), elapsed < 400 ? 400 - elapsed : 0);
          });
      }
    : undefined;

  const renderItem = useCallback(
    ({ item }: { item: PageItem }) => {
      switch (item.kind) {
        case 'default':
          return (
            <DefaultBotCard
              bot={item.bot}
              state={states.get(item.bot.id)}
              now={now}
              active={active}
              onOpen={onSelectBot}
              onDetail={onBotDetail}
              onCall={onCallBot}
            />
          );
        case 'cards':
          return (
            <View testID="bot-row" style={styles.cards}>
              {item.bots.map((bot) => (
                <BotCard
                  key={bot.id}
                  bot={bot}
                  state={states.get(bot.id)}
                  now={now}
                  onOpen={onSelectBot}
                  onDetail={onBotDetail}
                />
              ))}
              {item.empty === 'new' && onNewAgent ? <NewBotCard onPress={onNewAgent} /> : null}
              {item.empty === 'space' ? <View style={styles.space} /> : null}
            </View>
          );
        case 'group':
          return (
            <View>
              {item.showSectionLabel ? (
                <Text variant="callout" color="secondary" style={styles.sectionLabel}>
                  Groups
                </Text>
              ) : null}
              <PageRow
                title={item.group.name}
                subtitle={groupMemberLine(item.group)}
                leading={<GroupAvatar memberIds={item.group.memberIds} size={44} />}
                onPress={onSelectGroup ? () => onSelectGroup(item.group) : undefined}
                onLongPress={onGroupDetail ? () => onGroupDetail(item.group) : undefined}
              />
            </View>
          );
        case 'direct':
          return (
            <PageRow
              title="Direct chat"
              subtitle="Talk to any model, no Bot in between"
              leading={
                <View style={[styles.tile, { backgroundColor: tokens.accentMuted }]}>
                  <Icon name={{ ios: 'bubble.left', android: 'chat_bubble', web: 'chat_bubble' }} size={20} color="accent" />
                </View>
              }
              onPress={onSelectConfigurable}
            />
          );
        case 'unset':
          return (
            <PressableScale
              onPress={async () => {
                await haptics.selection();
                setUnsetExpanded((open) => !open);
              }}
              accessibilityRole="button"
              accessibilityState={{ expanded: unsetExpanded }}
              accessibilityLabel={`${item.count} not set up yet. ${unsetExpanded ? 'Hide them' : 'Show them'}.`}
              style={styles.row}>
              <View style={[styles.tile, { backgroundColor: tokens.backgroundRaised }]}>
                <Icon
                  name={
                    unsetExpanded
                      ? { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
                      : { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }
                  }
                  size={20}
                  color="textSecondary"
                />
              </View>
              <View style={styles.rowText}>
                <Text variant="callout" numberOfLines={1} style={styles.rowName}>
                  {`${item.count} not set up yet`}
                </Text>
                <Text variant="caption" color="secondary" numberOfLines={1}>
                  {unsetExpanded ? 'Hide them' : 'Show them and what each one needs'}
                </Text>
              </View>
            </PressableScale>
          );
        case 'unset-bot':
          return (
            <PageRow
              title={item.bot.displayName}
              subtitle={botRowSubtitle(item.bot)}
              attention
              leading={<BotAvatar botId={item.bot.id} name={item.bot.displayName} size={44} attention />}
              onPress={onBotDetail ? () => onBotDetail(item.bot) : undefined}
            />
          );
      }
    },
    [active, now, onBotDetail, onCallBot, onGroupDetail, onNewAgent, onSelectBot, onSelectConfigurable, onSelectGroup, states, tokens.accentMuted, tokens.backgroundRaised, unsetExpanded],
  );

  if (loading && rows.length <= 1) {
    return (
      <View style={styles.pad} testID="bots-loading">
        <Skeleton width="100%" height={48} radius={24} />
        <Skeleton width="100%" height={210} radius={26} style={styles.gap} />
        <View style={[styles.cards, styles.gap]}>
          <View style={styles.space}>
            <Skeleton width="100%" height={172} radius={26} />
          </View>
          <View style={styles.space}>
            <Skeleton width="100%" height={172} radius={26} />
          </View>
        </View>
      </View>
    );
  }

  const searching = query.trim().length > 0;
  const whole = !searching && activeRuntime === null;
  const visibleRows = filterRosterRows(filterRosterBots(rows, activeRuntime), query);
  const visibleGroups = filterGroupRooms(groups, query);
  const visibleBotCount = visibleRows.filter((row) => row.kind === 'bot').length;
  const totalBotCount = rows.filter((row) => row.kind === 'bot').length;
  const readyBotCount = rows.filter((row) => row.kind === 'bot' && botReportedRoutable(row.bot) && states.get(row.bot.id)?.kind !== 'down').length;
  const emptyView = rosterEmptyView({
    totalBotRows: totalBotCount,
    visibleBotRows: visibleBotCount,
    visibleGroups: visibleGroups.length,
    query,
    error,
    connected,
    inventoryAvailable,
  });
  // One line for a re-read that failed with a list still on screen; with none
  // held, the empty state below says why.
  const stale = (error && totalBotCount > 0) || (roomsFailed && groupsHeld);
  const groupsError =
    emptyView.kind !== 'load-failed' ? (stale ? staleListLine(error) : roomsFailed) : undefined;
  // What this Gate cannot do is missing from "+", so it is said here.
  const capabilityNotes = rosterCapabilityNotes({
    hasBotManagement: canManageAgents,
    hasGroupRooms: canHostGroups,
  });
  const gateLine =
    !connected && gatewayName && status
      ? gateLineFor({ gatewayName, status, readyBots: readyBotCount, totalBots: totalBotCount, hermesDown: [...states.values()].some(state => state.kind === 'down') })
      : undefined;
  // An offline or failed-read line already says why the rows are old.
  const staleLine =
    error || gateLine ? null : lastSeenLine(rows.flatMap((row) => (row.kind === 'bot' ? [row.bot] : [])));

  const sections = groupRosterRows(visibleRows);
  const botsIn = (shelf: RosterRow[]) => shelf.flatMap((row) => (row.kind === 'bot' ? [row.bot] : []));
  const ready = botsIn(sections.ready);
  const front = whole ? ready.find((bot) => bot.id === defaultBotId) : undefined;
  const cast = front ? ready.filter((bot) => bot !== front) : ready;
  const direct = !searching && rows.some((row) => row.kind === 'configurable');

  // Only these rows are windowed: search, notes and empty states stay in the
  // header and footer. A search outranks the fold, because a match must never
  // sit behind a shut row.
  const items: PageItem[] = [];
  if (front) items.push({ key: `default:${front.id}`, kind: 'default', bot: front });
  for (let at = 0; at < cast.length; at += columns) {
    const bots = cast.slice(at, at + columns);
    const short = bots.length < columns;
    items.push({
      key: `cards:${bots[0].id}`,
      kind: 'cards',
      bots,
      empty: !short ? null : whole && onNewAgent ? 'new' : 'space',
    });
  }
  visibleGroups.forEach((group, index) =>
    items.push({ key: `group:${group.id}`, kind: 'group', group, showSectionLabel: index === 0 }),
  );
  if (direct) items.push({ key: 'direct', kind: 'direct' });
  if (sections.unset.length > 0 && !searching) {
    items.push({ key: 'unset-bots', kind: 'unset', count: sections.unset.length });
  }
  if (searching || unsetExpanded) {
    for (const bot of botsIn(sections.unset)) items.push({ key: `unset:${bot.id}`, kind: 'unset-bot', bot });
  }

  return (
    <FlatList<PageItem>
      {...SCROLL_FADE}
      {...stageHold}
      ref={list}
      onScroll={(event) => {
        clamp.onScroll(event);
        away.current = event.nativeEvent.contentOffset.y > 0;
        stageHold.onScroll();
      }}
      onScrollBeginDrag={() => {
        dragged.current = true;
        stageHold.onScrollBeginDrag();
      }}
      onScrollEndDrag={() => {
        dragged.current = false;
        stageHold.onScrollEndDrag();
        giveUpStrip();
      }}
      onMomentumScrollEnd={() => {
        stageHold.onMomentumScrollEnd();
        giveUpStrip();
      }}
      onTouchStart={() => {
        touched.current = true;
      }}
      onTouchEnd={touchEnded}
      onTouchCancel={touchEnded}
      scrollEventThrottle={16}
      onLayout={clamp.onLayout}
      onContentSizeChange={clamp.onContentSizeChange}
      data={items}
      keyExtractor={(item) => item.key}
      renderItem={renderItem}
      ItemSeparatorComponent={Gap}
      contentContainerStyle={[styles.pad, { paddingBottom: tabContentPaddingBottom({ platform: Platform.OS, insetBottom: insets.bottom, base: TAB_ROSTER_BASE_PADDING }) }]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      removeClippedSubviews
      initialNumToRender={8}
      maxToRenderPerBatch={8}
      windowSize={5}
      refreshControl={
        handleRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={tokens.accent}
            colors={[tokens.accent]}
            progressBackgroundColor={tokens.backgroundElevated}
          />
        ) : undefined
      }
      ListHeaderComponent={
        <View>
          {gateLine && status ? (
            <PressableScale
              onPress={onGatePress}
              disabled={!onGatePress}
              hitSlop={8}
              accessibilityRole={onGatePress ? 'button' : undefined}
              accessibilityLabel={onGatePress ? `${gateLine}. Open gateway settings.` : gateLine}
              style={styles.gateLine}>
              <PulsingDot
                color={statusColor(tokens, status)}
                active={status === 'connecting' || status === 'reconnecting'}
              />
              <Text variant="caption" color="secondary" style={styles.gateText}>
                {gateLine}
              </Text>
            </PressableScale>
          ) : null}
          {rows.length > 1 ? (
            <TextField
              value={query}
              onChangeText={setQuery}
              placeholder="Search Bots and groups"
              returnKeyType="search"
              style={[styles.search, stripGone && styles.searchAlone, { backgroundColor: tokens.stageGlass, borderTopColor: tokens.specular }]}
            />
          ) : null}
          {staleLine ? (
            <Text variant="caption" color="secondary" style={styles.error}>
              {staleLine}
            </Text>
          ) : null}
          {groupsError ? (
            <Text variant="caption" color="secondary" style={styles.error}>
              {groupsError}
            </Text>
          ) : null}
          {groupsError && handleRefresh ? (
            <Button label="Retry" variant="ghost" size="sm" onPress={handleRefresh} />
          ) : null}
          {/* The chips are drawn once two runtimes are known, but their place is
              held from the first paint, so none that arrives late pushes a card
              out from under a finger (VS-135). */}
          {stripGone ? null : (
            <View style={styles.backendFilterSlot} testID="roster-backend-filter-slot">
              {backendFilters.length > 1 ? (
                <BackendFilterRow
                  filters={backendFilters}
                  selected={activeRuntime}
                  onSelect={(runtime) => selectRuntime(runtime ?? null)}
                  accessibilityLabel="Filter Bots by backend"
                  oneLineInset={PAGE_INSET}
                />
              ) : null}
            </View>
          )}
        </View>
      }
      ListFooterComponent={
        <View>
          {emptyView.kind === 'load-failed' ? (
            <EmptyState
              icon={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }}
              title="Couldn't load your Bots"
              description={humanizeGatewayError(emptyView.reason).cause}
              actionLabel="Retry"
              onAction={handleRefresh}
            />
          ) : null}
          {emptyView.kind === 'waiting' ? (
            <EmptyState
              icon={{ ios: 'clock', android: 'schedule', web: 'schedule' }}
              title="Connecting…"
              description="Your Bots will appear when the gateway is online."
            />
          ) : null}
          {emptyView.kind === 'zero-bots' ? (
            <EmptyState
              icon={{ ios: 'person.crop.circle', android: 'person', web: 'person' }}
              title="No Bots yet"
              description="Bots on this gateway appear here."
              actionLabel={onNewAgent ? 'New Bot' : undefined}
              onAction={onNewAgent}
            />
          ) : null}
          {emptyView.kind === 'uninventoried' ? (
            <EmptyState
              icon={{ ios: 'questionmark.circle', android: 'help', web: 'help' }}
              title="Bots aren't available here"
              description="This gateway doesn't provide a Bot list."
            />
          ) : null}
          {emptyView.kind === 'no-match' ? (
            <EmptyState
              icon={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              title={`No Bots match "${emptyView.query}"`}
              description="Try another name."
              actionLabel="Clear search"
              onAction={() => setQuery('')}
            />
          ) : null}
          {capabilityNotes.map((note) => (
            <Text key={note} variant="caption" color="tertiary" style={styles.capability}>
              {note}
            </Text>
          ))}
        </View>
      }
    />
  );
}

function Gap() {
  return <View style={styles.between} />;
}

export const BotsPage = memo(BotsPageImpl);
BotsPage.displayName = 'BotsPage';

const styles = StyleSheet.create({
  pad: { paddingHorizontal: PAGE_INSET, paddingTop: Spacing.two, paddingBottom: Spacing.five },
  gateLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    alignSelf: 'flex-start',
    minHeight: 28,
    marginBottom: Spacing.two,
    paddingHorizontal: Spacing.one,
  },
  gateText: { flexShrink: 1 },
  search: {
    marginBottom: Spacing.three,
    minHeight: 48,
    borderRadius: Radius.full,
    borderWidth: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  // With no chips under it, the gap to the first card is the one between cards.
  searchAlone: { marginBottom: 10 },
  // minHeight, not height: chips at the largest text sizes may still grow.
  backendFilterSlot: { minHeight: BACKEND_FILTER_SLOT_HEIGHT },
  cards: { flexDirection: 'row', gap: 10 },
  space: { flex: 1 },
  between: { height: 10 },
  sectionLabel: { marginTop: Spacing.three, marginBottom: Spacing.one, paddingHorizontal: Spacing.one },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 2,
    minHeight: 64,
    paddingHorizontal: Spacing.one,
    borderRadius: Radius.lg,
  },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  rowName: { fontSize: 16, lineHeight: 21 },
  tile: { width: 44, height: 44, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  gap: { marginTop: Spacing.three },
  error: { marginBottom: Spacing.two },
  capability: { marginTop: Spacing.three, paddingHorizontal: Spacing.one },
});
