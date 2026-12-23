import { useCallback, useMemo, useRef } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

/**
 * Keeps a list from being left scrolled past its end. A page that gets shorter
 * (another Gate, a search) can otherwise stay at its old offset and show
 * nothing, and no scroll event says so.
 */
export function useScrollClamp({
  scrollTo,
  onMoved,
  wanted,
}: {
  scrollTo: (y: number) => void;
  /** Told of each move made here, since no scroll event may follow. */
  onMoved?: (y: number) => void;
  /** A position being restored: it is aimed for, as far as the page reaches. */
  wanted?: () => number | null;
}) {
  const offset = useRef(0);
  const viewHeight = useRef(0);
  const contentHeight = useRef(0);

  const move = useCallback(
    (y: number) => {
      offset.current = y;
      scrollTo(y);
      onMoved?.(y);
    },
    [scrollTo, onMoved],
  );

  const settle = useCallback(() => {
    const end =
      viewHeight.current && contentHeight.current
        ? Math.max(0, contentHeight.current - viewHeight.current)
        : Infinity;
    const target = wanted?.() ?? null;
    if (target !== null) move(Math.min(target, end));
    else if (offset.current > end) move(end);
  }, [move, wanted]);

  return useMemo(
    () => ({
      offset: () => offset.current,
      toTop: () => move(0),
      onScroll: (event: ScrollEvent) => {
        offset.current = event.nativeEvent.contentOffset.y;
      },
      onLayout: (event: LayoutChangeEvent) => {
        viewHeight.current = event.nativeEvent.layout.height;
        settle();
      },
      onContentSizeChange: (_width: number, height: number) => {
        contentHeight.current = height;
        settle();
      },
    }),
    [move, settle],
  );
}
