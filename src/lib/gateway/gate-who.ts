/**
 * Who a Gate says it is: the PC's name and the Gate's id. The relay tells a
 * phone on its own; any other address is asked. An old Gate says nothing, and
 * nothing is lost by it.
 */
import { relayIdentityOf } from '@/lib/relay/registry';

export type GateWho = { hostName?: string; gateId?: string };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export function gateWhoFrom(raw: unknown): GateWho | null {
  const body = raw as { host?: unknown; gateId?: unknown } | null | undefined;
  const hostName = text(body?.host);
  const gateId = text(body?.gateId);
  if (!hostName && !gateId) return null;
  return { ...(hostName ? { hostName } : {}), ...(gateId ? { gateId } : {}) };
}

export async function readGateWho(
  url: string,
  authorizedFetch: (path: string) => Promise<Response>,
): Promise<GateWho | null> {
  try {
    const told = gateWhoFrom(relayIdentityOf(url));
    if (told) return told;
    const response = await authorizedFetch('/v1/gate');
    return response.ok ? gateWhoFrom(await response.json()) : null;
  } catch {
    return null;
  }
}
