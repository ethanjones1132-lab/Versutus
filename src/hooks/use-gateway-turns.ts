/**
 * The Gate's turn journal for the gateway in use: read while a page is in
 * front, and again every 20 s while a turn is running.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useGateway } from '@/context/gateway-provider';
import type { TurnMeta } from '@/lib/gateway/turns';

const RE_READ_MS = 20_000;
const NO_TURNS: TurnMeta[] = [];

type Journal = {
  gatewayId?: string;
  turns: TurnMeta[] | null;
  loaded: boolean;
  failed: boolean;
  /** When the Gate last answered. */
  readAt?: number;
};

const unread = (gatewayId?: string): Journal => ({ gatewayId, turns: NO_TURNS, loaded: false, failed: false });

export function useGatewayTurns(active: boolean): {
  turns: TurnMeta[] | null;
  loaded: boolean;
  failed: boolean;
  readAt?: number;
  refresh(): Promise<void>;
} {
  const { status, activeGateway, activityFeed } = useGateway();
  const connected = status === 'connected';
  const gatewayId = activeGateway?.id;
  const [journal, setJournal] = useState<Journal>(() => unread(gatewayId));
  // An answer for a gateway that was left must not replace the current one's.
  const current = useRef(gatewayId);
  useLayoutEffect(() => {
    current.current = gatewayId;
  }, [gatewayId]);

  const refresh = useCallback(async () => {
    if (!connected || !activityFeed?.readTurns) return;
    try {
      const turns = await activityFeed.readTurns();
      if (current.current !== gatewayId) return;
      setJournal({ gatewayId, turns, loaded: true, failed: false, readAt: Date.now() });
    } catch {
      if (current.current !== gatewayId) return;
      setJournal((held) => ({ ...(held.gatewayId === gatewayId ? held : unread(gatewayId)), failed: true }));
    }
  }, [connected, activityFeed, gatewayId]);

  useEffect(() => {
    if (active) void Promise.resolve().then(refresh);
  }, [active, refresh]);

  const { turns, loaded, failed, readAt } = journal.gatewayId === gatewayId ? journal : unread(gatewayId);
  const running = !!turns?.some((turn) => turn.status === 'running');
  useEffect(() => {
    if (!active || !running) return undefined;
    const timer = setInterval(() => void refresh(), RE_READ_MS);
    return () => clearInterval(timer);
  }, [active, running, refresh]);

  return { turns, loaded, failed, readAt, refresh };
}
