function dayStart(ms: number, back = 0): number {
  const day = new Date(ms);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - back);
  return day.getTime();
}

/** When a chat was last used: Today, a weekday while it can only mean one day, then the date. */
export function chatDay(at: number | null, now: number, locale?: string): string {
  if (at == null) return '';
  if (at >= dayStart(now)) return 'Today';
  const recent = at >= dayStart(now, 6);
  return new Intl.DateTimeFormat(locale, recent ? { weekday: 'long' } : { month: 'short', day: 'numeric' })
    .format(new Date(at));
}
