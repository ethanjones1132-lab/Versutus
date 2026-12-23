import { useRouter } from 'expo-router';
import { useCallback } from 'react';

import { useGateway } from '@/context/gateway-provider';

/**
 * Open a Bot's conversation from any tab. Chat comes forward at once and shows
 * that Bot while its conversation loads, as a tap inside Chat does. A Bot that
 * will not open leaves the operator on Chat's own first screen, where the
 * provider's error line says why.
 */
export function useOpenBotChat(): (botId: string, sessionId?: string) => void {
  const { openBot, requestSurface, selectSession } = useGateway();
  const router = useRouter();
  return useCallback(
    (botId, sessionId) => {
      requestSurface({ kind: 'bot', botId });
      router.navigate('/chat');
      void openBot(botId)
        .then((opened) => {
          if (!opened) requestSurface({ kind: 'opening' });
          else if (sessionId) selectSession(sessionId);
        })
        .catch(() => requestSurface({ kind: 'opening' }));
    },
    [openBot, requestSurface, router, selectSession],
  );
}
