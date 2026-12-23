/**
 * Which Bots the opening and the drawer put forward.
 *
 * Pure rules over what the operator saved (`bot-home-store.ts`) and what the
 * Gate reports now. A saved choice can outlive its Bot: a Bot is deleted, or
 * loses its setup. These rules fall back for the moment and never touch the
 * saved choice, so it holds again when the Bot returns.
 */
import type { PublicBot } from './bots';
import { botReportedRoutable } from './roster-tap';

export const MAX_PINS = 4;
export const MAX_DRAWER_RECENTS = 3;

/** The Bot the opening shows: the saved one, else `default`, else the first one set up. */
export function resolveDefaultBot(
  saved: string | undefined,
  bots: readonly PublicBot[],
): PublicBot | undefined {
  const ready = bots.filter(botReportedRoutable);
  return ready.find((bot) => bot.id === saved) ?? ready.find((bot) => bot.id === 'default') ?? ready[0];
}

/**
 * The drawer's two groups. With nothing pinned, the first Bots of the roster
 * stand in and `hint` asks for the line that says how to pin one.
 */
export function drawerBots(input: {
  pins: readonly string[];
  recents: readonly string[];
  bots: readonly PublicBot[];
}): { pinned: PublicBot[]; recent: PublicBot[]; hint: boolean } {
  const byId = new Map(input.bots.map((bot) => [bot.id, bot]));
  const present = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const bot = byId.get(id);
      return bot ? [bot] : [];
    });
  const chosen = present(input.pins).slice(0, MAX_PINS);
  const hint = chosen.length === 0;
  const pinned = hint ? input.bots.filter(botReportedRoutable).slice(0, MAX_PINS) : chosen;
  const shown = new Set(pinned.map((bot) => bot.id));
  const recent = present(input.recents)
    .filter((bot) => !shown.has(bot.id))
    .slice(0, MAX_DRAWER_RECENTS);
  return { pinned, recent, hint };
}
