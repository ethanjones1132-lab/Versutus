import { useCallback, useEffect, useRef } from 'react';

import { useGateway } from '@/context/gateway-provider';
import { openScope, type AllChat } from '@/lib/gateway/all-chats';

/**
 * Open a chat from a list of every Bot's, the same way from each list. False
 * when it would not open; `onOpened` only runs on the PC it was pressed on.
 */
export function useOpenChat(onOpened: () => void): (chat: AllChat) => Promise<boolean> {
  const { activeGateway, selectedBotId, selectSession, requestSurface } = useGateway();
  const gatewayId = activeGateway?.id;
  const gatewayIdRef = useRef(gatewayId);
  useEffect(() => {
    gatewayIdRef.current = gatewayId;
  }, [gatewayId]);

  return useCallback(
    async (chat: AllChat) => {
      const pressedOn = gatewayIdRef.current;
      let opened: boolean | void;
      try {
        opened = await selectSession(chat.id, openScope(chat.scope, selectedBotId));
      } catch {
        opened = false;
      }
      // A switch meanwhile leaves nothing to report and nowhere to go.
      if (gatewayIdRef.current !== pressedOn) return true;
      if (opened !== true) return false;
      const { botId } = chat.scope;
      requestSurface(botId ? { kind: 'bot', botId } : { kind: 'configurable' });
      onOpened();
      return true;
    },
    [selectSession, selectedBotId, requestSurface, onOpened],
  );
}
