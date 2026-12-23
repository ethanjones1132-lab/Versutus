/**
 * Whose Bots the rows on screen are. Pure rules, shared by the one reader of the
 * roster (`context/bot-roster-provider.tsx`).
 */
import { buildRoster, type PublicBot, type RosterRow } from './bots';
import { applyRosterRead, type RosterRead } from './roster-read';

/**
 * The rows on screen belong to the gateway that produced them. "Keep the last
 * good rows" is only ever true WITHIN one gateway: a refused read on gateway B
 * must not leave gateway A's Bots on screen under B, and B's remembered copy
 * has to be free to paint over them. Any other gateway starts from the bare
 * navigation row, which claims nothing about the inventory.
 *
 * No active gateway is a DISCONNECT, not a switch: the same profile comes back
 * a moment later, and resetting on the way out threw away a good roster twice —
 * leaving the Bot's display name and pinned model to fall back to defaults.
 */
export function rosterRowsForGateway(
  previousRows: RosterRow[],
  previousGatewayId: string | undefined,
  gatewayId: string | undefined,
): RosterRow[] {
  if (gatewayId === undefined) return previousRows;
  return previousGatewayId === gatewayId ? previousRows : [{ kind: 'configurable' }];
}

/**
 * A remembered roster may fill a blank thread of rows, or take over from ANOTHER
 * gateway's; it never trades away rows a live read produced for this one.
 *
 * `liveAnswered` says a live read has ALREADY settled for this gateway. The
 * rows it left may hold no Bots at all — an empty-but-ok read is the host
 * telling the truth — and a remembered roster landing after it would put Bots
 * back that were deleted. A failed read does not set this: a remembered
 * inventory beside the error is exactly what SPD-5 is for.
 */
export function rosterRowsFromCache(
  previousRows: RosterRow[],
  previousGatewayId: string | undefined,
  gatewayId: string,
  cached: PublicBot[],
  liveAnswered = false,
): RosterRow[] {
  const own = rosterRowsForGateway(previousRows, previousGatewayId, gatewayId);
  if (liveAnswered) return own;
  return own.some((row) => row.kind === 'bot') ? own : buildRoster(cached);
}

/**
 * What any roster read does to the rows on screen, keyed to the gateway it was
 * asked of. Same as `applyRosterRead`, plus the switch: a refused read never
 * keeps another gateway's Bots, and a good read is believed either way.
 */
export function rosterRowsAfterRead(
  previousRows: RosterRow[],
  previousGatewayId: string | undefined,
  gatewayId: string | undefined,
  read: RosterRead,
): RosterRow[] {
  return applyRosterRead(rosterRowsForGateway(previousRows, previousGatewayId, gatewayId), read);
}
