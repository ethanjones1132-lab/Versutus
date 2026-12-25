import { whenWords, type WhenChoice } from '@/lib/routines/when';

const JOB_SHOWN = 96;
const NAME_LONG = 36;

const firstLine = (text: string) => text.split('\n').map((line) => line.trim()).find(Boolean) ?? '';

/** A step's words as the end of "forge will …": one line, no full stop, and no capital a name does not need. */
export function jobWords(prompt: string): string {
  const line = firstLine(prompt);
  const whole = line === prompt.trim();
  const cut = line.length > JOB_SHOWN ? line.slice(0, line.lastIndexOf(' ', JOB_SHOWN) > 40 ? line.lastIndexOf(' ', JOB_SHOWN) : JOB_SHOWN) : line;
  const plain = /^[A-Z][a-z]+\b/.test(cut) && !/^I\b/.test(cut) ? cut.charAt(0).toLowerCase() + cut.slice(1) : cut;
  const more = !whole || cut.length < line.length;
  return `${plain.replace(/[.,;:\s]+$/, '')}${more ? '…' : ''}`;
}

/** A name for a routine nobody has named: the start of what it does. */
export function suggestedName(prompt: string): string {
  const clause = firstLine(prompt).split(/[.,;:!?]|\s(?:and|then|to tell)\s/)[0]?.trim() ?? '';
  if (!clause) return '';
  let name = '';
  for (const word of clause.split(/\s+/)) {
    if (name && name.length + word.length + 1 > NAME_LONG) break;
    name = name ? `${name} ${word}` : word;
  }
  return (name.charAt(0).toUpperCase() + name.slice(1)).slice(0, 80);
}

/** Its place on a clock face: every hour of the day it runs at, or none when nothing sets one. */
export function clockHours(choice: WhenChoice): number[] {
  if (choice.kind === 'days') return [choice.hour + choice.minute / 60];
  if (choice.kind !== 'every') return [];
  const gap = choice.unit === 'hours' ? choice.count : choice.count / 60;
  return Array.from({ length: Math.round(24 / gap) }, (_, at) => at * gap);
}

/** How the sentence opens. A schedule the builder cannot word stays as its text. */
export function whenOpening(choice: WhenChoice, hour12: boolean): string {
  return whenWords(choice, hour12).trim() || 'When you tap';
}
