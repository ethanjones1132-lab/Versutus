import { useEffect, useState } from 'react';

import { dayFraction } from '@/lib/routines/day-words';

/** To the nearest five minutes: a small ring shows no less, and nothing redraws for less. */
const read = () => Math.round((dayFraction(new Date()) / 24) * 288) / 288;

/** How much of today has gone, 0 to 1, kept current while it is looked at. */
export function useDayFraction(active: boolean): number {
  const [day, setDay] = useState(read);
  useEffect(() => {
    if (!active) return undefined;
    const first = setTimeout(() => setDay(read()), 0);
    const timer = setInterval(() => setDay(read()), 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [active]);
  return day;
}
