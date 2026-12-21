/**
 * The relay's rules, kept apart from the entry module because the Workers
 * runtime only accepts handlers and Durable Object classes as its exports.
 */

/** Room ids are SHA-256 hex; anything else is refused before a Durable Object exists. */
export const ROOM_ID = /^[0-9a-f]{64}$/;
export const ROLES = new Set(['gate', 'phone']);

/** The largest frame the relay passes: one Noise message is at most 65,535 bytes. */
export const MAX_FRAME_BYTES = 65_535;

/** Bytes a room may carry per UTC day before it is paused until tomorrow. */
export const DEFAULT_DAILY_BYTES = 512 * 1024 * 1024;

/** Frames a side may send per second; a burst above it closes that socket. */
export const DEFAULT_FRAMES_PER_SECOND = 400;

/** A room nobody has used for this long is forgotten. */
export const ROOM_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Parse `/v1/rooms/<id>/<role>`; null for any other path. */
export function parseRoute(pathname) {
  const match = /^\/v1\/rooms\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (!match) return null;
  const [, roomId, role] = match;
  if (!ROOM_ID.test(roomId) || !ROLES.has(role)) return null;
  return { roomId, role };
}

