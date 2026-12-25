// ─── Pure message-reducer for the chat surface ────────────────────
//
// These functions mirror the mutations `gateway-provider.tsx` performs on
// the local message list. Keeping them pure and in one place means:
//  - the MESSAGE_WINDOW_CAP is enforced on every growth path,
//  - streaming / error / abort behavior is unit-testable without React,
//  - future message state changes have a single place to live.

import type { ChatAttachment } from '@/lib/gateway/chat-parts';
import { appendBounded } from '@/lib/gateway/messages';
import type { TurnSettlementVerdict } from '@/lib/gateway/turn-resume';
import type { ChatMessage, ChatToolCall } from '@/lib/gateway/types';

function findStreamingIndex(messages: readonly ChatMessage[], runId: string): number {
  const byId = messages.findIndex((m) => m.id === `run-${runId}`);
  if (byId >= 0) return byId;
  // A re-attached turn writes into the bubble the live send was already filling,
  // which is keyed by the turn id it was minted for.
  return messages.findIndex((m) => m.turnId === runId);
}

/** The bubble that is the reply to `turnId`, by its own id or by its turn id. */
function findTurnIndex(messages: readonly ChatMessage[], turnId: string): number {
  const byId = messages.findIndex((m) => m.id === `run-${turnId}`);
  if (byId >= 0) return byId;
  return messages.findIndex((m) => m.turnId === turnId);
}

/** That bubble itself, when the list has one. */
function findTurnBubble(
  messages: readonly ChatMessage[],
  turnId: string,
): ChatMessage | undefined {
  const index = findTurnIndex(messages, turnId);
  return index >= 0 ? messages[index] : undefined;
}

/** Append a user turn to the window, with any image attachments (P1). */
export function addUserMessage(
  messages: readonly ChatMessage[],
  text: string,
  id?: string,
  attachments?: ChatAttachment[],
): ChatMessage[] {
  const message: ChatMessage = {
    id: id ?? `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role: 'user',
    text,
    timestamp: Date.now(),
    ...(attachments && attachments.length > 0 ? { attachments: [...attachments] } : {}),
  };
  return appendBounded([...messages], message);
}

/**
 * Append the assistant placeholder that streaming deltas will patch.
 *
 * `turnId` is the Gate turn this reply belongs to, and it is the bubble's key:
 * a re-attached turn reads `run-${turnId}`, so a phone that comes back to a turn
 * it was already streaming writes into THIS bubble instead of raising a second
 * one beside it.
 *
 * `runHandle` is the GATE's own run id for this turn, and only that: the bubble's
 * own `run-${runId}` key is a client-local id, which no gateway can resolve. A
 * caller with a real handle passes it so an interrupted bubble can be settled
 * from the run; a caller without one (every chat turn) passes nothing and the
 * bubble settles from history alone, as it did before the recovery ladder
 * learned to ask.
 */
export function addStreamingPlaceholder(
  messages: readonly ChatMessage[],
  runId: string,
  turnId?: string,
  runHandle?: string,
): ChatMessage[] {
  // A resend of the same line — an outbox flush the socket killed mid-send —
  // arrives under the turn id its first attempt already raised a bubble for,
  // and the Gate answers it as a replay of the turn that is running. A second
  // `run-${runId}` beside the first would leave two bubbles for one turn, only
  // the first of which any delta reaches; reuse it instead. Its held text goes
  // too, because the replay carries the turn from its first frame.
  const existing = findTurnIndex(messages, turnId ?? runId);
  if (existing >= 0) {
    const copy = [...messages];
    copy[existing] = {
      ...copy[existing],
      role: 'assistant',
      text: '',
      reasoning: undefined,
      toolCalls: undefined,
      // The replay carries the turn from its first frame, so the activity block
      // has not appeared yet in THIS text: a stale anchor would place it inside
      // text that no longer exists.
      activityAnchor: undefined,
      streaming: true,
      interrupted: false,
      interruptedReason: undefined,
      // The replay replaces whatever the bubble held — including a failed
      // turn's error notice — with model output, so it is no longer the app's
      // synthetic text and may travel as an assistant turn again.
      synthetic: undefined,
      ...(turnId ? { turnId } : {}),
      ...(runHandle ? { runHandle } : {}),
    };
    return copy;
  }
  const placeholder: ChatMessage = {
    id: `run-${runId}`,
    role: 'assistant',
    text: '',
    streaming: true,
    timestamp: Date.now(),
    ...(turnId ? { turnId } : {}),
    ...(runHandle ? { runHandle } : {}),
  };
  return appendBounded([...messages], placeholder);
}

/**
 * The streaming bubble for `turnId`, raised only when the thread has none.
 *
 * This is the re-attach path's whole move: a turn the Gate is still running is
 * the same turn whatever happened to the phone's connection, so its bubble is
 * re-used — interrupted or half-written — and streaming again. An interrupted
 * bubble that is followed afresh stops being interrupted, because the turn is
 * demonstrably not over.
 */
export function markTurnStreaming(
  messages: readonly ChatMessage[],
  turnId: string,
  /**
   * True when the caller is about to replay the turn from its FIRST frame (a
   * re-attach at seq 0). The journal is about to re-send every delta this
   * bubble already holds, so they are a prefix of the replay and must be
   * replaced rather than appended to — appending is how the same reply appears
   * twice after a mid-stream drop.
   */
  replayFromStart = false,
): ChatMessage[] {
  const idx = findTurnIndex(messages, turnId);
  if (idx < 0) {
    const raised = addStreamingPlaceholder([...messages], turnId, turnId);
    raised[raised.length - 1] = { ...raised[raised.length - 1], startUnknown: true };
    return raised;
  }
  const copy = [...messages];
  const bubble = copy[idx];
  // Stop settled this bubble on its own terms; a re-attach must not reopen it,
  // and must not throw away the text the operator chose to keep.
  const stopped = isStoppedTurn(bubble);
  copy[idx] = {
    ...bubble,
    streaming: !stopped,
    interrupted: false,
    interruptedReason: undefined,
    turnId,
    ...(replayFromStart && !stopped
      ? {
          text: '',
          reasoning: undefined,
          toolCalls: undefined,
          activityAnchor: undefined,
          // The replay's frames are what fill this bubble now; a failed turn's
          // synthetic notice no longer describes it.
          synthetic: undefined,
        }
      : {}),
  };
  return copy;
}

/** Append a streamed text delta to the placeholder. */
export function appendStreamDelta(
  messages: readonly ChatMessage[],
  runId: string,
  delta: string,
): ChatMessage[] {
  const idx = findStreamingIndex(messages, runId);
  if (idx < 0) return [...messages];
  const copy = [...messages];
  // The transport keeps delivering for a tick after the abort lands, and a
  // delta that arrives after Stop settled the bubble must not put its orb back:
  // the turn is over as far as this thread is concerned, and `stopped` is the
  // only record of that once the streaming flag is gone.
  copy[idx] = { ...copy[idx], text: copy[idx].text + delta, streaming: !isStoppedTurn(copy[idx]) };
  return copy;
}

/** Append a streamed reasoning/thinking delta to the placeholder. */
export function appendReasoningDelta(
  messages: readonly ChatMessage[],
  runId: string,
  delta: string,
): ChatMessage[] {
  const idx = findStreamingIndex(messages, runId);
  if (idx < 0) return [...messages];
  const copy = [...messages];
  const prev = copy[idx].reasoning ?? '';
  // The block first holds something on this delta: this is the text offset the
  // opener belongs at. Recorded once, so later thoughts and tool cards join the
  // same block where the FIRST piece of activity arrived.
  const anchor =
    copy[idx].activityAnchor === undefined && !prev
      ? { activityAnchor: copy[idx].text.length }
      : {};
  copy[idx] = {
    ...copy[idx],
    reasoning: prev + delta,
    streaming: !isStoppedTurn(copy[idx]),
    ...anchor,
  };
  return copy;
}

/** Merge a tool call into the streaming placeholder. */
export function appendToolCallDelta(
  messages: readonly ChatMessage[],
  runId: string,
  toolCall: ChatToolCall,
): ChatMessage[] {
  const idx = findStreamingIndex(messages, runId);
  if (idx < 0) return [...messages];
  const copy = [...messages];
  const existing = copy[idx].toolCalls ?? [];
  // Two invocations of the same tool are two cards. An id is the only thing
  // that separates them once the name and arguments are identical: a second
  // `shell` call used to merge into the first (the reducer matched by name when
  // no id was carried) and the turn showed one card for two pieces of work.
  // Without an id a fragment can only be the call already on screen, so the
  // name match stays.
  const match = existing.findIndex((item) =>
    toolCall.id ? item.id === toolCall.id : !item.id && item.name === toolCall.name,
  );
  const nextTools: ChatToolCall[] =
    match >= 0
      ? existing.map((item, i) => {
          if (i !== match) return item;
          const merged = { ...item, ...toolCall };
          // The same call can be reported again in a later fragment that still
          // says `running` (or says nothing at all). A terminal status already
          // on the card is the turn's own report that the tool finished, and a
          // fragment of the call is not evidence to reopen it.
          if (item.status === 'complete' || item.status === 'error') {
            if (toolCall.status === undefined || toolCall.status === 'running') {
              merged.status = item.status;
            }
          }
          return merged;
        })
      : [...existing, toolCall];
  // The first card is the moment the activity block appears in the reply; the
  // words already streamed stay above it instead of being pushed below.
  const anchor =
    existing.length === 0 && copy[idx].activityAnchor === undefined
      ? { activityAnchor: copy[idx].text.length }
      : {};
  copy[idx] = {
    ...copy[idx],
    toolCalls: nextTools,
    streaming: !isStoppedTurn(copy[idx]),
    ...anchor,
  };
  return copy;
}

/** Mark the streaming placeholder complete, finalizing any running tools. */
export function finalizeStreamingMessage(messages: readonly ChatMessage[], runId: string): ChatMessage[] {
  const idx = findStreamingIndex(messages, runId);
  if (idx < 0) return [...messages];
  const copy = [...messages];
  // A turn that ends with finish_reason tool_calls may have no trailing content
  // delta — the stream simply closes. Without this promotion the ToolCallCard
  // would remain at 'Running' forever; the only other update path is an
  // explicit status-bearing appendToolCallDelta which most backends never send.
  //
  // An interrupted turn is not a finished one: its tools never reported back,
  // and promoting them would be the app claiming work that did not happen.
  const interrupted = copy[idx].interrupted === true;
  const tools = interrupted
    ? copy[idx].toolCalls
    : copy[idx].toolCalls?.map((tool) =>
        tool.status === 'running' ? { ...tool, status: 'complete' as const } : tool,
      );
  copy[idx] = { ...copy[idx], streaming: false, toolCalls: tools };
  return copy;
}

/**
 * Convert a stream failure into its final state.
 * Abort removes the placeholder (the user intended to cancel).
 * Any other error keeps the bubble so the user sees what happened.
 *
 * A turn that had already streamed text keeps it. That text is the operator's
 * reply — and the journal's, since the Gate holds the same turn — so replacing
 * it with the app's `Error: …` copy threw away a half-written answer that was
 * still readable (VS-162). The failure goes beside it as a non-destructive
 * system note instead. A bubble with no text has no reply to keep, so it still
 * becomes the notice itself.
 */
export function convertStreamError(
  messages: readonly ChatMessage[],
  runId: string,
  errorMessage: string,
  isAbort: boolean,
  outOfPlan?: ChatMessage['outOfPlan'],
): ChatMessage[] {
  if (isAbort) {
    return messages.filter((m) => m.id !== `run-${runId}`);
  }
  const idx = findStreamingIndex(messages, runId);
  if (idx < 0) return [...messages];
  const copy = [...messages];
  // The turn failed — any tool still marked Running would otherwise remain
  // there forever behind the error text, since finalizeStreamingMessage is not
  // called on this error path. Promote running tools to error so the card
  // reflects the terminal state.
  const tools = copy[idx].toolCalls?.map((tool) =>
    tool.status === 'running' ? { ...tool, status: 'error' as const } : tool,
  );
  // Text already on the bubble is the turn's own words. Keep them, and let the
  // note carry the failure — `appendSystemNote` keeps it out of outgoing
  // context, the way an error notice always was.
  if (copy[idx].text.trim()) {
    copy[idx] = { ...copy[idx], streaming: false, toolCalls: tools };
    const noted = appendSystemNote(copy, outOfPlan ? errorMessage : `Error: ${errorMessage}`);
    if (outOfPlan) noted[noted.length - 1] = { ...noted[noted.length - 1]!, outOfPlan };
    return noted;
  }
  copy[idx] = {
    ...copy[idx],
    text: outOfPlan ? errorMessage : `Error: ${errorMessage}`,
    // This text is the app's notice, not a model turn: marked so outgoing
    // context leaves it out.
    synthetic: 'error',
    streaming: false,
    toolCalls: tools,
    ...(outOfPlan ? { outOfPlan } : {}),
  };
  return copy;
}

/**
 * Mark an in-flight stream as interrupted rather than completed.
 * Used when the connection drops mid-stream.
 */
export function markInterrupted(messages: readonly ChatMessage[], runId: string, reason?: string): ChatMessage[] {
  const idx = findStreamingIndex(messages, runId);
  if (idx < 0) return [...messages];
  const copy = [...messages];
  copy[idx] = { ...copy[idx], streaming: false, interrupted: true, interruptedReason: reason?.trim() || undefined };
  return copy;
}

/**
 * The marker a bubble the operator stopped with Stop carries.
 *
 * Deliberately not `interrupted`: an interruption is a turn whose connection
 * died and whose outcome the gateway may still be holding, and every reader of
 * that flag treats it as work still outstanding — the foreground reconcile, the
 * recovery ladder, and the per-run `getRunStatus` poll. A Stop is the operator's
 * own decision with nothing left to fetch, so dressing it as an interruption
 * bought one wasted history reload per deliberate stop.
 *
 * `ChatMessage` has no field for this and `types.ts` is outside this package's
 * allowed files, so the marker rides as an extra property and `isStoppedTurn`
 * is how anything reads it.
 */
export type StoppedTurnMarker = { stopped?: boolean; stoppedReason?: string };

/** Whether the operator stopped this turn themselves (see `stopStreamedTurns`). */
export function isStoppedTurn(message: ChatMessage): boolean {
  return (message as StoppedTurnMarker).stopped === true;
}

/**
 * Settle every in-flight bubble for the turns the operator stopped with Stop.
 *
 * Stopping is not failing: whatever already streamed is text the operator can
 * read, and throwing it away left an empty thread where an answer had been
 * half-written. A kept bubble is finalized — never left streaming, its running
 * tool cards promoted the way a finished turn promotes them — and carries the
 * stopped marker rather than `interrupted`.
 *
 * A turn that streamed nothing has nothing worth keeping and is removed,
 * exactly as an aborted turn always was. Every placeholder is settled, the way
 * the old filter removed every streaming message: naming one run left any other
 * orb wedged forever.
 */
export function stopStreamedTurns(
  messages: readonly ChatMessage[],
  reason = 'Stopped',
): ChatMessage[] {
  if (!messages.some((message) => message.streaming)) return [...messages];
  const trimmed = reason.trim() || undefined;
  const settled: ChatMessage[] = [];
  for (const message of messages) {
    if (!message.streaming) {
      settled.push(message);
      continue;
    }
    if (!message.text.trim()) continue;
    const tools = message.toolCalls?.map((tool) =>
      tool.status === 'running' ? { ...tool, status: 'complete' as const } : tool,
    );
    const kept: ChatMessage & StoppedTurnMarker = {
      ...message,
      streaming: false,
      stopped: true,
      stoppedReason: trimmed,
      toolCalls: tools,
    };
    settled.push(kept);
  }
  return settled;
}

/**
 * Append a system note to the thread (e.g. a failed bot-to-bot handoff).
 * Notes are visible in the transcript but excluded from outgoing conversation
 * context, so they inform the user without polluting the model's history.
 */
export function appendSystemNote(messages: readonly ChatMessage[], text: string): ChatMessage[] {
  const note: ChatMessage = {
    id: createNoteId(),
    role: 'system',
    text,
    timestamp: Date.now(),
  };
  return appendBounded([...messages], note);
}

function createNoteId(): string {
  return `system-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Replace interrupted bubbles with authoritative history turns when possible.
 *
 * Matching is by text prefix: a history assistant turn whose text starts with
 * the interrupted bubble's accumulated text is treated as the same message.
 */
export function reconcileInterruptedMessages(
  current: readonly ChatMessage[],
  history: readonly ChatMessage[],
): ChatMessage[] {
  let changed = false;
  const next: ChatMessage[] = [];
  // History turns already placed into `next`. Two interrupted bubbles that are
  // prefixes of one turn ("Sure", "Sure, here") must not both become it: the
  // second would repeat the first's id, and React keys on that id.
  const placed = new Set<string>();

  for (const message of current) {
    if (message.interrupted && message.role === 'assistant') {
      const prefix = message.text.trim();
      const match = history.find(
        (h) =>
          h.role === 'assistant' &&
          // History already in the list is not a reconciliation candidate.
          !current.some((m) => m.id === h.id) &&
          !placed.has(h.id) &&
          (prefix.length === 0 || h.text.trim().startsWith(prefix)),
      );
      if (match) {
        next.push(match);
        placed.add(match.id);
        changed = true;
        continue;
      }
    }
    next.push(message);
  }

  return changed ? next : [...current];
}

/** Text as the reload comparisons read it: trimmed and case-folded. */
function comparableText(text: string): string {
  return text.trim().toLowerCase();
}

/** The Gate turn a bubble belongs to, from the field or its `run-` key. */
function bubbleTurnId(message: ChatMessage): string | undefined {
  if (message.turnId) return message.turnId;
  return message.id.startsWith('run-') ? message.id.slice('run-'.length) : undefined;
}

/**
 * The user line this bubble is the reply to, when it directly follows one.
 *
 * A reply comes after its user line and any system notes raised around it.
 * Another bubble in between means this is not that turn's direct reply, so
 * nothing is attributed rather than guessing.
 */
function precedingUserTurn(
  previous: readonly ChatMessage[],
  index: number,
): ChatMessage | undefined {
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = previous[i];
    if (candidate.role === 'user') return candidate;
    if (candidate.role !== 'system') return undefined;
  }
  return undefined;
}

/**
 * Whether reloaded history already holds the finished reply to this bubble's turn.
 *
 * Identity comes first: a bubble carrying the Gate's turn id is answered when a
 * finished assistant row of that same turn is in history, whatever either side's
 * words are. History as the Gate returns it carries no turn id, so the words are
 * the fallback:
 *  - a bubble that streamed text is answered by a reply starting with it;
 *  - an empty bubble streamed nothing to compare. It is answered when the user
 *    line it directly replies to is in history with an assistant row after it.
 *
 * An empty bubble with no reply in history is a turn that genuinely has not
 * finished — the offline/restart recovery path — and still restores.
 */
function answeredInHistory(
  history: readonly ChatMessage[],
  previous: readonly ChatMessage[],
  index: number,
  message: ChatMessage,
): boolean {
  const turnId = bubbleTurnId(message);
  if (turnId) {
    const sameTurn = history.filter(
      (candidate) => candidate.role === 'assistant' && bubbleTurnId(candidate) === turnId,
    );
    if (sameTurn.length > 0) return sameTurn.some((candidate) => !candidate.interrupted);
  }
  const text = comparableText(message.text);
  if (text.length > 0) {
    return history.some(
      (candidate) =>
        candidate.role === 'assistant' &&
        !candidate.interrupted &&
        comparableText(candidate.text).startsWith(text),
    );
  }
  const question = precedingUserTurn(previous, index);
  const asked = question ? comparableText(question.text) : '';
  if (!asked) return false;
  // The newest history line with those words is the one this bubble replies
  // to: a line typed again later would raise its own bubble, not this one.
  let line = -1;
  for (let i = 0; i < history.length; i += 1) {
    const candidate = history[i];
    if (candidate.role === 'user' && comparableText(candidate.text) === asked) line = i;
  }
  if (line < 0) return false;
  return history
    .slice(line + 1)
    .some((candidate) => candidate.role === 'assistant' && !candidate.interrupted);
}

/**
 * After a history reload on reconnect, bring back any interrupted bubbles that
 * have not yet been persisted to gateway history so the user can retry them.
 *
 * A bubble whose turn history already answered is dropped: restoring it beside
 * that reply would show the answer twice, with a Send again button under the
 * stale copy. An empty bubble is included in that — it streamed nothing, so it
 * cannot be matched by text; its turn is identified by its turn id, or by the
 * user line it replies to.
 */
export function preserveInterruptedAfterReload(
  history: readonly ChatMessage[],
  previous: readonly ChatMessage[],
): ChatMessage[] {
  const restored = previous.filter((message, index) => {
    if (!message.interrupted || message.role !== 'assistant') return false;
    // The re-read may have carried this very bubble over already.
    if (history.some((candidate) => candidate.id === message.id)) return false;
    return !answeredInHistory(history, previous, index, message);
  });
  if (restored.length === 0) return [...history];
  const merged = [...history, ...restored];
  merged.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  return merged;
}

/**
 * After a history reload, bring back one turn's bubble when the reload dropped it.
 *
 * `preserveInterruptedAfterReload` restores bubbles the operator can see are
 * unfinished. This is the re-attach's half: the bubble of a turn this process
 * followed from the Gate's journal was never interrupted — it was streaming,
 * and streaming is what a live turn owns — so that restore leaves it out, and
 * the reload drops it along with the answer it had already written. It goes
 * back unless the reloaded history already shows the same words, in which case
 * the Gate's own record of the turn is what belongs on the thread.
 */
export function preserveTurnBubbleAfterReload(
  history: readonly ChatMessage[],
  previous: readonly ChatMessage[],
  turnId: string,
): ChatMessage[] {
  const bubble = findTurnBubble(previous, turnId);
  if (!bubble) return [...history];
  if (history.some((message) => message.id === bubble.id)) return [...history];
  const answer = bubble.text.trim().toLowerCase();
  const shown = history.some(
    (message) =>
      message.role === 'assistant' &&
      answer.length > 0 &&
      message.text.trim().toLowerCase().startsWith(answer),
  );
  if (shown) return [...history];
  const merged = [...history, bubble];
  merged.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  return merged;
}

/**
 * Run handles of assistant bubbles still sitting in the interrupted state.
 *
 * Only bubbles that CARRY a handle: a chat turn is keyed by a client-local id
 * (`run-${createMessageId('run')}`), which is not a run the gateway ever issued.
 * Handing that string to `GET /v1/runs/{id}` made the Gate resolve a run-capable
 * backend and ask it for a run that does not exist, on every recovery window, for
 * every interrupted bubble — an error the caller discards, so the bubble stayed
 * interrupted either way. A bubble interrupted before any handle was known is
 * likewise left for history reconciliation.
 */
export function interruptedRunIds(messages: readonly ChatMessage[]): string[] {
  const ids: string[] = [];
  for (const message of messages) {
    if (!message.interrupted || message.role !== 'assistant') continue;
    if (typeof message.runHandle === 'string' && message.runHandle) ids.push(message.runHandle);
  }
  return [...new Set(ids)];
}

export type InterruptedRunResolution = {
  runId: string;
  /** Terminal text from the gateway, when the run produced one. */
  text?: string;
  /** True when the run reached a terminal failure. */
  failed?: boolean;
};

/**
 * Replace interrupted bubbles with the authoritative outcome of their run.
 *
 * `reconcileInterruptedMessages` can only settle a bubble that history happens
 * to contain. A run that finished on the gateway *after* the disconnect is
 * often absent from the history page the client just reloaded, which left the
 * bubble stuck as interrupted until the user reloaded again by hand. Polling
 * the run directly closes that gap.
 *
 * A resolution with no text is ignored rather than blanking the bubble — the
 * partial text the user can already see is better than nothing.
 */
export function settleInterruptedFromRuns(
  messages: readonly ChatMessage[],
  resolutions: readonly InterruptedRunResolution[],
): ChatMessage[] {
  if (resolutions.length === 0) return [...messages];
  const byRunId = new Map(resolutions.map((item) => [item.runId, item]));

  return messages.map((message) => {
    if (!message.interrupted || message.role !== 'assistant') return message;
    if (typeof message.runHandle !== 'string' || !message.runHandle) return message;

    const resolution = byRunId.get(message.runHandle);
    if (!resolution) return message;

    const text = resolution.text?.trim();
    if (!text && !resolution.failed) return message;

    return {
      ...message,
      interrupted: false,
      interruptedReason: undefined,
      streaming: false,
      text: text || message.text,
      ...(resolution.failed ? { command: { ...message.command, status: 'error' as const } } : {}),
    };
  });
}

/**
 * Turn ids of assistant bubbles still sitting in the interrupted state.
 *
 * This is the counterpart of `interruptedRunIds` for bubbles that carry the Gate
 * turn they were the reply to: those can be settled by asking the journal what
 * became of the turn, which no history read can answer.
 */
export function interruptedTurnIds(messages: readonly ChatMessage[]): string[] {
  const ids: string[] = [];
  for (const message of messages) {
    if (!message.interrupted || message.role !== 'assistant') continue;
    const turnId = message.turnId ?? (message.id.startsWith('run-') ? message.id.slice('run-'.length) : undefined);
    if (turnId) ids.push(turnId);
  }
  return [...new Set(ids)];
}

/** One bubble's settlement, read off the Gate's journal. */
export type TurnSettlementResolution = {
  turnId: string;
  settlement: TurnSettlementVerdict;
};

/**
 * Settle bubbles by turn IDENTITY — what the Gate's journal says became of the
 * turn, rather than whether reloaded history happens to contain a matching
 * prefix.
 *
 * The rules, all of them about not claiming more than happened:
 *  - `done` with text becomes the final text. A `done` with NO text (a journal
 *    that dropped its delta events) is left alone: the partial text the operator
 *    can already read beats blanking the bubble, and the history reload that
 *    follows still has the finished turn.
 *  - `failed` keeps what streamed and says why in the interruption reason. It is
 *    not a red failure card: the turn's own error text is the truth here.
 *  - `cancelled` is marked stopped, exactly as the operator's own Stop marks a
 *    turn — the operator (or another device) decided this, and there is nothing
 *    left to fetch.
 *  - `interrupted` keeps the interrupted marker and names the reason. Its
 *    running tool calls stay running: the Gate ended the turn, so nothing ever
 *    reported those tools finished.
 */
export function settleInterruptedFromTurns(
  messages: readonly ChatMessage[],
  resolutions: readonly TurnSettlementResolution[],
): ChatMessage[] {
  if (resolutions.length === 0) return [...messages];
  const byTurnId = new Map(resolutions.map((item) => [item.turnId, item.settlement]));

  return messages.map((message) => {
    if (message.role !== 'assistant') return message;
    if (!message.interrupted && !message.streaming) return message;
    const turnId = message.turnId ?? (message.id.startsWith('run-') ? message.id.slice('run-'.length) : undefined);
    if (!turnId) return message;
    const settlement = byTurnId.get(turnId);
    if (!settlement) return message;
    // A turn the operator stopped is the operator's decision, and the re-attach
    // that stopped is still settling it.
    if (isStoppedTurn(message)) return message;

    switch (settlement.kind) {
      case 'done': {
        const text = settlement.text.trim();
        if (!text) return message;
        const tools = message.toolCalls?.map((tool) =>
          tool.status === 'running' ? { ...tool, status: 'complete' as const } : tool,
        );
        return {
          ...message,
          interrupted: false,
          interruptedReason: undefined,
          streaming: false,
          text,
          ...(tools ? { toolCalls: tools } : {}),
        };
      }
      case 'failed':
        return {
          ...message,
          interrupted: true,
          streaming: false,
          interruptedReason: settlement.message,
          ...(settlement.code === 'backend_quota'
            ? { outOfPlan: { turnId, ...settlement.plan, ...(settlement.model ? { model: settlement.model } : {}) } }
            : {}),
        };
      case 'cancelled': {
        const tools = message.toolCalls?.map((tool) =>
          tool.status === 'running' ? { ...tool, status: 'complete' as const } : tool,
        );
        const settled: ChatMessage & StoppedTurnMarker = {
          ...message,
          streaming: false,
          interrupted: false,
          interruptedReason: undefined,
          stopped: true,
          stoppedReason: 'Stopped',
          ...(tools ? { toolCalls: tools } : {}),
        };
        return settled;
      }
      case 'interrupted':
        return {
          ...message,
          streaming: false,
          interrupted: true,
          interruptedReason: settlement.copy,
        };
      default:
        return message;
    }
  });
}
