import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { Platform } from 'react-native';

import { useGateway } from '@/context/gateway-provider';
import { useHandsfreeVoice } from '@/context/handsfree-voice-provider';
import { supportsHandsfreeCalls } from '@/lib/voice/voice-engine-choice';

/**
 * Call a Bot from any tab, or nothing where this phone cannot start a call. A
 * call is spoken into a conversation, so the Bot's own opens first and Chat
 * asks there, as it does for a call link.
 */
export function useCallBot(): ((botId: string) => void) | undefined {
  const { openBot, requestSurface } = useGateway();
  const { canStart } = useHandsfreeVoice();
  const router = useRouter();
  const call = useCallback(
    (botId: string) => {
      requestSurface({ kind: 'bot', botId });
      router.navigate('/chat');
      const refused = () => requestSurface({ kind: 'opening' });
      void openBot(botId).then((opened) => {
        if (!opened) return refused();
        router.navigate({
          pathname: '/chat',
          params: { call: '1', callRequest: String(Date.now()), callBot: botId },
        });
      }, refused);
    },
    [openBot, requestSurface, router],
  );
  return canStart && supportsHandsfreeCalls(Platform.OS) ? call : undefined;
}
