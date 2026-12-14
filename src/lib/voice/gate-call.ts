// ─── The app side of a Gate-powered call ──────────────────────────────────
// When the Gate runs the call loop, the phone is only the microphone and
// speaker, and every piece of call state arrives as a JSON frame. This module
// is the pure half of that mode: it folds frames into the banner the screen
// draws, names the effects the provider must run (send a control, reload chat,
// tear down), and keeps the last operator turn as composer recovery text that
// is never sent on the call's behalf.
//
// It deliberately knows nothing about engines or backends: a call either has a
// Gate transport or it does not, and the provider branches on that alone.

import {
  parseGateFrame,
  serializeFrame,
  type GateVoiceFrame,
  type PhoneVoiceFrame,
  type VoicePhase,
  type VoiceSpeechState,
} from './voice-stream-protocol';
import type { HandsfreeTerminalReason } from './handsfree-session';
import { foldCallReplyDelta } from './call-reply-delta';

/** Which side drives a call. `gate` means the Gate owns the loop. */
export type HandsfreeCallTransport = 'phone' | 'gate';

export type GateCallPhase = VoicePhase | 'ended';
export type GateAudioStatus = 'reconnecting' | 'capture-paused' | 'playback-gap';

export type GateCallBanner = {
  phase: GateCallPhase;
  /** The engine the Gate actually used, once `ready` arrives. */
  engine: string | null;
  /**
   * How long the Gate will hold the call open without a phone, from the last
   * `ready`. The provider spends exactly this on re-attaching; null until a
   * Gate that advertises it is heard from.
   */
  resumeWindowMs: number | null;
  /** The live operator transcript. */
  partial: string;
  /** The reply text accumulated for the banner. */
  reply: string;
  replyCursor?: number;
  replyTurnId?: string;
  turnState: 'sent' | 'replying' | 'done' | 'failed' | null;
  /**
   * Why the last turn died, in the Gate's own words, so the banner can say so
   * once. Null while no turn or non-fatal error has been reported.
   */
  turnError: string | null;
  capturePaused: boolean;
  playbackGap: boolean;
  speechGen: number;
  speechState: VoiceSpeechState | null;
  muted: boolean;
  /** The latest tool lifecycle frame, keyed by `toolId` for the call's turn. */
  tool: {
    turnId: string;
    toolId: string;
    name: string;
    status: 'running' | 'complete' | 'error';
    summary: string;
  } | null;
  approval: {
    turnId: string;
    summary: string;
    approvalId?: string;
    state?: 'pending' | 'approved' | 'denied' | 'expired';
  } | null;
  endedReason: string | null;
  /**
   * A finished operator turn, held for the composer. It is recovery only: no
   * path turns it into a send, so a call can never speak on the operator's
   * behalf after the Gate has ended.
   */
  recovery: string;
};

export type GateCallEffect =
  | { kind: 'send-control'; frame: PhoneVoiceFrame }
  | { kind: 'reload-history' }
  | { kind: 'ended'; reason: string };

export const INITIAL_GATE_CALL: GateCallBanner = {
  phase: 'opening',
  engine: null,
  resumeWindowMs: null,
  partial: '',
  reply: '',
  turnState: null,
  turnError: null,
  capturePaused: false,
  playbackGap: false,
  speechGen: 0,
  speechState: null,
  muted: false,
  tool: null,
  approval: null,
  endedReason: null,
  recovery: '',
};

export type GateCallTransition = {
  state: GateCallBanner;
  effects: GateCallEffect[];
};

function stay(state: GateCallBanner, effects: GateCallEffect[] = []): GateCallTransition {
  return { state, effects };
}

/**
 * Fold one Gate frame into the banner. An unparseable or unknown frame is
 * inert rather than fatal: a newer Gate may add frames this build does not
 * know, and that must not end a live call. Once `ended` is seen the state is
 * terminal, so a late frame cannot tear a finished call down twice.
 */
export function reduceGateCall(
  state: GateCallBanner,
  input: GateVoiceFrame | string,
): GateCallTransition {
  if (state.phase === 'ended') return stay(state);

  let frame: GateVoiceFrame;
  if (typeof input === 'string') {
    try {
      frame = parseGateFrame(input);
    } catch {
      return stay(state);
    }
  } else {
    frame = input;
  }

  switch (frame.t) {
    case 'call':
      if (frame.state === 'opening') return stay({ ...state, phase: 'opening' });
      if (frame.state === 'ready') return stay({ ...state, phase: 'listening' });
      if (frame.state === 'ending' || frame.state === 'ended') {
        return {
          state: { ...state, phase: 'ended', endedReason: 'ended' },
          effects: [{ kind: 'ended', reason: 'ended' }],
        };
      }
      return stay(state);

    case 'ready':
      return stay({
        ...state,
        engine: frame.engine,
        // A Gate that omits the window leaves the last one in place: an older
        // frame must not erase what the Gate already promised.
        resumeWindowMs: frame.resumeWindowMs ?? state.resumeWindowMs,
      });

    case 'phase':
      // The Gate's phase frame is its whole account of the call, mute included.
      // Folding `muted` from the same frame is what stops the banner's label and
      // its mute flag from being two answers to one question.
      return stay({ ...state, phase: frame.phase, muted: frame.phase === 'muted' });

    case 'partial':
      return stay({ ...state, partial: frame.text });

    case 'final':
      // The Gate has already decided this turn is complete; the phone does not
      // send it. It is held so a dropped call can offer it back in the composer.
      // A new turn also clears the last one's failure: the Gate heard something
      // else, so that sentence is no longer this call's news.
      return stay({
        ...state,
        partial: '',
        recovery: frame.text,
        ...(state.replyTurnId === frame.turnId && frame.v === 2
          ? {} : { reply: '', replyCursor: 0, replyTurnId: undefined }),
        turnError: null,
        playbackGap: false,
        // A new committed turn is a new card: the last turn's tool does not
        // belong to it any more.
        tool: null,
        approval: null,
      });

    case 'turn': {
      const next = { ...state, turnState: frame.state, turnError: frame.error ?? null };
      if (frame.state === 'failed') {
        // The turn died, the call did not. The Gate speaks its own failure line
        // and reopens listening, so the phone must not sit on `thinking`/`sending`
        // — or keep counting a slow turn — waiting for a reply that is never
        // coming. The reason is kept so the operator is told which turn died.
        return stay({ ...next, phase: state.muted ? 'muted' : 'listening' });
      }
      if (frame.state === 'done') {
        // V2 can deliver the final delta and done in the same render; keep
        // that reply visible during playout, until phase or a new turn clears it.
        if (frame.v === 2) return stay({ ...next, partial: '' }, [{ kind: 'reload-history' }]);
        return stay({ ...next, reply: '', replyCursor: 0, replyTurnId: undefined, partial: '' }, [{ kind: 'reload-history' }]);
      }
      return stay(next);
    }

    case 'reply': {
      const sameTurn = state.replyTurnId === frame.turnId;
      const folded = foldCallReplyDelta(
        sameTurn ? state.reply : '',
        sameTurn ? state.replyCursor ?? state.reply.length : 0,
        frame.delta,
        frame.offset,
      );
      return stay({
        ...state, phase: state.muted ? 'muted' : 'speaking',
        reply: folded.text, replyCursor: folded.cursor, replyTurnId: frame.turnId,
      });
    }

    case 'speech': {
      const next = {
        ...state,
        speechGen: frame.gen,
        speechState: frame.state,
        playbackGap: frame.state === 'gap' || (frame.state !== 'start' && state.playbackGap),
      };
      return stay(next);
    }

    case 'tool':
      // The call owns one tool card at a time; a later status for the same id
      // replaces it, and a different id is the next tool in the turn.
      return stay({
        ...state,
        tool: {
          turnId: frame.turnId,
          toolId: frame.toolId,
          name: frame.name,
          status: frame.status,
          summary: frame.summary,
        },
      });

    case 'approval':
      return stay({
        ...state,
        approval: {
          turnId: frame.turnId,
          summary: frame.summary,
          ...(frame.approvalId ? { approvalId: frame.approvalId } : {}),
          ...(frame.state ? { state: frame.state } : {}),
        },
      });

    case 'error':
      if (frame.fatal) {
        return {
          state: { ...state, phase: 'ended', endedReason: frame.code },
          effects: [{ kind: 'ended', reason: frame.code }],
        };
      }
      // The phone emits these through the existing local bridge. They are
      // media status, not failed turns, and never tear down the call.
      if (frame.code === 'capture_backpressure' || frame.code === 'capture_backpressure_cleared') {
        return stay({ ...state, capturePaused: frame.code === 'capture_backpressure' });
      }
      if (frame.code === 'playback_backpressure') return stay({ ...state, playbackGap: true });
      // A non-fatal error is the Gate's own news about this call and it is not
      // the end of it: it is named once on the banner, in the same words as a
      // failed turn, and folded away by the next turn that starts.
      return stay({ ...state, turnError: frame.message || frame.code });

    default:
      return {
        state: { ...state, phase: 'ended', endedReason: frame.reason },
        effects: [{ kind: 'ended', reason: frame.reason }],
      };
  }
}

/** Map known wire reasons to copy keys; never show raw worker or socket text. */
export function appEndReasonForGate(reason: string): HandsfreeTerminalReason {
  switch (reason) {
    case 'user':
    case 'thread-changed':
    case 'gate-restart':
    case 'voice-disabled':
    case 'backpressure':
      return reason;
    case 'network':
    case 'abandoned':
      return 'link-lost';
    case 'no-audio-timeout':
      return 'no-audio-timeout';
    case 'engine':
    case 'engine-error':
    case 'engine_error':
    case 'engine_open_failed':
      return 'engine-failed';
    case 'media_failed':
      return 'media-failed';
    default:
      return 'gate-ended';
  }
}

/** The phone → Gate control frame for a banner action. */
export function gateControlFor(action: 'mute' | 'unmute' | 'skip' | 'end'): PhoneVoiceFrame {
  switch (action) {
    case 'mute':
      return { t: 'mute', on: true };
    case 'unmute':
      return { t: 'mute', on: false };
    case 'skip':
      return { t: 'skip' };
    default:
      return { t: 'end' };
  }
}

/** Encode a control frame the way the Gate parses it. */
export function serializeGateControl(frame: PhoneVoiceFrame): string {
  return serializeFrame(frame);
}

/**
 * The banner phase a Gate frame implies, in the app's own phase vocabulary, so
 * the existing call banner and controls need no Gate-specific branch. The Gate
 * distinguishes `thinking` where the phone reducer says `sending`.
 */
export type GateCallAppPhase = 'starting' | 'listening' | 'sending' | 'speaking' | 'muted' | 'ended';

export function appPhaseForGate(phase: GateCallPhase): GateCallAppPhase {
  switch (phase) {
    case 'opening':
      return 'starting';
    case 'thinking':
      return 'sending';
    case 'speaking':
      return 'speaking';
    case 'muted':
      return 'muted';
    case 'ended':
      return 'ended';
    default:
      return 'listening';
  }
}
