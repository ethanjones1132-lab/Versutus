import { GatewayHttpError } from '@/lib/gateway/errors';
import type { ProbeResult } from '@/lib/gateway/probe';
import type { RelayState } from '@/lib/relay/connection';
import { isRelayUrl, relayStateOf } from '@/lib/relay/registry';

export type ConnectionCause =
  | 'phone-network-unreachable'
  | 'tailnet-path-offline'
  | 'gate-refused-device'
  | 'gate-answered-error'
  | 'gate-not-answering'
  | 'relay-unreachable'
  | 'pc-not-on-relay'
  | 'relay-refused'
  | 'unknown';

/** What each broken piece of the line says, on screen and in a client's status detail. */
export const CONNECTION_WORDS = {
  relayUnreachable: 'Check this phone’s Wi-Fi or mobile data. Versutus keeps trying.',
  pcNotOnRelay: 'Your phone reached the relay, but the PC isn’t there. It may be asleep, or the Gate is stopped.',
  refused: 'It was removed on the PC, or its key changed. Pair it again.',
  gateTrouble: 'The PC is there, but the Gate isn’t answering properly.',
  tailscaleDown: 'Check that Tailscale is on, on this phone and the PC.',
  directDown: 'Check that the PC is awake, the Gate is running, and this phone is on the same network.',
} as const;

export type ConnectionDiagnostic = {
  cause: ConnectionCause;
  reason: string;
  tailscaleHints: string[];
};

export function isTailnetAddress(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.endsWith('.ts.net')) return true;
    // Tailscale's IPv6 range, fd7a:115c:a1e0::/48.
    if (host.startsWith('[fd7a:115c:a1e0:')) return true;
    const parts = host.split('.').map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
      return false;
    }
    return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
  } catch {
    return false;
  }
}

export function classifyConnectionFailure({
  result,
  url,
  deviceNetworkUp,
  recentContact,
  relayState = relayStateOf(url),
}: {
  result: ProbeResult | null;
  url: string;
  deviceNetworkUp?: boolean;
  recentContact: boolean;
  /** What the relay client itself knows; read from it unless given. */
  relayState?: RelayState | null;
}): ConnectionDiagnostic {
  const relay = isRelayUrl(url);
  const status = result && !result.ok ? result.status : undefined;
  if (relay && (relayState === 'refused' || status === 401 || status === 403)) {
    return { cause: 'relay-refused', reason: CONNECTION_WORDS.refused, tailscaleHints: [] };
  }
  if (result && !result.ok && result.status !== undefined && (result.status === 401 || result.status === 403)) {
    return { cause: 'gate-refused-device', reason: `The Gate refused this device (HTTP ${result.status}). Check its token or pairing.`, tailscaleHints: [] };
  }
  if (result && !result.ok && result.status !== undefined) {
    const reason = relay
      ? CONNECTION_WORDS.gateTrouble
      : `The Gate answered with HTTP ${result.status}. Check that this is the right address and the Gate is ready.`;
    return { cause: 'gate-answered-error', reason, tailscaleHints: [] };
  }
  if (recentContact) {
    return { cause: 'unknown', reason: 'The Gate answered recently; this health check may have failed while it was busy.', tailscaleHints: [] };
  }
  if (deviceNetworkUp === false) {
    return { cause: 'phone-network-unreachable', reason: 'The phone is offline. Check Wi-Fi or mobile data, then try again.', tailscaleHints: [] };
  }
  if (relay && relayState) {
    if (relayState === 'connecting' || relayState === 'closed') {
      return { cause: 'relay-unreachable', reason: CONNECTION_WORDS.relayUnreachable, tailscaleHints: [] };
    }
    if (relayState === 'waiting' || relayState === 'handshaking') {
      return { cause: 'pc-not-on-relay', reason: CONNECTION_WORDS.pcNotOnRelay, tailscaleHints: [] };
    }
    return { cause: 'gate-not-answering', reason: CONNECTION_WORDS.gateTrouble, tailscaleHints: [] };
  }
  const tailnet = !relay && isTailnetAddress(url);
  if (tailnet && result && !result.ok && (result.code === 'timeout' || result.code === 'connect-failed' || result.code === 'unreachable')) {
    return {
      cause: 'tailnet-path-offline',
      reason: 'The phone cannot reach this Gate over Tailscale.',
      tailscaleHints: [
        'Check that Tailscale is connected on the phone; allow Always-on VPN and battery use.',
        'Check that the PC is awake, Tailscale is connected, and its key has not expired.',
      ],
    };
  }
  if (!relay && !tailnet && result && !result.ok && (result.code === 'timeout' || result.code === 'unreachable' || result.code === 'connect-failed')) {
    return { cause: 'gate-not-answering', reason: 'The Gate is not answering at this address. Check that it is running on the PC.', tailscaleHints: [] };
  }
  return { cause: 'unknown', reason: 'The connection failed for an unknown reason. Check the address and try again.', tailscaleHints: [] };
}

export function probeResultFromError(url: string, error: unknown): ProbeResult {
  if (error instanceof GatewayHttpError) {
    return {
      ok: false,
      url,
      error: error.message,
      status: error.status,
      code: 'http-error',
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  const code: Extract<ProbeResult, { ok: false }>['code'] =
    /timed? out|timeout/.test(lower) ? 'timeout' :
      /connect|network|fetch failed/.test(lower) ? 'connect-failed' : 'unreachable';
  return { ok: false, url, error: message, code };
}

export function connectionDiagnosticText(diagnostic: ConnectionDiagnostic): string {
  return [diagnostic.reason, ...diagnostic.tailscaleHints].join(' ');
}
