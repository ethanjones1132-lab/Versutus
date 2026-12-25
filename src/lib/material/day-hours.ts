import { mixHex } from './ink';

/** The day's own colours: a lit and a deep one every three hours, midnight round to midnight. */
export const DAY_HOURS = [
  ['#A99DFF', '#5646D0'],
  ['#E596DC', '#84309A'],
  ['#FFA79A', '#A33A4E'],
  ['#F4A6C6', '#9A3F86'],
  ['#8FB4FF', '#2F56B8'],
  ['#62B6F2', '#1B5A90'],
  ['#A9A4FA', '#4F44BC'],
  ['#D9A3F6', '#7636AC'],
  ['#A99DFF', '#5646D0'],
] as const;

/** The colour of an hour, 0 to 24. */
export function hourTone(hour: number): { from: string; to: string } {
  const safe = Number.isFinite(hour) ? Math.max(0, Math.min(24, hour)) : 0;
  const at = Math.min(7, Math.floor(safe / 3));
  const t = safe / 3 - at;
  const [a, b] = [DAY_HOURS[at], DAY_HOURS[at + 1]];
  return { from: mixHex(a[0], b[0], t), to: mixHex(a[1], b[1], t) };
}
