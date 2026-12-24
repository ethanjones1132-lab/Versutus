import { DrawerContentScrollView, useDrawerStatus, type DrawerContentComponentProps } from 'expo-router/drawer';
import { useRouter, type Href } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { VersutusMark } from '@/components/brand/versutus-mark';
import { chatKey, type ChatRowState } from '@/components/chat/chat-row';
import { statusLabel } from '@/components/connection-badge';
import { DrawerBots, type DrawerBot, type TeamNote, type TeamNoteRetry } from '@/components/nav/drawer-bots';
import { DrawerChats } from '@/components/nav/drawer-chats';
import { DrawerFoot, type DrawerPlace } from '@/components/nav/drawer-foot';
import { Icon, PressableScale, Text } from '@/components/ui';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useAllChats } from '@/hooks/use-all-chats';
import { useGatewayTurns } from '@/hooks/use-gateway-turns';
import { useTokens } from '@/hooks/use-tokens';
import { botStates } from '@/lib/activity/bot-state';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import type { AllChat } from '@/lib/gateway/all-chats';
import { drawerBots } from '@/lib/gateway/bot-home';
import { togglePin, useBotHome, useBotHomeAsked, useEverPinned } from '@/lib/gateway/bot-home-store';
import type { PublicBot } from '@/lib/gateway/bots';
import { gatewayName } from '@/lib/gateway/gateway-name';
import type { AgentQuestion } from '@/lib/gateway/questions';
import { haptics } from '@/lib/haptics';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

type NavHref = '/council' | '/runs' | '/gateway/spend' | '/gateway/settings' | '/gateway/setup';
type NavPresses = Record<NavHref, () => void>;

/** The places in the foot, and where each one goes. */
const PLACES: { place: DrawerPlace; href: NavHref }[] = [
  { place: 'council', href: '/council' },
  { place: 'runs', href: '/runs' },
  { place: 'usage', href: '/gateway/spend' },
  { place: 'settings', href: '/gateway/settings' },
];

export type TeammateOpenOutcome = { ok: true } | { ok: false; reason: string };

/**
 * Open a teammate's chat, and report whether the drawer may let go of the
 * screen. The open is awaited FIRST: closing the drawer and pushing `/chat`
 * before it answered left a failed tap on the previous Bot's chat with nothing
 * said about it. `openBot` answers `false` for a refusal it handled itself (a
 * gateway that does not expose bots, a session list that came back empty), so
 * that is a failure too and not only a thrown one.
 */
export async function openTeammateChat(
  bot: DrawerBot,
  openBot: (botId: string) => Promise<boolean>,
  onOpened: (botId: string) => void,
): Promise<TeammateOpenOutcome> {
  try {
    if (!(await openBot(bot.id))) return { ok: false, reason: `Couldn't open ${bot.displayName}.` };
  } catch {
    // The reason is the provider's own, already on its status line.
    return { ok: false, reason: `Couldn't open ${bot.displayName}.` };
  }
  // Outside the try on purpose: the Bot IS open by now, so a throw from asking
  // the Chat surface for it must not be reported as a failed open — the session
  // has already switched underneath the operator.
  onOpened(bot.id);
  return { ok: true };
}

/**
 * How long a line about one press stays under the Bots. Long enough to read and
 * act on; short enough that it does not outlive the moment and read as a fact
 * about the team.
 */
export const DRAWER_TEAM_NOTE_TTL_MS = 10_000;

/** How far a chat row reaches left of its words (chat-row.tsx). */
const ROW_OVERHANG = 12;
/** The same dissolve the pages use (Android), over the last 40 above the foot. */
const LIST_FADE = { start: 0, end: 40 };

const NO_QUESTIONS: readonly AgentQuestion[] = [];
/** Nothing to draw while the roster belongs to another gateway. */
const NO_BOTS: readonly PublicBot[] = [];
/** A few points of light in the lamp, placed once. Fractions of the window. */
const MOTES = [
  [0.29, 0.115, 5],
  [0.69, 0.14, 4],
  [0.21, 0.37, 4],
  [0.45, 0.27, 5],
  [0.8, 0.22, 3],
] as const;

/**
 * The room behind the page: the house violet pooling from above, painted by the
 * phone itself and as wide as the window, so it shows around the page too.
 * Memoised on the window: nothing the gateway says can move it.
 */
const DrawerLight = memo(function DrawerLight({ width, height }: { width: number; height: number }) {
  const tokens = useTokens();
  return (
    <View
      pointerEvents="none"
      style={[
        styles.lamp,
        { width, backgroundColor: tokens.background },
        glow(
          `radial-gradient(120% 62% at 62% -6%, ${hexAlpha(tokens.accentDeep, 0.5)} 0%, ${hexAlpha(tokens.accentDeep, 0.22)} 34%, ${hexAlpha(tokens.accentDeep, 0)} 100%)`,
        ),
      ]}>
      {MOTES.map(([x, y, size]) => (
        <View
          key={`${x}-${y}`}
          style={[
            styles.mote,
            { left: x * width, top: y * height, width: size, height: size, backgroundColor: hexAlpha(tokens.accent, 0.45) },
          ]}
        />
      ))}
    </View>
  );
});

/** The mark, and the way to every chat. */
const BrandRow = memo(function BrandRow({ onSearch }: { onSearch: () => void }) {
  const tokens = useTokens();
  return (
    <View style={styles.brand}>
      <VersutusMark size={30} />
      <Text variant="title" numberOfLines={1} style={styles.wordmark}>
        Versutus
      </Text>
      <PressableScale
        onPress={async () => {
          await haptics.selection();
          onSearch();
        }}
        accessibilityRole="button"
        accessibilityLabel="Find a chat"
        style={[styles.round, { backgroundColor: tokens.stageGlass }]}>
        <Icon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={21} color="textPrimary" />
      </PressableScale>
    </View>
  );
});

/**
 * The drawer is the room behind the page: your pinned Bots, every chat by day,
 * the places the bottom tabs do not hold (Council, Runs, Usage, Settings), the
 * PC, and a new chat. Chat, Bots, Activity and Tools are the tabs (tab-bar.tsx),
 * which slide aside with the page.
 *
 * This component is the drawer's one unmemoised node, and that is the point:
 * it re-renders on every navigator state change and every gateway update, and
 * hands each piece below only what that piece draws. The drawer is mounted
 * beside every screen for the life of the app, so on the operator's phone all
 * of this work used to land on an OPEN_DRAWER, the one moment the slide
 * animation is trying to start.
 */
export function SideDrawerContent(props: DrawerContentComponentProps) {
  const router = useRouter();
  const drawerOpen = useDrawerStatus() === 'open';
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const {
    status,
    statusDetail,
    activeGateway,
    gateways,
    openBot,
    requestSurface,
    clearBot,
    pendingApprovals,
    pendingQuestions = NO_QUESTIONS,
    activityRunsForActiveGateway,
    selectSession,
    currentSessionId,
    selectedBotId,
  } = useGateway();
  // The navigator hands the drawer a fresh `props` object every time the drawer
  // state moves, and opening the drawer is one such move. The presses read it
  // from here instead of taking it as a dependency, so their own identity never
  // has to change — and with it, no row below has to redraw.
  const propsRef = useRef(props);
  useEffect(() => {
    propsRef.current = props;
  });
  const gatewayId = activeGateway?.id ?? null;
  const roster = useBotRoster();
  const { pins } = useBotHome(gatewayId);
  // Both asked for, so the hint never shows for a moment to someone who has pinned.
  const pinsAsked = useBotHomeAsked();
  const pinnedBefore = useEverPinned();
  // What a press just had to say. It names the gateway it is about, so A's
  // failed tap is never painted beside B's Bots.
  const [pressNote, setPressNote] = useState<(TeamNote & { gatewayId: string }) | null>(null);
  const [rereading, setRereading] = useState(false);
  // Presses already in flight read this once they resume. The open is checked
  // again after it resolves, which is the gap where a switch can land.
  const gatewayIdRef = useRef(gatewayId);
  useEffect(() => {
    gatewayIdRef.current = gatewayId;
  }, [gatewayId]);

  // The display boundary is gateway identity, decided during render rather than
  // in an effect: switching to B (or to no gateway) drops A's Bots in that very
  // render, before the shared roster's own effect has moved.
  const owned = gatewayId !== null && roster.gatewayId === gatewayId;
  const bots = owned ? roster.bots : NO_BOTS;
  const shown = useMemo(() => drawerBots({ pins, recents: [], bots }), [pins, bots]);
  const journal = useGatewayTurns(drawerOpen);
  const states = useMemo(
    () =>
      botStates({
        bots,
        runs: activityRunsForActiveGateway,
        turns: journal.turns ?? [],
        questions: pendingQuestions,
        approvals: pendingApprovals,
        offline: status !== 'connected',
      }),
    [bots, activityRunsForActiveGateway, journal.turns, pendingQuestions, pendingApprovals, status],
  );
  const list = useAllChats(drawerOpen);
  const botNames = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.displayName])), [bots]);
  // Only what can be tied to one chat marks it; the rest is on the Bot's gem.
  const chatStates = useMemo(() => {
    const marked = new Map<string, ChatRowState>();
    const offline = status !== 'connected';
    for (const chat of list.chats) {
      const about = (item: { sessionId?: string; botId?: string | null }) =>
        item.sessionId === chat.id && (!item.botId || item.botId === chat.scope.botId);
      if (pendingQuestions.some(about)) marked.set(chatKey(chat), 'waiting');
      else if (!offline && journal.turns?.some((turn) => turn.status === 'running' && about(turn))) {
        marked.set(chatKey(chat), 'working');
      }
    }
    return marked;
  }, [list.chats, pendingQuestions, journal.turns, status]);
  const openChatRow = list.chats.find(
    (chat) => chat.id === currentSessionId && (chat.scope.botId ?? '') === (selectedBotId ?? ''),
  );
  // A held chat belongs to the open drawer of the PC it was held on.
  const [heldOn, setHeldOn] = useState<{ gatewayId: string; key: string } | null>(null);
  if (heldOn && (!drawerOpen || heldOn.gatewayId !== gatewayId)) setHeldOn(null);
  const heldKey = heldOn && drawerOpen && heldOn.gatewayId === gatewayId ? heldOn.key : null;
  const hold = useCallback(
    (key: string | null) => setHeldOn(key && gatewayId !== null ? { gatewayId, key } : null),
    [gatewayId],
  );

  // The press speaks first; a roster that could not be read says so for as long
  // as it is true.
  const note: TeamNote | null =
    pressNote !== null && pressNote.gatewayId === gatewayId
      ? pressNote
      : owned && roster.error && !rereading
        ? { message: "Couldn't refresh your team", retry: { kind: 'read' } }
        : null;

  // Keyed on the note itself: a second one replaces the first and starts its
  // own ten seconds.
  useEffect(() => {
    if (pressNote === null) return;
    const timer = setTimeout(() => setPressNote(null), DRAWER_TEAM_NOTE_TTL_MS);
    return () => clearTimeout(timer);
  }, [pressNote]);

  const go = useCallback(
    (href: NavHref) => {
      propsRef.current.navigation.closeDrawer();
      router.push(href);
    },
    [router],
  );

  // One press per destination, made once, so the rows can hold them for the
  // life of the drawer.
  const presses = useMemo<NavPresses>(
    () => ({
      '/council': () => go('/council'),
      '/runs': () => go('/runs'),
      '/gateway/spend': () => go('/gateway/spend'),
      '/gateway/settings': () => go('/gateway/settings'),
      '/gateway/setup': () => go('/gateway/setup'),
    }),
    [go],
  );
  const places = useMemo(
    () => Object.fromEntries(PLACES.map(({ place, href }) => [place, presses[href]])) as Record<DrawerPlace, () => void>,
    [presses],
  );
  const openGate = useCallback(() => presses['/gateway/setup'](), [presses]);

  // The chats page: everything, or with the search field ready.
  const allChats = useCallback(() => {
    propsRef.current.navigation.closeDrawer();
    router.push('/chats' as Href);
  }, [router]);
  const findChat = useCallback(() => {
    propsRef.current.navigation.closeDrawer();
    router.push('/chats?search=1' as Href);
  }, [router]);

  const openChat = useCallback(
    async (chat: AllChat) => {
      const pressedOn = gatewayIdRef.current;
      let opened: boolean | void;
      try {
        // A gateway that names no backend, with no Bot on either side, has no
        // scope to move to; an empty one would be stored as the PC's backend.
        const nowhere = !chat.scope.backendId && !chat.scope.botId && !selectedBotId;
        opened = await selectSession(chat.id, nowhere ? undefined : chat.scope);
      } catch {
        opened = false;
      }
      // A switch meanwhile leaves nothing to report and nowhere to go.
      if (gatewayIdRef.current !== pressedOn) return true;
      if (opened !== true) return false;
      const { botId } = chat.scope;
      requestSurface(botId ? { kind: 'bot', botId } : { kind: 'configurable' });
      propsRef.current.navigation.closeDrawer();
      router.push('/chat');
      return true;
    },
    [selectSession, selectedBotId, requestSurface, router],
  );

  const openTeammate = useCallback(
    async (bot: DrawerBot) => {
      // A press that began on A's row can reach here after the switch: the
      // drawer moved on, so the row no longer exists and its Bot is not B's to
      // open. Nothing is reported either — there is no B row to report about.
      // Checked again after the open: the await is the gap where the operator
      // can switch, and a success must not then surface A's Bot under B.
      const pressedOn = gatewayId;
      if (pressedOn === null || gatewayIdRef.current !== pressedOn) return;
      const outcome = await openTeammateChat(bot, openBot, (botId) => {
        if (gatewayIdRef.current !== pressedOn) return;
        requestSurface({ kind: 'bot', botId });
      });
      if (gatewayIdRef.current !== pressedOn) return;
      if (!outcome.ok) {
        // The drawer stays open: a failed tap used to leave the operator on the
        // previous Bot's chat with nothing said. The line carries the Bot so
        // "Try again" is the same open, not a guess. Named for the gateway whose
        // row was pressed, so a switch does not carry the complaint along.
        setPressNote({ gatewayId: pressedOn, message: outcome.reason, retry: { kind: 'open', bot } });
        return;
      }
      // A Bot that opened is the end of any earlier complaint about one that
      // did not, wherever this drawer currently sits.
      setPressNote(null);
      propsRef.current.navigation.closeDrawer();
      router.push('/chat');
    },
    [gatewayId, openBot, requestSurface, router],
  );

  // The roster's ids as last drawn, read by a hold so that the hold's own
  // identity never has to change with them.
  const rosterIdsRef = useRef<string[] | undefined>(undefined);
  useEffect(() => {
    rosterIdsRef.current = owned && roster.inventoryLoaded ? bots.map((bot) => bot.id) : undefined;
  });
  const holdBot = useCallback(
    async (botId: string) => {
      if (gatewayId === null || gatewayIdRef.current !== gatewayId) return;
      const outcome = await togglePin(gatewayId, botId, rosterIdsRef.current);
      setPressNote(
        outcome === 'full'
          ? { gatewayId, message: 'You can pin four Bots. Unpin one first.' }
          : outcome === 'failed'
            ? { gatewayId, message: "This phone couldn't save your pins." }
            : null,
      );
    },
    [gatewayId],
  );

  // One line, two retries: the read re-reads the roster; a failed tap re-opens
  // the Bot it names. Both clear the line first so a second attempt is not
  // painted under the first attempt's verdict.
  const { refresh } = roster;
  const retryNote = useCallback(
    async (retry: TeamNoteRetry) => {
      setPressNote(null);
      if (retry.kind === 'open') return openTeammate(retry.bot);
      setRereading(true);
      await refresh();
      setRereading(false);
    },
    [openTeammate, refresh],
  );

  // A fresh conversation with no Bot in between — the drawer's first answer
  // to "I want to ask something", the way every assistant's sidebar opens.
  const startNewChat = useCallback(() => {
    propsRef.current.navigation.closeDrawer();
    router.push('/chat');
    clearBot();
    requestSurface({ kind: 'configurable' });
  }, [clearBot, requestSurface, router]);

  const gateName = activeGateway ? gatewayName(activeGateway) : undefined;
  const gateSubtitle =
    status === 'connected'
      ? statusLabel(status)
      : gateways.length === 0
        ? 'No gateway yet'
        : statusDetail || statusLabel(status);
  // A short window or large text has no room for a foot that stays put.
  const footScrolls = window.height < 560 || window.fontScale > 1.5;
  const foot = (
    <View style={heldKey ? styles.far : undefined} pointerEvents={heldKey ? 'none' : 'auto'}>
      <DrawerFoot
        status={status}
        gateName={gateName}
        gateSubtitle={gateSubtitle}
        bottomInset={insets.bottom}
        places={places}
        onOpenGate={openGate}
        onStartChat={startNewChat}
      />
    </View>
  );
  return (
    <BotFigureAnimationProvider active={drawerOpen}>
    <View
      accessibilityElementsHidden={!drawerOpen}
      importantForAccessibility={drawerOpen ? 'auto' : 'no-hide-descendants'}
      style={styles.root}>
      <DrawerLight width={window.width} height={window.height} />
      <DrawerContentScrollView
        {...props}
        // The rows dissolve into the foot; a foot that scrolls with them needs none.
        fadingEdgeLength={footScrolls ? undefined : LIST_FADE}
        contentContainerStyle={[styles.scroll, { paddingTop: Math.max(insets.top, 12) + 16 }]}
        style={styles.scrollView}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <Pressable accessible={false} onPress={heldKey ? () => hold(null) : undefined}>
          <View style={heldKey ? styles.far : undefined} pointerEvents={heldKey ? 'none' : 'auto'}>
            <BrandRow onSearch={findChat} />
            <DrawerBots
              bots={shown.pinned}
              hint={shown.hint}
              teach={pinsAsked && !pinnedBefore}
              states={states}
              note={note}
              onPressBot={openTeammate}
              onHoldBot={holdBot}
              onRetry={retryNote}
            />
          </View>
          {gatewayId !== null ? (
            <DrawerChats
              open={drawerOpen}
              gatewayId={gatewayId}
              list={list}
              states={chatStates}
              botNames={botNames}
              openKey={openChatRow ? chatKey(openChatRow) : undefined}
              heldKey={heldKey}
              onHeld={hold}
              onOpen={openChat}
              onAllChats={allChats}
            />
          ) : null}
        </Pressable>
        {footScrolls ? foot : null}
      </DrawerContentScrollView>
      {footScrolls ? null : foot}
    </View>
    </BotFigureAnimationProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingLeft: 20,
    paddingRight: 10,
  },
  lamp: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  mote: {
    position: 'absolute',
    borderRadius: 3,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 22,
    paddingRight: 4,
  },
  wordmark: {
    flex: 1,
    fontSize: 30,
    lineHeight: 36,
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Out by a row's overhang and padded back, so a lit or held row is not cut.
  scrollView: {
    flex: 1,
    marginLeft: -ROW_OVERHANG,
  },
  // The navigator's own scroll view pads start and end; these replace that.
  scroll: {
    paddingStart: 0,
    paddingEnd: 0,
    paddingLeft: ROW_OVERHANG,
    paddingBottom: 12,
  },
  far: {
    opacity: 0.3,
  },
});
