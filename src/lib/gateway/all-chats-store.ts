/**
 * What has been read for the all-chats list, shared by the drawer and the
 * picker. Reads run two at a time, only when asked for: no polling.
 */
import type { ChatScope } from '@/lib/gateway/all-chats';
import { nextSessionListLimit, SESSION_LIST_PAGE_SIZE, sessionListMayHaveOlder } from '@/lib/gateway/session-list';
import type { HermesSession } from '@/lib/gateway/types';

export const ALL_CHATS_FRESH_MS = 30_000;
export const ALL_CHATS_READ_TIMEOUT_MS = 10_000;
const READS_AT_ONCE = 2;

export type ScopeRead = { scope: ChatScope; name: string };

export type AllChatsSnapshot = {
  gatewayId: string | undefined;
  reads: { scope: ChatScope; sessions: HermesSession[] }[];
  /** Every list has been asked once and has answered, well or badly. */
  loaded: boolean;
  reading: boolean;
  /** Names of the lists whose last read failed. */
  missing: string[];
  /** Keys of the lists that may hold older chats than were read. */
  older: string[];
  /** Keys of the lists a wider read is running for. */
  widening: string[];
};

export type AllChatsLoad = {
  gatewayId: string;
  scopes: ScopeRead[];
  /** Absent while the gateway is unreachable: only remembered chats paint. `limit` is set once widened. */
  read?: (scope: ChatScope, limit?: number) => Promise<HermesSession[]>;
  remembered?: (scope: ChatScope) => Promise<HermesSession[] | undefined>;
  force?: boolean;
  now?: () => number;
};

export function scopeKey(scope: ChatScope): string {
  return JSON.stringify([scope.backendId, scope.botId ?? '', scope.folderId ?? '']);
}

type Entry = ScopeRead & {
  sessions?: HermesSession[];
  /** A read has answered, so a remembered page may no longer paint. */
  answered: boolean;
  failed: boolean;
  pending: boolean;
  readAt?: number;
  /** How far "show older" has widened this list, and how wide the rows held are. */
  limit?: number;
  got?: number;
};

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function createAllChatsStore() {
  let gatewayId: string | undefined;
  /** Bumped on a switch, so nothing started for the last gateway lands. */
  let generation = 0;
  let entries = new Map<string, Entry>();
  let queue: { entry: Entry; run: () => Promise<HermesSession[]>; now: () => number }[] = [];
  let running = 0;
  const listeners = new Set<() => void>();
  const inFlight = new Map<string, Promise<unknown>>();

  const build = (): AllChatsSnapshot => {
    const all = [...entries.values()];
    return {
      gatewayId,
      reads: all.flatMap(({ scope, sessions }) => (sessions ? [{ scope, sessions }] : [])),
      loaded: all.length > 0 && all.every((entry) => entry.answered),
      reading: all.some((entry) => entry.pending),
      missing: all.filter((entry) => entry.failed).map((entry) => entry.name),
      older: all
        .filter((entry) => sessionListMayHaveOlder(entry.sessions?.length ?? 0, entry.got ?? SESSION_LIST_PAGE_SIZE))
        .map((entry) => scopeKey(entry.scope)),
      widening: all.filter((entry) => entry.pending && entry.limit).map((entry) => scopeKey(entry.scope)),
    };
  };
  let snapshot = build();
  const emit = () => {
    snapshot = build();
    listeners.forEach((listener) => listener());
  };

  const pump = () => {
    while (running < READS_AT_ONCE && queue.length > 0) {
      const { entry, run, now } = queue.shift()!;
      const started = generation;
      const asked = entry.limit;
      running += 1;
      const settle = (sessions?: HermesSession[]) => {
        if (started !== generation) return;
        running -= 1;
        entry.pending = false;
        entry.answered = true;
        entry.failed = !sessions;
        entry.readAt = now();
        if (sessions) {
          entry.sessions = sessions;
          entry.got = asked;
        }
        emit();
        pump();
      };
      within(Promise.resolve().then(run), ALL_CHATS_READ_TIMEOUT_MS).then(settle, () => settle());
    }
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => snapshot,

    load({ gatewayId: next, scopes, read, remembered, force, now = Date.now }: AllChatsLoad) {
      if (next !== gatewayId) {
        gatewayId = next;
        generation += 1;
        entries = new Map();
        queue = [];
        running = 0;
      }
      const started = generation;
      const previous = entries;
      entries = new Map(
        scopes.map(({ scope, name }) => {
          const key = scopeKey(scope);
          const entry = previous.get(key) ?? { scope, name, answered: false, failed: false, pending: false };
          entry.name = name;
          return [key, entry];
        }),
      );
      for (const entry of entries.values()) {
        if (!entry.sessions && !entry.answered && remembered) {
          remembered(entry.scope)
            .then((sessions) => {
              if (started !== generation || entry.sessions || !sessions) return;
              entry.sessions = sessions;
              emit();
            })
            .catch(() => undefined);
        }
        const fresh = entry.readAt !== undefined && now() - entry.readAt < ALL_CHATS_FRESH_MS;
        if (!read || entry.pending || (fresh && !force)) continue;
        entry.pending = true;
        queue.push({
          entry,
          run: () => (entry.limit ? read(entry.scope, entry.limit) : read(entry.scope)),
          now,
        });
      }
      // A list no longer asked for is not read either.
      queue = queue.filter(({ entry }) => entries.get(scopeKey(entry.scope)) === entry);
      emit();
      pump();
    },

    /** Read one list a page further. */
    widen(forGateway: string, scope: ChatScope, read: NonNullable<AllChatsLoad['read']>, now = Date.now) {
      if (forGateway !== gatewayId) return;
      const entry = entries.get(scopeKey(scope));
      if (!entry || entry.pending) return;
      const limit = nextSessionListLimit(entry.got ?? SESSION_LIST_PAGE_SIZE);
      entry.limit = limit;
      entry.pending = true;
      queue.push({ entry, run: () => read(entry.scope, limit), now });
      emit();
      pump();
    },

    /** A chat was deleted: take it out of its own list. */
    drop(forGateway: string, id: string, scope: ChatScope) {
      if (forGateway !== gatewayId) return;
      const entry = entries.get(scopeKey(scope));
      if (!entry?.sessions) return;
      entry.sessions = entry.sessions.filter((session) => session.id !== id);
      emit();
    },

    /** Callers asking for the same thing while it runs share one request. */
    once<T>(key: string, work: () => Promise<T>): Promise<T> {
      const running = inFlight.get(key) as Promise<T> | undefined;
      if (running) return running;
      const started = work().finally(() => inFlight.delete(key));
      inFlight.set(key, started);
      return started;
    },
  };
}

export const allChatsStore = createAllChatsStore();
