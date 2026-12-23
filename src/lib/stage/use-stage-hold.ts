/**
 * Holds the stage light still while a list moves: the field and the live stone
 * redrawing under a scroll cost it frames. The handlers go on the list, and the
 * hold is never left on.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';

import { signalMoving } from '@/lib/stage/signals';

/** Long enough for momentum to announce itself after a drag ends. */
const RELEASE_MS = 120;
/** A hold whose end event never came. */
const STUCK_MS = 4000;

export function useStageHold(focused = true) {
  const holding = useRef(false);
  const release = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stuck = useRef<ReturnType<typeof setTimeout>>(undefined);

  const letGo = useCallback(() => {
    clearTimeout(release.current);
    clearTimeout(stuck.current);
    if (!holding.current) return;
    holding.current = false;
    signalMoving(false);
  }, []);

  const watch = useCallback(() => {
    clearTimeout(stuck.current);
    stuck.current = setTimeout(letGo, STUCK_MS);
  }, [letGo]);

  useEffect(() => {
    const app = AppState.addEventListener('change', (state) => {
      if (state !== 'active') letGo();
    });
    return () => {
      app.remove();
      letGo();
    };
  }, [letGo]);

  useEffect(() => {
    if (!focused) letGo();
  }, [focused, letGo]);

  return useMemo(() => {
    const moved = () => {
      if (holding.current) watch();
    };
    const settle = () => {
      if (!holding.current) return;
      watch();
      clearTimeout(release.current);
      release.current = setTimeout(letGo, RELEASE_MS);
    };
    return {
      onScrollBeginDrag: () => {
        clearTimeout(release.current);
        holding.current = true;
        signalMoving(true);
        watch();
      },
      onScroll: moved,
      onScrollEndDrag: settle,
      onMomentumScrollBegin: () => {
        clearTimeout(release.current);
        moved();
      },
      onMomentumScrollEnd: settle,
    };
  }, [letGo, watch]);
}
