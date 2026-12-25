// ─── Stored messages into one reply ────────────────────────────────
// Pure. A Hermes chat stores each tool use as its own assistant message; a
// reply is all of the Bot's messages in a row, read as words and threads of
// work in the order they happened. Stored data is not changed.

import { splitBodyAroundActivity } from '@/lib/chat/activity-anchor';
import { stepWords, type Step, type StepWords } from '@/lib/chat/step-words';
import type { ChatMessage, ChatToolCall } from '@/lib/gateway/types';

export type { Step } from '@/lib/chat/step-words';

export type ReplyPart =
  | { type: 'steps'; steps: Step[] }
  | { type: 'words'; text: string; messageId: string };

export type Reply = {
  id: string;
  messages: ChatMessage[];
  parts: ReplyPart[];
  streaming: boolean;
  interrupted: boolean;
  /** When the reply began. */
  at?: number;
  /** When the message now being written began, where that is known. */
  since?: number;
};

/** The Bot's own words and work: not commands, notes or failure notices. */
export function isReplyMessage(message: ChatMessage): boolean {
  return message.role === 'assistant' && !message.command && !message.synthetic && !message.text.startsWith('Error:');
}

/** A reply's words as written (markdown source). */
export function replyText(reply: Reply): string {
  return reply.parts
    .flatMap((part) => (part.type === 'words' ? [part.text.trim()] : []))
    .filter(Boolean)
    .join('\n\n');
}

/** A failed call's reason: the first line of what the tool said, or nothing. */
function failureLine(detail: string | undefined): string | undefined {
  let said = detail?.trim();
  if (!said) return undefined;
  if (said.startsWith('{') || said.startsWith('[')) {
    // Structured: only its own error fields count; arguments are not a reason.
    try {
      const record = JSON.parse(said) as Record<string, unknown>;
      const error = record.error;
      const nested = error && typeof error === 'object' ? (error as Record<string, unknown>).message : error;
      said = [nested, record.message, record.stderr].find(
        (value): value is string => typeof value === 'string' && !!value.trim(),
      )?.trim();
    } catch {
      return undefined;
    }
  }
  return said?.split('\n')[0].trim() || undefined;
}

type Draft = { step: Step; words: StepWords; targets: Set<string> | null };

/** "Read 6 files": the label once two or more like steps are counted together. */
function countedLabel(words: StepWords, count: number): string {
  switch (words.group) {
    case 'read': return `Read ${count} files`;
    case 'write': return `Wrote ${count} files`;
    case 'edit': return `Edited ${count} files`;
    case 'list': return `Opened ${count} folders`;
    case 'search': return `Searched files ${count} times`;
    case 'command': return `Ran ${count} commands`;
    case 'web': return `Searched the web ${count} times`;
    case 'page': return `Opened ${count} pages`;
    case 'image': return `Made ${count} pictures`;
    case 'look': return `Looked at ${count} pictures`;
    case 'skill': return `Used ${count} skills`;
    default: return `${words.done} ${count} times`;
  }
}

/** Add a call to the thread, counted with the one before it when they are alike. */
function addCall(thread: Draft[], call: ChatToolCall, live: boolean, key: string): void {
  const words = stepWords(call);
  // A finished, unbroken reply has nothing still running.
  const state = call.status === 'error' ? 'failed' : call.status === 'running' && live ? 'running' : 'done';
  const previous = thread[thread.length - 1];
  if (previous && state !== 'failed' && previous.step.kind === 'work' && previous.step.state === state && previous.words.group === words.group) {
    const step = previous.step;
    step.calls.push(call);
    if (previous.targets && words.target) previous.targets.add(words.target);
    else previous.targets = null;
    step.count = previous.targets ? previous.targets.size : step.calls.length;
    if (call.durationMs !== undefined) step.ms = (step.ms ?? 0) + call.durationMs;
    step.label = step.count === 1 ? step.label : countedLabel(words, step.count);
    return;
  }
  const detail = state === 'failed' ? failureLine(call.detail) : undefined;
  thread.push({
    words,
    targets: words.target ? new Set([words.target]) : null,
    step: {
      key,
      kind: 'work',
      label: words[state],
      state,
      count: 1,
      calls: [call],
      group: words.group,
      ...(detail ? { detail } : {}),
      ...(call.durationMs !== undefined ? { ms: call.durationMs } : {}),
    },
  });
}

/**
 * The words written before and after a message's work.
 *
 * A live message records the moment (`activityAnchor`). A saved one does not:
 * when more of the reply follows it, its words led to the work; when it is the
 * last, its words are the answer to it.
 */
function aroundWork(message: ChatMessage, last: boolean): { before: string; after: string } {
  const { text, activityAnchor } = message;
  if (activityAnchor === undefined) {
    return last ? { before: '', after: text } : { before: text, after: '' };
  }
  return splitBodyAroundActivity(text, activityAnchor);
}

export function buildReply(messages: ChatMessage[]): Reply {
  const lastMessage = messages[messages.length - 1];
  const streaming = messages.some((message) => message.streaming);
  const interrupted = !!lastMessage?.interrupted;
  const live = messages.find((message) => message.streaming);
  const parts: ReplyPart[] = [];
  let thread: Draft[] = [];

  const closeThread = () => {
    if (thread.length) parts.push({ type: 'steps', steps: thread.map((draft) => draft.step) });
    thread = [];
  };
  const addWords = (text: string, messageId: string) => {
    if (!text.trim()) return;
    closeThread();
    parts.push({ type: 'words', text, messageId });
  };

  messages.forEach((message, index) => {
    const { before, after } = aroundWork(message, index === messages.length - 1);
    const calls = message.toolCalls ?? [];
    const live = !!message.streaming || !!message.interrupted;
    const thought = message.reasoning?.trim();
    const addThought = () => {
      if (!thought) return;
      const running = !!message.streaming && !calls.length && !after.trim();
      thread.push({
        words: { running: '', done: '', failed: '' },
        targets: null,
        step: {
          key: `${message.id}:thought`,
          kind: 'thought',
          label: running ? 'Thinking it through' : 'Thought it through',
          detail: thought,
          state: running ? 'running' : 'done',
          count: 1,
          calls: [],
        },
      });
    };

    // With no recorded moment, a thought still comes before the words it led to.
    if (message.activityAnchor === undefined) addThought();
    addWords(before, message.id);
    if (message.activityAnchor !== undefined) addThought();
    calls.forEach((call, at) => addCall(thread, call, live, `${message.id}:${call.id ?? call.name}:${at}`));
    addWords(after, message.id);
  });
  closeThread();

  return {
    id: messages[0]?.id ?? '',
    messages,
    parts,
    streaming,
    interrupted,
    ...(messages[0]?.timestamp ? { at: messages[0].timestamp } : {}),
    // Never an older message's: that would count from before this turn.
    ...(live?.timestamp && !live.startUnknown ? { since: live.timestamp } : {}),
  };
}
