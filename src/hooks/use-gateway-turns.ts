/**
 * The Gate's turn journal for the gateway in use: read while a page is in
 * front, and again every 20 s while a turn is running. Every page shares one
 * read and one poll, so a Bot is in the same state on all of them.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { useGateway } from '@/context/gateway-provider';
import type { TurnMeta } from '@/lib/gateway/turns';

const RE_READ_MS = 20_000;

type Journal = {
  turns: TurnMeta[] | null;
  loaded: boolean;
  failed: boolean;
  /** When the Gate last answered. */
  readAt?: number;
};

const UNREAD: Journal = { turns: [], loaded: false, failed: false };

type Feed = { readTurns?: () => Promise<TurnMeta[] | null> };

/** One Gate's journal and whoever is looking at it. */
type Shared = {
  journal: Journal;
  listeners: Set<() => void>;
  reading?: Promise<void>;
  polling: number;
  timer?: ReturnType<typeof setInterval>;
};

// Kept per feed as well as per Gate, so an answer can only reach the Gate it was asked of.
const journals = new WeakMap<Feed, Map<string, Shared>>();

function sharedFor(feed: Feed, gatewayId: string): Shared {
  const gates = journals.get(feed) ?? new Map<string, Shared>();
  journals.set(feed, gates);
  const shared = gates.get(gatewayId) ?? { journal: UNREAD, listeners: new Set(), polling: 0 };
  gates.set(gatewayId, shared);
  return shared;
}

function publish(shared: Shared, journal: Journal) {
  shared.journal = journal;
  shared.listeners.forEach((listener) => listener());
}

function read(shared: Shared, feed: Feed): Promise<void> {
  shared.reading ??= (async () => {
    try {
      const turns = await feed.readTurns!();
      publish(shared, { turns, loaded: true, failed: false, readAt: Date.now() });
    } catch {
      publish(shared, { ...shared.journal, failed: true });
    } finally {
      shared.reading = undefined;
    }
  })();
  return shared.reading;
}

/** One timer for as long as any page wants it; the returned call gives it up. */
function poll(shared: Shared, feed: Feed): () => void {
  shared.polling += 1;
  shared.timer ??= setInterval(() => void read(shared, feed), RE_READ_MS);
  return () => {
    shared.polling -= 1;
    if (shared.polling > 0) return;
    clearInterval(shared.timer);
    shared.timer = undefined;
  };
}

export function useGatewayTurns(active: boolean): {
  turns: TurnMeta[] | null;
  loaded: boolean;
  failed: boolean;
  readAt?: number;
  refresh(): Promise<void>;
} {
  const { status, activeGateway, activityFeed } = useGateway();
  const connected = status === 'connected';
  const feed: Feed | undefined = activityFeed;
  const [none] = useState<Feed>(() => ({}));
  const shared = sharedFor(feed ?? none, activeGateway?.id ?? '');

  const subscribe = useCallback(
    (listener: () => void) => {
      shared.listeners.add(listener);
      return () => void shared.listeners.delete(listener);
    },
    [shared],
  );
  const { turns, loaded, failed, readAt } = useSyncExternalStore(subscribe, () => shared.journal);

  const refresh = useCallback(
    () => (connected && feed?.readTurns ? read(shared, feed) : Promise.resolve()),
    [connected, feed, shared],
  );

  useEffect(() => {
    if (active) void Promise.resolve().then(refresh);
  }, [active, refresh]);

  const running = !!turns?.some((turn) => turn.status === 'running');
  useEffect(() => {
    if (!active || !running || !connected || !feed?.readTurns) return undefined;
    return poll(shared, feed);
  }, [active, running, connected, feed, shared]);

  return { turns, loaded, failed, readAt, refresh };
}
