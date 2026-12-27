/**
 * Every Bot's chats as one list. Chats are stored per Bot and per backend, so
 * the app reads each list and merges them here. Pure: no reads, no storage.
 */
import { sessionLabelKey, sessionLabelTitle, type SessionLabel } from '@/lib/gateway/session-labels';
import type { HermesSession } from '@/lib/gateway/types';
import type { GatewayBackend } from '@/lib/portal/manifest';
import type { Desk, WorkChat } from '@/lib/work/work';

/** `backendId` is '' where the gateway names none (a direct Hermes, an old Gate). */
export type ChatScope = { backendId: string; botId?: string; folderId?: string };

export type AllChat = {
  id: string;
  scope: ChatScope;
  title: string;
  /** Milliseconds; 0 when the gateway gave no usable time. */
  lastActive: number;
  messageCount?: number;
  pinned: boolean;
  folder?: { id: string | null; name: string };
  desk?: Desk;
};

/** One chat, whatever list or folder it came from. */
export function chatIdentity(chat: { id: string; scope: { backendId: string } }): string {
  return `${chat.scope.backendId}:${chat.id}`;
}

export type ChatGroupTitle = 'Today' | 'Yesterday' | 'This week' | 'Earlier';

type ScopeBot = { id: string; displayName: string; backendId?: string | null };

/**
 * The lists to read, each with the name said when it cannot be read: every Bot
 * on its own backend, then each ready chat backend that has no Bot.
 */
export function chatScopes(
  bots: ScopeBot[],
  backends: GatewayBackend[],
  gatewayName: string,
): { scope: ChatScope; name: string }[] {
  // A Bot that names no backend is a Hermes profile (ADR 0016).
  const hermes = backends.filter((backend) => backend.adapterId === 'hermes');
  const homeless = bots.some((bot) => !bot.backendId);
  const taken = new Set([
    ...bots.map((bot) => bot.backendId).filter(Boolean),
    ...(homeless ? hermes.map((backend) => backend.id) : []),
  ]);
  const scopes = [
    ...bots.map((bot) => ({
      scope: {
        backendId: bot.backendId || (hermes.length === 1 ? hermes[0].id : ''),
        botId: bot.id,
      } as ChatScope,
      name: bot.displayName,
    })),
    ...backends
      .filter(
        (backend) =>
          !taken.has(backend.id) &&
          // Busy is ready with a turn running; no state is an older Gate.
          (!backend.state || backend.state === 'ready' || backend.state === 'busy') &&
          (!backend.capabilities?.length || backend.capabilities.includes('chat')),
      )
      .map((backend) => ({ scope: { backendId: backend.id } as ChatScope, name: backend.label })),
  ];
  if (scopes.length > 0 || backends.length > 0) return scopes;
  return [{ scope: { backendId: '' }, name: gatewayName }];
}

/** Seconds or milliseconds, as the gateway sent them. */
function millis(time: unknown): number {
  if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) return 0;
  return time > 1_000_000_000_000 ? time : time * 1000;
}

/** A scheduled run that ended before a word was said. There is nothing in it to open. */
const saidNothing = (session: HermesSession) =>
  session.source === 'cron' && session.message_count === 0 && !session.title?.trim();

/** Newest first. The same id in two scopes is two chats. */
export function mergeChats(
  reads: { scope: ChatScope; sessions: HermesSession[] }[],
  labels: Record<string, SessionLabel>,
  gatewayId: string,
): AllChat[] {
  return reads
    .flatMap(({ scope, sessions }) =>
      sessions.filter((session) => !saidNothing(session)).map((session): AllChat => {
        const label = labels[sessionLabelKey(gatewayId, session.id)];
        return {
          id: session.id,
          scope,
          title: sessionLabelTitle(session.title, label),
          lastActive: millis(session.last_active),
          ...(typeof session.message_count === 'number' ? { messageCount: session.message_count } : {}),
          pinned: label?.pinned === true,
        };
      }),
    )
    .sort((a, b) => b.lastActive - a.lastActive);
}

/**
 * Merge `/v1/work` into the Bot lists as one list. One chat keeps one row,
 * keyed by backend and id, with its label and pin; the folder travels with it.
 */
export function mergeWorkChats(
  chats: AllChat[],
  work: WorkChat[],
  labels: Record<string, SessionLabel>,
  gatewayId: string,
): AllChat[] {
  const merged = new Map<string, AllChat>();
  for (const chat of chats) {
    const key = chatIdentity(chat);
    if (!merged.has(key)) merged.set(key, chat);
  }
  for (const row of work) {
    const key = `${row.backendId}:${row.id}`;
    const label = labels[sessionLabelKey(gatewayId, row.id)];
    const previous = merged.get(key);
    const folder = { id: row.folder.id, name: row.folder.name };
    if (previous) {
      merged.set(key, {
        ...previous,
        scope: { ...previous.scope, folderId: row.folder.id ?? undefined },
        title: sessionLabelTitle(row.title ?? previous.title, label),
        lastActive: row.last_active > 1_000_000_000_000 ? row.last_active : row.last_active * 1000 || previous.lastActive,
        folder,
        ...(row.desk ? { desk: row.desk } : { desk: undefined }),
      });
    } else {
      merged.set(key, {
        id: row.id,
        scope: { backendId: row.backendId, botId: row.botId ?? undefined, folderId: row.folder.id ?? undefined },
        title: sessionLabelTitle(row.title, label),
        lastActive: row.last_active > 1_000_000_000_000 ? row.last_active : row.last_active * 1000,
        ...(typeof row.message_count === 'number' ? { messageCount: row.message_count } : {}),
        pinned: label?.pinned === true,
        folder,
        ...(row.desk ? { desk: row.desk } : {}),
      });
    }
  }
  return [...merged.values()].sort((a, b) => b.lastActive - a.lastActive);
}

/** By local calendar day; "This week" is the five days before yesterday. */
export function groupChats(
  chats: AllChat[],
  now: number,
): { title: ChatGroupTitle; chats: AllChat[] }[] {
  const midnight = (daysBack: number) => {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - daysBack);
    return day.getTime();
  };
  const bounds: [ChatGroupTitle, number][] = [
    ['Today', midnight(0)],
    ['Yesterday', midnight(1)],
    ['This week', midnight(6)],
    ['Earlier', -Infinity],
  ];
  const groups = bounds.map(([title]) => ({ title, chats: [] as AllChat[] }));
  for (const chat of chats) {
    groups[bounds.findIndex(([, from]) => chat.lastActive >= from)].chats.push(chat);
  }
  return groups.filter((group) => group.chats.length > 0);
}

/** By name and, when given, by Bot. Pinned chats lead. */
export function findChats(chats: AllChat[], query: string, botId?: string): AllChat[] {
  const needle = query.trim().toLowerCase();
  const found = chats.filter(
    (chat) =>
      (!botId || chat.scope.botId === botId) && (!needle || chat.title.toLowerCase().includes(needle)),
  );
  return [...found.filter((chat) => chat.pinned), ...found.filter((chat) => !chat.pinned)];
}

/** Pinned first, then by day: what the drawer and both pickers draw. */
export function chatSections(found: AllChat[], now: number): { title: 'Pinned' | ChatGroupTitle; chats: AllChat[] }[] {
  const pinned = found.filter((chat) => chat.pinned);
  return [
    ...(pinned.length > 0 ? [{ title: 'Pinned' as const, chats: pinned }] : []),
    ...groupChats(
      found.filter((chat) => !chat.pinned),
      now,
    ),
  ];
}

/** How many of a Bot's chats the drawer lists. The rest are on the chats page. */
export const CHATS_PER_BOT = 3;

export type BotChats = { key: string; scope: ChatScope; chats: AllChat[] };

/**
 * What the drawer draws: each Bot with its newest chats under it, the Bot last
 * talked to first. A backend with no Bot stands as one. Takes the merged list,
 * which is newest first; pinned chats have their own place above.
 */
export function chatsByBot(chats: AllChat[], perBot = CHATS_PER_BOT): BotChats[] {
  const groups = new Map<string, BotChats>();
  for (const chat of chats) {
    if (chat.pinned) continue;
    const { botId, backendId } = chat.scope;
    const key = botId ? `bot:${botId}` : `backend:${backendId}`;
    const group = groups.get(key);
    if (!group) groups.set(key, { key, scope: chat.scope, chats: [chat] });
    else if (group.chats.length < perBot) group.chats.push(chat);
  }
  return [...groups.values()];
}

/**
 * The scope a chat is opened with. A gateway that names no backend, with no Bot
 * on either side, has nowhere to move to; an empty scope would only unset things.
 */
export function openScope(scope: ChatScope, selectedBotId: string | undefined): ChatScope | undefined {
  return !scope.backendId && !scope.botId && !selectedBotId ? undefined : scope;
}
