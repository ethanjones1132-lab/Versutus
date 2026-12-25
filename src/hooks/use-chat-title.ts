import { useSyncExternalStore } from 'react';

import { useGateway } from '@/context/gateway-provider';
import { useSessionLabels } from '@/hooks/use-session-labels';
import { allChatsStore } from '@/lib/gateway/all-chats-store';
import { sessionLabelKey, sessionLabelTitle } from '@/lib/gateway/session-labels';

/**
 * The name of the open chat: the operator's own, else the title the all-chats
 * lists know it by, else the session list's, else Untitled. The session list is
 * only read again when the chats sheet opens, so a chat opened from another
 * Bot's list has no row in it.
 */
export function useChatTitle(listTitle: string | undefined): string | undefined {
  const { activeGateway, currentSessionId, selectedBotId, selectedBackendId } = useGateway();
  const gatewayId = activeGateway?.id;
  const { labels } = useSessionLabels();
  const snapshot = useSyncExternalStore(allChatsStore.subscribe, allChatsStore.getSnapshot, allChatsStore.getSnapshot);
  if (!currentSessionId) return undefined;

  const reads = gatewayId && snapshot.gatewayId === gatewayId ? snapshot.reads : [];
  const known = reads
    .filter(({ scope }) =>
      (scope.botId ?? '') === (selectedBotId ?? '') && (!!selectedBotId || scope.backendId === (selectedBackendId ?? '')),
    )
    .flatMap(({ sessions }) => sessions)
    .find((session) => session.id === currentSessionId);
  return sessionLabelTitle(
    known?.title?.trim() || listTitle,
    gatewayId ? labels[sessionLabelKey(gatewayId, currentSessionId)] : undefined,
  );
}
