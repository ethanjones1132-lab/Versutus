import { useCallback, useEffect, useRef, useState } from 'react';

import { roomBelow, roomKept } from '@/lib/chat/auto-scroll';

type Row = { message: { id: string; role: string } };

const lastOfYours = (rows: readonly Row[]) => {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].message.role === 'user') return rows[index].message.id;
  }
  return undefined;
};

/**
 * The empty room kept under a sent message. `anchor()` is called as something is
 * sent; the next message of yours to appear becomes the one held at the top.
 * While the reply is live the room is whatever it has not filled yet; once it
 * settles, what is out of sight is given back and the rest as you scroll up.
 */
export function useSendRoom({
  live,
  top,
  paddingBottom,
  gap,
}: {
  live: boolean;
  /** Where the sent message should sit, from the top of the list. */
  top: number;
  paddingBottom: number;
  gap: number;
}) {
  const [room, setRoom] = useState(0);
  const at = useRef({
    anchor: undefined as string | undefined,
    wanted: undefined as { after: string | undefined } | undefined,
    heights: new Map<string, number>(),
    viewport: 0,
    offset: 0,
    content: 0,
    cap: Infinity,
    room: 0,
    glide: false,
    live: false,
    rows: [] as readonly Row[],
    top,
    paddingBottom,
    gap,
  });

  const update = useCallback(() => {
    const now = at.current;
    const from = now.anchor ? now.rows.findIndex((row) => row.message.id === now.anchor) : -1;
    let next = 0;
    if (from >= 0 && now.heights.has(now.anchor!)) {
      let tail = 0;
      for (const row of now.rows.slice(from)) tail += (now.heights.get(row.message.id) ?? 0) + now.gap;
      next = Math.min(now.cap, roomBelow(now.viewport, now.top, tail + now.paddingBottom));
    }
    if (next !== now.room) {
      now.room = next;
      setRoom(next);
    }
  }, []);

  useEffect(() => {
    const now = at.current;
    now.top = top;
    now.paddingBottom = paddingBottom;
    now.gap = gap;
    update();
  }, [gap, paddingBottom, top, update]);

  /** The transcript as it is now. */
  const setRows = useCallback(
    (rows: readonly Row[]) => {
      const now = at.current;
      now.rows = rows;
      const yours = lastOfYours(rows);
      if (now.wanted && yours && yours !== now.wanted.after) {
        now.anchor = yours;
        now.wanted = undefined;
        now.cap = Infinity;
      }
      update();
    },
    [update],
  );

  useEffect(() => {
    const now = at.current;
    if (now.live && !live && now.anchor) now.cap = roomKept(now.room, now.offset, now.viewport, now.content);
    now.live = live;
    update();
  }, [live, update]);

  const anchor = useCallback(() => {
    at.current.wanted = { after: lastOfYours(at.current.rows) };
    at.current.glide = true;
  }, []);
  const reset = useCallback(() => {
    const now = at.current;
    now.anchor = now.wanted = undefined;
    now.cap = Infinity;
    now.glide = false;
    update();
  }, [update]);
  const measureRow = useCallback(
    (id: string, height: number) => {
      at.current.heights.set(id, height);
      update();
    },
    [update],
  );
  const onViewport = useCallback(
    (height: number) => {
      at.current.viewport = height;
      update();
    },
    [update],
  );
  const onScrolled = useCallback(
    (offset: number, content: number) => {
      const now = at.current;
      now.offset = offset;
      now.content = content;
      // Given back as it goes out of sight, never while it is still being filled.
      if (now.anchor && !now.live && now.room > 0) {
        now.cap = Math.min(now.cap, roomKept(now.room, offset, now.viewport, content));
        update();
      }
    },
    [update],
  );
  /** True once after a send, for the scroll that carries your message up. */
  const takeGlide = useCallback(() => {
    const glide = at.current.glide && at.current.room > 0;
    if (glide) at.current.glide = false;
    return glide;
  }, []);
  const onContent = useCallback((height: number) => {
    at.current.content = height;
  }, []);

  return { room, anchor, reset, setRows, measureRow, onViewport, onScrolled, onContent, takeGlide };
}
