// ─── Per-gateway lastSeenAt ────────────────────────────────────────
// The "While you were away" digest (FUTURE-ITEMS §1b) needs to know when the
// operator was last looking at a gateway. Deliberately a pure key-value
// helper: the side-effecting wiring lives on Home, which stamps on unmount
// and app-background, and the digest reads it on arrival.
//
// Note the distinct concept: this is the OPERATOR's last visit, not a
// gateway's reachability sample — discovery's lastSeenAt is unrelated.

import { keyValueStorage } from '@/lib/storage/key-value';

export const LAST_SEEN_KEY_PREFIX = 'versutus:last-seen:';

/**
 * One key per gateway, normalised in one place. A stamped id is trimmed, so a
 * read or a clear that kept the raw string would name a different key: the
 * digest would report "never" for a gateway that was stamped, and a deleted
 * gateway's stamp would survive the clear forever.
 */
function lastSeenKey(gatewayId: string): string {
  return `${LAST_SEEN_KEY_PREFIX}${gatewayId.trim()}`;
}

/**
 * Stamp one gateway's last-seen timestamp. An empty id (no gateway saved
 * yet) is a no-op — there is nothing to be "away from".
 */
export async function stampLastSeen(gatewayId: string, now = Date.now()): Promise<void> {
  const id = gatewayId.trim();
  if (!id) return;
  try {
    await keyValueStorage.setItem(lastSeenKey(id), String(now));
  } catch {
    // best-effort: a failed stamp only narrows the next digest, never lies.
  }
}

/**
 * Stamp every saved gateway for an app-level leave (background) — the
 * digest is per-gateway, so one visit was a visit to all of them.
 */
export async function stampAllLastSeen(gatewayIds: readonly string[], now = Date.now()): Promise<void> {
  await Promise.all(
    [...new Set(gatewayIds)].filter((id) => id.trim()).map((id) => stampLastSeen(id, now)),
  );
}

/**
 * What one gateway's stamp read as. "Never stamped" and "could not be read"
 * are different facts and must not share a value: the first means the digest
 * has no window, the second means this device does not know whether it has
 * one — and a UI that cannot tell them apart renders "nothing happened" for a
 * read that failed, which is the one claim the digest may not make.
 */
export type LastSeenRead =
  | { state: 'never' }
  | { state: 'ok'; at: number }
  | { state: 'error' };

/**
 * Read back one gateway's last-seen timestamp, naming a refused read as its
 * own outcome. A corrupt stored value is unknown, not zero — "away since
 * the epoch" would make every run look overdue.
 */
export async function readLastSeen(gatewayId: string): Promise<LastSeenRead> {
  try {
    const raw = await keyValueStorage.getItem(lastSeenKey(gatewayId));
    if (raw === null) return { state: 'never' };
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? { state: 'ok', at: value } : { state: 'never' };
  } catch {
    return { state: 'error' };
  }
}

/**
 * The timestamp alone, for callers that have no way to say "unknown" — a
 * refused read answers null here, exactly as it always has.
 */
export async function loadLastSeen(gatewayId: string): Promise<number | null> {
  const read = await readLastSeen(gatewayId);
  return read.state === 'ok' ? read.at : null;
}

/** Clear one gateway's stamp — used when its gateway profile is deleted. */
export async function clearLastSeen(gatewayId: string): Promise<void> {
  try {
    await keyValueStorage.removeItem(lastSeenKey(gatewayId));
  } catch {
    // best-effort: a stale stamp only makes the first digest broader.
  }
}
