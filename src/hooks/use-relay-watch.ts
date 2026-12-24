import { useEffect, useRef } from 'react';

import { PC_ABSENT_MS } from '@/lib/gateway/line-state';
import { watchRelay } from '@/lib/relay/registry';

export type RelayWatchHandlers = {
  /** The relay channel has not been ready for `PC_ABSENT_MS`. */
  onLost: () => void;
  /** It is ready again after `onLost` or `onRefused`. */
  onBack: () => void;
  /** The PC did not accept this phone. */
  onRefused: () => void;
};

/**
 * Turns the active gateway's relay states into the three things the connection
 * has to act on. A flap shorter than `PC_ABSENT_MS` says nothing at all.
 */
export function useRelayWatch(url: string | undefined, handlers: RelayWatchHandlers): void {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    if (!url) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let down = false;
    const stopTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const unwatch = watchRelay(url, ({ state, sinceMs }) => {
      // Closed is the app's own doing (forgetting or pairing again).
      if (state === 'closed') return stopTimer();
      if (state === 'ready') {
        stopTimer();
        if (down) {
          down = false;
          handlersRef.current.onBack();
        }
      } else if (state === 'refused') {
        stopTimer();
        down = true;
        handlersRef.current.onRefused();
      } else if (!down && !timer) {
        // One timer from the first state that was not ready; later ones do not restart it.
        timer = setTimeout(() => {
          timer = null;
          down = true;
          handlersRef.current.onLost();
        }, Math.max(0, sinceMs + PC_ABSENT_MS - Date.now()));
      }
    });
    return () => {
      stopTimer();
      unwatch();
    };
  }, [url]);
}
