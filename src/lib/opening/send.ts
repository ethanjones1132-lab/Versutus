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
  canSend?: () => boolean;
  openBot: (botId: string, options: { fresh: true }) => Promise<boolean>;
  openDirectChat: () => Promise<boolean>;
  sendChatInput: (
    text: string,
    options?: { botId?: string; attachments?: ChatAttachment[]; direct?: boolean },
  ) => Promise<SendChatInputOutcome>;
  /** The new conversation is open and the message is about to go into it. */
  onOpened: (botId: string | undefined) => void;
  /** The words are leaving the composer; `release` once the screen has let go of them. */
  afterLeft?: (release: () => void) => void;
};

export type OpeningSend = ((input: OpeningSendInput) => Promise<OpeningSendResult>) & {
  busy: () => boolean;
};

/**
 * Sends what was written on the opening into a new conversation. The guard
 * holds until the words have left the composer, so one message is one send.
 * It does not wait for `sendChatInput`, which answers when the whole reply is
 * in: the opening has to work before that.
 */
export function createOpeningSend(deps: OpeningSendDeps): OpeningSend {
  let held: number | null = null;
  let turns = 0;
  const run = async (
    { botId, text, attachments }: OpeningSendInput,
    left: () => void,
  ): Promise<OpeningSendResult> => {
    if (deps.canSend?.() === false) return { kind: 'kept', reason: 'Hermes is down. Your message is still here.' };
    if (!deps.isConnected()) {
      if (attachments.length > 0) return { kind: 'kept', reason: FILES_CANNOT_WAIT };
      const outcome = await deps.sendChatInput(text, botId ? { botId } : { botId, direct: true });
      if (outcome !== 'queued' && outcome !== 'sent') return { kind: 'kept', reason: NOT_OPENED };
      left();
      return { kind: outcome };
    }
    try {
      const opened = botId ? await deps.openBot(botId, { fresh: true }) : await deps.openDirectChat();
      if (!opened) return { kind: 'kept', reason: NOT_OPENED };
    } catch {
      return { kind: 'kept', reason: NOT_OPENED };
    }
    if (deps.canSend?.() === false) return { kind: 'kept', reason: 'Hermes is down. Your message is still here.' };
    deps.onOpened(botId);
    left();
    const outcome = await deps.sendChatInput(text, { botId, attachments });
    if (outcome === 'queued') return { kind: 'queued' };
    const words = !turnCarriedWords(outcome);
    const files = attachments.length > 0 && !turnCarriedAttachments(outcome);
    return words || files ? { kind: 'refused', words, attachments: files } : { kind: 'sent' };
  };
  const send = async (input: OpeningSendInput): Promise<OpeningSendResult> => {
    if (held !== null) return { kind: 'busy' };
    const turn = (held = ++turns);
    const release = () => {
      if (held === turn) held = null;
    };
    let leaving = false;
    const left = () => {
      leaving = true;
      (deps.afterLeft ?? ((done) => done()))(release);
    };
    try {
      const result = await run(input, left);
      // Kept or handed back: it can be sent again at once.
      if (!leaving || result.kind === 'refused') release();
      return result;
    } catch (error) {
      release();
      throw error;
    }
  };
  return Object.assign(send, { busy: () => held !== null });
}
