import { useCallback, useEffect, useRef, useState } from 'react';
import { useGateway } from '@/context/gateway-provider';
import { useDeviceScope } from '@/lib/tools/use-device-scope';
import {
  EMPTY_SESSION_SPEND,
  SESSION_SPEND_LIST_LIMIT,
  applySessionSpendRead,
  sessionSpendReadFromUnknown,
  type SessionSpendState,
} from '@/lib/gateway/session-analytics';
type GatewayRead<T> = { gatewayId?: string; value: T; at: number };
export function useSessionSpend(isWanted: boolean) {
  const { gatewayRequest, status, retryAutoConnect } = useGateway();
  const gatewayId = useDeviceScope();
  const last = useRef<{ gatewayId?: string; time: number }>({ time: 0 });
  const [spendRead, setSpendRead] = useState<GatewayRead<SessionSpendState>>({
    gatewayId: undefined,
    value: EMPTY_SESSION_SPEND,
    at: 0,
  });
  const [readError, setReadError] = useState<string | null>(null);
  const state = spendRead.gatewayId === gatewayId ? spendRead.value : EMPTY_SESSION_SPEND;
  // The one catalogue read, shared by the connection effect and the
  // ErrorCard's Retry: a refusal keeps its caught message as the cause
  // instead of discarding it, so recovery means re-running this read — not
  // leaving the screen.
  const spendReadGeneration = useRef(0);
  const loadSpend = useCallback(
    (isCancelled: () => boolean) => {
      last.current = { gatewayId, time: Date.now() };
      const generation = ++spendReadGeneration.current;
      // The gateway this read is for, captured now: an answer belongs to the
      // gateway it was asked of, whatever is on screen when it lands.
      const readFor = gatewayId;
      const current = (previous: GatewayRead<SessionSpendState>) =>
        previous.gatewayId === readFor ? previous.value : EMPTY_SESSION_SPEND;
      void gatewayRequest('sessions.list', { limit: SESSION_SPEND_LIST_LIMIT })
        .then((payload) => {
          if (isCancelled()) return;
          if (generation !== spendReadGeneration.current) return;
          setReadError(null);
          const parsed = sessionSpendReadFromUnknown(payload);
          const readAt = Date.now();
          setSpendRead((previous) => ({
            gatewayId: readFor,
            // A failed re-read keeps the last good list and its read time, but
            // only for this same gateway: neither another gateway's sessions
            // nor its timestamp may be shown here.
            value: applySessionSpendRead(current(previous), parsed),
            at: parsed.ok ? readAt : previous.gatewayId === readFor ? previous.at : 0,
          }));
        })
        .catch((caught) => {
          if (isCancelled()) return;
          if (generation !== spendReadGeneration.current) return;
          setReadError(caught instanceof Error ? caught.message : String(caught));
          setSpendRead((previous) => ({
            gatewayId: readFor,
            value: applySessionSpendRead(current(previous), { ok: false }),
            at: previous.gatewayId === readFor ? previous.at : 0,
          }));
        });
    },
    [gatewayId, gatewayRequest],
  );

  useEffect(() => {
    if (status !== 'connected') return;
    if (!isWanted || !gatewayId) return;
    const read = () => {
      if (last.current.gatewayId !== gatewayId || Date.now() - last.current.time >= 60000)
        loadSpend(() => false);
    };
    read();
    const timer = setInterval(read, 60000);
    return () => clearInterval(timer);
  }, [isWanted, gatewayId, loadSpend, status]);
  useEffect(
    () => () => {
      spendReadGeneration.current += 1;
    },
    [gatewayId],
  );

  const retrySpendRead = () => {
    // The disconnected card names the connect as the next step — retrying the
    // read would never land — so Retry re-runs the connect cycle; the
    // connected refusal retries the failing call itself.
    if (status === 'connected') {
      loadSpend(() => false);
    } else {
      void retryAutoConnect();
    }
  };
  const at = spendRead.gatewayId === gatewayId ? spendRead.at : 0;
  return { state, readError: spendRead.gatewayId === gatewayId ? readError : null, retrySpendRead, at };
}
