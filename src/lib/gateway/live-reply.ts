// A reply being written belongs to the conversation it was asked in. The
// screen's message list is only that conversation while you are in it, so the
// reply keeps its own copy and returns to the list when you come back.

import { preserveTurnBubbleAfterReload } from '@/lib/gateway/message-reducer';
import type { ChatMessage } from '@/lib/gateway/types';

export type ReplyScope = { gatewayId?: string; botId?: string; backendId?: string };

export type LiveReply = {
  scope: ReplyScope;
  sessionId?: string;
  /** The reply's own bubble, kept up to date whichever thread is on screen. */
  bubbles: ChatMessage[];
  done: boolean;
};

export type LiveReplies = Map<string, LiveReply>;

export function sameReplyScope(a: ReplyScope, b: ReplyScope): boolean {
  return a.gatewayId === b.gatewayId && a.botId === b.botId && a.backendId === b.backendId;
}

/**
 * The thread about to be painted, holding the replies that belong to it and no
 * others. `settled` is the read that owns the thread: a finished reply handed
 * back by it is not kept any longer.
 */
export function placeLiveReplies(
  replies: LiveReplies,
  next: readonly ChatMessage[],
  previous: readonly ChatMessage[],
  here: { scope: ReplyScope; sessionId?: string; settled: boolean },
): ChatMessage[] {
  let thread = [...next];
  for (const [turnId, reply] of replies) {
    const id = `run-${turnId}`;
    const seen = previous.find((message) => message.id === id || message.turnId === turnId);
    // Another chat of the same Bot is another conversation too.
    const elsewhere = !seen && reply.sessionId !== undefined && reply.sessionId !== here.sessionId;
    if (!sameReplyScope(reply.scope, here.scope) || elsewhere) {
      thread = thread.filter((message) => message.id !== id);
      continue;
    }
    // What is on screen wins (Stop and the settles act there), unless it is a
    // bubble left still while the reply went on.
    const own = reply.bubbles.find((message) => message.id === id);
    const behind = seen?.streaming && own && (!own.streaming || own.text.length > seen.text.length);
    const source = seen && !behind ? previous : reply.bubbles;
    thread = preserveTurnBubbleAfterReload(thread, source, turnId);
    if (reply.done && here.settled) replies.delete(turnId);
  }
  return thread;
}

/**
 * The same client, held to the Bot, backend and session it is scoped to now. A
 * request reads them when it is made, and a send makes some after the operator
 * may have moved on. A client with no scope of its own is handed back as it is.
 */
export function holdScope<T extends object>(client: T): T {
  if (!('setBotId' in client)) return client;
  const now = client as { botId?: string; backendId?: string; currentSessionId?: string };
  const held = (value: string | undefined) => ({ value, writable: true });
  return Object.create(client, {
    botId: held(now.botId),
    backendId: held(now.backendId),
    currentSessionId: held(now.currentSessionId),
  }) as T;
}
