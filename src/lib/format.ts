function formatUnit(scaled: number, digits: number, suffix: string): string {
  return `${scaled.toFixed(digits)}${suffix}`;
}

/** True when rounding `scaled` to `digits` decimals carries into the next unit ("999.95" → 1000.0). */
function roundsToNextUnit(scaled: number, digits: number): boolean {
  return Number(scaled.toFixed(digits)) >= 1000;
}

/**
 * 1200 → "1.2k", 2500000 → "2.5M", 1200000000 → "1.2B".
 * Values round inside their unit first and promote when that rounding reaches
 * 1000, so 999_950 renders "1.0M" rather than "1000k".
 */
export function formatTokenCount(count: number): string {
  if (!Number.isFinite(count) || count < 0) return '0';
  if (count < 1_000) {
    const rounded = Math.round(count);
    return rounded < 1_000 ? String(rounded) : formatUnit(count / 1_000, 1, 'k');
  }
  if (count < 1_000_000) {
    const digits = count < 10_000 ? 1 : 0;
    if (roundsToNextUnit(count / 1_000, digits)) return formatUnit(count / 1_000_000, 1, 'M');
    return formatUnit(count / 1_000, digits, 'k');
  }
  if (count < 1_000_000_000) {
    if (roundsToNextUnit(count / 1_000_000, 1)) return formatUnit(count / 1_000_000_000, 1, 'B');
    return formatUnit(count / 1_000_000, 1, 'M');
  }
  if (count < 1_000_000_000_000) {
    if (roundsToNextUnit(count / 1_000_000_000, 1)) {
      return formatUnit(count / 1_000_000_000_000, 1, 'T');
    }
    return formatUnit(count / 1_000_000_000, 1, 'B');
  }
  return formatUnit(count / 1_000_000_000_000, 1, 'T');
}

/** 0.0042 → "$0.0042", 1.2 → "$1.20" */
export function formatCost(usd: number): string {
  if (!Number.isFinite(usd) || usd < 0) return '$0.00';
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

/** Relative timestamp: "just now", "4m ago", "2h ago", "3d ago", else short date (with year if different from current year). */
export function formatRelativeTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return 'just now';
  const ms = timestamp > 1_000_000_000_000 ? timestamp : timestamp * 1000;
  const delta = Date.now() - ms;
  if (delta < 45_000) return 'just now';
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;

  const date = new Date(ms);
  const dateString = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return date.getFullYear() !== new Date().getFullYear()
    ? `${dateString} ${date.getFullYear()}`
    : dateString;
}

/** Compact clock time for message details: "14:03" */
export function formatClockTime(timestamp: number, hour: '2-digit' | 'numeric' = '2-digit'): string {
  if (!Number.isFinite(timestamp)) return '';
  const ms = timestamp > 1_000_000_000_000 ? timestamp : timestamp * 1000;
  return new Date(ms).toLocaleTimeString(undefined, { hour, minute: '2-digit' });
}

/**
 * Day-group label for message dividers: "Today", "Yesterday", weekday, else short date.
 * `now` defaults to the current time and is only overridden in tests for determinism.
 */
export function formatDayDivider(timestamp: number, now: number = Date.now()): string {
  const ms = timestamp > 1_000_000_000_000 ? timestamp : timestamp * 1000;
  const day = new Date(ms);
  const startOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOf(new Date(now)) - startOf(day)) / 86_400_000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return day.toLocaleDateString(undefined, { weekday: 'long' });
  return day.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: day.getFullYear() !== new Date(now).getFullYear() ? 'numeric' : undefined,
  });
}

/**
 * Day-group labels depend only on the message's calendar day and the *current*
 * calendar day (Today / Yesterday / weekday / date). The transcript rebuilds its
 * item array on every coalesced streamed frame, so without caching a 200-message
 * thread re-runs `toLocaleDateString` ~400 times per frame. Labels within the same
 * day are computed once and reused; the cache is dropped when the current calendar
 * day rolls over (the only event that can change a label).
 */
let dayDividerCache: { currentDayStart: number; entries: Map<number, string> } | null = null;

function startOfDayKey(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function formatDayDividerCached(timestamp: number, now: number = Date.now()): string {
  const ms = timestamp > 1_000_000_000_000 ? timestamp : timestamp * 1000;
  const dayStart = startOfDayKey(ms);
  const currentDayStart = startOfDayKey(now);
  if (!dayDividerCache || dayDividerCache.currentDayStart !== currentDayStart) {
    dayDividerCache = { currentDayStart, entries: new Map() };
  }
  const cached = dayDividerCache.entries.get(dayStart);
  if (cached !== undefined) return cached;
  const label = formatDayDivider(timestamp, now);
  dayDividerCache.entries.set(dayStart, label);
  return label;
}

/** Connected-ceremony HUD: "Connected · Studio · v0.5.2" */
export function formatConnectedToastLabel(input: {
  gatewayName?: string | null;
  version?: string | null;
}): string {
  const parts = ['Connected'];
  if (input.gatewayName) parts.push(input.gatewayName);
  if (input.version) parts.push(`v${input.version}`);
  return parts.join(' \u00b7 ');
}

/** Elapsed duration: "0:07", "3:42", "1:02:11" */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0:00';
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const mm = String(minutes).padStart(hours > 0 ? 2 : 1, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}
