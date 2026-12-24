import type { GatewayProfile } from '@/lib/gateway/types';

/**
 * Which gateway Versutus may reach by itself. With a chosen one it is that one,
 * plus other saved PCs proved to be the same Gate; never any other.
 */
export function reconnectChoice({
  gateways,
  activeId,
}: {
  gateways: readonly GatewayProfile[];
  activeId: string | null;
}):
  | { kind: 'saved'; gateway: GatewayProfile; sameGate: GatewayProfile[] }
  | { kind: 'choose' }
  | { kind: 'discover' } {
  // A child profile is a provider under its parent, not another PC.
  const pcs = gateways.filter((item) => !item.parentId);
  const chosen = gateways.find((item) => item.id === activeId) ?? (pcs.length === 1 ? pcs[0] : undefined);
  if (!chosen) return pcs.length > 1 ? { kind: 'choose' } : { kind: 'discover' };
  const sameGate = chosen.gateId
    ? pcs.filter((item) => item.id !== chosen.id && item.gateId === chosen.gateId)
    : [];
  return { kind: 'saved', gateway: chosen, sameGate };
}
