import type { GatewayProfile } from '@/lib/gateway/types';

/** Names the app made up itself, which the PC's own name may replace. */
export const GENERATED_GATEWAY_NAMES: readonly string[] = ['Home PC (relay)', 'Home PC', 'Gateway', 'My PC'];

export function isGeneratedName(name: string): boolean {
  return GENERATED_GATEWAY_NAMES.includes(name.trim());
}

const withoutRelay = (name: string) => name.trim().replace(/\s*\(relay\)$/, '');

/**
 * What to call a gateway on screen: the name the person typed, else the PC's
 * own name once the Gate has reported it, else the saved one. Never the
 * app-wide `pcName`, which belongs to an address and not to a connection.
 */
export function gatewayName(
  gateway: Pick<GatewayProfile, 'name' | 'hostName'> | null | undefined,
  fallback = 'Your PC',
): string {
  const name = gateway?.name?.trim() ?? '';
  const host = withoutRelay(gateway?.hostName ?? '');
  if (host && (!name || isGeneratedName(name))) return host.charAt(0).toUpperCase() + host.slice(1);
  return withoutRelay(name) || fallback;
}
