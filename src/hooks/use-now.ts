import { useEffect, useState } from 'react';

/** Ticking clock for live elapsed-time displays. Ticks only while `active`. A new `stamp` reads it at once. */
export function useNow(intervalMs = 1000, active = true, stamp?: unknown): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active || stamp === undefined) return undefined;
    const first = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(first);
  }, [active, stamp]);

  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, active]);

  return now;
}
