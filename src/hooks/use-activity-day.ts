/**
 * The reads behind the Activity page. Each belongs to the Gate that answered
 * it, and one read failing never blanks the others.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useGateway } from '@/context/gateway-provider';
import { useGatewayTurns } from '@/hooks/use-gateway-turns';
import { DAY_WINDOW } from '@/lib/activity/day-spans';
import {
  applyActivityRead,
  applyRoutineFeedRead,
  EMPTY_ACTIVITY_STATE,
  EMPTY_ROUTINE_FEED_STATE,
  readFailureKind,
  type ActivityFeed,
  type ActivityState,
  type RoutineFeed,
  type RoutineFeedState,
} from '@/lib/gateway/activity-feed';
import type { TurnMeta } from '@/lib/gateway/turns';

/** How often, and how many times, to ask again while the PC is still reading. */
const ASK_AGAIN_MS = 4_000;
const ASKS = 10;

/** The earlier of local midnight and 8 hours ago, on the hour, so the window is covered. */
export function daySince(now = new Date()): string {
  const back = new Date(now.getTime() - DAY_WINDOW.backMs);
  back.setMinutes(0, 0, 0);
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return new Date(Math.min(back.getTime(), midnight.getTime())).toISOString();
}

export type RoutineState = RoutineFeedState & { kind?: ReturnType<typeof readFailureKind> };

type Read<F> = { ok: true; feed: F } | { ok: false; error: string; cause: unknown };

const foldActivity = (previous: ActivityState, read: Read<ActivityFeed>) => applyActivityRead(previous, read);
const foldRoutines = (previous: RoutineState, read: Read<RoutineFeed>): RoutineState => ({
  ...applyRoutineFeedRead(previous, read),
  ...(read.ok ? {} : { kind: readFailureKind(read.cause) }),
});

/** One read, joined while in flight, kept only if its Gate is still the one in use. */
function useGateRead<F, S>({
  gatewayId,
  ready,
  scope = '',
  load,
  fold,
  empty,
}: {
  gatewayId?: string;
  ready: boolean;
  /** What the read covers; a read in flight for something else is not joined. */
  scope?: string;
  load: () => Promise<F>;
  fold: (previous: S, read: Read<F>) => S;
  empty: S;
}): [S, () => Promise<void>] {
  const [held, setHeld] = useState<{ gatewayId?: string; state: S }>({ gatewayId, state: empty });
  const current = useRef(gatewayId);
  const latest = useRef(0);
  const inFlight = useRef<{ key: string; promise: Promise<void> } | null>(null);
  useEffect(() => {
    if (current.current === gatewayId) return;
    current.current = gatewayId;
    latest.current += 1;
    inFlight.current = null;
  }, [gatewayId]);

  const read = useCallback((): Promise<void> => {
    if (!ready) return Promise.resolve();
    const key = JSON.stringify([gatewayId, scope]);
    if (inFlight.current?.key === key) return inFlight.current.promise;
    const id = ++latest.current;
    const land = (answer: Read<F>) => {
      if (id !== latest.current || current.current !== gatewayId) return;
      setHeld((previous) => ({
        gatewayId,
        state: fold(previous.gatewayId === gatewayId ? previous.state : empty, answer),
      }));
    };
    const promise = (async () => {
      try {
        land({ ok: true, feed: await load() });
      } catch (cause) {
        land({ ok: false, error: cause instanceof Error ? cause.message : String(cause), cause });
      }
    })().finally(() => {
      // Chained, so it runs after the ticket below is stored.
      if (id === latest.current) inFlight.current = null;
    });
    inFlight.current = { key, promise };
    return promise;
  }, [ready, gatewayId, scope, load, fold, empty]);

  return [held.gatewayId === gatewayId ? held.state : empty, read];
}

export function useActivityDay(active: boolean): {
  since: string;
  activity: ActivityState;
  routines: RoutineState;
  turns: TurnMeta[] | null;
  turnsFailed: boolean;
  /** The turns have been answered or refused. */
  turnsRead: boolean;
  /** The PC is still reading newer work, and the page is still asking. */
  reading: boolean;
  /** It was still reading when the page stopped asking. */
  behind: boolean;
  /** While not connected: when the turns, app runs and feed were last known. */
  away?: { turns?: number; runs?: number; items?: number };
  refresh(): Promise<void>;
  readActivity(): Promise<void>;
  refreshRoutines(): Promise<void>;
} {
  const { activeGateway, activityFeed, status } = useGateway();
  const gatewayId = activeGateway?.id;
  const ready = status === 'connected';
  const [since, setSince] = useState(() => daySince());
  const loadActivity = useCallback(() => activityFeed.readActivity({ since }), [activityFeed, since]);
  const loadRoutines = useCallback(() => activityFeed.readRoutines(), [activityFeed]);
  const [activity, readActivity] = useGateRead({
    gatewayId,
    ready,
    scope: since,
    load: loadActivity,
    fold: foldActivity,
    empty: EMPTY_ACTIVITY_STATE,
  });
  const [routines, refreshRoutines] = useGateRead<RoutineFeed, RoutineState>({
    gatewayId,
    ready,
    load: loadRoutines,
    fold: foldRoutines,
    empty: EMPTY_ROUTINE_FEED_STATE,
  });
  const journal = useGatewayTurns(active);
  const refreshTurns = journal.refresh;

  // When the connection was last up, noted as it drops.
  const [lastUp, setLastUp] = useState<{ gatewayId?: string; at: number }>();
  useEffect(() => {
    if (!ready) return undefined;
    return () => setLastUp({ gatewayId, at: Date.now() });
  }, [ready, gatewayId]);
  const droppedAt = lastUp && lastUp.gatewayId === gatewayId ? lastUp.at : undefined;
  const turnsAt = journal.readAt;
  const itemsAt = activity.updatedAt ?? undefined;
  const away = useMemo(
    () => (ready ? undefined : { turns: turnsAt, runs: droppedAt ?? itemsAt ?? turnsAt, items: itemsAt }),
    [ready, droppedAt, turnsAt, itemsAt],
  );

  useEffect(() => {
    if (active) void Promise.resolve().then(readActivity);
  }, [active, readActivity]);
  useEffect(() => {
    if (active) void Promise.resolve().then(refreshRoutines);
  }, [active, refreshRoutines]);

  // The Gate answers from its copy while it reads newer rows, so ask again.
  const unfinished = activity.feed?.backends.some((backend) => backend.reading) ?? false;
  const [asked, setAsked] = useState(0);
  if (asked > 0 && !unfinished) setAsked(0);
  const reading = unfinished && asked < ASKS;
  useEffect(() => {
    if (!active || !ready || !reading) return undefined;
    const timer = setTimeout(() => void readActivity().then(() => setAsked((n) => n + 1)), ASK_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [active, ready, reading, asked, activity, readActivity]);

  // One timer to the next local midnight, re-armed from its own callback.
  const dayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armRef = useRef<() => void>(() => undefined);
  const arm = useCallback(() => {
    if (dayTimer.current) clearTimeout(dayTimer.current);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    dayTimer.current = setTimeout(() => {
      setSince(daySince());
      armRef.current();
    }, Math.max(0, next.getTime() - now.getTime()) + 1_000);
  }, []);
  useEffect(() => {
    armRef.current = arm;
    arm();
    return () => {
      if (dayTimer.current) clearTimeout(dayTimer.current);
    };
  }, [arm]);

  const behind = unfinished && !reading;

  const refresh = useCallback(
    () => Promise.all([readActivity(), refreshRoutines(), refreshTurns()]).then(() => undefined),
    [readActivity, refreshRoutines, refreshTurns],
  );

  // A phone that slept is showing an old day until this re-reads.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      arm();
      const boundary = daySince();
      if (boundary !== since) setSince(boundary);
      else void readActivity();
      void refreshRoutines();
      void refreshTurns();
    });
    return () => subscription.remove();
  }, [arm, since, readActivity, refreshRoutines, refreshTurns]);

  return {
    since,
    activity,
    routines,
    turns: journal.turns,
    turnsFailed: journal.failed,
    turnsRead: journal.loaded || journal.failed,
    reading,
    behind,
    away,
    refresh,
    readActivity,
    refreshRoutines,
  };
}
