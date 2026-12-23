// A Bot list with a hole in it: one backend's read failed, so the Gate answered
// without its Bots. Taking that as the whole team drops them, moves the default
// Bot and deals every face again.

import { botRuntimeLabel, type PublicBot } from '@/lib/gateway/bots';

/** The backends whose read failed, from the answer's `warnings`. */
export function rosterGaps(response: unknown): string[] {
  const warnings = (response as { warnings?: unknown } | null | undefined)?.warnings;
  if (!Array.isArray(warnings)) return [];
  const gaps = new Set<string>();
  for (const row of warnings) {
    const { backendId, code } = (row ?? {}) as { backendId?: unknown; code?: unknown };
    // A clashing id comes from a backend that did answer.
    if (code === 'bot_id_conflict') continue;
    if (typeof backendId === 'string' && backendId) gaps.add(backendId);
  }
  return [...gaps];
}

// Which lists a backend is missing from. The gap is not on any row when that
// backend's Bots were never seen, so it travels with the list itself.
const partial = new WeakSet<readonly PublicBot[]>();
export const markPartialRoster = (bots: readonly PublicBot[]) => void partial.add(bots);
export const rosterIsPartial = (bots: readonly PublicBot[]) => partial.has(bots);

/** The fresh list, with the Bots of unanswered backends kept as they were last seen. */
export function keepUnanswered(
  fresh: PublicBot[],
  known: readonly PublicBot[],
  gaps: readonly string[],
): PublicBot[] {
  if (gaps.length === 0) return fresh;
  const byId = new Map(fresh.map((bot) => [bot.id, bot]));
  const placed = new Set<string>();
  const merged: PublicBot[] = [];
  const place = (bot: PublicBot) => {
    if (placed.has(bot.id)) return;
    placed.add(bot.id);
    merged.push(bot);
  };
  for (const row of known) {
    // The kept row beats a fresh one of the same id: a slow backend keeps its Bot.
    if (row.backendId && gaps.includes(row.backendId)) place({ ...row, lastSeen: true });
    else {
      const next = byId.get(row.id);
      if (next) place(next);
    }
  }
  fresh.forEach(place);
  return merged;
}

/** The rows as they are remembered: `lastSeen` is only true of the read that set it. */
export function withoutLastSeen(bots: readonly PublicBot[]): PublicBot[] {
  return bots.map((bot) => {
    if (!bot?.lastSeen) return bot;
    const { lastSeen: _lastSeen, ...rest } = bot;
    return rest;
  });
}

export function lastSeenLine(bots: readonly PublicBot[]): string | null {
  const names = [
    ...new Set(bots.filter((bot) => bot.lastSeen).map((bot) => botRuntimeLabel(bot.runtime) || 'Hermes')),
  ];
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} did not answer, so its Bots are shown as last seen.`;
  const last = names.pop();
  return `${names.join(', ')} and ${last} did not answer, so their Bots are shown as last seen.`;
}
