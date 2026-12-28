/**
 * Which folder each chat works in, and the last one used with each Bot, per PC.
 * The Gate finds a folder chat only when its folder id comes with the request,
 * so this is kept on the phone and read by the client.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { WorkFolder } from '@/lib/work/work';

const KEY = 'versutus.work.folders.v1';
/** The newest chats that keep their folder, per PC. */
const KEPT = 200;

type Saved = { chats: Record<string, string>; bots: Record<string, string> };

/** What the client asks while it builds a request. */
export type FolderLookup = {
  ofChat(sessionId: string): string | undefined;
  forNew(botId?: string, backendId?: string): string | undefined;
  created(sessionId: string, folderId: string | undefined): void;
  anyway(sessionId: string): boolean;
};

export function folderBotKey(botId?: string, backendId?: string): string {
  return botId ? `bot:${botId}` : `backend:${backendId ?? ''}`;
}

export function createFolderMemory() {
  const saved: Record<string, Saved> = {};
  const known = new Map<string, WorkFolder[]>();
  const accepted = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  /** The one read of what was kept on disk, shared by everyone who waits on it. */
  let loading: Promise<void> | null = null;

  const of = (gatewayId: string): Saved => (saved[gatewayId] ??= { chats: {}, bots: {} });
  const changed = () => {
    version += 1;
    for (const listener of listeners) listener();
  };
  const write = () => {
    changed();
    void AsyncStorage.setItem(KEY, JSON.stringify(saved)).catch(() => undefined);
  };
  const set = (map: Record<string, string>, key: string, folderId: string | null | undefined) => {
    if ((map[key] ?? null) === (folderId ?? null)) return false;
    // Re-inserted, so the newest stay when the map is trimmed.
    delete map[key];
    if (folderId) map[key] = folderId;
    for (const old of Object.keys(map).slice(0, -KEPT)) delete map[old];
    return true;
  };

  const memory = {
    /**
     * Settles once the folders kept on disk are known. A chat reopened when the
     * app starts is read in its own folder only if this has settled first.
     */
    ready(): Promise<void> {
      return (loading ??= memory.load());
    },
    async load(): Promise<void> {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        const stored = raw ? (JSON.parse(raw) as Record<string, Partial<Saved>>) : {};
        for (const [gatewayId, value] of Object.entries(stored)) {
          const mine = of(gatewayId);
          // What was chosen since the app started wins over what was on disk.
          mine.chats = { ...value?.chats, ...mine.chats };
          mine.bots = { ...value?.bots, ...mine.bots };
        }
        changed();
      } catch {
        // Unreadable means no remembered folders; every chat opens as today.
      }
    },
    ofChat: (gatewayId: string, sessionId: string): string | undefined => saved[gatewayId]?.chats[sessionId],
    keepChat(gatewayId: string, sessionId: string, folderId: string | null | undefined) {
      if (set(of(gatewayId).chats, sessionId, folderId)) write();
    },
    keepBot(gatewayId: string, botKey: string, folderId: string | null) {
      if (set(of(gatewayId).bots, botKey, folderId)) write();
    },
    /** The remembered folder, or the usual one once it is no longer allowed. */
    forNew(gatewayId: string, botKey: string): string | undefined {
      const chosen = saved[gatewayId]?.bots[botKey];
      const folders = known.get(gatewayId);
      if (!chosen || !folders) return chosen;
      return folders.some((folder) => folder.id === chosen && folder.there) ? chosen : undefined;
    },
    folders: (gatewayId: string): WorkFolder[] | undefined => known.get(gatewayId),
    setFolders(gatewayId: string, folders: WorkFolder[]) {
      if (JSON.stringify(known.get(gatewayId)) === JSON.stringify(folders)) return;
      known.set(gatewayId, folders);
      changed();
    },
    /** "Continue anyway", for as long as the app runs. */
    allowAnyway(gatewayId: string, sessionId: string) {
      accepted.add(`${gatewayId}:${sessionId}`);
      changed();
    },
    anyway: (gatewayId: string, sessionId: string) => accepted.has(`${gatewayId}:${sessionId}`),
    lookup(gatewayId: string): FolderLookup {
      return {
        ofChat: (sessionId) => memory.ofChat(gatewayId, sessionId),
        forNew: (botId, backendId) => memory.forNew(gatewayId, folderBotKey(botId, backendId)),
        created: (sessionId, folderId) => memory.keepChat(gatewayId, sessionId, folderId),
        anyway: (sessionId) => memory.anyway(gatewayId, sessionId),
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getVersion: () => version,
  };
  return memory;
}

export const folderMemory = createFolderMemory();

/** The tools whose chats can work in another folder. */
const FOLDER_TOOLS = new Set(['claude-code', 'codex', 'opencode']);

export type FolderChoice = { value: string | null; label: string; folders: WorkFolder[] };

/** What the message box shows for a new chat, or null when no folder can be chosen. */
export function folderChoice(
  memory: ReturnType<typeof createFolderMemory>,
  { gatewayId, botId, backendId, adapterId }: { gatewayId?: string; botId?: string; backendId?: string; adapterId?: string },
): FolderChoice | null {
  const folders = gatewayId ? memory.folders(gatewayId) : undefined;
  if (!gatewayId || !folders || !adapterId || !FOLDER_TOOLS.has(adapterId)) return null;
  const value = memory.forNew(gatewayId, folderBotKey(botId, backendId)) ?? null;
  const label = folders.find((folder) => folder.id === value)?.name ?? 'Usual folder';
  return { value, label, folders };
}
