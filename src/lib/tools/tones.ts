import type { BotCrestTone } from '@/lib/bot-avatar';
import type { ToolSymbol } from '@/lib/tools/buttons';

/** The colour of a job the PC does itself: its sheets and its output. */
export const PC_TONE: BotCrestTone = { from: '#CED6E8', to: '#363C50' };

/** A PC key is lit by its symbol, so a row of commands can be told apart at a glance. */
export const SYMBOL_TONES: Record<ToolSymbol, BotCrestTone> = {
  terminal: PC_TONE,
  play: { from: '#7FDDAE', to: '#1B6B48' },
  check: { from: '#F190C8', to: '#8C2766' },
  branch: { from: '#6FD2D8', to: '#12646E' },
  refresh: { from: '#8FA8FF', to: '#2F3F9E' },
  spark: { from: '#C59BFF', to: '#5A2F9C' },
  folder: { from: '#F0C27A', to: '#80561C' },
  bolt: { from: '#FFA67D', to: '#96432A' },
};
