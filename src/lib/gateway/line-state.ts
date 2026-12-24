import type { ConnectionPhase } from '@/context/gateway-provider';
import type { ConnectionStatus } from '@/lib/gateway/types';
import { CONNECTION_WORDS, isTailnetAddress } from '@/lib/gateway/connection-diagnostics';
import { isLoopbackHost, isPrivateOrLanHost } from '@/lib/gateway/url';
import type { RelayState } from '@/lib/relay/connection';
import { isRelayUrl } from '@/lib/relay/registry';

/**
 * The line: phone, relay and PC joined by a cable, drawn only from what the app
 * measured. This says which piece is lit, which is broken, and the words.
 */
export type CableState = 'lit' | 'trying' | 'off' | 'cut';
export type GatewayRoute = 'relay' | 'tailscale' | 'wifi' | 'direct';
export type LineView = {
  route: GatewayRoute;
  phoneCable: CableState; // for a direct route, the only cable
  pcCable: CableState | null; // null for a direct route
  pcLit: boolean;
  title: string;
  body: string;
  tone: 'ok' | 'busy' | 'broken' | 'idle';
  action: 'retry' | 'pair' | 'key' | 'connect' | null;
};

/** How long the relay socket may take to open before it reads as unreachable. */
export const RELAY_REACH_MS = 5_000;
/** How long the PC may be missing from the relay before it reads as not answering. */
export const PC_ABSENT_MS = 3_000;

export function gatewayRoute(url: string): GatewayRoute {
  if (isRelayUrl(url)) return 'relay';
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return 'direct';
  }
  const bare = host.replace(/^\[|\]$/g, '');
  if (!bare || isLoopbackHost(bare) || /^127\.\d+\.\d+\.\d+$/.test(bare)) return 'direct';
  if (isTailnetAddress(url)) return 'tailscale';
  // IPv6 unique local (fc00::/7) and link local (fe80::/10).
  if (bare.includes(':')) return /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(bare) ? 'wifi' : 'direct';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(bare)) {
    return isPrivateOrLanHost(bare) || bare.startsWith('169.254.') ? 'wifi' : 'direct';
  }
  return bare.endsWith('.local') || !bare.includes('.') ? 'wifi' : 'direct';
}

const DIRECT_CONNECTED: Record<Exclude<GatewayRoute, 'relay'>, string> = {
  wifi: 'Connected on your Wi-Fi',
  tailscale: 'Connected over Tailscale',
  direct: 'Connected directly',
};

type Piece = Omit<LineView, 'route'>;

function piece(
  phoneCable: CableState,
  pcCable: CableState | null,
  pcLit: boolean,
  tone: LineView['tone'],
  title: string,
  body: string,
  action: LineView['action'] = null,
): Piece {
  return { phoneCable, pcCable, pcLit, tone, title, body, action };
}

export function lineView({ name, url, status, authRefused, relay, now, phase, route = gatewayRoute(url) }: {
  name: string;
  url: string;
  status: ConnectionStatus;
  authRefused: boolean;
  relay: { state: RelayState; sinceMs: number } | null;
  now: number;
  /** Where the app is in connecting: it tells "not tried" and "looking" from "failed". */
  phase?: ConnectionPhase;
  /** For an address whose text cannot tell which route it is. */
  route?: GatewayRoute;
}): LineView {
  // Nothing tried is not a failure: nothing is cut and nothing is red.
  const untried = status === 'disconnected' && phase === 'idle' && !authRefused && relay?.state !== 'refused';
  const looking = phase === 'booting' || phase === 'searching' || phase === 'connecting';
  const view = untried ? notConnected() : route === 'relay' ? overRelay() : direct(route);
  return { route, ...view };

  function notConnected(): Piece {
    return piece('off', route === 'relay' ? 'off' : null, false, 'idle', name, 'Not connected', 'connect');
  }

  function refused(phoneCable: CableState, pcCable: CableState | null): Piece {
    return piece(phoneCable, pcCable, false, 'broken', `${name} doesn’t know this phone`, CONNECTION_WORDS.refused, 'pair');
  }

  function direct(kind: Exclude<GatewayRoute, 'relay'>): Piece {
    if (authRefused) {
      return piece('cut', null, false, 'broken', `${name} didn’t accept your key`, 'It may have been changed on the server.', 'key');
    }
    if (status === 'connected') return piece('lit', null, true, 'ok', name, DIRECT_CONNECTED[kind]);
    // Nothing has failed yet.
    if (status === 'connecting' || status === 'pairing') {
      return piece('trying', null, false, 'busy', name, 'Securing the connection');
    }
    // The app is still starting, or looking for it.
    if (looking) {
      return piece('trying', null, false, 'busy', name, `Looking for ${name}`);
    }
    const help = kind === 'tailscale' ? CONNECTION_WORDS.tailscaleDown : CONNECTION_WORDS.directDown;
    return piece('cut', null, false, 'broken', `${name} isn’t answering`, help, 'retry');
  }

  function overRelay(): Piece {
    const state = relay?.state;
    // A token the Gate refused is only the news while nothing lower is broken.
    if (state === 'refused' || (authRefused && (state === 'ready' || !state))) return refused('lit', 'cut');
    const connected = () => piece('lit', 'lit', true, 'ok', name, 'Connected through your relay');
    const elapsed = relay ? now - relay.sinceMs : 0;
    // Not heard from yet: believe a working connection, claim nothing broken.
    if (!relay && status === 'connected') return connected();
    if (!state || state === 'connecting' || state === 'closed') {
      return elapsed < RELAY_REACH_MS
        ? piece('trying', 'off', false, 'busy', name, 'Reaching the relay')
        : piece('cut', 'off', false, 'broken', 'Can’t reach the relay', CONNECTION_WORDS.relayUnreachable, 'retry');
    }
    if (state === 'waiting') {
      return elapsed < PC_ABSENT_MS
        ? piece('lit', 'trying', false, 'busy', name, `Looking for ${name}`)
        : piece('lit', 'cut', false, 'broken', `${name} isn’t answering`, CONNECTION_WORDS.pcNotOnRelay, 'retry');
    }
    if (state === 'ready' && status === 'connected') return connected();
    if (state === 'ready' && status === 'disconnected' && !looking) {
      return piece('lit', 'trying', true, 'broken', `${name} is having trouble`, CONNECTION_WORDS.gateTrouble, 'retry');
    }
    return piece('lit', 'trying', true, 'busy', name, 'Securing the connection');
  }
}
