/**
 * What an agent may do without asking in one chat: Ask, Auto or Planning.
 * The PC keeps each chat's mode and settles requests by it (ADR 0028).
 */

import type { ChatMessage } from '@/lib/gateway/types';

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

/**
 * The modes the PC offers for one chat, and the one new chats start on. A tool
 * that cannot ask before it edits has no Ask; an older PC names neither.
 */
export function parseModeChoices(body: { modes?: unknown; start?: unknown } | null | undefined): { modes: ChatMode[]; start: ChatMode } {
  const named = Array.isArray(body?.modes) ? body.modes : [];
  const modes = CHAT_MODES.map((entry) => entry.mode).filter((mode) => named.length === 0 || named.includes(mode));
  return { modes, start: parseChatMode(body?.start) ?? 'ask' };
}

/** The header's line for a chat that is not on Ask, so a wider mode is never out of sight. */
export function chatModeHeaderLine(mode: ChatMode | null | undefined): string | undefined {
  // Short enough to be read whole beside the call and chats buttons.
  if (mode === 'auto') return 'Auto: no asking';
  if (mode === 'planning') return 'Planning only';
  return undefined;
}

/** A status line with the wider mode kept in sight, so it never hides behind it. */
export function withChatMode(line: string, mode: ChatMode | null | undefined): string {
  return mode === 'auto' || mode === 'planning' ? `${line} · ${chatModeName(mode)}` : line;
}

/** One thing a chat's mode decided on its own, as the PC recorded it. */
export type ModeRuling = NonNullable<ChatMessage['modeRuling']> & { at: number };

export function parseModeRulings(value: unknown): ModeRuling[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    const entry = row as Record<string, unknown> | null;
    if (!entry || typeof entry.at !== 'number' || (entry.decision !== 'approve' && entry.decision !== 'deny')) return [];
    const mode = parseChatMode(entry.mode) ?? 'auto';
    return [{
      at: entry.at,
      decision: entry.decision,
      mode,
      kind: typeof entry.kind === 'string' ? entry.kind : 'other',
      summary: typeof entry.summary === 'string' ? entry.summary : '',
    }];
  });
}

/** The words a ruling's line says: what was done or stopped, in a few words. */
export function modeRulingWords(ruling: Pick<ModeRuling, 'decision' | 'kind' | 'summary'>): string {
  const what = rulingTarget(ruling.summary);
  if (ruling.decision === 'deny') return `Planning stopped${what ? `: ${what}` : ' a change'}`;
  if (ruling.kind === 'edit') return `Auto edited${what ? `: ${what}` : ' a file'}`;
  return `Auto ran${what ? `: ${what}` : ' a command'}`;
}

/** The command or file a summary names, where its tool wrote one as JSON. */
function rulingTarget(summary: string): string {
  const json = /^[^:{]*:\s*(\{.*)$/.exec(summary)?.[1];
  if (json) {
    try {
      const input = JSON.parse(json) as Record<string, unknown>;
      for (const key of ['command', 'file_path', 'notebook_path', 'path']) {
        if (typeof input[key] === 'string' && input[key]) return String(input[key]);
      }
    } catch {
      // A cut summary is not JSON any more; it is shown as it is.
    }
  }
  return summary;
}

const moment = (at: number) => (at < 1e12 ? at * 1000 : at);
/** How far apart the phone's clock and the PC's may be before a line is dropped. */
const SLACK_MS = 30_000;

/**
 * Fold the rulings into the thread: each line goes under the newest message
 * from before it, so a command Auto ran sits under the reply that ran it.
 */
export function withModeRulings(messages: ChatMessage[], rulings: ModeRuling[]): ChatMessage[] {
  if (rulings.length === 0) return messages;
  const dated = messages.filter((message) => typeof message.timestamp === 'number' && !message.modeRuling);
  if (dated.length === 0) return messages;
  const from = moment(dated[0].timestamp!) - SLACK_MS;
  const under = new Map<string, ChatMessage[]>();
  for (const [nth, ruling] of [...rulings].sort((a, b) => a.at - b.at).entries()) {
    const at = moment(ruling.at);
    if (at < from) continue;
    let target = dated[0];
    for (const message of dated) if (moment(message.timestamp!) <= at) target = message;
    // A reply drawn as one from several messages is not split: the line goes
    // after the last of them, before the next message you sent.
    let index = messages.indexOf(target);
    while (index + 1 < messages.length && messages[index + 1].role !== 'user') index += 1;
    target = messages[index];
    const line: ChatMessage = {
      id: `mode-ruling-${ruling.at}-${nth}`,
      role: 'system',
      text: modeRulingWords(ruling),
      timestamp: ruling.at,
      modeRuling: { decision: ruling.decision, mode: ruling.mode, kind: ruling.kind, summary: ruling.summary },
    };
    under.set(target.id, [...(under.get(target.id) ?? []), line]);
  }
  return messages.flatMap((message) => [message, ...(under.get(message.id) ?? [])]);
}
