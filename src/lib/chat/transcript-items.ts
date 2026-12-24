// ─── Transcript rows ───────────────────────────────────────────────
// One FlatList row is a message plus the day-divider decision taken from it
// and its predecessor. The fold runs once per message-array change, but a
// streaming turn rebuilds that array on every flush, and a rebuilt array used
// to hand every row a new object — so `MessageBubble`'s memo saw a changed
// `item` for bubbles that had not moved and re-rendered the whole transcript.
//
// This fold carries the previous row forward when its message object and its
// divider decision are unchanged; only the rows the flush touched are new.
// The result is identical to a from-scratch rebuild: same length, same order,
// same labels and same `showDivider` flags, including the `Today` →
// `Yesterday` rollover, because the label is compared as well as the message.

import { isReplyMessage } from '@/lib/chat/reply-blocks';
import type { ChatMessage } from '@/lib/gateway/types';

/** One transcript row: a message, or a whole reply, plus its day-divider decision. */
export type TranscriptItem = {
  /** The row's first message; its id is the row's key while a reply grows. */
  message: ChatMessage;
  /** Every message the row draws: more than one only for a reply. */
  messages: ChatMessage[];
  label: string | undefined;
  showDivider: boolean;
  /** The newest reply: the one whose actions stand open. */
  latest?: boolean;
  /** For a reply, the message of yours it answers, to ask again. */
  asked?: ChatMessage;
};

/** The day-divider copy for a timestamp (the cached formatter in production). */
export type DayDividerLabel = (timestamp: number) => string;

/**
 * Fold messages into transcript rows, reusing the previous row object when its
 * messages are the same objects and nothing derived about it moved.
 *
 * The Bot's messages in a row are one row. A new day starts another, so the
 * divider is not swallowed, and nothing joins a reply that was cut off.
 *
 * `previous` is the last folded list (empty on the first pass). The caller's
 * `renderItem` sees a stable object for every untouched row and a new one for
 * the row the flush changed.
 */
export function stableTranscriptItems(
  messages: readonly ChatMessage[],
  labelFor: DayDividerLabel,
  previous: readonly TranscriptItem[] = [],
): TranscriptItem[] {
  const runs: { messages: ChatMessage[]; label: string | undefined; reply: boolean; asked?: ChatMessage }[] = [];
  let asked: ChatMessage | undefined;
  let latest = -1;

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    const label = message.timestamp ? labelFor(message.timestamp) : undefined;
    const reply = isReplyMessage(message);
    const run = runs[runs.length - 1];
    if (reply && run?.reply && !run.messages[run.messages.length - 1].interrupted && (!label || !run.label || label === run.label)) {
      run.messages.push(message);
      continue;
    }
    if (message.role === 'user' && !message.command && (message.text.trim() || message.attachments?.length)) {
      asked = message;
    }
    if (reply) latest = runs.length;
    runs.push({ messages: [message], label, reply, ...(reply && asked ? { asked } : {}) });
  }

  const carriedById = new Map(previous.map((item) => [item.message.id, item]));
  let previousLabel: string | undefined;

  return runs.map((run, index) => {
    const message = run.messages[0];
    const showDivider = !!run.label && run.label !== previousLabel;
    previousLabel = run.label;
    const isLatest = index === latest;

    const carried = carriedById.get(message.id);
    return carried !== undefined &&
      carried.messages.length === run.messages.length &&
      carried.messages.every((one, at) => one === run.messages[at]) &&
      carried.label === run.label &&
      carried.showDivider === showDivider &&
      !!carried.latest === isLatest &&
      carried.asked === run.asked
      ? carried
      : {
          message,
          messages: run.messages,
          label: run.label,
          showDivider,
          ...(isLatest ? { latest: true } : {}),
          ...(run.asked ? { asked: run.asked } : {}),
        };
  });
}
