import { useEffect, useState } from 'react';

import { useGateway } from '@/context/gateway-provider';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { gatewayRoute, lineView, PC_ABSENT_MS, RELAY_REACH_MS, type LineView } from '@/lib/gateway/line-state';
import type { RelayState } from '@/lib/relay/connection';
import { watchRelay } from '@/lib/relay/registry';

type Heard = { url: string; relay: { state: RelayState; sinceMs: number }; now: number };

/** Whether the saved Tailscale host is the bare MagicDNS name this URL uses. */
function isSavedTailscaleName(url: string, tailscaleHost: string | undefined): boolean {
  const saved = tailscaleHost?.trim().toLowerCase().replace(/^\w+:\/\//, '').split(/[/:]/)[0];
  if (!saved || saved.includes('.')) return false;
  try {
    return new URL(url).hostname.toLowerCase() === saved;
  } catch {
    return false;
  }
}

/** The active gateway's line, or null with none chosen. */
export function useGatewayLine(): LineView | null {
  const { activeGateway, status, authRefused, settings, connectionPhase } = useGateway();
  const url = activeGateway?.url;
  const [heard, setHeard] = useState<Heard | null>(null);

  useEffect(() => {
    if (!url) return undefined;
    return watchRelay(url, (relay) => setHeard({ url, relay, now: Date.now() }));
  }, [url]);

  // One timer, for the next moment the words change on their own.
  useEffect(() => {
    if (!heard) return undefined;
    const { state, sinceMs } = heard.relay;
    const limit = state === 'waiting' ? PC_ABSENT_MS
      : state === 'connecting' || state === 'closed' ? RELAY_REACH_MS
        : null;
    if (limit === null || heard.now >= sinceMs + limit) return undefined;
    const timer = setTimeout(
      () => setHeard({ ...heard, now: Math.max(Date.now(), sinceMs + limit) }),
      Math.max(0, sinceMs + limit - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [heard]);

  if (!activeGateway || !url) return null;
  // What was heard about another gateway says nothing about this one.
  const current = heard?.url === url ? heard : null;
  const route = gatewayRoute(url);
  return lineView({
    name: gatewayName(activeGateway),
    url,
    status,
    authRefused,
    relay: current?.relay ?? null,
    now: current?.now ?? 0,
    phase: connectionPhase,
    route: route === 'wifi' && isSavedTailscaleName(url, settings.tailscaleHost) ? 'tailscale' : route,
  });
}
