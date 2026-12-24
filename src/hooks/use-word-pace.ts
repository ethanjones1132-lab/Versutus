import { useEffect, useRef, useState } from 'react';

import { dueBy, nextShown, snapCut } from '@/lib/chat/word-pace';

/** At most 20 screen updates a second. */
const TICK_MS = 50;

/**
 * The part of `text` to draw now. While `live`, it is released at a steady
 * pace; the moment it is not, it is all of it. `key` names the run of words: a
 * new one starts from nothing, while a row mounted mid-reply starts from what
 * had already arrived.
 */
export function useWordPace(key: string | undefined, text: string, live: boolean): string {
  const [shown, setShown] = useState(() => ({ key, cut: text.length }));
  const latest = useRef({ key, text });
  const raw = useRef(text.length);
  const arrivals = useRef<{ at: number; total: number }[]>([]);

  useEffect(() => {
    if (latest.current.key !== key) {
      raw.current = 0;
      arrivals.current = [];
    }
    // A replayed reply starts its text over.
    raw.current = Math.min(raw.current, text.length);
    latest.current = { key, text };
    arrivals.current.push({ at: Date.now(), total: text.length });
  }, [key, text]);

  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => {
      const { key: now, text: words } = latest.current;
      raw.current = Math.max(nextShown({ shown: raw.current }, words.length, TICK_MS, false), dueBy(arrivals.current, Date.now()));
      // One arrival old enough to be due stands for every one before it.
      while (arrivals.current.length > 1 && arrivals.current[1].at <= Date.now() - 800) arrivals.current.shift();
      const cut = raw.current >= words.length ? words.length : snapCut(words, Math.floor(raw.current));
      setShown((was) => {
        const next = was.key === now ? Math.max(cut, Math.min(was.cut, words.length)) : cut;
        return was.key === now && was.cut === next ? was : { key: now, cut: next };
      });
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [live]);

  if (!live) return text;
  return text.slice(0, shown.key === key ? shown.cut : 0);
}
