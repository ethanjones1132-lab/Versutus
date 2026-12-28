/**
 * What an agent may do without asking in one chat: Ask, Auto or Planning.
 * The PC keeps each chat's mode and settles requests by it (ADR 0028).
 */

export type ChatMode = 'ask' | 'auto' | 'planning';

export const CHAT_MODES: { mode: ChatMode; name: string; says: string }[] = [
  { mode: 'ask', name: 'Ask', says: 'Asks before it edits a file or runs a command.' },
  { mode: 'auto', name: 'Auto', says: 'Edits files in this chat’s folder and runs commands without asking.' },
  { mode: 'planning', name: 'Planning', says: 'Reads and plans. Changes nothing.' },
];

export function chatModeName(mode: ChatMode): string {
  return CHAT_MODES.find((entry) => entry.mode === mode)?.name ?? 'Ask';
}

export function parseChatMode(value: unknown): ChatMode | null {
  return value === 'ask' || value === 'auto' || value === 'planning' ? value : null;
}

/** The header's line for a chat that is not on Ask, so a wider mode is never out of sight. */
export function chatModeHeaderLine(mode: ChatMode | null | undefined): string | undefined {
  if (mode === 'auto') return 'Auto: acts without asking';
  if (mode === 'planning') return 'Planning: changes nothing';
  return undefined;
}
