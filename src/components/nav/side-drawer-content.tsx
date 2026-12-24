import {
  DrawerContentScrollView,
  type DrawerContentComponentProps,
  useDrawerStatus,
} from 'expo-router/drawer';
import { useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { VersutusMark } from '@/components/brand/versutus-mark';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { PulsingDot, statusColor, statusLabel } from '@/components/connection-badge';
import { Icon, PressableScale, Text } from '@/components/ui';
import type { IconName } from '@/components/ui/Icon';
import { Palette, Radius, Spacing } from '@/constants/tokens';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useGatewayTurns } from '@/hooks/use-gateway-turns';
import { useTokens } from '@/hooks/use-tokens';
import { botStates, type BotState } from '@/lib/activity/bot-state';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { drawerBots } from '@/lib/gateway/bot-home';
import { togglePin, useBotHome } from '@/lib/gateway/bot-home-store';
import type { PublicBot } from '@/lib/gateway/bots';
import type { AgentQuestion } from '@/lib/gateway/questions';
import type { ConnectionStatus } from '@/lib/gateway/types';
import { haptics } from '@/lib/haptics';
import { readRecentBots } from '@/lib/gateway/shortcut-donation';
import { gatewayName } from '@/lib/gateway/gateway-name';

type NavHref = '/council' | '/runs' | '/gateway/spend' | '/gateway/settings' | '/gateway/setup';

/** One press per destination, created once and handed down whole. */
type NavPresses = Record<NavHref, () => void>;

type NavTarget = { title: string; href: NavHref; icon: IconName };

/** The places the four tabs do not hold. */
const LINKS: NavTarget[] = [
  {
    title: 'Council',
    href: '/council',
    icon: { ios: 'person.3', android: 'groups', web: 'groups' },
  },
  {
    title: 'Runs',
    href: '/runs',
    icon: { ios: 'clock.arrow.circlepath', android: 'history', web: 'history' },
  },
  {
    title: 'Spend',
    href: '/gateway/spend',
    icon: { ios: 'chart.bar', android: 'bar_chart', web: 'bar_chart' },
  },
];

const SETTINGS: NavTarget = {
  title: 'Settings',
  href: '/gateway/settings',
  icon: { ios: 'gearshape', android: 'settings', web: 'settings' },
};

/** What a press or a hold needs of a Bot. */
type DrawerBot = Pick<PublicBot, 'id' | 'displayName'>;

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
 * What a press on the line under the Bots does: re-read the roster, or re-open
 * the Bot whose tap failed. A refused pin has nothing to try again; its words
 * say what to do instead.
 */
type TeamNoteRetry = { kind: 'read' } | { kind: 'open'; bot: DrawerBot };
type TeamNote = { message: string; retry?: TeamNoteRetry };

/**
 * How long a line about one press stays under the Bots. Long enough to read and
 * act on; short enough that it does not outlive the moment and read as a fact
 * about the team.
 */
export const DRAWER_TEAM_NOTE_TTL_MS = 10_000;

const NO_QUESTIONS: readonly AgentQuestion[] = [];
/** Nothing to draw while the roster belongs to another gateway. */
const NO_BOTS: readonly PublicBot[] = [];

/**
 * The Bots last written to on this Gate. Read when the drawer opens, because
 * that is when a send since the last look would show.
 */
function useRecentBots(gatewayId: string | null, open: boolean): readonly string[] {
  const [recent, setRecent] = useState<{ gatewayId: string; ids: string[] } | null>(null);
  useEffect(() => {
    if (!gatewayId) return;
    let cancelled = false;
    void readRecentBots(gatewayId).then((ids) => {
      if (!cancelled) setRecent({ gatewayId, ids });
    });
    return () => {
      cancelled = true;
    };
  }, [gatewayId, open]);
  return recent !== null && recent.gatewayId === gatewayId ? recent.ids : NO_IDS;
}
const NO_IDS: readonly string[] = [];

/**
 * The drawer is part of the lit room: the house violet pools behind the mark
 * at the top, and the panel's leading edge catches a hairline of light.
 *
 * Memoised, and it takes no props: it reads nothing but the tokens, so neither
 * an OPEN_DRAWER nor a gateway update has any business redrawing two gradient
 * canvases while the slide animation is trying to start.
 */
const DrawerLight = memo(function DrawerLight() {
  const tokens = useTokens();
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height={260} style={styles.pool}>
        <Defs>
          <RadialGradient id={`pool-${id}`} cx="18%" cy="4%" rx="75%" ry="80%" fx="18%" fy="4%">
            <Stop offset="0" stopColor={tokens.accent} stopOpacity={0.34} />
            <Stop offset="0.5" stopColor={tokens.accentDeep} stopOpacity={0.1} />
            <Stop offset="1" stopColor={tokens.accentDeep} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height={260} fill={`url(#pool-${id})`} />
      </Svg>
      <Svg width={1} height="100%" style={styles.edge}>
        <Defs>
          <LinearGradient id={`edge-${id}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.14} />
            <Stop offset="0.45" stopColor="#FFFFFF" stopOpacity={0.04} />
            <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width={1} height="100%" fill={`url(#edge-${id})`} />
      </Svg>
    </View>
  );
});

/** The mark and the wordmark. Constant chrome: nothing below can move them. */
const BrandBlock = memo(function BrandBlock() {
  return (
    <View style={styles.brand}>
      <VersutusMark size={28} />
      <Text variant="title" style={styles.wordmark}>
        Versutus
      </Text>
    </View>
  );
});

/** The drawer's first answer to "I want to ask something", drawn once. */
const NewChatButton = memo(function NewChatButton({ onStart }: { onStart: () => void }) {
  const tokens = useTokens();
  return (
    <PressableScale
      onPress={async () => {
        await haptics.selection();
        onStart();
      }}
      accessibilityRole="button"
      accessibilityLabel="New chat"
      accessibilityHint="Talk to any model, no Bot in between"
      style={[styles.newChat, { backgroundColor: tokens.backgroundRaised, borderTopColor: tokens.specular }]}>
      <Icon
        name={{ ios: 'square.and.pencil', android: 'edit_square', web: 'edit_square' }}
        size={17}
        color="textPrimary"
      />
      <Text variant="callout" style={styles.newChatLabel}>
        New chat
      </Text>
    </PressableScale>
  );
});

/** One place to go. Memoised, so its press is one of the shared `presses`. */
const DrawerRow = memo(function DrawerRow({ title, icon, onPress }: Omit<NavTarget, 'href'> & { onPress: () => void }) {
  return (
    <PressableScale
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={styles.row}>
      <Icon name={icon} size={19} color="textSecondary" />
      <Text variant="callout" color="secondary" numberOfLines={1} style={styles.rowTitle}>
        {title}
      </Text>
    </PressableScale>
  );
});

/** Council, Runs and Spend. Nothing about them moves. */
const LinksSection = memo(function LinksSection({ presses }: { presses: NavPresses }) {
  return (
    <View style={styles.section}>
      {LINKS.map((item) => (
        <DrawerRow key={item.href} title={item.title} icon={item.icon} onPress={presses[item.href]} />
      ))}
    </View>
  );
});

const STATE_WORDS: Partial<Record<BotState['kind'], { shown: string; spoken: string }>> = {
  waiting: { shown: 'Waiting', spoken: ', waiting on you' },
  working: { shown: 'Working', spoken: ', working' },
  setup: { shown: 'Needs setup', spoken: ', needs setup' },
};

/** Only what a row says something about, so a change nobody sees redraws nothing. */
function shownState(state: BotState | undefined): BotState['kind'] | undefined {
  return state && STATE_WORDS[state.kind] ? state.kind : undefined;
}

/**
 * One Bot, as a stone in the pinned row or as a line under it. Its own memo
 * boundary, on names and words rather than the Bot itself: a change of state
 * redraws the one Bot it is about, and a roster read again redraws none.
 */
const DrawerBotButton = memo(function DrawerBotButton({
  botId,
  name,
  state,
  look,
  pinned,
  onPress,
  onHold,
}: {
  botId: string;
  name: string;
  state: BotState['kind'] | undefined;
  look: 'stone' | 'line';
  pinned: boolean;
  onPress: (bot: DrawerBot) => void;
  onHold: (botId: string) => void;
}) {
  const tokens = useTokens();
  const { tone } = useBotCrest(botId, name);
  const words = state ? STATE_WORDS[state] : undefined;
  // Working wears the Bot's own colour; what needs you wears the amber it
  // wears everywhere else.
  const ink = state === 'working' ? tone.from : tokens.statusConnecting;
  const stone = look === 'stone';
  const hold = async () => {
    await haptics.selection();
    onHold(botId);
  };
  return (
    <PressableScale
      onPress={async () => {
        await haptics.selection();
        onPress({ id: botId, displayName: name });
      }}
      onLongPress={hold}
      accessibilityRole="button"
      accessibilityLabel={`Chat with ${name}${words?.spoken ?? ''}`}
      accessibilityActions={[{ name: 'longpress', label: pinned ? 'Unpin' : 'Pin' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'longpress') void hold();
      }}
      style={stone ? styles.stone : styles.row}>
      <BotAvatar botId={botId} name={name} size={stone ? 48 : 32} />
      {stone ? (
        <View style={styles.stoneName}>
          {words ? <View style={[styles.stateDot, { backgroundColor: ink }]} /> : null}
          <Text variant="caption" color="secondary" numberOfLines={2} style={styles.stoneLabel}>
            {name}
          </Text>
        </View>
      ) : (
        <>
          <Text variant="callout" color="secondary" numberOfLines={1} style={styles.rowTitle}>
            {name}
          </Text>
          {words ? (
            <Text variant="caption" style={{ color: ink }}>
              {words.shown}
            </Text>
          ) : null}
        </>
      )}
    </PressableScale>
  );
});

/**
 * Your Bots: the pinned ones as a row of stones, then the last few you wrote
 * to. With nothing pinned the first four stand in, and the drawer says how to
 * choose. The line under them owns up to a roster that could not be read, a Bot
 * that would not open, or a fifth pin.
 */
function BotsSection({
  bots,
  states,
  note,
  onPressBot,
  onHoldBot,
  onRetry,
}: {
  bots: ReturnType<typeof drawerBots>;
  states: ReadonlyMap<string, BotState>;
  note: TeamNote | null;
  onPressBot: (bot: DrawerBot) => void;
  onHoldBot: (botId: string) => void;
  onRetry: (retry: TeamNoteRetry) => void;
}) {
  const { pinned, recent, hint } = bots;
  const retry = note?.retry;
  const draw = (bot: PublicBot, look: 'stone' | 'line') => (
    <DrawerBotButton
      key={bot.id}
      botId={bot.id}
      name={bot.displayName}
      state={shownState(states.get(bot.id))}
      look={look}
      pinned={look === 'stone' && !hint}
      onPress={onPressBot}
      onHold={onHoldBot}
    />
  );
  return (
    <>
      <View style={styles.section} testID={hint ? 'drawer-Your team' : 'drawer-Pinned'}>
        <Text variant="eyebrow" color="tertiary" style={styles.sectionLabel}>
          {hint ? 'Your team' : 'Pinned'}
        </Text>
        {pinned.length > 0 ? <View style={styles.stones}>{pinned.map((bot) => draw(bot, 'stone'))}</View> : null}
        {hint && pinned.length > 0 ? (
          <Text variant="caption" color="tertiary" style={styles.hint}>
            Hold a Bot to pin it
          </Text>
        ) : null}
        {note && retry ? (
          <PressableScale
            onPress={() => onRetry(retry)}
            accessibilityRole="button"
            accessibilityLabel={`${note.message.replace(/\.$/, '')}. Try again.`}
            style={styles.teamNote}>
            <Text variant="caption" color="secondary">
              {note.message} · Try again
            </Text>
          </PressableScale>
        ) : note ? (
          <View accessibilityLiveRegion="polite" style={styles.teamNote}>
            <Text variant="caption" color="secondary">
              {note.message}
            </Text>
          </View>
        ) : null}
      </View>
      {recent.length > 0 ? (
        <View style={styles.section} testID="drawer-Recent">
          <Text variant="eyebrow" color="tertiary" style={styles.sectionLabel}>
            Recent
          </Text>
          {recent.map((bot) => draw(bot, 'line'))}
        </View>
      ) : null}
    </>
  );
}

/** Settings, and the thin Gate line. The only chrome that reads the status. */
const DrawerFooter = memo(function DrawerFooter({
  status,
  gateName,
  gateSubtitle,
  bottomInset,
  presses,
}: {
  status: ConnectionStatus;
  gateName: string | undefined;
  gateSubtitle: string;
  bottomInset: number;
  presses: NavPresses;
}) {
  const tokens = useTokens();
  return (
    <View style={[styles.foot, { paddingBottom: bottomInset + Spacing.three }]}>
      <DrawerRow title={SETTINGS.title} icon={SETTINGS.icon} onPress={presses['/gateway/settings']} />
      <PressableScale
        onPress={async () => {
          await haptics.selection();
          presses['/gateway/setup']();
        }}
        accessibilityRole="button"
        accessibilityLabel={`Gate status: ${statusLabel(status)}. ${gateName ?? gateSubtitle}. Open Gate details.`}
        style={[styles.gate, { backgroundColor: tokens.backgroundRaised }]}>
        <PulsingDot color={statusColor(tokens, status)} active={status === 'connecting' || status === 'reconnecting'} />
        <View style={styles.gateText}>
          <Text variant="callout" numberOfLines={1}>
            {gateName ?? 'Gate'}
          </Text>
          <Text variant="caption" color="secondary" numberOfLines={1}>
            {gateSubtitle}
          </Text>
        </View>
        <Icon
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={14}
          color="textTertiary"
        />
      </PressableScale>
    </View>
  );
});

/**
 * The side drawer, per CHARTER / visual-direction: your pinned and recent Bots,
 * the places the bottom tabs do not hold (Council, Runs, Spend, Settings), and
 * a thin Gate line that opens Gate details. Chat, Bots, Activity and Tools are
 * the tabs (tab-bar.tsx), which the drawer slides over.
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
  const recents = useRecentBots(gatewayId, drawerOpen);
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
  const shown = useMemo(() => drawerBots({ pins, recents, bots }), [pins, recents, bots]);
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
  return (
    <BotFigureAnimationProvider active={drawerOpen}>
    <View
      accessibilityElementsHidden={!drawerOpen}
      importantForAccessibility={drawerOpen ? 'auto' : 'no-hide-descendants'}
      style={[styles.root, { paddingTop: Math.max(insets.top, Spacing.two) + Spacing.three }]}>
      <DrawerLight />
      <BrandBlock />

      <NewChatButton onStart={startNewChat} />

      <DrawerContentScrollView
        {...props}
        contentContainerStyle={styles.scroll}
        style={styles.scrollView}
        showsVerticalScrollIndicator={false}>
        {/* Shown for the Bots, or for the line that says they could not be read. */}
        {shown.pinned.length > 0 || note ? (
          <BotsSection
            bots={shown}
            states={states}
            note={note}
            onPressBot={openTeammate}
            onHoldBot={holdBot}
            onRetry={retryNote}
          />
        ) : null}
        <LinksSection presses={presses} />
      </DrawerContentScrollView>

      <DrawerFooter
        status={status}
        gateName={gateName}
        gateSubtitle={gateSubtitle}
        bottomInset={insets.bottom}
        presses={presses}
      />
    </View>
    </BotFigureAnimationProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Palette.backgroundElevated,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
    paddingHorizontal: Spacing.four - 4,
    paddingBottom: Spacing.four - 4,
  },
  wordmark: {
    fontSize: 28,
    lineHeight: 32,
    letterSpacing: -0.3,
  },
  newChat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
    minHeight: 44,
    marginHorizontal: Spacing.two,
    marginBottom: Spacing.four - 4,
    paddingHorizontal: Spacing.three - 2,
    borderRadius: Radius.full,
    // The lip of light every floating surface carries (Nocturne: Surfaces).
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  newChatLabel: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  // The navigator's own scroll view pads start and end; these replace that, so
  // the rows line up with Settings below them.
  scroll: {
    paddingStart: Spacing.two,
    paddingEnd: Spacing.two,
    paddingTop: 0,
    gap: Spacing.four,
  },
  section: {
    gap: 2,
  },
  sectionLabel: {
    paddingHorizontal: Spacing.three - 4,
    paddingBottom: Spacing.one,
  },
  teamNote: {
    paddingHorizontal: Spacing.three - 4,
    paddingVertical: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 2,
    minHeight: 44,
    paddingHorizontal: Spacing.three - 4,
    borderRadius: Radius.md,
    overflow: 'hidden',
  },
  pool: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  edge: {
    position: 'absolute',
    top: 0,
    right: 0,
  },
  stones: {
    flexDirection: 'row',
  },
  // A quarter of the row each, so one pinned Bot sits where the first of four would.
  stone: {
    width: '25%',
    alignItems: 'center',
    gap: Spacing.one + 2,
    paddingVertical: Spacing.two,
  },
  stoneName: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
    paddingHorizontal: 2,
  },
  stoneLabel: {
    flexShrink: 1,
    textAlign: 'center',
  },
  stateDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  hint: {
    paddingHorizontal: Spacing.three - 4,
    paddingTop: Spacing.one,
  },
  rowTitle: {
    flex: 1,
  },
  foot: {
    paddingHorizontal: Spacing.two,
    paddingTop: Spacing.two,
    gap: Spacing.two,
  },
  gate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    paddingHorizontal: Spacing.three - 2,
    paddingVertical: Spacing.three - 4,
    borderRadius: Radius.lg,
  },
  gateText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
});
