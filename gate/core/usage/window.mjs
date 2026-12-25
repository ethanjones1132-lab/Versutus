/** Half of an unknown window. A shorter gap than this is the same refill. */
const UNKNOWN_HALF_MS = 5 * 60 * 1000;

/**
 * Two refill times are one window when they differ by less than half the
 * window. When the length is unknown, that half is five minutes.
 * A missing or unreadable time is not the same window.
 */
export function sameRefill(left, right, minutes) {
  const a = Date.parse(left ?? '');
  const b = Date.parse(right ?? '');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  const half = Number.isFinite(minutes) && minutes > 0
    ? (minutes * 60_000) / 2
    : UNKNOWN_HALF_MS;
  return Math.abs(a - b) < half;
}
