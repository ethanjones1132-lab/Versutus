import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useSessionLabels } from '@/hooks/use-session-labels';
import { chatScopes, mergeChats, type AllChat } from '@/lib/gateway/all-chats';
import { allChatsStore, scopeKey } from '@/lib/gateway/all-chats-store';
import { sessionLabelKey } from '@/lib/gateway/session-labels';

export type AllChatsState = {
  chats: AllChat[];
  loaded: boolean;
  reading: boolean;
  /** Names of what could not be read. */
  missing: string[];
};

// Which PC each listed chat came from: one held over a switch is refused.
const owners = new WeakMap<AllChat, string>();
const NONE: never[] = [];

export function useAllChats(open: boolean): AllChatsState & {
  refresh(): void;
  rename(chat: AllChat, name: string): void;
  togglePin(chat: AllChat): void;
  remove(chat: AllChat): Promise<{ ok: boolean; reason?: string }>;
  /** A Bot's list may hold older chats. */
  hasOlder(botId: string): boolean;
  loadingOlder(botId: string): boolean;
  showOlder(botId: string): void;
} {
  const { activeGateway, backends, status, readScopedSessions, rememberedSessions, deleteSessionById } =
    useGateway();
  const roster = useBotRoster();
  const { labels, update } = useSessionLabels();
  const gatewayId = activeGateway?.id;
  // Until this PC's Bots are known, an unscoped read would list some chats twice.
  const rosterReady = roster.gatewayId === gatewayId && !roster.loading;
  const scopes = useMemo(
    () => (rosterReady ? chatScopes(roster.bots, backends, activeGateway?.name ?? 'Your PC') : NONE),
    [rosterReady, roster.bots, backends, activeGateway?.name],
  );
  const snapshot = useSyncExternalStore(allChatsStore.subscribe, allChatsStore.getSnapshot, allChatsStore.getSnapshot);
  const mine = snapshot.gatewayId === gatewayId;

  const load = useCallback(
    (force: boolean) => {
      if (!gatewayId || scopes.length === 0) return;
      allChatsStore.load({
        gatewayId,
        scopes,
        force,
        read: status === 'connected' ? (scope, limit) => readScopedSessions(gatewayId, scope, limit) : undefined,
        remembered: (scope) => rememberedSessions(gatewayId, scope),
      });
    },
    [gatewayId, scopes, status, readScopedSessions, rememberedSessions],
  );
  useEffect(() => {
    if (open) load(false);
  }, [open, load]);

  const chats = useMemo(() => {
    if (!gatewayId || !mine) return NONE;
    const merged = mergeChats(snapshot.reads, labels, gatewayId);
    for (const chat of merged) owners.set(chat, gatewayId);
    return merged;
  }, [gatewayId, mine, snapshot.reads, labels]);

  const label = useCallback(
    (chat: AllChat, patch: { label?: string; pinned?: boolean }) => {
      if (gatewayId && owners.get(chat) === gatewayId) update(sessionLabelKey(gatewayId, chat.id), patch);
    },
    [gatewayId, update],
  );

  const listsOf = useCallback(
    (botId: string) => scopes.filter(({ scope }) => scope.botId === botId).map(({ scope }) => scope),
    [scopes],
  );

  return {
    hasOlder: (botId: string) =>
      mine && status === 'connected' && listsOf(botId).some((scope) => snapshot.older.includes(scopeKey(scope))),
    loadingOlder: (botId: string) =>
      mine && listsOf(botId).some((scope) => snapshot.widening.includes(scopeKey(scope))),
    showOlder: (botId: string) => {
      if (!gatewayId) return;
      for (const scope of listsOf(botId)) {
        allChatsStore.widen(gatewayId, scope, (of, limit) => readScopedSessions(gatewayId, of, limit));
      }
    },
    chats,
    loaded: mine && snapshot.loaded,
    reading: mine && snapshot.reading,
    missing: mine ? snapshot.missing : NONE,
    refresh: useCallback(() => load(true), [load]),
    rename: useCallback((chat: AllChat, name: string) => label(chat, { label: name }), [label]),
    togglePin: useCallback((chat: AllChat) => label(chat, { pinned: !chat.pinned }), [label]),
    remove: useCallback(
      (chat: AllChat) => {
        const owner = owners.get(chat);
        if (!owner) return Promise.resolve({ ok: false, reason: 'That chat is no longer listed.' });
        return allChatsStore.once(`${owner}:${scopeKey(chat.scope)}:${chat.id}`, () =>
          deleteSessionById(chat.id, { ...chat.scope, gatewayId: owner }),
        );
      },
      [deleteSessionById],
    ),
  };
}
