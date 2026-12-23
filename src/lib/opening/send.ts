import type { SendChatInputOutcome } from '@/context/gateway-provider';
import type { ChatAttachment } from '@/lib/gateway/chat-parts';
import type { ComposerDraftThread } from '@/lib/gateway/composer-draft';

/**
 * Whether a send put this turn on the wire with everything it was handed.
 * `sent` is the Gate's having accepted the turn — its stream started, or it
 * replayed the turn this line already named — and it is the only outcome that
 * says the photos in it travelled. Every other one left them on this phone.
 */
export function turnCarriedAttachments(outcome: SendChatInputOutcome): boolean {
  return outcome === 'sent';
}

/**
 * Whether the words are somewhere the operator can still get them: taken by the
 * Gate (`sent`), parked in the durable outbox (`queued`), or already on screen
 * as this turn's own bubble (`failed`, and every command outcome, append one
 * first). `offline` and `busy` are the two answers that leave the composer
 * holding the only copy, so a refused send has to hand them back.
 */
export function turnCarriedWords(outcome: SendChatInputOutcome): boolean {
  return outcome !== 'offline' && outcome !== 'busy';
}

/**
 * The words being written on the opening, before any conversation holds them:
 * one draft per Gate and Bot, or per Gate for Direct chat. No real session is
 * called this, so it can never be a conversation's own draft.
 */
export function openingDraftThread(gatewayId: string, botId?: string): ComposerDraftThread {
  return {
    gatewayId,
    surface: botId ? { kind: 'bot', botId } : { kind: 'configurable' },
    sessionId: 'opening',
  };
}

const NOT_OPENED = 'That conversation could not be opened. Your message is still here.';
const FILES_CANNOT_WAIT = 'Photos and files can’t wait offline. They are still here.';

export type OpeningSendInput = { botId?: string; text: string; attachments: ChatAttachment[] };

export type OpeningSendResult =
  | { kind: 'sent' | 'queued' | 'busy' }
  /** Nothing opened; the opening keeps everything. */
  | { kind: 'kept'; reason: string }
  /** The conversation opened and then did not take these: they belong back in its composer. */
  | { kind: 'refused'; words: boolean; attachments: boolean };

type OpeningSendDeps = {
  isConnected: () => boolean;
  openBot: (botId: string, options: { fresh: true }) => Promise<boolean>;
  openDirectChat: () => Promise<boolean>;
  sendChatInput: (
    text: string,
    options?: { botId?: string; attachments?: ChatAttachment[] },
  ) => Promise<SendChatInputOutcome>;
  /** The new conversation is open and the message is about to go into it. */
  onOpened: (botId: string | undefined) => void;
};

/**
 * Sends what was written on the opening into a new conversation. The guard
 * holds only while the conversation opens: `sendChatInput` answers when the
 * whole reply is in, and the opening has to work before that.
 */
export function createOpeningSend(deps: OpeningSendDeps): (input: OpeningSendInput) => Promise<OpeningSendResult> {
  let opening = false;
  return async ({ botId, text, attachments }) => {
    if (opening) return { kind: 'busy' };
    if (!deps.isConnected()) {
      if (attachments.length > 0) return { kind: 'kept', reason: FILES_CANNOT_WAIT };
      const outcome = await deps.sendChatInput(text, { botId });
      return outcome === 'queued' || outcome === 'sent' ? { kind: outcome } : { kind: 'kept', reason: NOT_OPENED };
    }
    opening = true;
    try {
      const opened = botId ? await deps.openBot(botId, { fresh: true }) : await deps.openDirectChat();
      if (!opened) return { kind: 'kept', reason: NOT_OPENED };
    } catch {
      return { kind: 'kept', reason: NOT_OPENED };
    } finally {
      opening = false;
    }
    deps.onOpened(botId);
    const outcome = await deps.sendChatInput(text, { botId, attachments });
    if (outcome === 'queued') return { kind: 'queued' };
    const words = !turnCarriedWords(outcome);
    const files = attachments.length > 0 && !turnCarriedAttachments(outcome);
    return words || files ? { kind: 'refused', words, attachments: files } : { kind: 'sent' };
  };
}
