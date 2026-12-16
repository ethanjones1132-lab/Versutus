import { GatewayHttpError } from '@/lib/gateway/errors';
import type { ProbeResult } from '@/lib/gateway/probe';

export type ConnectionCause =
  | 'phone-network-unreachable'
  | 'tailnet-path-offline'
  | 'gate-refused-device'
  | 'gate-answered-error'
  | 'gate-not-answering'
  | 'unknown';

export type ConnectionDiagnostic = {
  cause: ConnectionCause;
  reason: string;
  tailscaleHints: string[];
};

export function isTailnetAddress(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.endsWith('.ts.net')) return true;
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
}: {
  result: ProbeResult | null;
  url: string;
  deviceNetworkUp?: boolean;
  recentContact: boolean;
}): ConnectionDiagnostic {
  if (result && !result.ok && result.status !== undefined && (result.status === 401 || result.status === 403)) {
    return { cause: 'gate-refused-device', reason: `The Gate refused this device (HTTP ${result.status}). Check its token or pairing.`, tailscaleHints: [] };
  }
  if (result && !result.ok && result.status !== undefined) {
    return { cause: 'gate-answered-error', reason: `The Gate answered with HTTP ${result.status}. Check that this is the right address and the Gate is ready.`, tailscaleHints: [] };
  }
  if (recentContact) {
    return { cause: 'unknown', reason: 'The Gate answered recently; this health check may have failed while it was busy.', tailscaleHints: [] };
  }
  if (deviceNetworkUp === false) {
    return { cause: 'phone-network-unreachable', reason: 'The phone is offline. Check Wi-Fi or mobile data, then try again.', tailscaleHints: [] };
  }
  const tailnet = isTailnetAddress(url);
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
  if (!tailnet && result && !result.ok && (result.code === 'timeout' || result.code === 'unreachable' || result.code === 'connect-failed')) {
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
