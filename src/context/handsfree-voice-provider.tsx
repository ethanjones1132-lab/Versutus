// ─── The hands-free call, orchestrated above navigation ───────────────────
// Mounted inside `GatewayProvider` and outside `FontProvider`/navigation, so a
// route change, a backgrounded app or the app lock never unmounts a call. It
// owns no native code itself: the pure reducer (`handsfree-session.ts`) decides
// the turn, this file turns the reducer's effects into native calls, and every
// backend stays the same text-chat contract the rest of the app already uses.
//
// The call target is built by the caller (the chat screen holds the surface,
// the draft thread and the per-Bot voice; none is readable from context), and
// handed to `start(target)`. Afterwards the provider watches the gateway,
// session and Bot it captured and ends the call the moment any of them moves:
// a call is a live conversation with one thread, and sending speech into a
// different one is the failure this guards against.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { useSharedValue } from 'react-native-reanimated';

import { useChatSurface, useGateway } from '@/context/gateway-provider';
import { composerDraftKey, composerDraftThread, type ComposerDraftThread } from '@/lib/gateway/composer-draft';
import { botChatLink } from '@/lib/gateway/deep-link';
import { createMessageId } from '@/lib/gateway/messages';
import type { ChatMessage } from '@/lib/gateway/types';
import {
  INITIAL_GATE_CALL,
  appEndReasonForGate,
  appPhaseForGate,
  gateControlFor,
  reduceGateCall,
  serializeGateControl,
  type GateAudioStatus,
  type GateCallBanner,
  type GateCallEffect,
  type HandsfreeCallTransport,
} from '@/lib/voice/gate-call';
import { callCues } from '@/lib/voice/call-cues';
import { createGateLinkProbe, isGateSocketGone, isGateTerminalFrame } from '@/lib/voice/gate-link';
import { isDeviceIdentityError } from '@/lib/gateway/errors';
import { recordFailure } from '@/lib/diagnostics/failure-log';
import { pushDeviceParams } from '@/lib/notifications/push-registration';
import { startGateMediaOver } from '@/lib/voice/gate-relay-link';
import { reconnectGateMedia } from '@/lib/voice/gate-reconnect';
import { loadHandsfreeModule, type HandsfreeNativeModule } from '@/lib/voice/handsfree-device';
import {
  cancelNativeStart,
  newHandsfreeStartId,
  openGateVoiceSession,
} from '@/lib/voice/handsfree-start-attempt';
import {
  evaluateHandsfreeStart,
  handsfreeDeviceCanOfferCall,
  handsfreeTransportForCall,
  logHandsfreeStart,
  mapNativeSessionStartFailure,
  type GateVoiceGrant,
  type HandsfreeStartAttempt,
  type HandsfreeStartResult,
  type HandsfreeStartTransport,
} from '@/lib/voice/handsfree-start-reason';
import { MAX_FRAME_BYTES, parseGateFrame, type GateVoiceFrame, type VoicePhase } from '@/lib/voice/voice-stream-protocol';
import {
  handsfreeReplyForTurn,
  isFailedReply,
  planHandsfreeSpeech,
  type HandsfreeSpeechCursor,
} from '@/lib/voice/handsfree-reply';
import {
  clearHandsfreeRecovery,
  promoteHandsfreeRecovery,
  saveHandsfreeRecovery,
} from '@/lib/voice/handsfree-recovery';
import {
  INITIAL_HANDSFREE_SESSION,
  reduceHandsfreeSession,
  type HandsfreeEffect,
  type HandsfreeEvent,
  type HandsfreePhase,
  type HandsfreeSessionState,
  type HandsfreeTerminalReason,
} from '@/lib/voice/handsfree-session';
import {
  handsfreeStartBlocker,
  type HandsfreeStartBlocker,
} from '@/lib/voice/handsfree-start-policy';
import { beginHandsfreeCall, endHandsfreeCall, stopSpeech } from '@/lib/voice/speech';
import {
  chooseVoiceEngine,
  VOICE_CALLS_OFF_REASON,
  type VoiceCapabilitiesSnapshot,
} from '@/lib/voice/voice-engine-choice';
import { isStartTimeout, startDeadline } from '@/lib/voice/start-deadline';
import {
  emptyCallThreadProjection,
  reconcileCallThreadProjection,
  projectCallFrame,
  type CallProjectionFrame,
  type CallThreadProjection,
} from '@/lib/voice/call-thread-projection';
import type { HandsfreeAvailability, HandsfreeStartOutcome } from '../../modules/handsfree-voice';

/** How long a silence-triggered final is held before it sends. */
export const HANDSFREE_GRACE_MS = 600;
export const HANDSFREE_CAPABILITIES_REFRESH_MS = 10_000;

/** How long a sent turn may wait for its reply before the call fails. */
export const HANDSFREE_REPLY_WATCHDOG_MS = 120_000;
/** An unanswered call approval is rejected after one minute; silence never accepts it. */
export const HANDSFREE_APPROVAL_EXPIRY_MS = 60_000;

/** How many times a listen that did not start is asked again before the call ends.
 * Cold Samsung binds take seconds; the boolean is now "ready", not "posted". */
const HANDSFREE_LISTEN_RETRY_LIMIT = 40;
const HANDSFREE_LISTEN_RETRY_MS = 150;

/** A probe that finds no recognizer is asked again; Samsung binds its recognition service lazily. */
const HANDSFREE_PROBE_RETRIES = 3;
const HANDSFREE_PROBE_RETRY_MS = 500;

/**
 * A chunk the platform refused is offered again this often, this many times.
 * Android answers a plain `false` when its service is momentarily gone, and a
 * chunk recorded as spoken is never offered again — so a refusal has to be a
 * retry, not a silent loss.
 */
const HANDSFREE_SPEAK_RETRY_MS = 250;
const HANDSFREE_SPEAK_RETRY_LIMIT = 5;

/**
 * How long an optimistic Gate mute waits for the Gate's own `phase` frame
 * before the banner is put back. Long enough for a socket that is only slow,
 * short enough that a mute nobody can confirm is not read as a mute that
 * happened.
 */
const GATE_MUTE_CONFIRM_MS = 5_000;

/** What one call is for. Built by the caller, never derived from context. */
export type HandsfreeCallTarget = {
  gatewayId: string;
  sessionId: string;
  surfaceKind: 'configurable' | 'bot';
  botId?: string;
  /** The backend the thread's typed turns go to; the call is answered by it. */
  backendId?: string;
  /** The model the thread's typed turns run on; the call runs on it too. */
  model?: string;
  /** The chat's kept effort; the Gate drops one the model has no name for. */
  effort?: string;
  label: string;
  voice: { voiceIdentifier?: string; rate?: number; pitch?: number };
  /**
   * Who drives the loop. `phone` (the default) is the Phase 0 on-device call;
   * `gate` hands the microphone, speaker and loop to the Gate. The provider
   * branches on this, never on an engine or backend name.
   */
  transport?: HandsfreeCallTransport;
  /** Passed through to `voice.session.start` untouched when `transport` is gate. */
  voiceEngine?: string;
};

export type { HandsfreeStartAttempt, HandsfreeStartResult };

export type HandsfreeVoiceContextValue = {
  phase: HandsfreePhase;
  /** A call is live (not idle and not ended). */
  active: boolean;
  /**
   * Whether the call's microphone is muted right now. True from `muted`, and
   * also while a turn is still in flight after Mute was tapped: the words are
   * still owed, but the microphone is already off and the control has to say so.
   */
  muted: boolean;
  /**
   * The epoch (`Date.now()`) the live call started at, once the native side
   * confirmed `started`; undefined for an idle call or one whose start this
   * device never recorded. The surface folds it through
   * `handsfreeElapsedCopy` to say how long the call has been running.
   */
  startedAtMs: number | undefined;
  /** When the current wait on a turn began, or null when nothing is pending. */
  sendingSinceMs: number | null;
  /** The live transcript of the current turn, for the banner. */
  partial: string;
  /** The live Gate reply; the thread folds it with the same wire cursor. */
  reply?: string;
  /**
   * Why the last Gate turn died, in the Gate's own words, or null while no turn
   * has failed. The banner names it and the call reopens listening.
   */
  turnError: string | null;
  audioStatus?: GateAudioStatus;
  /** The last Gate turn state the Gate reported, or null before the first turn. */
  turnState: GateCallBanner['turnState'];
  /**
   * A tool waiting on a human decision, as the Gate reported it. Null while
   * none is pending. The native tool is already parked while the banner asks.
   */
  approval: {
    turnId: string;
    summary: string;
    approvalId?: string;
    state?: 'pending' | 'approved' | 'denied' | 'expired';
  } | null;
  approvalBusy: boolean;
  /** Live Gate transcript projection, scoped to the thread captured at call start. */
  callThreadProjection: Pick<CallThreadProjection, 'threadKey' | 'messages' | 'historyBeforeCall' | 'ended'> | null;
  label: string | undefined;
  reason: HandsfreeTerminalReason | undefined;
  lastEndReason?: HandsfreeTerminalReason;
  /** How many calls have finished, so the screen can react to a repeat failure. */
  callsEnded: number;
  /**
   * The latest 0–1 amplitude sample, a shared value so the Skia dot reads it on
   * the UI thread and no React render happens per sample. It stays 0 when the
   * platform supplies none.
   */
  level: SharedValue<number>;
  /** The engine a live call is using, once the Gate has answered. */
  engine?: string;
  /** Why the call is not on the preferred engine, when the Gate fell back. */
  engineReason?: string;
  /** Whether `start` can succeed right now. */
  canStart: boolean;
  callsDisabled?: boolean;
  /**
   * The transport `start` will open, decided once from the stored preference
   * and the Gate's resolved engine. The Call offer and the start path share it.
   */
  transport: HandsfreeStartTransport;
  /** What blocks a start right now, or null. */
  startBlocker: HandsfreeStartBlocker | null;
  start: (target: HandsfreeCallTarget) => Promise<HandsfreeStartAttempt>;
  mute: () => void;
  unmute: () => void;
  skipReply: () => void;
  decideApproval: (decision: 'approve' | 'deny') => Promise<void>;
  end: () => void;
};

const HandsfreeVoiceContext = createContext<HandsfreeVoiceContextValue | null>(null);

function callDraftThread(target: HandsfreeCallTarget): ComposerDraftThread | undefined {
  return composerDraftThread({
    gatewayId: target.gatewayId,
    surface:
      target.surfaceKind === 'bot'
        ? { kind: 'bot', botId: target.botId ?? '' }
        : { kind: 'configurable' },
    sessionId: target.sessionId,
  });
}

function clampLevel(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Cancels exactly the native start named by `startId`, fire-and-forget. A
 * synchronous throw or a rejected promise from the native call is swallowed:
 * the attempt is already abandoned on the JS side, and the caller must never
 * be stranded or leak an unhandled rejection because the cleanup failed.
 */
function cancelNativeSession(module: HandsfreeNativeModule, startId: string): void {
  cancelNativeStart((id) => module.stopSession({ startId: id }), startId);
}

/**
 * Ask the phone for the call's microphone before any of the call exists.
 * Android's in-start ask can still put the OS dialog up (a build without this
 * method, or a native path that bypasses the preflight); this is what keeps
 * that dialog from sitting inside a timed start on the first call. A build — or
 * platform — that cannot answer falls through to the native ask below.
 */
async function askForCallMicrophone(
  module: HandsfreeNativeModule,
): Promise<'granted' | 'denied' | 'unavailable'> {
  // The method is absent on a build (or platform) that predates the preflight;
  // that is the fallback path, not a refused permission.
  const ask = module.requestMicrophonePermission as
    | (() => Promise<'granted' | 'denied' | 'unavailable'>)
    | undefined;
  if (typeof ask !== 'function') return 'unavailable';
  try {
    return await ask();
  } catch {
    return 'unavailable';
  }
}

/**
 * Only a dead media socket is worth re-opening: the Gate holds the call for
 * its resume window and re-attaches the same session. `socket_failed` and
 * `socket_closed` are the same fact from the phone's side — OkHttp's failure
 * and a clean close without an `ended` frame. Every other fatal frame
 * (engine open failed, ended) names a call that is actually over.
 */
function isRetryableSocketFailure(frame: unknown): frame is string {
  if (typeof frame !== 'string') return false;
  return isGateSocketGone(frame);
}

/** Gate media owns its own resume window; chat transport status is not its liveness proof. */
export function shouldEndCallForGatewayStatus(status: string, gateMode: boolean): boolean {
  return status !== 'connected' && !gateMode;
}

/** The frame as the Gate sent it, or null when this build cannot read it. */
function gateFrame(frame: string, callId?: string): GateVoiceFrame | null {
  try {
    return parseGateFrame(frame, callId ? { callId } : {});
  } catch {
    return null;
  }
}

/**
 * Whether a `phase` frame confirms the mute (or the unmute) this phone just
 * asked for. A phase frame produced BEFORE the Gate processed the control says
 * nothing about it, and one that does not reflect the request must leave the
 * rollback waiting: any phase frame used to end the wait, so a mute the Gate
 * never applied was never put back and the label disagreed with the Gate.
 */
function phaseConfirmsMute(phase: VoicePhase, requested: boolean): boolean {
  return requested ? phase === 'muted' : phase !== 'muted';
}

/** A legacy answer can name engines without a switch; explicit off needs no engine data. */
function isVoiceEngineCapabilities(value: unknown): value is VoiceCapabilitiesSnapshot {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return record.enabled === false
    || (Boolean(record.engines) && typeof record.engines === 'object');
}

export function HandsfreeVoiceProvider({ children }: { children: React.ReactNode }) {
  const {
    activeGateway,
    status,
    currentSessionId,
    selectedBotId,
    pendingRunApproval,
    settings,
    sendChatInput,
    gatewayRequest,
    reloadHistory,
  } = useGateway();
  const { messages, isSending, isCommandRunning } = useChatSurface();

  const [session, setSession] = useState<HandsfreeSessionState>(INITIAL_HANDSFREE_SESSION);
  // The amplitude sample moves at the platform's own rate (~10/s) and only the
  // banner's Skia dot reads it, so it lives in a shared value the circle reads on
  // the UI thread rather than in React state that redraws the banner per sample.
  const level = useSharedValue(0);
  const [availability, setAvailability] = useState<HandsfreeAvailability | null>(null);
  const [nativeModuleLoaded, setNativeModuleLoaded] = useState(false);
  const [voiceCapabilities, setVoiceCapabilities] = useState<{
    gatewayId: string;
    capabilities: VoiceCapabilitiesSnapshot;
  } | null>(null);
  const [label, setLabel] = useState<string | undefined>(undefined);
  const [gateBanner, setGateBanner] = useState<GateCallBanner>(INITIAL_GATE_CALL);
  const [gateMode, setGateMode] = useState(false);
  const [engineInfo, setEngineInfo] = useState<{ engine: string; reason?: string } | null>(null);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [callProjection, setCallProjection] = useState<CallThreadProjection | null>(null);

  const sessionRef = useRef(session);
  const moduleRef = useRef<HandsfreeNativeModule | null>(null);
  const targetRef = useRef<HandsfreeCallTarget | null>(null);
  // The call whose first `listening` has already been marked in the hand.
  const readyCueCallRef = useRef<string | null>(null);
  const threadRef = useRef<ComposerDraftThread | undefined>(undefined);
  const availabilityRef = useRef<HandsfreeAvailability | null>(null);
  const subscriptionsRef = useRef<{ remove(): void }[]>([]);
  const graceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spokenRef = useRef('');
  // Where the last speech plan's sentence scan stopped, so the next streamed
  // delta plans from there instead of re-reading the whole reply.
  const speechCursorRef = useRef<HandsfreeSpeechCursor | undefined>(undefined);
  // One speak at a time per reply: the newest text is parked here while a speak
  // is in flight, and the retry timer for a refused one.
  const speakTextRef = useRef<{ fullText: string; streaming: boolean } | null>(null);
  const speakBusyRef = useRef(false);
  const speakRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped by every `resetSpeech`, so a speak that answers after a barge-in, a
  // Skip or an End cannot write its text into the plan the next turn starts from.
  const speakEpochRef = useRef(0);
  const fallbackRef = useRef(false);
  const turnIdRef = useRef<string | undefined>(undefined);
  const replyIdRef = useRef<string | undefined>(undefined);
  // The reply text the watchdog was last armed for, so a stream that keeps
  // producing words keeps the watch quiet and one that stops does not.
  const watchdogTextRef = useRef('');
  const endingRef = useRef(false);
  const runEffectRef = useRef<(effect: HandsfreeEffect) => void>(() => undefined);
  const teardownRef = useRef<() => Promise<void>>(async () => undefined);
  // Whether this call is driven by the Gate, and the session the Gate gave it.
  const gateModeRef = useRef(false);
  const gateSessionIdRef = useRef<string | undefined>(undefined);
  const gateBannerRef = useRef<GateCallBanner>(INITIAL_GATE_CALL);
  // The grant a live Gate call is joined with: the reconnect path re-opens the
  // media socket with these exact ids inside the Gate's resume window.
  const gateGrantRef = useRef<GateVoiceGrant | null>(null);
  // Highest contiguous Gate→phone sequence applied to the current call. It is
  // sent as the reconnect cursor before native capture resumes.
  const gateLastSeqRef = useRef(0);
  // The seq of the first Gate frame this call never saw, or 0. One line is
  // logged per call for it: a hole is news, and a socket that drops many frames
  // must not write a line for each.
  const gateSeqGapRef = useRef(0);
  const callProjectionRef = useRef<CallThreadProjection | null>(null);
  const gateApprovalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gateApprovalBusyRef = useRef<string | null>(null);
  const phoneTurnRef = useRef<AbortController | null>(null);
  const gateApprovalDecisionsRef = useRef(new Map<string, 'approved' | 'denied' | 'expired'>());
  const spokenPhoneApprovals = useRef(new Set<string>());
  // The device id this call was granted for. The Gate resolves the caller of
  // `voice.session.stop` from it, so the release at teardown names the same
  // phone the start did — without reading the secure store again while the
  // operator is waiting for the call to end.
  const gateDeviceRef = useRef<{ deviceId: string } | null>(null);
  const gateReconnectingRef = useRef(false);
  const [gateReconnecting, setGateReconnecting] = useState(false);
  // A terminal event may follow the first attach frame before the Start
  // promise has returned. It is still a failed start, not a completed call.
  const gateStartFailedRef = useRef(false);
  // An optimistic Gate mute, the mute it asked for, and the banner it replaced.
  // The Gate's own `phase` frame is the authority — but only one that REFLECTS
  // the request: until such a frame arrives (or refuses to) the fold is
  // unconfirmed, and a control frame that never lands must not leave the banner
  // claiming a microphone the Gate still has open.
  const gateMuteRef = useRef<{
    requested: boolean;
    previous: { phase: GateCallBanner['phase']; muted: boolean };
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  // The Gate's first frame on a media socket is the only proof the link is up:
  // `startGateMedia` resolves as soon as the socket was handed over, and its
  // boolean is not evidence. Held outside React — it is awaited by the start
  // chain and settled from socket callbacks.
  const gateLinkRef = useRef(createGateLinkProbe());
  // The native link's own frame count: the same proof, read without the event
  // bridge, which on the A54 dropped a live link's attach frames and failed
  // three calls in a row. Handed to each proof, never read during render.
  const nativeGateFrames = useCallback(
    (): number => {
      try {
        return moduleRef.current?.gateMediaFramesReceived?.() ?? 0;
      } catch {
        return 0;
      }
    },
    [],
  );

  // Everything a stable callback has to read at call time. Updated after every
  // render, so `start` and the reply watchers always see the current values
  // without being rebuilt (and without re-rendering every consumer).
  const latest = useRef({
    status,
    activeGateway,
    currentSessionId,
    selectedBotId,
    pendingRunApproval,
    messages,
    isSending,
    isCommandRunning,
    sendChatInput,
    availability,
    gatewayRequest,
    reloadHistory,
    label,
    voiceCapabilities,
  });
  useEffect(() => {
    latest.current = {
      status,
      activeGateway,
      currentSessionId,
      selectedBotId,
      pendingRunApproval,
      messages,
      isSending,
      isCommandRunning,
      sendChatInput,
      availability,
      gatewayRequest,
      reloadHistory,
      label,
      voiceCapabilities,
    };
  });

  // When the current wait on a turn began, so the banner can name a slow one.
  // Stamped here and in the Gate fold — both are event callbacks — because the
  // banner may neither read a ref nor set state from an effect during render.
  const [sendingSinceMs, setSendingSinceMs] = useState<number | null>(null);
  const noteWaiting = useCallback((waiting: boolean) => {
    setSendingSinceMs((current) => (waiting ? (current ?? Date.now()) : null));
  }, []);

  const dispatch = useCallback((event: HandsfreeEvent): HandsfreeSessionState => {
    const { state, effects } = reduceHandsfreeSession(sessionRef.current, event);
    sessionRef.current = state;
    setSession(state);
    noteWaiting(state.phase === 'sending');
    for (const effect of effects) runEffectRef.current(effect);
    return state;
  }, []);

  const clearGrace = useCallback(() => {
    if (graceTimerRef.current) {
      clearTimeout(graceTimerRef.current);
      graceTimerRef.current = null;
    }
  }, []);

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current) {
      clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  }, []);

  /** An optimistic Gate mute stops waiting to be confirmed. */
  const clearGateMute = useCallback(() => {
    const pending = gateMuteRef.current;
    if (!pending) return;
    if (pending.timer !== null) clearTimeout(pending.timer);
    gateMuteRef.current = null;
  }, []);

  /**
   * Put the banner back the way the Gate last described the call. Used when the
   * control frame is refused or never confirmed: a banner that says "Muted"
   * while the Gate is still capturing is a lie the operator pays for.
   *
   * The microphone itself is asked first. A mute that the Gate never confirmed
   * may still have taken effect — the native capture flag and the notification
   * were changed before the socket frame was sent — and reverting to
   * "Listening" there would hide a microphone that is genuinely off. Only when
   * the phone cannot say (a build without the probe) or says the capture is
   * where it was is the pre-tap phase put back.
   */
  const rollbackGateMute = useCallback(
    (why: string) => {
      const pending = gateMuteRef.current;
      if (!pending) return;
      clearGateMute();
      const next: GateCallBanner = {
        ...gateBannerRef.current,
        phase: gateBannerRef.current.phase === 'muted' ? pending.previous.phase : gateBannerRef.current.phase,
        muted: pending.previous.muted,
      };
      // What the capture is really doing decides the flag; the pre-tap state
      // above is only what a build with no probe can say.
      const nativeMuted = moduleRef.current?.isMuted?.();
      if (typeof nativeMuted === 'boolean') {
        next.muted = nativeMuted;
        next.phase = nativeMuted ? 'muted' : next.phase;
      }
      gateBannerRef.current = next;
      setGateBanner(next);
      noteWaiting(appPhaseForGate(next.phase) === 'sending');
      console.warn(
        `[gate-mute] ${why} session=${gateSessionIdRef.current ?? 'unknown'} phase=${next.phase}`
        + ` captureMuted=${typeof nativeMuted === 'boolean' ? String(nativeMuted) : 'unknown'}`,
      );
    },
    [clearGateMute, noteWaiting],
  );

  /**
   * Fold the banner the way the operator was promised it — the moment is
   * immediate — and remember what the Gate last said, so the fold can be undone
   * when the Gate disagrees. A `phase` frame CONFIRMS it, and only one that
   * reflects this exact request; a refusal, or five seconds without such a
   * frame, does not.
   */
  const foldGateMute = useCallback(
    (muted: boolean) => {
      const previous = gateBannerRef.current;
      const next: GateCallBanner = {
        ...previous,
        phase: muted ? 'muted' : 'listening',
        muted,
      };
      gateBannerRef.current = next;
      setGateBanner(next);
      noteWaiting(appPhaseForGate(next.phase) === 'sending');
      clearGateMute();
      gateMuteRef.current = {
        requested: muted,
        previous: { phase: previous.phase, muted: previous.muted },
        timer: setTimeout(() => rollbackGateMute('the Gate never confirmed the mute'), GATE_MUTE_CONFIRM_MS),
      };
      // The notification's own action label and body are drawn from the
      // service's state, so the fold has to reach the service — otherwise the
      // banner says "Muted" while the shade still offers "Mute". The service
      // applies it to the same capture the control frame just addressed, and a
      // second mute frame for the same state is not sent.
      try {
        void Promise.resolve(moduleRef.current?.setMuted?.(muted)).catch(() => undefined);
      } catch {
        // best-effort: an absent or refusing service must not fail the mute
      }
      return moduleRef.current?.sendGateControl(
        serializeGateControl(gateControlFor(muted ? 'mute' : 'unmute')),
      );
    },
    [clearGateMute, noteWaiting, rollbackGateMute],
  );

  const resetSpeech = useCallback(() => {
    spokenRef.current = '';
    speechCursorRef.current = undefined;
    fallbackRef.current = false;
    speakEpochRef.current += 1;
    // A retry belongs to one reply: a new turn, a stop or a teardown must not
    // inherit it, or a chunk refused for the previous reply is offered here.
    if (speakRetryTimerRef.current) {
      clearTimeout(speakRetryTimerRef.current);
      speakRetryTimerRef.current = null;
    }
    speakTextRef.current = null;
    speakBusyRef.current = false;
  }, []);

  const unsubscribe = useCallback(() => {
    if (subscriptionsRef.current.length > 0) {
      console.warn(`[handsfree-gate] removing ${subscriptionsRef.current.length} listeners`);
    }
    for (const subscription of subscriptionsRef.current) subscription.remove();
    subscriptionsRef.current = [];
  }, []);

  const subscribe = useCallback(
    (module: HandsfreeNativeModule) => {
      unsubscribe();
      const onTranscript = (text: string) => {
        const next = dispatch({ type: 'partial', text });
        const thread = threadRef.current;
        const recover = next.partial || next.held;
        if (thread && recover) void saveHandsfreeRecovery(thread, recover);
      };
      const onFinal = (text: string) => {
        const next = dispatch({ type: 'final', text });
        const thread = threadRef.current;
        const recover = next.partial || next.held;
        if (thread && recover) void saveHandsfreeRecovery(thread, recover);
      };
      subscriptionsRef.current = [
        module.addListener('partial', (event) => onTranscript(event.text)),
        module.addListener('final', (event) => onFinal(event.text)),
        module.addListener('noSpeech', () => {
          dispatch({ type: 'noSpeech' });
        }),
        module.addListener('speechFinished', () => {
          dispatch({ type: 'speechFinished' });
        }),
        module.addListener('interruption', () => {
          dispatch({ type: 'interruption' });
        }),
        module.addListener('endRequested', (event) => {
          // The notification's End carries the operator's own reason; the
          // platform also ends a call nobody asked to end when its foreground
          // service dies under a live runtime, and that is a different fact the
          // screen can name rather than a call the operator walked away from.
          dispatch({
            type: 'endRequested',
            reason: event.reason === 'app-killed' ? 'app-killed' : undefined,
          });
        }),
        module.addListener('fatalError', (event) => {
          dispatch({ type: 'fatalError', reason: event.reason });
        }),
        module.addListener('bargeIn', () => {
          dispatch({ type: 'bargeIn' });
        }),
        // The notification's Mute/Unmute, for a call the phone engine drives.
        // The service has already applied it to the recognizer; this is the
        // same event the in-app control dispatches, so the banner and the shade
        // stay one state here too.
        module.addListener('muteRequest', (event) => {
          dispatch({ type: event.muted === true ? 'mute' : 'unmute' });
        }),
        // `level` is banner-only: it never reaches the reducer and nothing
        // depends on it, so a platform that omits it changes nothing. A sample is
        // a shared-value write on the UI thread, never a React render.
        module.addListener('level', (event) => {
          level.value = clampLevel(event.level);
        }),
      ];
    },
    [dispatch, level, unsubscribe],
  );

  // What a folded Gate effect means natively. `ended` is the Gate's terminal
  // word, so it takes the reducer's one terminal path rather than tearing down
  // here; a late frame cannot run this twice because the banner is terminal.
  const runGateEffect = useCallback((effect: GateCallEffect) => {
    if (effect.kind === 'send-control') {
      void moduleRef.current?.sendGateControl(serializeGateControl(effect.frame));
      return;
    }
    if (effect.kind === 'reload-history') {
      const target = targetRef.current;
      const current = latest.current;
      // When the Gate opened a new conversation, Chat adopts the granted ID
      // on hang-up. An unscoped reload during the call can pick another thread
      // and terminate the call as if the operator switched conversations.
      if (target?.sessionId && target.sessionId === current.currentSessionId
        && target.gatewayId === current.activeGateway?.id
        && target.botId === (current.selectedBotId ?? undefined)) {
        void current.reloadHistory().catch(() => undefined);
      }
      return;
    }
    dispatch({ type: 'gate-ended', reason: appEndReasonForGate(effect.reason) });
  }, [dispatch]);

  const clearGateApprovalTimer = useCallback(() => {
    if (gateApprovalTimerRef.current) {
      clearTimeout(gateApprovalTimerRef.current);
      gateApprovalTimerRef.current = null;
    }
  }, []);

  const decideApproval = useCallback(async (
    decision: 'approve' | 'deny',
    expired = false,
  ): Promise<void> => {
    const approval = gateBannerRef.current.approval;
    const approvalId = approval?.approvalId;
    if (!approvalId || approval.state === 'approved' || approval.state === 'denied'
      || approval.state === 'expired' || gateApprovalBusyRef.current) return;
    const owner = targetRef.current;
    if (!owner || latest.current.status !== 'connected' || latest.current.activeGateway?.id !== owner.gatewayId) return;
    gateApprovalBusyRef.current = approvalId;
    setApprovalBusy(true);
    try {
      // These existing RPCs are the only decision path. Their paired-device
      // authentication, once-only semantics and reject-only alternative remain
      // authoritative; the call never sends an implicit or reusable approval.
      const result = await latest.current.gatewayRequest<{ decision?: 'approve' | 'deny' }>(
        decision === 'approve' ? 'approval.approve' : 'approval.deny',
        { approvalId },
      );
      clearGateApprovalTimer();
      const current = gateBannerRef.current.approval;
      if (current?.approvalId === approvalId) {
        const state: 'approved' | 'denied' | 'expired' = expired ? 'expired'
          : decision === 'approve' && result?.decision !== 'deny' ? 'approved' : 'denied';
        gateApprovalDecisionsRef.current.set(approvalId, state);
        const next = { ...gateBannerRef.current, approval: { ...current, state } };
        gateBannerRef.current = next;
        setGateBanner(next);
      }
    } finally {
      gateApprovalBusyRef.current = null;
      setApprovalBusy(false);
    }
  }, [clearGateApprovalTimer]);

  const trackGateApproval = useCallback((frame: GateVoiceFrame) => {
    if (frame.t !== 'approval') {
      if (!gateBannerRef.current.approval) clearGateApprovalTimer();
      return;
    }
    if (frame.gateDecision) {
      // Current Gates play the W16 prompt over PCM and own the deadline.
      // Legacy frames keep their handset prompt/timer for compatibility.
      clearGateApprovalTimer();
      return;
    }
    const approvalId = frame.approvalId;
    if (!approvalId || frame.state === 'approved' || frame.state === 'denied' || frame.state === 'expired') {
      clearGateApprovalTimer();
      return;
    }
    if (gateBannerRef.current.approval?.approvalId === approvalId && gateApprovalTimerRef.current) return;
    clearGateApprovalTimer();
    // Do not speak untrusted summary/input aloud; this prompt only directs the
    // operator to the decision waiting in the banner.
    void Promise.resolve(moduleRef.current?.speak({
      chunks: ['A tool needs your approval. Check the call banner.'],
    })).catch(() => undefined);
    gateApprovalTimerRef.current = setTimeout(() => {
      gateApprovalTimerRef.current = null;
      if (gateBannerRef.current.approval?.approvalId !== approvalId) return;
      void decideApproval('deny', true).catch(() => undefined);
    }, HANDSFREE_APPROVAL_EXPIRY_MS);
  }, [clearGateApprovalTimer, decideApproval]);

  const subscribeGate = useCallback(
    (module: HandsfreeNativeModule) => {
      unsubscribe();
      // The Gate's spoken turn, kept the way the phone engine keeps it: a `final`
      // is persisted under this thread so a call that dies before the turn lands
      // hands the words back in the composer, and the `turn` frame that says the
      // turn started is what marks them delivered. A turn that FAILED is not a
      // delivery — the words are still owed.
      const noteGateTurn = (frame: GateVoiceFrame): void => {
        const thread = threadRef.current;
        if (!thread) return;
        if (frame.t === 'final') {
          void saveHandsfreeRecovery(thread, frame.text);
          return;
        }
        if (frame.t === 'turn' && frame.state !== 'failed') {
          void clearHandsfreeRecovery(thread);
        }
      };
      const fold = (frame: string) => {
        const registered = gateSessionIdRef.current;
        let parsed = gateFrame(frame, registered);
        // Tool events were added to the v2 inventory in slice 3. This consumer
        // validates only the bounded fields it renders; the protocol parser
        // remains the authority for all established frames.
        if (!parsed && frame.length <= MAX_FRAME_BYTES) {
          try {
            const candidate: unknown = JSON.parse(frame);
            if (candidate && typeof candidate === 'object' && (candidate as { t?: unknown }).t === 'tool') {
              const tool = candidate as Record<string, unknown>;
              if (typeof tool.turnId === 'string' && typeof tool.toolId === 'string'
                && typeof tool.name === 'string' && typeof tool.summary === 'string'
                && (tool.status === 'running' || tool.status === 'complete' || tool.status === 'error')
                && tool.v === 2 && typeof tool.callId === 'string'
                && (!gateSessionIdRef.current || tool.callId === gateSessionIdRef.current)
                && Number.isSafeInteger(tool.seq) && (tool.seq as number) > 0) {
                parsed = tool as unknown as GateVoiceFrame;
              }
            }
          } catch {
            // The ordinary parser already rejected this frame.
          }
        }
        if (parsed && 'seq' in parsed && typeof parsed.seq === 'number' && parsed.v === 2) {
          if (!registered) return; // A late frame from an old, unregistered link.
          if (parsed.seq <= gateLastSeqRef.current) return;
          if (parsed.seq !== gateLastSeqRef.current + 1) {
            // A frame this phone never saw — the native socket drops one it
            // cannot read (anything over its own 4 KiB ceiling), a socket
            // under backpressure burns a sequence without sending it, and a
            // caller that has only just attached can miss the first one.
            // Dropping THIS frame used to drop every frame after it for the
            // rest of the call, because the cursor never advanced again: the
            // banner froze where it was, and a mute the Gate did apply was
            // never folded. The hole is named once and the frame is folded
            // from the Gate's own account instead.
            if (gateSeqGapRef.current === 0) {
              gateSeqGapRef.current = parsed.seq;
              console.warn(
                `[handsfree-gate] frame gap session=${gateSessionIdRef.current ?? 'unknown'}`
                + ` expected=${gateLastSeqRef.current + 1} got=${parsed.seq}`,
              );
            }
          }
          gateLastSeqRef.current = parsed.seq;
        }
        const localDecision = parsed?.t === 'approval' && parsed.approvalId
          ? gateApprovalDecisionsRef.current.get(parsed.approvalId)
          : undefined;
        const effective = parsed?.t === 'approval' && parsed.approvalId && localDecision
          ? { ...parsed, state: localDecision }
          : parsed ?? frame;
        if (parsed) {
          const owner = targetRef.current;
          const thread = owner ? callDraftThread(owner) : undefined;
          const callId = 'callId' in parsed && typeof parsed.callId === 'string'
            ? parsed.callId
            : gateSessionIdRef.current;
          if (thread && callId && parsed.v === 2) {
            const existing = callProjectionRef.current;
            const threadKey = composerDraftKey(thread);
            const initial = existing?.threadKey === threadKey && existing.callId === callId
              ? existing
              : {
                  ...emptyCallThreadProjection(threadKey, callId),
                  // A new call can begin before the previous call's history
                  // reconciliation has painted; keep those optimistic rows.
                  messages: existing?.threadKey === threadKey ? existing.messages : [],
                };
            const projected = projectCallFrame(initial, parsed as CallProjectionFrame);
            callProjectionRef.current = projected;
            setCallProjection(projected);
          }
          noteGateTurn(parsed);
          // The Gate has committed this utterance: the operator is told at
          // that moment, instead of sitting in silence until the reply starts
          // (bar F2). `final` is emitted once per committed utterance, at
          // commit. The service plays the earcon directly; this is the
          // matching haptic, not another sound from the JS bridge.
          if (parsed.t === 'final') void callCues.sent();
          // The first `listening` of a call is the moment it can hear. It is
          // marked once per call, so a reconnect or the listening that follows
          // every reply does not tap the hand again.
          if (parsed.t === 'phase' && parsed.phase === 'listening' && callId
            && readyCueCallRef.current !== callId) {
            readyCueCallRef.current = callId;
            void callCues.ready();
          }
          // The Gate's own account of the phase settles an optimistic mute only
          // when it REFLECTS the request: a phase frame produced before the Gate
          // read the control proves nothing, and treating it as a confirmation
          // is what let an unapplied mute stand for the rest of the call.
          const pending = gateMuteRef.current;
          if (pending && parsed.t === 'phase' && phaseConfirmsMute(parsed.phase, pending.requested)) {
            clearGateMute();
          }
        }
        // An envelope rejected above must not be reparsed without its owner by
        // the banner reducer. Unsequenced native socket errors still parse.
        if (!parsed) return;
        const next = reduceGateCall(gateBannerRef.current, effective);
        // The Gate may replay a phase from before a notification mute, even
        // after its opening probe has proved the socket is back. Never paint
        // Listening over a mic the phone actually has off.
        if ((parsed?.t === 'phase' || parsed?.t === 'call') && next.state.phase !== 'ended') {
          const captureMuted = module.isMuted?.();
          if (captureMuted === true) next.state = { ...next.state, phase: 'muted', muted: true };
          else if (gateReconnectingRef.current && captureMuted === false && next.state.phase === 'muted') {
            next.state = { ...next.state, phase: 'opening', muted: false };
          }
        }
        if (next.state.capturePaused && !gateBannerRef.current.capturePaused) level.value = 0;
        gateBannerRef.current = next.state;
        setGateBanner(next.state);
        if (effective !== frame && typeof effective !== 'string') trackGateApproval(effective);
        else if (parsed) trackGateApproval(parsed);
        noteWaiting(appPhaseForGate(next.state.phase) === 'sending');
        for (const gateEffect of next.effects) runGateEffect(gateEffect);
      };
      // A failed socket is the one failure the Gate plans for: it holds the
      // call open for its resume window and re-attaches a socket with the same
      // voiceSessionId. Spend that window re-opening the media socket — and count
      // an attempt as re-attached only once the Gate is proved to be on it —
      // instead of ending an otherwise healthy call.
      const attemptReconnect = async () => {
        const grant = gateGrantRef.current;
        const gateway = latest.current.activeGateway;
        const rejoined = grant && gateway?.url
          ? await reconnectGateMedia({
              grant,
              gatewayUrl: gateway.url,
              gatewayToken: gateway.token ?? '',
              startGateMedia: (options) => (moduleRef.current ? startGateMediaOver(moduleRef.current, options) : Promise.resolve(false)),
              lastSeq: gateLastSeqRef.current,
              armLinkProof: () => gateLinkRef.current.arm(),
              proveLink: async (budgetMs) => {
                const proof = await gateLinkRef.current.prove(budgetMs, nativeGateFrames);
                return nativeGateFrames() < 0 ? 'failed' : proof;
              },
              isAborted: () =>
                endingRef.current || !gateModeRef.current || gateGrantRef.current !== grant,
              // Spend the window the Gate itself advertised — it may hold the
              // call much longer than the app's own fallback — so a link that
              // comes back late still finds the call held.
              windowMs: gateBannerRef.current.resumeWindowMs ?? undefined,
            })
          : false;
        // The call this loop served may have been ended by the operator — and a
        // new call started — while it slept. The grant it set out with is no
        // longer the live one, so its wake-up is about a call that is gone: it
        // must not clear the flag a newer loop is using, and it must not
        // dispatch `linkLost` into the call that replaced it.
        const superseded = gateGrantRef.current !== grant;
        if (!superseded) {
          gateReconnectingRef.current = false;
          setGateReconnecting(false);
        }
        if (rejoined) return;
        if (endingRef.current || superseded || !gateModeRef.current) return;
        // The window ran out with no Gate on the link.
        dispatch({ type: 'linkLost' });
      };
      // The first frames of each subscription are logged: a start that fails
      // its link proof says from the log whether any frame reached JS at all.
      let framesSeen = 0;
      // A mute applied by the notification while no JS runtime was listening is
      // still the microphone's state: this one adopts it instead of painting
      // "Listening" over a capture that is off. The Gate's next `phase` frame is
      // the authority and overwrites it.
      if (module.isMuted?.() === true && gateBannerRef.current.phase !== 'muted') {
        const adopted: GateCallBanner = { ...gateBannerRef.current, phase: 'muted', muted: true };
        gateBannerRef.current = adopted;
        setGateBanner(adopted);
      }
      subscriptionsRef.current = [
        module.addListener('gate', (event) => {
          if (framesSeen < 3) {
            framesSeen += 1;
            console.warn(`[handsfree-gate] frame ${framesSeen} reached JS`);
          }
          // Every frame settles the link proof on its way past, including the
          // socket deaths: the Gate's first word on this link is what makes it
          // real, and its refusal is what makes it dead.
          gateLinkRef.current.observe(event.frame);
          if (sessionRef.current.phase === 'starting' && isGateTerminalFrame(event.frame)) {
            gateStartFailedRef.current = true;
            return;
          }
          if (isRetryableSocketFailure(event.frame)) {
            // A reconnect attempt that fails emits the same frame again; only
            // the first one starts a reconnect, the rest are swallowed.
            if (gateReconnectingRef.current || endingRef.current || !gateGrantRef.current) return;
            gateReconnectingRef.current = true;
            setGateReconnecting(true);
            level.value = 0;
            const next = { ...gateBannerRef.current, capturePaused: false, playbackGap: false };
            gateBannerRef.current = next;
            setGateBanner(next);
            void attemptReconnect();
            return;
          }
          fold(event.frame);
        }),
        // The notification's Mute/Unmute is the same button as the banner's.
        // The service has already applied it to the capture (so a call with no
        // JS runtime is still muted), and it says so here; the banner takes the
        // identical path the in-app control takes, so the fold, the control
        // frame and the Gate's confirming `phase` are one state on every
        // surface. JS answering with its own `setMuted` is a no-op: the
        // service's state already holds the value.
        module.addListener('muteRequest', (event) => {
          const muted = event.muted === true;
          if (!gateModeRef.current) {
            // The phone engine's banner is the reducer's: the same event the
            // in-app control dispatches, so the notification and the banner are
            // one state there too. The reducer's own `set-muted` effect reaches
            // the service again, which refuses the unchanged value.
            dispatch({ type: muted ? 'mute' : 'unmute' });
            return;
          }
          void Promise.resolve(foldGateMute(muted)).then(
            (sent) => {
              if (sent === false) rollbackGateMute('the Gate refused the mute');
            },
            () => rollbackGateMute('the mute could not be sent'),
          );
        }),
        // The amplitude sample is banner-only, exactly as on the phone engine.
        module.addListener('level', (event) => {
          level.value = clampLevel(event.level);
        }),
        // Gate mode has no phone recognizer, but the call service still owns the
        // call's lifetime: an audio-focus loss (a phone call), the notification's
        // End and a native fatal error must end the call here too (bar R1, R2).
        module.addListener('interruption', () => {
          dispatch({ type: 'interruption' });
        }),
        module.addListener('endRequested', (event) => {
          dispatch({
            type: 'endRequested',
            reason: event.reason === 'app-killed' ? 'app-killed' : undefined,
          });
        }),
        module.addListener('fatalError', (event) => {
          dispatch({ type: 'fatalError', reason: event.reason });
        }),
      ];
    },
    [clearGateMute, dispatch, foldGateMute, level, nativeGateFrames, rollbackGateMute, runGateEffect, trackGateApproval, unsubscribe],
  );

  const teardown = useCallback(async () => {
    if (endingRef.current) return;
    if (sessionRef.current.phase === 'idle' || sessionRef.current.phase === 'ended') return;
    endingRef.current = true;
    clearGrace();
    clearWatchdog();
    clearGateMute();
    clearGateApprovalTimer();
    // A proof the call never finished proving settles nothing now: the link it
    // was waiting on is being closed underneath it.
    gateLinkRef.current.release();
    unsubscribe();
    const wasGate = gateModeRef.current;
    const gateSessionId = gateSessionIdRef.current;
    const chatSessionId = gateGrantRef.current?.chatSessionId;
    gateModeRef.current = false;
    setGateMode(false);
    gateSessionIdRef.current = undefined;
    gateGrantRef.current = null;
    gateReconnectingRef.current = false;
    setGateReconnecting(false);
    setEngineInfo(null);
    const module = moduleRef.current;
    moduleRef.current = null;
    if (wasGate) {
      // The Gate owns capture, playback and the loop; the phone still owns the
      // foreground session we opened so the notification can end the call.
      try {
        await module?.stopGateMedia();
      } catch {
        // best-effort: a socket that will not close still stops locally
      }
      try {
        await module?.stopSession();
      } catch {
        // best-effort: the service's own teardown still runs
      }
      if (gateSessionId) {
        // The reason the call is ending, in the reducer's own words: a link the
        // resume window could not rejoin is not the operator walking away.
        const reason = sessionRef.current.reason ?? 'user';
        try {
          // The device travels with the stop, because the Gate resolves the
          // caller from it. Without it, a phone on the Gate's own token is
          // refused `pairing_required` and the call it just ended stays live on
          // the Gate — every new start refused `call_in_progress` until that
          // call's own 90 s resume window runs out. The id the start already
          // read is reused; a call that somehow has none still sends the stop.
          const device: { deviceId?: string } = gateDeviceRef.current
            ?? (await pushDeviceParams().catch(() => ({} as { deviceId?: string })));
          await latest.current.gatewayRequest('voice.session.stop', {
            voiceSessionId: gateSessionId,
            reason,
            ...device,
          });
        } catch {
          // the session's own idle close ends it if this never lands
        }
      }
      gateDeviceRef.current = null;
      const projection = callProjectionRef.current;
      if (projection && projection.callId === gateSessionId) {
        const target = targetRef.current;
        const opened = target && !target.sessionId && chatSessionId
          ? callDraftThread({ ...target, sessionId: chatSessionId }) : undefined;
        const ended = { ...projection, ended: true,
          ...(opened ? { threadKey: composerDraftKey(opened) } : {}),
        };
        callProjectionRef.current = ended;
        setCallProjection(ended);
      }
      const current = latest.current;
      const target = targetRef.current;
      if (target?.sessionId && current.activeGateway?.id === target.gatewayId
        && current.currentSessionId === target.sessionId
        && (target.surfaceKind !== 'bot' || current.selectedBotId === target.botId)) {
        void current.reloadHistory().catch(() => undefined);
      }
    } else {
      phoneTurnRef.current?.abort();
      phoneTurnRef.current = null;
      endHandsfreeCall();
      try {
        await module?.stopSession();
      } catch {
        // best-effort: teardown continues so the JS state never stays mid-call
      }
      try {
        await stopSpeech();
      } catch {
        // a B2 queue that will not stop is not asked twice
      }
    }
    resetSpeech();
    turnIdRef.current = undefined;
    replyIdRef.current = undefined;
    const thread = threadRef.current;
    if (thread) {
      try {
        await promoteHandsfreeRecovery(thread);
      } catch {
        // recovery is best-effort; the call still ends
      }
    }
    dispatch({ type: 'stopped' });
  }, [clearGateApprovalTimer, clearGateMute, clearGrace, clearWatchdog, dispatch, resetSpeech, unsubscribe]);

  useEffect(() => {
    teardownRef.current = teardown;
  }, [teardown]);

  const armGrace = useCallback(() => {
    clearGrace();
    graceTimerRef.current = setTimeout(() => {
      graceTimerRef.current = null;
      dispatch({ type: 'grace-elapsed' });
    }, HANDSFREE_GRACE_MS);
  }, [clearGrace, dispatch]);

  const armWatchdog = useCallback(() => {
    clearWatchdog();
    watchdogRef.current = setTimeout(() => {
      watchdogRef.current = null;
      // A reply id already bound means the reply APPEARED and is still
      // streaming — the watchdog's contract is a reply nothing produced, so
      // this is the reply-failed reopen-not-die turn, not a dead call.
      dispatch(
        replyIdRef.current ? { type: 'reply-failed' } : { type: 'send-failed' },
      );
    }, HANDSFREE_REPLY_WATCHDOG_MS);
  }, [clearWatchdog, dispatch]);

  const streamReplyText = useCallback((fullText: string, streaming: boolean) => {
    // The newest text always wins: a reply streams faster than the speech queue
    // is drained, so what is spoken next is planned from what has arrived last.
    speakTextRef.current = { fullText, streaming };
    if (speakBusyRef.current) return;
    // The plan this run works against, retired by the next `resetSpeech`.
    const epoch = speakEpochRef.current;

    /**
     * One speak at a time, planned from the newest text and from what the
     * platform has actually accepted. A refused chunk is offered again a bounded
     * number of times and is never recorded as spoken; when the retries run out
     * the call reopens the microphone for the next turn instead of parking on
     * "Speaking" with a reply nobody ever heard.
     */
    const offer = (
      text: { fullText: string; streaming: boolean },
      retriesLeft: number,
      refusedAs: string | null,
    ): void => {
      // A retry belongs to one reply: a barge-in, a Skip or an End that reset
      // the plan retired this offer, and a new turn's plan must not inherit it.
      // `resetSpeech` already released the claim, and releasing it again here
      // would hand a second speak to a reply that is already being spoken.
      if (speakEpochRef.current !== epoch) return;
      // Claimed until this offer parks or finishes: a delta arriving mid-speak
      // leaves its text in `speakTextRef` rather than starting a second one.
      speakBusyRef.current = true;
      if (refusedAs !== null) {
        if (retriesLeft <= 0) {
          speakBusyRef.current = false;
          void recordFailure({
            kind: 'other',
            message: `A hands-free reply was never spoken: the platform refused it (${refusedAs}).`,
          });
          dispatch({ type: 'reply-failed' });
          return;
        }
        speakRetryTimerRef.current = setTimeout(() => {
          speakRetryTimerRef.current = null;
          offer(text, retriesLeft - 1, null);
        }, HANDSFREE_SPEAK_RETRY_MS);
        return;
      }

      const module = moduleRef.current;
      const bound = availabilityRef.current?.maxSpeechInputLength ?? 0;
      if (!module || !(bound > 0)) {
        speakBusyRef.current = false;
        return;
      }
      const plan = planHandsfreeSpeech({
        fullText: text.fullText,
        streaming: text.streaming,
        spoken: spokenRef.current,
        maxLength: bound,
        waitForCompletion: fallbackRef.current,
        cursor: speechCursorRef.current,
      });
      speechCursorRef.current = plan.cursor;
      if (plan.mutated) {
        // A reply that mutated where it was already spoken is no longer trusted
        // to be append-only; this turn waits for completion, the next resumes.
        fallbackRef.current = true;
        spokenRef.current = '';
        speakBusyRef.current = false;
        return;
      }
      if (!plan.chunks.length) {
        speakBusyRef.current = false;
        return;
      }
      const voice = targetRef.current?.voice ?? {};
      void Promise.resolve(module.speak({ chunks: plan.chunks, ...voice })).then(
        (accepted) => {
          if (!accepted) {
            offer(text, retriesLeft, 'it answered false');
            return;
          }
          // Only text the platform took is spoken text — and only while this is
          // still the reply being spoken: a barge-in, a Skip or an End that
          // reset the plan must not be undone by a speak already in the air,
          // and this late answer must not release the next reply's own claim
          // on the single speak slot either.
          if (speakEpochRef.current !== epoch) return;
          spokenRef.current = plan.spoken;
          // The parked text is a fresh object every run, so identity would report
          // a delta that never arrived; what is worth another pass is a delta
          // that changed the text or stopped the stream.
          const newest = speakTextRef.current;
          if (newest && (newest.fullText !== text.fullText || newest.streaming !== text.streaming)) {
            offer(newest, HANDSFREE_SPEAK_RETRY_LIMIT, null);
            return;
          }
          speakBusyRef.current = false;
        },
        (error: unknown) => {
          offer(text, retriesLeft, error instanceof Error ? error.message : String(error));
        },
      );
    };

    offer({ fullText, streaming }, HANDSFREE_SPEAK_RETRY_LIMIT, null);
  }, [dispatch]);

  const performSend = useCallback(
    async (text: string) => {
      const target = targetRef.current;
      const id = createMessageId('voice-call');
      turnIdRef.current = id;
      replyIdRef.current = undefined;
      resetSpeech();
      const thread = threadRef.current;
      if (thread) await saveHandsfreeRecovery(thread, text);
      // The watchdog is armed BEFORE awaiting: for plain text `sendChatInput`
      // resolves only after the reply finishes streaming, so arming on the
      // resolution would watch a turn that is already over. It is cleared when
      // speaking starts and on teardown.
      armWatchdog();
      const controller = new AbortController();
      phoneTurnRef.current = controller;
      gateApprovalDecisionsRef.current.clear();
      spokenPhoneApprovals.current.clear();
      const reset = { ...gateBannerRef.current, approval: null };
      gateBannerRef.current = reset;
      setGateBanner(reset);
      const outcome = await latest.current.sendChatInput(text, {
        source: 'handsfree-call',
        messageId: id,
        sessionId: target?.sessionId || undefined,
        botId: target?.botId,
        signal: controller.signal,
        onVoiceApproval: (approval) => {
          if (controller.signal.aborted || turnIdRef.current !== id || !approval.approvalId) return;
          const { approvalId, turnId, summary, state = 'pending' } = approval;
          const settled = gateApprovalDecisionsRef.current.get(approvalId);
          const previous = gateBannerRef.current.approval;
          if (settled || (previous?.approvalId === approvalId && previous.state === state)) return;
          if (state !== 'pending') gateApprovalDecisionsRef.current.set(approvalId, state);
          const next = { ...gateBannerRef.current, approval: { approvalId, turnId, summary, state } };
          gateBannerRef.current = next;
          setGateBanner(next);
          const spoken = state === 'pending' && !spokenPhoneApprovals.current.has(approvalId)
            ? 'An action needs your approval. Tap Approve or Deny on your phone.'
            : state === 'expired' ? 'Denied, no answer.' : null;
          if (state === 'pending') spokenPhoneApprovals.current.add(approvalId);
          if (spoken && sessionRef.current.phase !== 'muted') {
            void Promise.resolve(moduleRef.current?.speak({ chunks: [spoken] })).catch(() => undefined);
          }
        },
      });
      if (phoneTurnRef.current === controller) phoneTurnRef.current = null;
      // A resolution for a turn the call has already left is a confirmation
      // only; it must not arm a watchdog or end a later turn.
      if (turnIdRef.current !== id) return;
      if (outcome === 'sent') {
        // The words are now an accepted turn; recovery is cleared only here.
        if (thread) void clearHandsfreeRecovery(thread);
        return;
      }
      // A failure only ends the call while the turn is still awaiting a reply.
      const phase = sessionRef.current.phase;
      if (phase === 'sending' || phase === 'waiting') {
        dispatch(
          outcome === 'busy'
            ? { type: 'send-busy' }
            : outcome === 'offline'
              ? { type: 'send-offline' }
              : { type: 'send-failed' },
        );
      }
    },
    [armWatchdog, dispatch, resetSpeech],
  );

  // The native service may still be starting when the reducer first asks it to
  // listen; a `false` is "not yet", not silence to ignore. Only a listen that
  // never starts ends the call, with a reason the screen can name.
  const startListeningWithRetry = useCallback(async () => {
    for (let attempt = 0; attempt < HANDSFREE_LISTEN_RETRY_LIMIT; attempt += 1) {
      const module = moduleRef.current;
      const phase = sessionRef.current.phase;
      if (!module || (phase !== 'listening' && phase !== 'confirming')) return;
      if (await module.startListening()) return;
      await new Promise((resolve) => setTimeout(resolve, HANDSFREE_LISTEN_RETRY_MS));
    }
    dispatch({ type: 'fatalError', reason: 'recognition-failed' });
  }, [dispatch]);

  const runEffect = (effect: HandsfreeEffect) => {
    if (gateModeRef.current) {
      // The Gate owns the loop: listening, the grace window, speech and sends
      // are its decisions, not the phone engine's. Only the terminal effect is
      // the provider's to run, and `runGateEffect` handles the rest.
      if (effect.kind === 'stop-session') void teardown();
      return;
    }
    const module = moduleRef.current;
    switch (effect.kind) {
      case 'start-listening':
        void startListeningWithRetry();
        return;
      case 'stop-listening':
        void module?.stopListening();
        return;
      case 'set-muted':
        void module?.setMuted(effect.muted);
        return;
      case 'play-earcon':
        // The reducer's name for "the turn has left": felt, not beeped.
        void callCues.sent();
        return;
      case 'stop-speaking':
        void module?.stopSpeaking();
        resetSpeech();
        return;
      case 'arm-grace':
        armGrace();
        return;
      case 'cancel-grace':
        clearGrace();
        return;
      case 'send-turn':
        void performSend(effect.text);
        return;
      case 'speak-reply':
        resetSpeech();
        clearWatchdog();
        return;
      case 'stop-session':
        void teardown();
        return;
    }
  };
  useEffect(() => {
    runEffectRef.current = runEffect;
  });

  // The correlated reply, and progressive speech, once per transcript change.
  useEffect(() => {
    const phase = session.phase;
    if (phase !== 'sending' && phase !== 'waiting' && phase !== 'speaking') return;
    const turnId = turnIdRef.current;
    if (!turnId) return;
    const reply = handsfreeReplyForTurn(messages, turnId);
    if (!reply) return;
    if (isFailedReply(reply)) {
      dispatch({ type: 'reply-failed' });
      return;
    }
    if (phase === 'sending') {
      if (replyIdRef.current === reply.id) return;
      replyIdRef.current = reply.id;
      // A reply that appeared proves the turn left; the reply row is on screen
      // even while it streams for longer than the watchdog, so the watchdog's
      // contract (a reply nothing produced) is discharged HERE, not at the
      // first word spoken. A later watchdog fire while the id is bound is the
      // reply-failed reopen arm, not a dead call.
      clearWatchdog();
      dispatch({ type: 'reply-appeared' });
      return;
    }
    if (replyIdRef.current && reply.id !== replyIdRef.current) return;
    // The reply-appeared edge above discharged the watchdog, and that is only
    // honest while the reply is actually producing. A row that arrived with no
    // words in it, or one that stopped streaming, still owes text: it is armed
    // again for as long as it is silent, so an empty or stalled reply reopens
    // the microphone instead of parking the call in Waiting with the mic shut.
    // The streaming flag is part of the key: a reply that FINISHED streaming is a
    // whole answer now, and the phone is only reading it aloud, which for a long
    // answer outlasts the watchdog. Only a reply that is still streaming (and
    // might have stalled) or has no words in it is watched.
    const spokenFor = `${reply.id}:${reply.streaming ? 1 : 0}:${reply.text}`;
    if (replyIdRef.current && watchdogTextRef.current !== spokenFor) {
      watchdogTextRef.current = spokenFor;
      if (reply.streaming || !reply.text.trim()) armWatchdog();
      else clearWatchdog();
    }
    if (phase === 'waiting') {
      if (reply.text.trim()) dispatch({ type: 'reply-content' });
      return;
    }
    streamReplyText(reply.text, Boolean(reply.streaming));
  }, [messages, session.phase, armWatchdog, dispatch, streamReplyText, clearWatchdog]);

  // Read the device's call capability while connected, so the Call control is
  // only offered where a tap can actually start a session.
  useEffect(() => {
    if (status !== 'connected') return undefined;
    let cancelled = false;
    const probe = async () => {
      for (let attempt = 0; attempt < HANDSFREE_PROBE_RETRIES; attempt += 1) {
        const module = await loadHandsfreeModule();
        if (cancelled) return;
        if (!module) {
          setNativeModuleLoaded(false);
          setAvailability(null);
          return;
        }
        // Module presence and phone speech availability are separate facts:
        // Gate transport still needs this module for microphone/media, but it
        // does not need this phone's recognizer or synthesizer.
        setNativeModuleLoaded(true);
        try {
          const read = await module.getAvailability();
          if (cancelled) return;
          setAvailability(read);
          if (read.recognition) return;
        } catch {
          if (!cancelled) setAvailability(null);
        }
        await new Promise((resolve) => setTimeout(resolve, HANDSFREE_PROBE_RETRY_MS));
      }
    };
    void probe();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void probe();
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [status]);

  const gatewayId = activeGateway?.id;

  // Do not reuse engine readiness on reconnect. Remember an explicit off for
  // the same gateway until a new answer, so a disconnect cannot offer Call.
  if (voiceCapabilities && (voiceCapabilities.gatewayId !== gatewayId
    || (status !== 'connected' && voiceCapabilities.capabilities.enabled !== false))) {
    setVoiceCapabilities(null);
  }

  // Read the Gate's engine readiness while connected. The resolved engine — not
  // just the stored preference — decides which transport the call will open:
  // a non-phone preference can still fall back to the phone, and then the offer
  // must check this phone's speech instead of offering a Gate call.
  // The answer is tagged with the gateway it came from: a switch must not let
  // the new gateway inherit the previous one's engine while its own request
  // is still in flight.
  useEffect(() => {
    if (status !== 'connected' || !gatewayId) return undefined;
    let cancelled = false;
    let busy = false;
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const capabilities = await gatewayRequest<unknown>(
          'voice.capabilities',
          await pushDeviceParams(),
        );
        if (!cancelled && isVoiceEngineCapabilities(capabilities)) {
          setVoiceCapabilities({ gatewayId, capabilities });
          if (capabilities.enabled === false && targetRef.current?.gatewayId === gatewayId) {
            dispatch({ type: 'gate-ended', reason: 'voice-disabled' });
          }
        }
      } catch {
        // An older Gate may not answer. A failed refresh doesn't supersede
        // an explicit disabled answer from this same gateway.
      } finally {
        busy = false;
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, HANDSFREE_CAPABILITIES_REFRESH_MS);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refresh();
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      subscription.remove();
    };
  }, [dispatch, gatewayId, gatewayRequest, status]);

  // A call is bound to the gateway, session and Bot it captured: any of them
  // moving ends it before another utterance can be sent into the wrong thread.
  useEffect(() => {
    const phase = session.phase;
    if (phase !== 'sending' && phase !== 'waiting' && phase !== 'speaking' && phase !== 'listening' && phase !== 'confirming' && phase !== 'muted' && phase !== 'starting') return;
    const target = targetRef.current;
    if (!target) return;
    const diverged =
      activeGateway?.id !== target.gatewayId ||
      (currentSessionId ?? '') !== (target.sessionId ?? '') ||
      (selectedBotId ?? undefined) !== (target.botId ?? undefined);
    if (diverged) dispatch({ type: 'thread-changed' });
  }, [activeGateway?.id, currentSessionId, selectedBotId, session.phase, dispatch]);

  // The connection is the call's lifeline; losing it ends the call rather than
  // parking speech in the offline outbox.
  useEffect(() => {
    const phase = session.phase;
    if (phase === 'idle' || phase === 'ended' || phase === 'ending') return;
    if (shouldEndCallForGatewayStatus(status, gateMode)) {
      dispatch({ type: 'disconnect' });
    }
  }, [status, session.phase, gateMode, dispatch]);

  // Unmounting the provider (app teardown) releases the call exactly as End does.
  useEffect(() => {
    return () => {
      void teardownRef.current();
      // A refused chunk's retry must not outlive the provider that owned it: a
      // teardown that found the call already idle returns early, and the timer
      // would still fire into a phone that has no call.
      if (speakRetryTimerRef.current) {
        clearTimeout(speakRetryTimerRef.current);
        speakRetryTimerRef.current = null;
      }
      clearGateMute();
    };
  }, [clearGateMute]);

  // Detach every listener and ref a Gate start captured, without telling the
  // reducer the start was refused. An abandoned start that ran out of budget is
  // its own fact — `start-timeout` — and a `start-refused` first would move the
  // reducer out of `starting` and make the timeout event inert.
  const abandonGateStart = useCallback(() => {
    unsubscribe();
    clearGateMute();
    gateLinkRef.current.release();
    gateModeRef.current = false;
    setGateMode(false);
    setEngineInfo(null);
    gateSessionIdRef.current = undefined;
    gateGrantRef.current = null;
    gateDeviceRef.current = null;
    gateReconnectingRef.current = false;
    setGateReconnecting(false);
    moduleRef.current = null;
    targetRef.current = null;
    threadRef.current = undefined;
  }, [clearGateMute, unsubscribe]);

  const refuseGateStart = useCallback(() => {
    abandonGateStart();
    dispatch({ type: 'start-refused' });
  }, [abandonGateStart, dispatch]);

  // A Gate-powered call: grant the session, take the microphone, open the
  // media socket. Failures are named and a granted session is released so the
  // next start is not `call_in_progress`.
  const startGateCall = useCallback(
    async (
      target: HandsfreeCallTarget,
      module: HandsfreeNativeModule,
      read: HandsfreeAvailability | null,
    ): Promise<HandsfreeStartAttempt> => {
      const gateway = latest.current.activeGateway;
      if (!gateway?.url) {
        logHandsfreeStart({ result: 'no-gateway-url', transport: 'gate', engine: target.voiceEngine });
        return { result: 'no-gateway-url' };
      }

      moduleRef.current = module;
      if (read) {
        availabilityRef.current = read;
        setAvailability(read);
      }
      targetRef.current = target;
      threadRef.current = callDraftThread(target);
      setLabel(target.label);
      endingRef.current = false;
      clearGateApprovalTimer();
      gateApprovalBusyRef.current = null;
      gateApprovalDecisionsRef.current.clear();
      setApprovalBusy(false);
      gateModeRef.current = true;
      setGateMode(true);
      gateSessionIdRef.current = undefined;
      gateGrantRef.current = null;
      gateLastSeqRef.current = 0;
      gateSeqGapRef.current = 0;
      gateDeviceRef.current = null;
      gateReconnectingRef.current = false;
      setGateReconnecting(false);
      gateStartFailedRef.current = false;
      gateBannerRef.current = INITIAL_GATE_CALL;
      setGateBanner(INITIAL_GATE_CALL);

      subscribeGate(module);
      sessionRef.current = dispatch({ type: 'start' });

      // The whole Gate start runs under ONE budget. The device identity is read
      // after the phase has already moved to `starting`, so a secure-store call
      // that never answers would strand the start exactly the way a silent Gate
      // would; the grant, the microphone prompt, the media link and the release
      // are all links of the same chain. A second budget here would let the
      // sheet sit on "Starting" for twice the time every constant advertises. An
      // expiry is reported as its own reason: a refusal means a precondition the
      // sheet should have blocked, which is a different fact from a link that
      // went quiet.
      const budget = startDeadline();
      let device: { deviceId: string };
      try {
        device = await budget.guard('the device identity', pushDeviceParams());
      } catch (err) {
        budget.dispose();
        if (isStartTimeout(err)) {
          // Reset the captured refs and listeners without a refusal: this start
          // ran out of budget, which the reducer answers with its own event.
          abandonGateStart();
          logHandsfreeStart({
            result: 'start-timed-out',
            transport: 'gate',
            engine: target.voiceEngine,
            detail: err.message,
          });
          dispatch({ type: 'start-timeout' });
          return { result: 'start-timed-out', detail: err.message };
        }
        refuseGateStart();
        const result = isDeviceIdentityError(err) ? 'identity-unavailable' : 'device-params-failed';
        logHandsfreeStart({ result, transport: 'gate', engine: target.voiceEngine });
        return { result };
      }

      // The identity this call is granted for, kept for its release: the Gate
      // resolves the stop's caller from it, and reading it again at teardown
      // would only be a second chance to fail at saying who ended the call.
      gateDeviceRef.current = device;

      // The budget is disposed from a `finally`, not after the await: a chain that
      // rethrows would leave its timer pending, and a timer nobody disposed
      // rejects a promise no one is racing any more.
      // The attempt id is minted here, not inside the helper, so the
      // torn-down-while-starting branch below can cancel the exact native
      // session this start opened. An unkeyed stop would also end a newer call.
      const startId = newHandsfreeStartId();
      const isStartCurrent = () => targetRef.current === target && sessionRef.current.phase === 'starting';
      const attempt = await openGateVoiceSession({
        startId,
        isStartCurrent,
        gatewayUrl: gateway.url,
        gatewayToken: gateway.token ?? '',
        target: {
          label: target.label,
          voiceEngine: target.voiceEngine,
          surfaceKind: target.surfaceKind,
          sessionId: target.sessionId,
          botId: target.botId,
          backendId: target.backendId,
          model: target.model,
          effort: target.effort,
        },
        device,
        // The same one-shot budget, so the identity read and the whole chain
        // behind it are bounded together.
        deadline: budget,
        gatewayRequest: (method, params) => latest.current.gatewayRequest(method, params),
        startSession: (title, startId) => {
          // The call notification's tap opens the thread the call is having.
          // Only a Bot Chat has a link in this app's vocabulary; a configurable
          // thread names none and the native side keeps its launch intent.
          const surface = threadRef.current?.surface;
          const openUrl = botChatLink(
            surface !== undefined && surface.kind === 'bot' ? surface.botId : undefined,
          );
          return module.startSession({ title, startId, openUrl });
        },
        // Keyed by the attempt's own id: this cleanup can never stop a newer
        // retry's session, and a sync throw or rejection is swallowed so it
        // cannot strand the start or leak an unhandled rejection.
        cancelStartSession: (startId) => cancelNativeSession(module, startId),
        registerGrant: (grant) => {
          if (!isStartCurrent()) return false;
          gateSessionIdRef.current = grant.voiceSessionId;
          gateGrantRef.current = grant;
          const thread = threadRef.current;
          if (thread) {
            const key = composerDraftKey(thread);
            const history = latest.current.messages;
            const prior = callProjectionRef.current;
            const carry = prior?.threadKey === key ? reconcileCallThreadProjection(prior, history) : [];
            const projection = {
              ...emptyCallThreadProjection(key, grant.voiceSessionId),
              messages: carry,
              historyBeforeCall: carry.length && prior?.historyBeforeCall
                ? prior.historyBeforeCall : new Set(history.map((message) => message.id)),
            };
            callProjectionRef.current = projection;
            setCallProjection(projection);
          }
          return true;
        },
        startGateMedia: (options) => startGateMediaOver(module, options),
        // Armed before the socket is opened, so the Gate's own attach frames
        // prove the link even when they land before `proveLink` runs.
        armLinkProof: () => gateLinkRef.current.arm(),
        // The native boolean only says the socket was handed to the network
        // stack. This is what makes the start honest: it waits for the Gate's
        // first frame on that socket, so a link that never comes up fails the
        // start instead of reporting a call that can hear nothing.
        proveLink: async (budgetMs) => {
          const proof = await gateLinkRef.current.prove(budgetMs, nativeGateFrames);
          return gateStartFailedRef.current || nativeGateFrames() < 0 ? 'failed' : proof;
        },
      }).finally(() => budget.dispose());

      if (attempt.result === 'start-timed-out') {
        // The chain inside `openGateVoiceSession` reports the expiry of the one
        // budget this start shares with it; this is the one expiry the provider
        // can still see, and it must reach the reducer as the event that returns
        // the call to idle. The inner chain already logged the timeout with the
        // link that went quiet — logging it again here would be a second, less
        // accurate line for one fact.
        // A native session that outlived the budget is cancelled by its own
        // id: a timeout must not leave the microphone live behind an idle call.
        cancelNativeSession(module, startId);
        abandonGateStart();
        dispatch({ type: 'start-timeout' });
        return { result: 'start-timed-out', detail: attempt.detail };
      }

      if (attempt.result !== 'started' || !attempt.grant) {
        if (attempt.result === 'voice-disabled' && latest.current.activeGateway?.id === target.gatewayId) {
          setVoiceCapabilities({ gatewayId: target.gatewayId, capabilities: { enabled: false } });
        }
        if (isStartCurrent()) refuseGateStart();
        return { result: attempt.result, detail: attempt.detail };
      }

      setEngineInfo({
        engine: attempt.grant.engine ?? 'local',
        ...(attempt.grant.fellBackFrom ? { reason: attempt.grant.reason } : {}),
      });

      const mediaFailed = gateStartFailedRef.current || nativeGateFrames() < 0;
      if (mediaFailed || sessionRef.current.phase !== 'starting') {
        // End or a fatal link failure won the race against Start. Cancel this
        // exact attempt or the microphone, foreground service and Gate grant
        // could outlive the start that opened them.
        cancelNativeSession(module, startId);
        refuseGateStart();
        try {
          await latest.current.gatewayRequest('voice.session.stop', {
            voiceSessionId: attempt.grant.voiceSessionId,
            reason: 'start-failed',
            // Addressed to this phone, as the Gate resolves the caller from it.
            ...device,
          });
        } catch {
          // the session's own idle close ends it if this never lands
        }
        const result = mediaFailed ? 'media-start-failed' : 'call-torn-down-while-starting';
        logHandsfreeStart({ result, transport: 'gate' });
        return { result };
      }
      dispatch({ type: 'started', startedAtMs: Date.now() });
      return {
        result: 'started',
        ...(attempt.grant.chatSessionId ? { chatSessionId: attempt.grant.chatSessionId } : {}),
      };
    },
    [abandonGateStart, clearGateApprovalTimer, dispatch, nativeGateFrames, refuseGateStart, subscribeGate],
  );

  const start = useCallback(
    async (target: HandsfreeCallTarget): Promise<HandsfreeStartAttempt> => {
      const transport = target.transport === 'gate' ? 'gate' : 'phone';
      const snapshot = latest.current;
      const { voiceCapabilities } = snapshot;
      if (voiceCapabilities?.gatewayId === target.gatewayId && voiceCapabilities.capabilities.enabled === false) {
        return { result: 'voice-disabled', detail: VOICE_CALLS_OFF_REASON };
      }

      const module = await loadHandsfreeModule();
      let read: HandsfreeAvailability | null = null;
      let availabilityError = false;
      if (module) {
        try {
          read = await module.getAvailability();
        } catch {
          availabilityError = true;
        }
      }

      const decision = evaluateHandsfreeStart({
        phase: sessionRef.current.phase,
        appState: AppState.currentState,
        status: snapshot.status,
        gatewayId: snapshot.activeGateway?.id,
        targetGatewayId: target.gatewayId,
        isSending: snapshot.isSending,
        isCommandRunning: snapshot.isCommandRunning,
        pendingRunApproval: Boolean(snapshot.pendingRunApproval),
        moduleLoaded: Boolean(module),
        availability: read,
        availabilityError,
        transport,
        gatewayUrl: snapshot.activeGateway?.url,
        sessionId: target.sessionId,
      });
      if (decision.kind === 'stop') {
        logHandsfreeStart({
          result: decision.result,
          transport,
          engine: target.voiceEngine,
          detail: decision.detail,
        });
        return { result: decision.result, detail: decision.detail };
      }
      if (!module) {
        logHandsfreeStart({ result: 'no-native-module', transport, engine: target.voiceEngine });
        return { result: 'no-native-module' };
      }
      // The Gate validates its own grant. Phone mode has no grant, so check the
      // switch before requesting microphone access, after normal start policy.
      if (decision.kind === 'phone') {
        try {
          const caps = await snapshot.gatewayRequest<unknown>('voice.capabilities', await pushDeviceParams());
          if (latest.current.activeGateway?.id !== target.gatewayId) return { result: 'refused' };
          if (isVoiceEngineCapabilities(caps) && caps.enabled === false) {
            setVoiceCapabilities({ gatewayId: target.gatewayId, capabilities: caps });
            return { result: 'voice-disabled', detail: VOICE_CALLS_OFF_REASON };
          }
        } catch {
          // A legacy Gate or direct gateway may not offer this RPC.
        }
        if (latest.current.activeGateway?.id !== target.gatewayId) return { result: 'refused' };
      }
      // The OS prompt is asked before the Gate is asked for a session and before
      // any start deadline is armed. Inside the timed start a person reading the
      // dialog spent the start's budget, which is widest on the first call after
      // install — the one with the microphone and notification prompts. A
      // refusal has granted no session and armed no timer, so it is the existing
      // permission-denied state with nothing to release. The native start below
      // still asks as a fallback for a build without this preflight.
      const microphone = await askForCallMicrophone(module);
      if (microphone === 'denied') {
        logHandsfreeStart({ result: 'permission-denied', transport, engine: target.voiceEngine });
        return { result: 'permission-denied' };
      }
      if (decision.kind === 'gate') {
        return startGateCall(target, module, read);
      }
      if (!read) {
        logHandsfreeStart({ result: 'availability-unreadable', transport: 'phone' });
        return { result: 'availability-unreadable' };
      }

      moduleRef.current = module;
      availabilityRef.current = read;
      setAvailability(read);
      targetRef.current = target;
      threadRef.current = callDraftThread(target);
      setLabel(target.label);
      endingRef.current = false;

      // Listen first: a fatalError or interruption the native side emits while
      // the session is opening must reach the reducer, not vanish.
      subscribe(module);
      // The assignment re-reads the ref so TypeScript does not keep the `idle`
      // narrowing from the precondition above across the awaited native start.
      sessionRef.current = dispatch({ type: 'start' });
      // The native start is the OS prompt the deadline module names explicitly:
      // an answer that never comes used to leave the phase at `starting` for
      // the life of the process, and the only way back to `idle` — the phase
      // Call is offered from — is the `start-timeout` event below.
      const deadline = startDeadline();
      // This attempt's native key, so the timeout cleanup below cancels exactly
      // this start and cannot reach the service a newer retry owns.
      const startId = newHandsfreeStartId();
      let outcome: HandsfreeStartOutcome;
      // A rejection is the native call's own failure, not the service answering
      // `'unavailable'`; the two get different codes and different sentences.
      let nativeRejected = false;
      let nativeError: unknown;
      try {
        outcome = await deadline.guard(
          'the microphone prompt',
          module.startSession({ title: target.label, startId }),
        );
      } catch (err) {
        deadline.dispose();
        if (isStartTimeout(err)) {
          unsubscribe();
          moduleRef.current = null;
          targetRef.current = null;
          threadRef.current = undefined;
          // Abandoning the JS side does not cancel the native start: it may
          // still be waiting on the OS microphone dialog, and a late grant
          // would open the microphone during the retry this timeout invites.
          // Cancelling names only this abandoned attempt's id, so a newer retry
          // that already owns the native side is untouched; a failed cancel is
          // swallowed so it cannot strand the start or leak a rejection.
          cancelNativeSession(module, startId);
          logHandsfreeStart({ result: 'start-timed-out', transport: 'phone', detail: err.message });
          dispatch({ type: 'start-timeout' });
          return { result: 'start-timed-out', detail: err.message };
        }
        outcome = 'unavailable';
        nativeRejected = true;
        nativeError = err;
      }
      deadline.dispose();
      if (outcome !== 'started') {
        unsubscribe();
        moduleRef.current = null;
        targetRef.current = null;
        threadRef.current = undefined;
        dispatch({ type: 'start-refused' });
        const native = mapNativeSessionStartFailure(outcome, nativeRejected, nativeError);
        logHandsfreeStart({ ...native, transport: 'phone' });
        return native;
      }
      if (sessionRef.current.phase !== 'starting') {
        // A fatal event arrived while the session was opening and has already
        // torn it down; reporting "started" would contradict the screen.
        logHandsfreeStart({ result: 'call-torn-down-while-starting', transport: 'phone' });
        return { result: 'call-torn-down-while-starting' };
      }
      beginHandsfreeCall();
      setEngineInfo({ engine: 'phone' });
      dispatch({ type: 'started', startedAtMs: Date.now() });
      logHandsfreeStart({ result: 'started', transport: 'phone', engine: 'phone' });
      return { result: 'started' };
    },
    [dispatch, startGateCall, subscribe, unsubscribe],
  );

  const mute = useCallback(() => {
    if (gateModeRef.current) {
      // The banner folds now, but it is a promise until the Gate says so: a
      // refused or unconfirmed control frame puts the previous phase back.
      void Promise.resolve(foldGateMute(true)).then(
        (sent) => {
          if (sent === false) rollbackGateMute('the Gate refused the mute');
        },
        () => rollbackGateMute('the mute could not be sent'),
      );
      return;
    }
    dispatch({ type: 'mute' });
  }, [dispatch, foldGateMute, rollbackGateMute]);
  const unmute = useCallback(() => {
    if (gateModeRef.current) {
      void Promise.resolve(foldGateMute(false)).then(
        (sent) => {
          if (sent === false) rollbackGateMute('the Gate refused the unmute');
        },
        () => rollbackGateMute('the unmute could not be sent'),
      );
      return;
    }
    dispatch({ type: 'unmute' });
  }, [dispatch, foldGateMute, rollbackGateMute]);
  const skipReply = useCallback(() => {
    if (gateModeRef.current) {
      void moduleRef.current?.sendGateControl(serializeGateControl(gateControlFor('skip')));
      return;
    }
    dispatch({ type: 'skipReply' });
  }, [dispatch]);
  const end = useCallback(() => {
    if (gateModeRef.current) {
      void moduleRef.current?.sendGateControl(serializeGateControl(gateControlFor('end')));
    }
    dispatch({ type: 'end' });
  }, [dispatch]);

  // While the Gate drives the call, the banner phase and transcript come from
  // its frames; the phone reducer still owns the call's lifecycle (idle,
  // starting, ending), so teardown, thread-change and disconnect behave alike.
  const gateLive =
    gateMode &&
    session.phase !== 'idle' &&
    session.phase !== 'ending' &&
    session.phase !== 'ended';
  const active = session.phase !== 'idle' && session.phase !== 'ended';
  const phase = gateLive ? appPhaseForGate(gateBanner.phase) : session.phase;
  // The control's label follows the real state. A mute tapped while a turn was
  // still in flight has already muted the microphone, so the banner says so
  // before the phase itself reaches `muted`.
  const muted = phase === 'muted' || (!gateLive && session.muteIntent === true);
  const audioStatus: GateAudioStatus | undefined = !gateLive ? undefined
    : gateReconnecting ? 'reconnecting'
    : gateBanner.capturePaused && !muted ? 'capture-paused'
    : gateBanner.playbackGap ? 'playback-gap'
    : undefined;
  const partial = gateLive ? gateBanner.partial : session.partial;
  // The one transport decision, shared by the offer below and the start path
  // the screen hands to `start`. A phone preference is always phone; otherwise
  // the Gate's resolved engine decides, falling back to phone when it is not
  // ready. An unknown choice keeps the Gate for a non-phone preference.
  const callPreference = settings?.voiceEngine ?? 'auto';
  // A stale answer from a previous gateway (or from before a reconnect) never
  // decides the transport: only the capabilities of the currently connected
  // gateway count, and until its own answer lands the choice stays unknown.
  const currentCapabilities =
    voiceCapabilities && voiceCapabilities.gatewayId === gatewayId && status === 'connected'
      ? voiceCapabilities.capabilities
      : undefined;
  const gateEngine = currentCapabilities
    ? chooseVoiceEngine(callPreference, currentCapabilities).engine
    : undefined;
  const callsDisabled = voiceCapabilities?.gatewayId === gatewayId
    && voiceCapabilities?.capabilities.enabled === false;
  const resolvedEngine = gateEngine ?? (callPreference === 'phone' ? 'phone' : undefined);
  const transport = handsfreeTransportForCall(resolvedEngine, callPreference);
  // Legacy frames don't drive live thread rows. Only show the banner's reply
  // when the same Gate delta has been folded into the captured thread.
  const liveReply = gateLive && gateBanner.replyTurnId !== undefined
    && callProjection?.replyOffsets[gateBanner.replyTurnId] !== undefined
    ? gateBanner.reply
    : undefined;
  // Offered whenever a call could run on this device; what blocks it *right now*
  // is reported separately so the control never flickers with chat activity.
  const canStart =
    !callsDisabled &&
    session.phase === 'idle' &&
    status === 'connected' &&
    Boolean(activeGateway) &&
    handsfreeDeviceCanOfferCall(availability, nativeModuleLoaded, transport);

  // A re-render that leaves every field this value reads untouched — an AppState
  // change, a parent repaint, a shared-value tick — must not hand consumers a new
  // object and redraw every screen that reads the call. The fields below are the
  // whole of what it reads; the stable callbacks stay stable, so they never
  // rebuild it on their own.
  const value: HandsfreeVoiceContextValue = useMemo(
    () => ({
      phase,
      active,
      muted,
      startedAtMs: session.startedAtMs,
      sendingSinceMs,
      partial,
      reply: liveReply,
      // The Gate's own account of the turn. Both are call-scoped: outside a live
      // Gate call there is no turn to report, and the banner draws nothing.
      turnError: gateLive ? gateBanner.turnError : null,
      audioStatus,
      turnState: gateLive ? gateBanner.turnState : null,
      approval: active ? gateBanner.approval : null,
      approvalBusy,
      callThreadProjection: callProjection
        ? { threadKey: callProjection.threadKey, messages: callProjection.messages }
        : null,
      label,
      reason: session.reason,
      lastEndReason: session.lastEndReason,
      callsEnded: session.callsEnded,
      level,
      engine: engineInfo?.engine,
      engineReason: engineInfo?.reason,
      canStart,
      callsDisabled,
      transport,
      startBlocker: handsfreeStartBlocker({
        status,
        isSending,
        isCommandRunning,
        pendingApproval: Boolean(pendingRunApproval),
      }),
      start,
      mute,
      unmute,
      skipReply,
      decideApproval,
      end,
    }),
    [
      phase,
      active,
      muted,
      session.startedAtMs,
      sendingSinceMs,
      partial,
      gateLive,
      gateBanner.turnError,
      liveReply,
      audioStatus,
      gateBanner.turnState,
      gateBanner.approval,
      approvalBusy,
      callProjection,
      label,
      session.reason,
      session.lastEndReason,
      session.callsEnded,
      level,
      engineInfo,
      canStart,
      callsDisabled,
      transport,
      status,
      isSending,
      isCommandRunning,
      pendingRunApproval,
      start,
      mute,
      unmute,
      skipReply,
      decideApproval,
      end,
    ],
  );

  return <HandsfreeVoiceContext.Provider value={value}>{children}</HandsfreeVoiceContext.Provider>;
}

export function useHandsfreeVoice(): HandsfreeVoiceContextValue {
  const context = useContext(HandsfreeVoiceContext);
  if (!context) throw new Error('useHandsfreeVoice must be used within HandsfreeVoiceProvider');
  return context;
}
