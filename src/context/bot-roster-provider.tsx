/**
 * One roster and one list of group rooms, for every tab that draws them.
 *
 * Chat and Bots sit side by side and show the same Bots. This is the only
 * reader: it asks the Gate once, remembers whose answer it holds, and hands the
 * same rows to both, and to the drawer over them.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useGateway } from '@/context/gateway-provider';
import { ensureBotLooksLoaded } from '@/lib/avatar/look-store';
import { registerCrestFleet } from '@/lib/bot-avatar';
import { readCached, writeCached } from '@/lib/cache/swr-store';
import { isConnectionError } from '@/lib/gateway/errors';
import { buildRoster, type PublicBot, type RosterRow } from '@/lib/gateway/bots';
import {
  applyGroupRead,
  applyGroupRoomKnown,
  EMPTY_GROUPS,
  rosterInventoryVerified,
  type BotGroupRoom,
  type GroupsState,
} from '@/lib/gateway/groups';
import { rosterIsPartial } from '@/lib/gateway/roster-gaps';
import { rosterRowsAfterRead, rosterRowsForGateway, rosterRowsFromCache } from '@/lib/gateway/roster-rows';

/**
 * How long a roster read counts for. The effect below re-runs whenever
 * `status` flips, and a reconnect storm (or a connect that settles twice) used
 * to re-read the whole roster each time. The cached copy paints in the gap, and
 * an explicit pull-to-refresh always reads.
 */
export const ROSTER_REVALIDATE_MS = 20_000;

/**
 * When a read the Gate never answered is tried again. A Gate that has only just
 * started answers its health check before it can answer this.
 */
const ROSTER_RETRY_MS = [2_000, 8_000, 20_000];

/** The same for the rooms, so moving between two tabs does not ask twice. */
const ROOMS_REVALIDATE_MS = 2_000;

export type BotRoster = {
  /** Whose rows these are. For one render after a switch, still the last Gate's. */
  gatewayId: string | undefined;
  rows: RosterRow[];
  bots: PublicBot[];
  /** Nothing has answered yet for this Gate, not even this device's own copy. */
  loading: boolean;
  error?: string;
  /** This Gate has answered once with every backend's Bots. A cached copy does not count. */
  fullRead: boolean;
  inventoryLoaded: boolean;
  groups: GroupsState;
  /** Read both lists now. Answers whether the Bots were read. */
  refresh(): Promise<boolean>;
  refreshGroups(): Promise<BotGroupRoom[]>;
  /** The list is on screen again: read what has grown old. */
  revalidate(): void;
  /** A room the Gate has just made, known before the rooms are read again. */
  applyRoom(room: BotGroupRoom): void;
};

const BotRosterContext = createContext<BotRoster | null>(null);

export function useBotRoster(): BotRoster {
  const roster = useContext(BotRosterContext);
  if (!roster) throw new Error('useBotRoster needs a BotRosterProvider above it');
  return roster;
}

/** For a card that only wants names, wherever it is mounted. */
export function useBotRosterIfAny(): BotRoster | null {
  return useContext(BotRosterContext);
}

export function BotRosterProvider({ children }: { children?: ReactNode }) {
  const { activeGateway, status, listBots, botGroups } = useGateway();
  const [rosterRows, setRosterRows] = useState<RosterRow[]>([{ kind: 'configurable' }]);
  const [rowsGatewayId, setRowsGatewayId] = useState<string | undefined>(undefined);
  // Starts true: nothing has loaded yet. The roster effect's resolve/reject
  // callbacks clear it — the flag is never written synchronously in an effect
  // body (react-hooks/set-state-in-effect), and the skeleton only renders for
  // a CONNECTED roster, so a gateway that never connects cannot pin it.
  const [rosterLoading, setRosterLoading] = useState(true);
  const [rosterError, setRosterError] = useState<string | undefined>();
  const [readTick, setReadTick] = useState(0);
  const [fullReadFor, setFullReadFor] = useState<string>();
  // The room list is per-gateway inventory exactly like the rows: a gateway
  // left behind in a room surface would keep drawing the previous gateway's
  // room name and member ids, and `botGroups.send` posts that room id to the
  // gateway the operator switched TO (GROUPS-4). KEYED rather than reset from
  // the switch effect below, so a switch cannot leave the old list standing
  // and nothing has to be written from that effect at all.
  const [groupsInventory, setGroupsInventory] = useState<{
    gatewayId: string | undefined;
    state: GroupsState;
  }>({ gatewayId: undefined, state: EMPTY_GROUPS });
  const groupsState =
    groupsInventory.gatewayId === activeGateway?.id ? groupsInventory.state : EMPTY_GROUPS;
  const setGroupsState = useCallback(
    (fold: (previous: GroupsState) => GroupsState) => {
      const gatewayId = activeGateway?.id;
      setGroupsInventory((previous) => ({
        gatewayId,
        state: fold(previous.gatewayId === gatewayId ? previous.state : EMPTY_GROUPS),
      }));
    },
    [activeGateway?.id],
  );

  // When the roster mount read last ran, and for which gateway. A `status`
  // flip re-runs the effect below; it must not re-read every time.
  const rosterReadAtRef = useRef<{ gatewayId: string; at: number } | null>(null);
  // How many times the current connection has tried an unanswered read again.
  const rosterRetriesRef = useRef(0);
  // Which gateway the rows on screen came from. Every read below is for the
  // gateway that was active when it started, so this is stamped when the active
  // gateway changes and stays true for the lifetime of those rows.
  const rosterRowsGatewayRef = useRef<string | undefined>(undefined);
  // Which gateway a live read has already answered for. A remembered roster
  // whose storage read is slower than the network must not paint over the
  // answer that came back first — the cached effect and the read effect are
  // separate, so neither one's `cancelled` flag can see the other's ordering.
  const rosterAnsweredRef = useRef<string | undefined>(undefined);
  // Which gateway the ROOMS on screen came from. It is stamped with the rows
  // above when the active gateway changes, so an in-flight room read for a
  // gateway the operator has left lands nowhere (see `refreshGroups`).
  const groupsGatewayRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const gatewayId = activeGateway?.id;
    // A disconnect is not a gateway switch: `activeGateway` goes null and comes
    // back as the SAME profile, and resetting on the way out wiped a good roster
    // twice — leaving the header with no Bot name and the mount read throttled.
    if (!gatewayId) return;
    const previousGatewayId = rosterRowsGatewayRef.current;
    rosterRowsGatewayRef.current = gatewayId;
    // Neither the previous gateway's read counts as this one's: the throttle
    // exists to absorb a `status` flip, and a switch is a different inventory.
    // Leaving the stamp behind meant a switch back inside 20s read nothing AND
    // refused the remembered copy, which is an empty roster.
    rosterReadAtRef.current = null;
    rosterRetriesRef.current = 0;
    rosterAnsweredRef.current = undefined;
    // The room list is keyed to the gateway it was read from above; only the
    // in-flight reads need re-pointing, so an answer for a gateway the operator
    // has left lands nowhere (see `refreshGroups`).
    groupsGatewayRef.current = gatewayId;
    setRosterRows((previous) => rosterRowsForGateway(previous, previousGatewayId, gatewayId));
    setRowsGatewayId(gatewayId);
    // The error and the loading flag are about a read too: the old gateway's
    // refusal is not this gateway's, and the new one has not been read yet.
    setRosterError(undefined);
    setRosterLoading(true);
  }, [activeGateway?.id]);

  // Last-known-good first: the roster this gateway really had, painted before
  // any network call. A slow or refused first read used to be all the operator
  // ever saw, even though this device had answered minutes ago.
  useEffect(() => {
    const gatewayId = activeGateway?.id;
    if (!gatewayId) return;
    let cancelled = false;
    // The looks chosen on this phone come first, so no Bot is drawn in another's.
    void Promise.all([readCached<PublicBot[]>('roster', gatewayId, 'bots'), ensureBotLooksLoaded()])
      .then(([cached]) => {
        // `cancelled` is what keeps this copy to ONE gateway: the effect depends
        // on `activeGateway?.id`, so React tears the read down in the same commit
        // that moves the screen to the new gateway, and a copy read for a gateway
        // the screen has left has no writer left by the time it answers.
        if (cancelled || !cached) return;
        const previousGatewayId = rosterRowsGatewayRef.current;
        const liveAnswered = rosterAnsweredRef.current === gatewayId;
        // Shapes and colours are dealt across the team, so deal them before it is drawn.
        if (!liveAnswered) registerCrestFleet(cached.value.map((bot) => bot.id));
        setRosterRows((previous) =>
          rosterRowsFromCache(previous, previousGatewayId, gatewayId, cached.value, liveAnswered),
        );
        setRosterLoading(false);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeGateway?.id]);

  useEffect(() => {
    const gatewayId = activeGateway?.id;
    if (status !== 'connected' || !gatewayId) {
      rosterRetriesRef.current = 0;
      return;
    }
    const lastRead = rosterReadAtRef.current;
    if (lastRead && lastRead.gatewayId === gatewayId && Date.now() - lastRead.at < ROSTER_REVALIDATE_MS) return;
    const stamp = { gatewayId, at: Date.now() };
    rosterReadAtRef.current = stamp;
    const previousGatewayId = rosterRowsGatewayRef.current;
    let cancelled = false;
    // Whether this read's answer actually reached the screen. Both handlers
    // below return on `cancelled` before any state write, so a read cancelled
    // mid-flight leaves nothing behind to clear `rosterLoading` — and the stamp
    // it took keeps the reconnect inside ROSTER_REVALIDATE_MS from reading
    // either, which is how the roster ended up a permanent skeleton: no rows,
    // no error, no refresh control, no retry (ROSTER-1).
    let answered = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void listBots()
      .then((bots) => {
        if (cancelled) return;
        answered = true;
        rosterRetriesRef.current = 0;
        rosterAnsweredRef.current = gatewayId;
        setRosterRows(buildRoster(bots));
        if (!rosterIsPartial(bots)) setFullReadFor(gatewayId);
        setRosterError(undefined);
        setRosterLoading(false);
        void writeCached('roster', gatewayId, 'bots', bots).catch(() => undefined);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        answered = true;
        // The same rule pull-to-refresh already follows: a failed RE-read keeps
        // the rows the operator is looking at and names itself beside them.
        // Only a first read that produced no rows at all falls back to the
        // navigation row.
        setRosterRows((previous) => rosterRowsAfterRead(previous, previousGatewayId, gatewayId, { ok: false }));
        setRosterError(error instanceof Error ? error.message : String(error));
        setRosterLoading(false);
        const delay = ROSTER_RETRY_MS[rosterRetriesRef.current];
        if (delay === undefined || !isConnectionError(error)) return;
        retry = setTimeout(() => {
          retry = undefined;
          // Someone else has read it since, by pulling to refresh.
          if (rosterReadAtRef.current !== stamp) return;
          rosterRetriesRef.current += 1;
          rosterReadAtRef.current = null;
          setReadTick((tick) => tick + 1);
        }, delay);
      });
    return () => {
      cancelled = true;
      // Refund only a stamp nobody answered, and only while this read still
      // owns it: a read that reached the screen keeps the window it earned, and
      // an explicit refresh that re-stamped it (or a later read that replaced
      // it) is never clobbered by a cancelled older one. A retry cut short is
      // owed its read too.
      if ((!answered || retry) && rosterReadAtRef.current === stamp) rosterReadAtRef.current = null;
      clearTimeout(retry);
    };
  }, [status, listBots, activeGateway?.id, readTick]);

  // Group rooms load alongside the roster. A gateway that does not advertise
  // them answers with an empty list — no error, just no section.
  // The order the room reads were asked in. The roster's own read re-runs on
  // every `status` flip, and the rename / add-member / leave paths each fire one
  // more, so two reads of different vintages are routinely in flight at once on
  // a lossy link: without an order the older one can land last and put the
  // pre-rename name or the pre-join membership back on screen with no error
  // anywhere (GROUPS-5).
  const groupsReadSeqRef = useRef(0);
  const refreshGroups = useCallback(() => {
    // The gateway this read was asked of, and the order it was asked in: a
    // switch re-keys the room list (see the switch effect above), so an answer
    // for a gateway the operator has left must land nowhere.
    const gatewayId = activeGateway?.id;
    const seq = ++groupsReadSeqRef.current;
    const folds = () => gatewayId === groupsGatewayRef.current && seq === groupsReadSeqRef.current;
    return botGroups
      .list()
      .then((rooms) => {
        if (folds()) setGroupsState((previous) => applyGroupRead(previous, { ok: true, rooms }));
        return rooms;
      })
      .catch(() => {
        if (folds()) setGroupsState((previous) => applyGroupRead(previous, { ok: false }));
        return [] as BotGroupRoom[];
      });
  }, [botGroups, activeGateway?.id, setGroupsState]);

  useEffect(() => {
    // refreshGroups stores the rooms itself, and React ignores a store after
    // unmount. Out-of-order arrival is the case a local `cancelled` flag cannot
    // see, so the read's ORDER is what it carries (above).
    if (status !== 'connected') return;
    void refreshGroups();
  }, [status, refreshGroups]);

  const applyRoom = useCallback(
    (room: BotGroupRoom) => setGroupsState((previous) => applyGroupRoomKnown(previous, room)),
    [setGroupsState],
  );

  // What `revalidate` needs to know, kept in a ref so the function itself never
  // changes. A screen calls it from an effect when it comes into view; if a
  // `status` flip changed it, that effect would run again beside the one above
  // and read the same roster twice.
  const latestRef = useRef({ gatewayId: activeGateway?.id, status, refreshGroups });
  useEffect(() => {
    latestRef.current = { gatewayId: activeGateway?.id, status, refreshGroups };
  });
  // The Bots are read again only when the last read is old; the rooms sooner, as
  // a room changes more often than a roster. With no read behind it yet, the
  // effects above are already on their way and this adds nothing.
  const revalidate = useCallback(() => {
    const latest = latestRef.current;
    const lastRead = rosterReadAtRef.current;
    if (latest.status !== 'connected' || !lastRead || lastRead.gatewayId !== latest.gatewayId) return;
    const age = Date.now() - lastRead.at;
    if (age >= ROSTER_REVALIDATE_MS) setReadTick((tick) => tick + 1);
    if (age >= ROOMS_REVALIDATE_MS) void latest.refreshGroups();
  }, []);

  // Pull-to-refresh, and the read after a Bot is made or changed: re-read BOTH inventories — agents and
  // rooms — without leaving the surface. A failed RE-read never wipes rows
  // the operator was just looking at (applyRosterRead / applyGroupRead keep
  // the last good inventory; the error line explains the staleness). Only a
  // SUCCESSFUL read may clear or replace the list.
  const refresh = useCallback(async (): Promise<boolean> => {
    const gatewayId = activeGateway?.id;
    const [read] = await Promise.all([
      listBots()
        .then((bots) => ({ ok: true as const, bots }))
        .catch((refreshError: unknown) => ({
          ok: false as const,
          reason: refreshError instanceof Error ? refreshError.message : String(refreshError),
        })),
      refreshGroups(),
    ]);
    // `listBots` asked whichever client was live when this was called, so a
    // gateway switched mid-refresh answers for a gateway the operator is no
    // longer on. Folding it with the ids captured BEFORE the await made
    // `rosterRowsForGateway` a no-op — the switch effect had already re-keyed
    // both sides to the same id — so the old gateway's Bots survived the switch
    // the whole rule exists for, and the stamps below re-stamped the throttle
    // and the answer for that same old gateway (V-1).
    if (gatewayId !== rosterRowsGatewayRef.current) return false;
    const previousGatewayId = rosterRowsGatewayRef.current;
    setRosterRows((previous) => rosterRowsAfterRead(previous, previousGatewayId, gatewayId, read));
    if (read.ok) {
      if (!rosterIsPartial(read.bots)) setFullReadFor(gatewayId);
      setRosterError(undefined);
      if (gatewayId) {
        // An explicit refresh is a real read: it counts against the mount
        // throttle, becomes the copy a cold start paints from, and answers for
        // this gateway as far as any in-flight cached paint is concerned.
        rosterReadAtRef.current = { gatewayId, at: Date.now() };
        rosterAnsweredRef.current = gatewayId;
        void writeCached('roster', gatewayId, 'bots', read.bots).catch(() => undefined);
      }
    } else {
      setRosterError(read.reason);
    }
    return read.ok;
  }, [listBots, refreshGroups, activeGateway?.id]);

  const rosterBots = useMemo(
    () =>
      rosterRows.flatMap((row) => (row.kind === 'bot' ? [row.bot] : [])),
    [rosterRows],
  );

  // Verified-inventory honesty, ONE source for every surface that draws
  // routing/addable verdicts from the roster: the room view's plan/outcome
  // lines AND both member pickers. A completed, error-free read verifies
  // (even at zero bots — an empty gateway is a fact); a FAILED read
  // verifies nothing, so pickers say the roster is unread instead of
  // claiming exhaustion from zero knowledge (rook 2026-08-24T20:51;
  // B10 2026-08-26).
  const inventoryLoaded = rosterInventoryVerified({
    loading: rosterLoading,
    error: rosterError,
    botCount: rosterBots.length,
  });

  const fullRead = !!rowsGatewayId && fullReadFor === rowsGatewayId && rowsGatewayId === activeGateway?.id;

  const value = useMemo<BotRoster>(
    () => ({
      gatewayId: rowsGatewayId,
      rows: rosterRows,
      bots: rosterBots,
      loading: rosterLoading,
      error: rosterError,
      fullRead,
      inventoryLoaded,
      groups: groupsState,
      refresh,
      refreshGroups,
      revalidate,
      applyRoom,
    }),
    [
      rowsGatewayId,
      rosterRows,
      rosterBots,
      rosterLoading,
      rosterError,
      fullRead,
      inventoryLoaded,
      groupsState,
      refresh,
      refreshGroups,
      revalidate,
      applyRoom,
    ],
  );
  return <BotRosterContext.Provider value={value}>{children}</BotRosterContext.Provider>;
}
