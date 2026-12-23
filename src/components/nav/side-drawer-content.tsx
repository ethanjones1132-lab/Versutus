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
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import { readCached, writeCached } from '@/lib/cache/swr-store';
import type { PublicBot } from '@/lib/gateway/bots';
import { teamPresence, samePresence, type TeamPresence } from '@/lib/activity/presence';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { botReportedRoutable } from '@/lib/gateway/roster-tap';
import type { ActivityRun } from '@/lib/gateway/runs';
import type { ConnectionStatus } from '@/lib/gateway/types';
import { haptics } from '@/lib/haptics';

type NavHref = '/chat' | '/activity' | '/terminal' | '/gateway/settings' | '/gateway/setup';

/** One press per destination, created once and handed down whole. */
type NavPresses = Record<NavHref, () => void>;

type NavTarget = {
  key: string;
  title: string;
  href: NavHref;
  icon: IconName;
  routeNames?: string[];
};

const PRIMARY: NavTarget[] = [
  {
    key: 'chat',
    title: 'Chats',
    href: '/chat',
    icon: {
      ios: 'bubble.left.and.bubble.right',
      android: 'chat',
      web: 'chat',
    },
    routeNames: ['chat'],
  },
  {
    key: 'activity',
    title: 'Activity',
    href: '/activity',
    icon: { ios: 'bolt', android: 'bolt', web: 'bolt' },
    routeNames: ['activity'],
  },
  {
    key: 'terminal',
    title: 'Tools',
    href: '/terminal',
    icon: { ios: 'terminal', android: 'terminal', web: 'terminal' },
    routeNames: ['terminal'],
  },
];

const SETTINGS: NavTarget = {
  key: 'settings',
  title: 'Settings',
  href: '/gateway/settings',
  icon: { ios: 'gearshape', android: 'settings', web: 'settings' },
};

/** How many Bots the drawer lists before the roster takes over. */
const DRAWER_TEAM_LIMIT = 6;

/**
 * How long the connection has to have been down before a `connected` again is
 * treated as news rather than a monitor self-heal. Below this the cached roster
 * is painted as it stands.
 */
export const DRAWER_ROSTER_OFFLINE_REVALIDATE_MS = 10_000;

/**
 * Past this age the drawer's copy of the roster is the drawer's problem. It is
 * the same namespace and key the Chat roster writes, so the two surfaces age
 * one copy instead of each keeping their own.
 */
export const DRAWER_ROSTER_STALE_MS = 20_000;

/**
 * Whether the drawer owes the Gate a roster read right now.
 *
 * The drawer content is mounted beside every screen in the `(tabs)` group, so
 * an effect keyed on `status` alone read the whole roster on every transition —
 * a reconnect and a monitor self-heal each added a `/v1/bots` on top of the one
 * the Chat screen already makes. The rules now:
 * - not connected, or no gateway to read for: nothing to do;
 * - a different gateway than the last read, or no read yet: read;
 * - back from an outage longer than `offlineForMs`: read, because the roster may
 *   have moved while the connection was gone;
 * - otherwise the cached copy decides — read only once it has aged past
 *   `staleAfterMs`, and there is no cached copy to age, so read.
 */
export function drawerRosterReadDue({
  status,
  gatewayId,
  lastRead,
  offlineSinceAt,
  cachedSavedAt,
  now,
  offlineForMs = DRAWER_ROSTER_OFFLINE_REVALIDATE_MS,
  staleAfterMs = DRAWER_ROSTER_STALE_MS,
}: {
  status: ConnectionStatus;
  gatewayId: string | null;
  lastRead: { gatewayId: string; at: number } | null;
  /** When the connection last left `connected`, or null if it never has. */
  offlineSinceAt: number | null;
  /** `savedAt` of the cached copy currently painted, or null if there is none. */
  cachedSavedAt: number | null;
  now: number;
  offlineForMs?: number;
  staleAfterMs?: number;
}): boolean {
  if (status !== 'connected' || !gatewayId) return false;
  if (!lastRead || lastRead.gatewayId !== gatewayId) return true;
  if (offlineSinceAt !== null && now - offlineSinceAt >= offlineForMs) return true;
  if (cachedSavedAt === null) return true;
  return now - cachedSavedAt >= staleAfterMs;
}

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
  bot: Pick<PublicBot, 'id' | 'displayName'>,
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
 * The same roster, in the same order, saying the same things — so a Gate that
 * answers a re-read with the list the drawer is already showing must not
 * repaint its rows. Compared on what the drawer draws: the name on the row, and
 * the two fields `botReportedRoutable` reads.
 */
function sameRoster(a: readonly PublicBot[], b: readonly PublicBot[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((bot, index) => {
    const other = b[index];
    return (
      bot.id === other.id &&
      bot.displayName === other.displayName &&
      Boolean(bot.routable) === Boolean(other.routable) &&
      bot.routingIssue === other.routingIssue
    );
  });
}

/**
 * A roster belongs to the gateway it was read from, and so does the line that
 * says it could not be refreshed. The drawer outlives every gateway switch —
 * it is mounted beside every screen for the life of the app — so both carry
 * their owner: rows remembered for A are never B's to paint or to open,
 * however late A's read lands.
 */
type OwnedRoster = { gatewayId: string; bots: PublicBot[] };
/**
 * What a press on the line under the team does: re-read the roster, or re-open
 * the Bot whose tap failed. Both are the operator's one way forward from the
 * note, so neither is written as a dead end.
 */
type TeamNoteRetry = { kind: 'read' } | { kind: 'open'; bot: PublicBot };
type OwnedTeamNote = { gatewayId: string; message: string; retry: TeamNoteRetry };

/**
 * How long a failed tap's line stays under the list. Long enough to read and
 * press again; short enough that a line about one tap does not outlive the
 * moment and read as a fact about the team.
 */
export const DRAWER_TEAM_NOTE_TTL_MS = 10_000;

/** Nothing to draw while the displayed roster belongs to another gateway. */
const NO_TEAM: readonly PublicBot[] = [];

/**
 * Presence folded from the runs, KEPT as the same map whenever the answer did
 * not change. `teamPresence` builds a fresh map per call, so without this a run
 * event that moves no Bot between "working" and "needs you" would arrive as a
 * new map and redraw every teammate's figure on a phone that is already busy.
 */
function useStablePresence(runs: readonly ActivityRun[]): ReadonlyMap<string, TeamPresence> {
  const folded = useMemo(() => teamPresence(runs), [runs]);
  const [held, setHeld] = useState<ReadonlyMap<string, TeamPresence>>(folded);
  // Adjusting state while rendering (rather than in an effect) is what lets this
  // hand back the map it already had: an effect would paint one stale frame
  // first, and a run event lands on this far too often for that.
  if (samePresence(held, folded)) return held;
  setHeld(folded);
  return folded;
}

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

function PresenceNote({ presence }: { presence: TeamPresence }) {
  const tokens = useTokens();
  const color = presence === 'needs-you' ? tokens.statusConnecting : tokens.accent;
  return (
    <View style={styles.presence}>
      <View style={[styles.presenceDot, { backgroundColor: color }]} />
      <Text variant="micro" style={{ color }}>
        {presence === 'needs-you' ? 'needs you' : 'working'}
      </Text>
    </View>
  );
}

/**
 * One row, memoised: the drawer's cheapest leaf is still a `PressableScale`
 * with a haptics wait in it, and there are ten of them on screen at once. Its
 * callers therefore hand it primitive or referentially stable props — a press
 * is one of the shared `presses`, never a closure built inline.
 */
const DrawerRow = memo(function DrawerRow({
  title,
  icon,
  leading,
  active = false,
  count,
  note,
  onPress,
  accessibilityLabel,
}: {
  title: string;
  icon?: IconName;
  leading?: React.ReactNode;
  active?: boolean;
  /** A number that needs the operator (pending approvals). Hidden at zero. */
  count?: number;
  /** A quiet line at the row's end: what a teammate is doing right now. */
  note?: React.ReactNode;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const tokens = useTokens();
  return (
    <PressableScale
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ selected: active }}
      style={[styles.row, active ? { backgroundColor: tokens.rowSelected } : null]}>
      {/* Where you are: the same lit lift and violet light bar as the current
          row in every sheet — one way the app says "this one". */}
      {active ? <View pointerEvents="none" style={[styles.activeBar, { backgroundColor: tokens.accent }]} /> : null}
      {leading ?? (icon ? <Icon name={icon} size={19} color={active ? 'textPrimary' : 'textSecondary'} /> : null)}
      <Text
        variant="callout"
        color={active ? 'primary' : 'secondary'}
        numberOfLines={1}
        style={styles.rowTitle}>
        {title}
      </Text>
      {note}
      {count ? (
        // What needs you wears the attention amber, as it does on Activity.
        <View style={[styles.count, { backgroundColor: tokens.statusConnecting }]}>
          <Text variant="micro" style={[styles.countText, { color: tokens.textInverse }]}>
            {count > 99 ? '99+' : String(count)}
          </Text>
        </View>
      ) : null}
    </PressableScale>
  );
});

/**
 * Chats, Activity, Tools — the three pillars. Only two things about them can
 * move: which one is where the operator is, and how many approvals are waiting.
 */
const PrimaryNavSection = memo(function PrimaryNavSection({
  routeName,
  pendingCount,
  presses,
}: {
  routeName: string;
  pendingCount: number;
  presses: NavPresses;
}) {
  return (
    <View style={styles.section}>
      {PRIMARY.map((item) => (
        <DrawerRow
          key={item.key}
          title={item.title}
          icon={item.icon}
          active={item.routeNames?.includes(routeName) ?? false}
          count={item.key === 'activity' ? pendingCount : undefined}
          accessibilityLabel={
            item.key === 'activity' && pendingCount > 0
              ? `Activity, ${pendingCount} waiting for you`
              : item.title
          }
          onPress={presses[item.href]}
        />
      ))}
    </View>
  );
});

/**
 * One teammate. Its own memo boundary on purpose: a presence change is the one
 * thing that redraws a single row here, and the others must not come with it.
 */
const TeamRow = memo(function TeamRow({
  bot,
  presence,
  onPress,
}: {
  bot: PublicBot;
  presence: TeamPresence | undefined;
  onPress: (bot: PublicBot) => void;
}) {
  return (
    <DrawerRow
      title={bot.displayName}
      leading={<BotAvatar botId={bot.id} name={bot.displayName} size={26} />}
      note={presence ? <PresenceNote presence={presence} /> : undefined}
      accessibilityLabel={`Chat with ${bot.displayName}${
        presence === 'needs-you' ? ', needs you' : presence === 'working' ? ', working' : ''
      }`}
      onPress={() => onPress(bot)}
    />
  );
});

/**
 * The team block: the roster the drawer's own read painted, what each Bot is
 * doing right now, and the one line that admits the list could not be refreshed
 * — a failed first read used to leave nothing at all on screen.
 */
const TeamSection = memo(function TeamSection({
  team,
  presence,
  note,
  onPressBot,
  onRetry,
}: {
  team: readonly PublicBot[];
  /** Stable across activity events that change nobody's presence. */
  presence: ReadonlyMap<string, TeamPresence>;
  note: { message: string; retry: TeamNoteRetry } | null;
  onPressBot: (bot: PublicBot) => void;
  onRetry: (retry: TeamNoteRetry) => void;
}) {
  return (
    <View style={styles.section}>
      <Text variant="eyebrow" color="tertiary" style={styles.sectionLabel}>
        Your team
      </Text>
      {team.map((bot) => (
        <TeamRow key={bot.id} bot={bot} presence={presence.get(bot.id)} onPress={onPressBot} />
      ))}
      {note ? (
        <PressableScale
          onPress={() => onRetry(note.retry)}
          accessibilityRole="button"
          accessibilityLabel={`${note.message.replace(/\.$/, '')}. Try again.`}
          style={styles.teamNote}>
          <Text variant="caption" color="secondary">
            {note.message} · Try again
          </Text>
        </PressableScale>
      ) : null}
    </View>
  );
});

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
 * Side drawer IA per CHARTER / visual-direction (LOCKED): chats, Activity,
 * Tools, settings entry, and a thin Gate/connect status. Home is not a
 * co-equal destination — Gate status here opens its retained controls under
 * Gateways settings. The bottom tabs (tab-bar.tsx) sit beside it, not instead.
 *
 * Nocturne adds the team: the Bots the operator talks to are one tap from
 * anywhere, the way a messages app keeps your people in its sidebar.
 *
 * This component is the drawer's one unmemoised node, and that is the point:
 * it re-renders on every navigator state change and every gateway update, and
 * hands each piece below only what that piece draws. The drawer is mounted
 * beside every screen for the life of the app, so on the operator's phone all
 * of this work used to land on an OPEN_DRAWER — the one moment the slide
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
    settings,
    listBots,
    openBot,
    requestSurface,
    clearBot,
    pendingApprovals,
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
  const presence = useStablePresence(activityRunsForActiveGateway);
  const routeName = props.state.routes[props.state.index]?.name;
  const [roster, setRoster] = useState<OwnedRoster | null>(null);
  // The line under the team list: a refused read keeps the last roster and says
  // so instead of leaving an empty section, and a refused tap says which Bot
  // would not open. Both carry "Try again" — the read re-reads the roster, the
  // tap re-opens that Bot — because a line an operator cannot act on is just an
  // apology. It names the gateway it describes, so A's refusal or A's failed
  // tap is never painted beside B's team.
  const [teamNote, setTeamNote] = useState<OwnedTeamNote | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  // When this drawer's last live read ran, and for which gateway — the ledger
  // `status` flips are throttled against.
  const rosterReadAtRef = useRef<{ gatewayId: string; at: number } | null>(null);
  // When the connection last left `connected`, so a real outage can be told
  // from a monitor self-heal that never really dropped.
  const offlineSinceAtRef = useRef<number | null>(null);
  // `savedAt` of the copy currently painted, and the gateway it was remembered
  // for. A's fresh timestamp must not stand in for B's missing cache when the
  // read throttle decides whether B is due.
  const cachedAtRef = useRef<{ gatewayId: string; at: number } | null>(null);
  // Which gateway a LIVE read has already answered for. Both effects below
  // start in the same commit, so on a cold start (AsyncStorage opening its
  // SQLite DB) the `/v1/bots` answer can land first — and a remembered roster
  // arriving after it would paint the older copy over the fresher one. Same
  // guard the roster screen uses (`rosterAnsweredRef`, chat-screen.tsx): an
  // empty-but-ok live read still counts, because it is the host telling the
  // truth. A FAILED live read does not count — a remembered inventory beside
  // the error is the point of painting one at all.
  const liveAnsweredRef = useRef<string | null>(null);
  const gatewayId = activeGateway?.id ?? null;
  // Presses already in flight read this once they resume. The open is checked
  // again after it resolves, which is the gap where a switch can land.
  const gatewayIdRef = useRef(gatewayId);
  useEffect(() => {
    gatewayIdRef.current = gatewayId;
  }, [gatewayId]);

  // The display boundary is gateway identity, decided during render rather
  // than in an effect: switching to B (or to no gateway) drops A's rows and
  // A's note in that very render, before any effect could run. A cached or
  // live A completion still only updates A's owned state, which B never shows.
  const team = roster !== null && roster.gatewayId === gatewayId ? roster.bots : NO_TEAM;
  const visibleTeamNote = teamNote !== null && teamNote.gatewayId === gatewayId ? teamNote : null;

  // When the connection last left `connected`, stamped the first time it is
  // seen down. It is NOT cleared on the way back up: this effect is declared
  // before the read effect, so clearing here would throw away the outage length
  // before the read that has to judge it. The read effect consumes the stamp.
  useEffect(() => {
    if (status === 'connected') return;
    if (offlineSinceAtRef.current === null) offlineSinceAtRef.current = Date.now();
  }, [status]);

  // Last-known-good first, through the same cache the Chat roster writes. The
  // drawer is mounted beside every screen, so it paints this device's copy
  // instead of waiting on its own `/v1/bots` — or showing nothing at all when
  // that read is refused.
  useEffect(() => {
    if (!gatewayId) return;
    // A gateway change is a new arrival: the previous gateway's live answer
    // says nothing about this one's remembered copy, so the guard below starts
    // clean for the gateway now being painted.
    liveAnsweredRef.current = null;
    let cancelled = false;
    void readCached<PublicBot[]>('roster', gatewayId, 'bots')
      .then((cached) => {
        if (cancelled || !cached) return;
        // Never over a live answer that already landed for this gateway.
        if (liveAnsweredRef.current === gatewayId) return;
        cachedAtRef.current = { gatewayId, at: cached.savedAt };
        setRoster((painted) =>
          painted !== null && painted.gatewayId === gatewayId && sameRoster(painted.bots, cached.value)
            ? painted
            : { gatewayId, bots: cached.value },
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [gatewayId]);

  useEffect(() => {
    if (!gatewayId) return;
    const now = Date.now();
    const offlineSinceAt = offlineSinceAtRef.current;
    const cachedAt = cachedAtRef.current;
    const due = drawerRosterReadDue({
      status,
      gatewayId,
      lastRead: rosterReadAtRef.current,
      offlineSinceAt,
      cachedSavedAt: cachedAt !== null && cachedAt.gatewayId === gatewayId ? cachedAt.at : null,
      now,
    });
    // Judged once per arrival at `connected`: an outage stamp is about that
    // transition, and keeping it would make every later wave read.
    if (status === 'connected') offlineSinceAtRef.current = null;
    if (!due) return;
    rosterReadAtRef.current = { gatewayId, at: now };
    let cancelled = false;
    void listBots()
      .then((bots) => {
        if (cancelled || !gatewayId) return;
        liveAnsweredRef.current = gatewayId;
        // An identical roster is still a fresh answer: it ages the cache below
        // and it clears the retry line, but it must not repaint rows that
        // already say exactly this.
        setRoster((painted) =>
          painted !== null && painted.gatewayId === gatewayId && sameRoster(painted.bots, bots)
            ? painted
            : { gatewayId, bots },
        );
        setTeamNote(null);
        cachedAtRef.current = { gatewayId, at: Date.now() };
        void writeCached('roster', gatewayId, 'bots', bots).catch(() => undefined);
      })
      .catch(() => {
        if (cancelled) return;
        // The same rule the roster screen follows: a failed re-read keeps the
        // rows the operator is looking at and names itself beside them. The
        // reason stays on the provider's own status line; this line is the
        // drawer admitting it is out of date. Named for the gateway it is
        // about: B's refusal must not surface beside A's team, or the reverse.
        setTeamNote({ gatewayId, message: "Couldn't refresh your team", retry: { kind: 'read' } });
      });
    return () => {
      cancelled = true;
    };
  }, [gatewayId, listBots, retryTick, status]);

  const retryTeam = useCallback(() => {
    rosterReadAtRef.current = null;
    setTeamNote(null);
    setRetryTick((tick) => tick + 1);
  }, []);

  // A failed tap's line is about one moment, so it also leaves on its own. The
  // timer is keyed on the note itself: a second failure replaces the note,
  // cancelling this timer and starting a fresh ten seconds. A read refusal
  // keeps its line until the next read — it describes the list, not a gesture.
  useEffect(() => {
    if (teamNote === null || teamNote.retry.kind !== 'open') return;
    const timer = setTimeout(() => setTeamNote(null), DRAWER_TEAM_NOTE_TTL_MS);
    return () => clearTimeout(timer);
  }, [teamNote]);

  const go = useCallback(
    (href: NavHref) => {
      propsRef.current.navigation.closeDrawer();
      router.push(href);
    },
    [router],
  );

  // One press per destination, made once. `PRIMARY` and `SETTINGS` are module
  // constants, so their rows can hold these for the life of the drawer.
  const presses = useMemo<NavPresses>(
    () => ({
      '/chat': () => go('/chat'),
      '/activity': () => go('/activity'),
      '/terminal': () => go('/terminal'),
      '/gateway/settings': () => go('/gateway/settings'),
      '/gateway/setup': () => go('/gateway/setup'),
    }),
    [go],
  );

  const openTeammate = useCallback(
    async (bot: PublicBot) => {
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
        setTeamNote({ gatewayId: pressedOn, message: outcome.reason, retry: { kind: 'open', bot } });
        return;
      }
      // A Bot that opened is the end of any earlier complaint about one that
      // did not, wherever this drawer currently sits.
      setTeamNote(null);
      propsRef.current.navigation.closeDrawer();
      router.push('/chat');
    },
    [gatewayId, openBot, requestSurface, router],
  );

  // One line, two retries: the read re-reads the roster; a failed tap re-opens
  // the Bot it names. Both clear the line first so a second attempt is not
  // painted under the first attempt's verdict.
  const retryNote = useCallback(
    (retry: TeamNoteRetry) => {
      setTeamNote(null);
      if (retry.kind === 'read') retryTeam();
      else void openTeammate(retry.bot);
    },
    [openTeammate, retryTeam],
  );

  // A fresh conversation with no Bot in between — the drawer's first answer
  // to "I want to ask something", the way every assistant's sidebar opens.
  const startNewChat = useCallback(() => {
    propsRef.current.navigation.closeDrawer();
    router.push('/chat');
    clearBot();
    requestSurface({ kind: 'configurable' });
  }, [clearBot, requestSurface, router]);

  const gateName = settings.pcName ?? activeGateway?.name;
  const gateSubtitle =
    status === 'connected'
      ? statusLabel(status)
      : gateways.length === 0
        ? 'No gateway yet'
        : statusDetail || statusLabel(status);
  const routableTeam = useMemo(
    () => team.filter(botReportedRoutable).slice(0, DRAWER_TEAM_LIMIT),
    [team],
  );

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
        <PrimaryNavSection
          routeName={routeName}
          pendingCount={pendingApprovals.length}
          presses={presses}
        />

        {/* The team block appears for the roster OR for the line that admits the
            roster could not be refreshed — a failed first read used to leave
            nothing at all on screen. */}
        {routableTeam.length > 0 || visibleTeamNote ? (
          <TeamSection
            team={routableTeam}
            presence={presence}
            note={visibleTeamNote}
            onPressBot={openTeammate}
            onRetry={retryNote}
          />
        ) : null}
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
  scroll: {
    paddingHorizontal: Spacing.two,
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
  activeBar: {
    position: 'absolute',
    left: 0,
    top: 11,
    bottom: 11,
    width: 3,
    borderRadius: 2,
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
  presence: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  presenceDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
  },
  rowTitle: {
    flex: 1,
  },
  count: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: {
    letterSpacing: 0,
    fontWeight: '700',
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
