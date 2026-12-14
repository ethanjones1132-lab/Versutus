// ─── The hands-free call's words ──────────────────────────────────────────
// The disclosure a call must show before it can start, the banner's labels and
// the accessibility phrases live here, apart from the components that draw
// them, so copy cannot drift between the sheet, the banner and the docs — and
// so the words are pinned by a test that does not mount a screen.
//
// The disclosure is deliberately specific: speech leaves automatically once a
// call starts, the call survives backgrounding, and it can be ended from the
// Android notification. It must never read as always-listening or as a
// wake-word feature, which B5 forbids.

import { DEVICE_IDENTITY_FAILURE } from '@/lib/gateway/errors';
import type { HandsfreePhase, HandsfreeTerminalReason } from '@/lib/voice/handsfree-session';
import type {
  HandsfreeStartCopyContext,
  HandsfreeStartFailure,
} from '@/lib/voice/handsfree-start-reason';

/** The exact disclosure the sheet shows before the first call, and every one. */
export const HANDSFREE_DISCLOSURE =
  'Hands-free calls listen only after you start them. While the call is unmuted your voice streams continuously to the engine for this call. Speech is sent automatically when you pause. You can interrupt a reply just by talking. The call continues while Versutus is in the background. End it here or from Android’s notification.';

/**
 * The one sentence that says where a dead call's words go. Crash recovery is
 * shipped (`promoteHandsfreeRecovery`): the newest persisted transcript is
 * joined onto the composer draft when a call dies mid-turn, so the words can
 * surface in the composer without anyone speaking them again — the operator
 * is owed that fact up front, in the disclosure, not on launch.
 */
export const HANDSFREE_RECOVERY_DISCLOSURE =
  'If the call is interrupted unexpectedly, what you said can appear in the message box — review it before sending, as always.';

/** Shown beside the Call control. */
export const HANDSFREE_START_LABEL = 'Start hands-free call';
/**
 * What the sheet says while a chat with no session yet is being opened for the
 * call. Bounded by the screen (a few seconds): a brand-new chat must never read
 * as "send a message first", and a wait that outlasts the budget proceeds and
 * lets the PC open the conversation instead (VS-124).
 */
export const HANDSFREE_CALL_PREPARING_COPY = 'Getting this chat ready…';
/** The banner's permanent auto-send reminder. */
export const HANDSFREE_BANNER_TITLE = 'Hands-free call';
/** The persistent half of the banner's title, spelling out the contract. */
export const HANDSFREE_AUTOSEND_LABEL = 'speech auto-sends';
/** Shown beside `Speaking` so barge-in is discoverable without sight. */
export const HANDSFREE_SPEAKING_HINT = 'say something to interrupt';
/** Shown beside `Listening` during the confirming grace window, so a speech
 * pause with the turn already heard does not read as a dead recognizer. */
export const HANDSFREE_CONFIRMING_HINT = 'finishing…';

/**
 * How long the call has been running, folded from the epoch the session
 * recorded when it started. Null when the start time is unknown: a call
 * whose start this device never recorded must not be shown a zero
 * duration — silence is more honest than a lie about time.
 */
export function handsfreeElapsedCopy(startedAtMs: number | undefined, nowMs: number): string | null {
  if (startedAtMs === undefined) return null;
  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  const totalMinutes = Math.floor(elapsedMs / 60_000);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return hours > 0 ? `running ${hours}h ${minutes}m` : `running ${minutes}m`;
}

/**
 * The same span as digits, for the eye: `0:07`, `12:40`, `1:02:05`. A call is
 * read at a glance, and "running 0m" for its whole first minute said nothing.
 * Null when the start is unknown, for the same reason as above.
 */
export function handsfreeCallClock(startedAtMs: number | undefined, nowMs: number): string | null {
  if (startedAtMs === undefined) return null;
  const totalSeconds = Math.floor(Math.max(0, nowMs - startedAtMs) / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const padded = String(seconds).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${padded}`
    : `${minutes}:${padded}`;
}

/**
 * Where the call's voice is running, in the operator's words. The Gate names
 * its engines `local` and `codex`; neither is a word for a call screen.
 */
export function handsfreeEngineLine(engine: string | undefined): string | null {
  switch (engine) {
    case 'local':
      return 'voice on this PC';
    case 'codex':
      return 'voice through ChatGPT';
    case 'phone':
      return 'voice on this phone';
    default:
      return null;
  }
}

/**
 * A fallback is named, never silent: when the call is not on the engine that
 * was asked for, this is the sentence that says where it is and why. Null when
 * the call is on the engine it asked for.
 */
export function handsfreeEngineFallbackCopy(
  engine: string | undefined,
  reason: string | undefined,
): string | null {
  const where = handsfreeEngineLine(engine);
  const why = reason?.trim().replace(/[.!?]+$/, '');
  if (!where || !why) return null;
  // "voice on this phone" becomes "Voice is on this phone".
  return `Voice is ${where.replace(/^voice /, '')}: ${why}.`;
}

/** The banner's standing hint while a reply plays, as a line of its own. */
export function handsfreePhaseHint(phase: HandsfreePhase): string | null {
  if (phase === 'speaking') return 'Say something to interrupt.';
  if (phase === 'confirming') return 'Finishing what you said…';
  return null;
}

/** The banner's line for a tool that needs a decision, or one just given. */
export function handsfreeApprovalCopy(
  approval: { summary: string; state?: 'pending' | 'approved' | 'denied' | 'expired' } | null | undefined,
): string | null {
  const summary = approval?.summary?.trim();
  if (!approval || !summary) return null;
  if (approval.state === 'approved') return `Approved once: ${summary}`;
  if (approval.state === 'denied') return `Denied: ${summary}`;
  if (approval.state === 'expired') return `Not approved in time: ${summary}`;
  return `Needs your approval: ${summary}`;
}

export const HANDSFREE_MUTE_LABEL = 'Mute hands-free call';
export const HANDSFREE_UNMUTE_LABEL = 'Unmute hands-free call';
export const HANDSFREE_SKIP_LABEL = 'Skip spoken reply';
export const HANDSFREE_END_LABEL = 'End hands-free call';

/** The composer mic's reason while a call already owns the microphone. */
export const HANDSFREE_MIC_LOCK_COPY = 'A hands-free call is using the microphone.';

/**
 * How long a turn may wait on the PC before the banner says so. Generous on
 * purpose: most turns answer in seconds, and naming the wait too early reads
 * as an error on a turn that is about to land.
 */
export const HANDSFREE_SLOW_TURN_THRESHOLD_MS = 10_000;

/**
 * The banner's escalation while a sent turn waits on the PC past a fair
 * window: silence on a slow turn reads as a dead call, so the wait is named
 * (with the seconds, live). Null while the wait is inside the threshold.
 */
export function handsfreeSlowTurnCopy(sinceMs: number, nowMs: number): string | null {
  const waitedMs = Math.max(0, nowMs - sinceMs);
  if (waitedMs < HANDSFREE_SLOW_TURN_THRESHOLD_MS) return null;
  const seconds = Math.round(waitedMs / 1000);
  return `Still waiting on the PC… ${seconds}s`;
}

/**
 * The banner's phase label. The internal `confirming` grace window is folded
 * into `Listening` — it is an implementation detail, not a state the operator
 * needs a new word for.
 */
export function handsfreePhaseLabel(phase: HandsfreePhase): string {
  switch (phase) {
    case 'listening':
    case 'confirming':
      return 'Listening';
    // Both halves of a turn in flight are one wait to the person on the call:
    // they stopped talking and an answer is coming.
    case 'sending':
    case 'waiting':
      return 'Thinking';
    case 'speaking':
      return 'Speaking';
    case 'muted':
      return 'Muted';
    // Not "Listening" until the call can hear: the microphone, the link and
    // the engine behind it all have to be up first.
    case 'starting':
      return 'Connecting';
    case 'ending':
      return 'Ending';
    default:
      return '';
  }
}

/** Why a call the operator did not end, ended. Null when they ended it or moved on. */
export function handsfreeEndReasonCopy(reason: HandsfreeTerminalReason): string | null {
  switch (reason) {
    case 'user':
    case 'thread-changed':
      return null;
    case 'disconnect':
      return 'The call ended because the connection to your computer dropped.';
    case 'system-interruption':
      return 'The call ended because another app or a phone call took the audio.';
    case 'app-killed':
      return 'The call ended when Versutus was closed.';
    case 'recognition-failed':
      return 'The call ended because speech recognition stopped working on this phone.';
    case 'link-lost':
      // The audio link, not the operator: the Gate dropped the call audio and
      // the phone could not get back onto it before the PC let the call go.
      return 'The call ended because the audio link to the PC dropped.';
    case 'gate-restart':
      return 'The call ended because Versutus Gate restarted on your computer.';
    case 'voice-disabled':
      return 'The call ended because voice calls were turned off on your computer.';
    case 'engine-failed':
      return 'The call ended because the voice engine on your computer stopped working.';
    case 'media-failed':
      return 'The call ended because this phone couldn’t record or play call audio.';
    case 'backpressure':
      return 'The call ended because the audio connection couldn’t keep up.';
    case 'no-audio-timeout':
      return 'The call ended because no call audio arrived from this phone.';
    case 'gate-ended':
      return 'Your computer ended the call.';
    case 'send-failed':
      return 'The call ended because a turn could not be sent or no reply arrived. What you said is back in the message box.';
    case 'speech-failed':
      return 'The call ended because this phone could not speak the reply.';
  }
}

/**
 * The banner's one line for a turn that died. A Gate turn can fail while the
 * call stays up — the Gate speaks its own failure line and reopens listening —
 * and saying nothing left the operator watching "Sending" for a reply that was
 * never coming. The Gate's short reason rides the same sentence; null while no
 * turn has failed, so the line appears and is folded away exactly once.
 */
export function handsfreeTurnFailureCopy(reason: string | null | undefined): string | null {
  const said = reason?.trim();
  if (!said) return null;
  // The Gate names a failed turn in a whole sentence of its own ("OpenCode
  // stopped before it answered."), and that sentence is the line. An older
  // Gate sends a bare fragment, which still needs a sentence around it.
  if (/[.!?]$/.test(said)) return said;
  return `That turn could not be completed: ${said}.`;
}

function withDetail(base: string, detail: string | undefined): string {
  if (!detail) return base;
  const trimmed = detail.trim();
  if (!trimmed || base.includes(trimmed)) return base;
  return `${base} ${trimmed}`;
}

/** Why a start did not open a call. Named per exit, and never blames this phone's recognizer for a PC-engine failure. */
export function handsfreeStartResultCopy(
  result: HandsfreeStartFailure,
  context: HandsfreeStartCopyContext = {},
): string {
  const detail = context.detail;
  switch (result) {
    case 'permission-denied':
      return 'Versutus needs the microphone for a call. Allow it in Settings, then start again.';
    case 'identity-unavailable':
      return `${DEVICE_IDENTITY_FAILURE} Restart Versutus, then try again.`;
    case 'refused':
      return 'A call cannot start right now. Reconnect the chat and try again.';
    case 'no-native-module':
      return 'This build of Versutus cannot open a call on this phone. Update Versutus, or use a build that includes hands-free calling.';
    case 'availability-unreadable':
      return 'This phone would not say whether it can take a call. Try again.';
    case 'phone-recognition-unavailable':
      return 'This phone would not start a call. Try again; if it keeps failing, check that a speech recognition service is installed and enabled.';
    case 'phone-synthesis-unavailable':
      return 'This phone cannot speak a reply. Check that a text-to-speech engine is installed and enabled.';
    case 'no-gateway-url':
      return 'Versutus does not have this PC’s address, so a call cannot start. Reconnect to the PC, then try again.';
    case 'device-params-failed':
      return 'This phone could not name itself to the PC. Try reconnecting, then start again.';
    case 'no-session':
      // Reached when the PC refuses the thread itself (a malformed request, or
      // a Gate too old to open a chat for a call). A chat that has nothing in
      // it yet can still be called: the PC opens the conversation, so this
      // never tells the operator to send a message first (VS-124).
      return 'The PC could not open a chat for this call. Try again from the conversation you want to call.';
    case 'not-paired':
      return 'The PC has not approved this phone, so it will not open a call. Approve this phone on the PC, then start again.';
    case 'call-in-progress':
      return 'The PC still has a live call for this phone. End it, wait a moment, then start again.';
    case 'voice-disabled':
      return 'Voice calls are turned off on this PC. Turn voice back on in Versutus Gate’s voice configuration, then start again.';
    case 'no-engine':
      return withDetail(
        'The PC voice engine is not ready. Install the voice models in Settings, then start again.',
        detail,
      );
    case 'insecure-media-url':
      // The call's audio would cross the network unencrypted. There is no
      // override (D2), so the one useful thing to say is how to make it secure.
      return 'Calls need a secure connection to your computer. Use HTTPS or Tailscale. Then start again.';
    case 'session-start-failed':
      return withDetail(
        'The call request to the PC failed. Check the connection to the PC, then try again.',
        detail,
      );
    case 'session-grant-incomplete':
      return 'The PC opened a call without an audio link, so this phone could not join it. Try again.';
    case 'media-start-failed':
      return 'This phone could not open the audio link to the PC. Stay on the same network and try again.';
    case 'start-timed-out':
      // The detail names the link that went quiet — the PC, the microphone
      // prompt or the audio link — and this is the one start failure with three
      // different causes, so the sentence has to carry which of them it was.
      // It must not promise the PC released the slot: cleanup is best effort,
      // and a hung or late RPC can still leave the release pending.
      return withDetail(
        'The call never finished opening, so it was given up on. Start again.',
        detail,
      );
    case 'call-torn-down-while-starting':
      return 'The call ended before it finished opening. The connection dropped or you changed conversations. Start again from the conversation you want to call.';
    case 'native-session-unavailable':
      return 'This phone could not open a hands-free call right now. Bring Versutus to the foreground, then try again.';
    case 'native-session-rejected':
      return 'This phone failed to open a call. Try again, or restart Versutus if it keeps failing.';
    case 'start-failed-unexpectedly':
      return 'An unexpected problem in Versutus stopped the call from starting. Try again; if it keeps happening, restart Versutus.';
    default: {
      const _exhaustive: never = result;
      return _exhaustive;
    }
  }
}
