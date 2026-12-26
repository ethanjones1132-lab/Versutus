import type { HermesNow } from './alerts';

export function stoppedLine(h: HermesNow, now: number): string {
  const words: string[] = [];
  if (h.since !== undefined) {
    const since = new Date(h.since);
    const today = new Date(now);
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const time = since.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    if (since.toDateString() === today.toDateString()) words.push(`${time} today.`);
    else if (since.toDateString() === yesterday.toDateString() && since.getHours() >= 18) words.push(`${time.replace(/ [AP]M$/, '')} last night.`);
    else words.push(`${since.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at ${time}.`);
  }
  if (h.due === 1) words.push('One routine has been due since.');
  else if (h.due > 1) words.push(`${h.due} routines have been due since.`);
  return words.join(' ');
}
