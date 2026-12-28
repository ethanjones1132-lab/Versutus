/**
 * PC work: chat rows from `/v1/work`, and the words the phone uses for them.
 * Pure: no transport, no storage.
 */
import type { AllChat } from '@/lib/gateway/all-chats';

export type Desk = 'open' | 'working' | 'maybe';

export type WorkFolder = {
  id: string | null;
  name: string;
  path: string;
  there: boolean;
  chats: number;
};

export type WorkChat = {
  id: string;
  backendId: string;
  botId?: string | null;
  title: string | null;
  /** Epoch seconds, as on `/v1/work`. */
  last_active: number;
  message_count?: number;
  folder: { id: string | null; name: string };
  desk?: Desk;
};

export type Work = {
  chats: WorkChat[];
  folders: WorkFolder[];
  missing: string[];
};

const DESKS = new Set<Desk>(['open', 'working', 'maybe']);

function folderRow(value: unknown): WorkChat['folder'] | null {
  if (!value || typeof value !== 'object') return null;
  const { id, name } = value as Record<string, unknown>;
  if (!(id === null || typeof id === 'string') || typeof name !== 'string') return null;
  return { id, name };
}

/** Drop a bad row and keep the rest: one malformed chat never blanks the list. */
export function parseWork(value: unknown): Work {
  if (!value || typeof value !== 'object') return { chats: [], folders: [], missing: [] };
  const raw = value as Record<string, unknown>;
  const chats: WorkChat[] = [];
  if (Array.isArray(raw.chats)) {
    for (const row of raw.chats) {
      if (!row || typeof row !== 'object') continue;
      const item = row as Record<string, unknown>;
      const folder = folderRow(item.folder);
      if (typeof item.id !== 'string' || !item.id || typeof item.backendId !== 'string' || !folder) continue;
      const desk = DESKS.has(item.desk as Desk) ? (item.desk as Desk) : undefined;
      chats.push({
        id: item.id,
        backendId: item.backendId,
        ...(typeof item.botId === 'string' ? { botId: item.botId } : {}),
        title: typeof item.title === 'string' ? item.title : null,
        last_active: typeof item.last_active === 'number' && Number.isFinite(item.last_active) ? item.last_active : 0,
        ...(typeof item.message_count === 'number' ? { message_count: item.message_count } : {}),
        folder,
        ...(desk ? { desk } : {}),
      });
    }
  }
  const folders: WorkFolder[] = [];
  if (Array.isArray(raw.folders)) {
    for (const row of raw.folders) {
      if (!row || typeof row !== 'object') continue;
      const item = row as Record<string, unknown>;
      if (!(item.id === null || typeof item.id === 'string') || typeof item.name !== 'string'
        || typeof item.path !== 'string') continue;
      folders.push({
        id: item.id,
        name: item.name,
        path: item.path,
        there: item.there !== false,
        chats: typeof item.chats === 'number' && Number.isFinite(item.chats) ? item.chats : 0,
      });
    }
  }
  return {
    chats,
    folders,
    missing: Array.isArray(raw.missing) ? raw.missing.filter((name): name is string => typeof name === 'string') : [],
  };
}

/** Live at the desk: working first, then open, newest first; 'maybe' is not included. */
export function atDesk(chats: AllChat[]): AllChat[] {
  const rank = (desk?: Desk) => desk === 'working' ? 0 : desk === 'open' ? 1 : 2;
  return chats
    .filter((chat) => chat.desk === 'working' || chat.desk === 'open')
    .sort((a, b) => rank(a.desk) - rank(b.desk) || b.lastActive - a.lastActive);
}

/** "Working now, orchard-shop"; "Open, field-notes". */
export function deskWords(desk?: Desk, folder?: string): string {
  const head = desk === 'working' ? 'Working now' : desk === 'open' ? 'Open' : desk === 'maybe' ? 'At your desk?' : '';
  return folder ? `${head}, ${folder}` : head;
}

/** The chat header's line while the desk has the chat. */
export function deskHeaderLine(desk?: Desk): string | undefined {
  return desk === 'working' ? 'Working at your desk' : desk === 'open' ? 'Open at your desk' : undefined;
}

/** A message the PC would not take, because the desk has the chat. */
export type HeldSend = { sessionId: string; state: 'open' | 'maybe' };

/** The Gate's own refusal codes for a chat the desk has. */
export function deskRefusal(error: unknown): HeldSend['state'] | null {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'open_at_desk' ? 'open' : code === 'maybe_at_desk' ? 'maybe' : null;
}

/** The Gate names no Bot for a coding tool's chat; the backend's only Bot has it. */
export function withBots(chats: WorkChat[], bots: { id: string; backendId?: string | null }[]): WorkChat[] {
  return chats.map((chat) => {
    if (chat.botId) return chat;
    const mine = bots.filter((bot) => bot.backendId === chat.backendId);
    return mine.length === 1 ? { ...chat, botId: mine[0].id } : chat;
  });
}
