/** A file that changed on the PC while a Bot or tool was working (gate/core/made-today.mjs). */
export type MadeFile = {
  environmentId: string;
  root: number;
  path: string;
  name: string;
  who: string;
  at: number;
  size: number;
};

export const isSameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** “While Scout was working · 3:40 PM”, with the day when it was not today. */
export function madeLine(who: string, at: number, now: number): string {
  const when = new Date(at);
  const clock = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = isSameDay(at, now) ? '' : `${when.toLocaleDateString([], { weekday: 'short' })} `;
  return `While ${who} was working · ${day}${clock}`;
}
