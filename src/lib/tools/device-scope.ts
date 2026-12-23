import { keyValueStorage } from '@/lib/storage/key-value';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { GatewayProfile } from '@/lib/gateway/types';

export const deviceScopePrefix = (gatewayId: string) => encodeURIComponent(gatewayId) + ':';

export function deviceScope(profile?: Pick<GatewayProfile, 'id' | 'token'> | null) {
  if (!profile?.id) return undefined;
  const bytes = new TextEncoder().encode(JSON.stringify(['tools', profile.id, profile.token ?? '']));
  return deviceScopePrefix(profile.id) + bytesToHex(sha256(bytes));
}

export async function clearDeviceScopes(gatewayId: string, storagePrefixes: string[]) {
  const prefixes = storagePrefixes.map(prefix => prefix + deviceScopePrefix(gatewayId));
  const keys = await keyValueStorage.getAllKeys();
  await Promise.all(keys.filter(key => prefixes.some(prefix => key.startsWith(prefix)))
    .map(key => keyValueStorage.removeItem(key)));
}
