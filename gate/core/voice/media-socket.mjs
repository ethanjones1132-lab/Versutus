// ─── The Gate media WebSocket: one socket and one call loop per call ──────
// `GET /v1/voice/stream?voiceSessionId=<id>` upgraded with the same device
// token the HTTP routes use. The session must belong to the calling device.
// Raw PCM16LE arrives as binary frames; the JSON control frames are the
// protocol module's phone frames. Nothing here writes audio to disk.
//
// The socket owns the pure call loop (`reduceVoiceSession`): every engine
// event, backend reply and phone control becomes a reducer event, and every
// effect the reducer names is run here — speak, cancel, mute, run the Bot
// turn, and send a phone frame. The turn runner is injected so a spoken turn
// and a typed turn share one implementation (M5 task 5.4).
//
// A call outlives its socket: a dropped phone detaches the call for
// `resumeTimeoutMs` (90 s), and everything the Gate produced for the phone
// meanwhile — control frames and audio, in order — is replayed to the phone that
// re-connects with the same `voiceSessionId`. One that does not ends it with
// reason `network` (M7 task 7.1), parking any turn still running rather than
// throwing it away.
//
// "Listening" is claimed only when the engine can hear: the phone is told
// `opening` the moment its socket attaches and `ready`/`listening` only once
// `engine.open()` resolves — a cold local worker takes tens of seconds to load
// Whisper, Silero, Kokoro and Smart Turn, and every PCM frame written to that
// pipe before it was read by nobody (measured on a live call, 2026-10-02: the
// first transcript 17.9 s after the stream opened).

import { WebSocketServer } from 'ws';
import { performance } from 'node:perf_hooks';

import { redactedLogText } from './audit.mjs';
import { parsePhoneFrame, serializeFrame } from './protocol.mjs';
import { describeTurnFailure } from './turn-failure.mjs';
import { INITIAL_VOICE_SESSION, reduceVoiceSession } from './voice-session.mjs';
import { voiceApprovalSummary } from './voice-approvals.mjs';

export const VOICE_STREAM_PATH = '/v1/voice/stream';
export const MAX_MEDIA_FRAME_BYTES = 64 * 1024;
export const NO_AUDIO_TIMEOUT_MS = 30_000;
// How long a call is held for a phone that went away. 90 s because the ways a
// phone's link drops on this host are slow to come back — a Tailscale tunnel
// re-handshaking, a screen unlock, a cell handover — and 20 s ended calls that
// were seconds from returning, cancelling the turn with them.
export const RESUME_TIMEOUT_MS = 90_000;
// How long a socket the call has moved off may take to answer a ping before the
// Gate frees it. A live phone answers at once and keeps its old connection (it
// closes it itself); a half-open Tailscale socket never answers, and nothing
// else would ever close it, so it is terminated after this bound.
export const SUPERSEDED_SOCKET_GRACE_MS = 10_000;
// How much speech the call holds for a phone that is not there: 45 s at the
// output rate, and 1000 control frames. Both are bounds on a replay, not on a
// call: what cannot fit is dropped oldest-first, and the frames are never the
// thing dropped, because the phone's only trigger to reload the thread is one.
export const MAX_BUFFERED_AUDIO_MS = 45_000;
export const MAX_BUFFERED_FRAMES = 1_000;
export const V2_MAX_BUFFERED_AUDIO_MS = 2_000;
export const V2_MAX_REPLAY_BYTES = 256 * 1024;
// How long a turn whose phone went away may still run before the Gate gives it
// up. Long, because the work is real and the reply is still owed; bounded,
// because a turn nobody will hear is not worth a Gate's memory for ever.
export const PARKED_TURN_MAX_MS = 30 * 60_000;
export const OUTPUT_SAMPLE_RATE = 24_000;
export const OUTPUT_CHANNELS = 1;
// Keep a blocking AudioTrack write bounded so a cancel can take effect promptly.
export const MAX_SPEECH_CHUNK_MS = 100;
// How long a turn started on an early end survives before it is committed.
export const SPECULATION_WINDOW_MS = 600;
// How long consecutive transcript segments are gathered into one utterance
// before it is sent. A recognizer's `final` is a sentence-sized segment, not the
// end of what the person wants to say, so a turn started on the first segment
// answers a half-heard question; 0 commits every segment at once, which is the
// older one-final-one-turn behaviour. 1.8 s because a person thinking between
// sentences pauses 1-3 s (measured on a live call, 2026-10-02: finals 1.0-3.1 s
// apart); the recognizer's own turn judge already sits in front of this, so the
// hold only has to cover what it judged complete too early.
export const UTTERANCE_HOLD_MS = 1_800;
// The hold for an engine that says when the person is mid-utterance
// (`engine.reportsHearing`). Such an engine has already judged the pause — the
// local worker weighs it with Smart Turn and holds an unsure one itself for up
// to 2.8 s — so the Gate does not wait for a thinking pause a second time. It
// only lets a final that arrived in the same instant as resumed speech be
// overtaken by the engine's `hearing`, and sends the turn once nothing is.
// Measured on a live call (2026-11-15): end of speech to commit was 4.1 s, 1.9 s
// of it this hold stacked on the worker's own judgment.
export const UTTERANCE_SETTLE_MS = 200;
// How far ahead of real time reply audio is sent. Once Kokoro has generated a
// sentence, unpaced audio reaches the phone in a burst: a long sentence overran
// the phone's two-second playback queue, the call said "listening" with seconds
// left to play, and a barge-in had queued audio to throw away. Paced, the phone never
// holds more than this, and the Gate knows when the last of it has been heard.
export const PLAYOUT_LEAD_MS = 400;
// What the phone still has to play after the Gate's own clock says the reply
// is over: its jitter target plus the audio device's output latency.
export const PLAYOUT_TAIL_MS = 250;
// How long a closed reply may wait on synthesis that never reports back (a
// worker that died mid-sentence) before the call stops calling it "speaking".
export const PLAYOUT_STALL_MS = 10_000;
// How much of what the phone sent before the engine could hear is kept for it.
// People start talking the moment a call appears, not when its label changes:
// the engine opens tens of milliseconds after the socket when the worker is
// warm and seconds after when it is not, and the first words said into that gap
// used to be counted and thrown away. The newest three seconds are held in
// memory and handed to the engine first, in order, the moment it opens. Older
// audio than that is a room nobody was addressing yet, and is still dropped.
export const EARLY_AUDIO_HOLD_MS = 3_000;
export const INPUT_SAMPLE_RATE = 16_000;
// How long after a turn was committed a final heard while it is still thinking
// counts as the same thought (so it merges into that turn) rather than a new one
// (so it waits for its own turn).
export const CONTINUATION_MS = 5_000;
// How long one Bot turn may run before the call names it failed and reopens,
// symmetric with the phone engine's reply watchdog: a backend that never
// answers must not park the call in thinking forever. Three minutes, not two:
// the host's backend (Hermes) has proven it can stall for 2.5 minutes under
// database contention and still answer (2026-09-19), and the banner now names
// a slow wait instead of sitting silent — so a stall that recovers completes
// the turn instead of failing it.
//
// This is the voice turn's only bound, and it belongs to the call rather than to
// the shared runner: `runBackendTurn` applies no cutoff of its own, because a
// bound on silence cannot tell a slow turn from a dead one and would take the
// slow ones down with it. So the voice call carries the window, and the runner
// hands the turn back the moment it ends — by finishing, or by the caller
// aborting, which is what this timer does.
export const TURN_TIMEOUT_MS = 180_000;
// The outer bound on `engine.open`. The local engine carries its own deadline
// (it has to: nothing else can time out a worker's model load), but a scripted
// or third-party engine has none, and a call must not sit in `opening` for ever
// because an engine never answered.
export const ENGINE_OPEN_TIMEOUT_MS = 90_000;

/**
 * The ends that mean the phone is not there, as opposed to a person or a process
 * saying stop. A turn running into one of them is parked, not cancelled.
 */
// `abandoned` is the registry ending the old call because the same phone dialled
// again, `expired` the registry's own liveness clock: both are the phone being gone,
// and the answer it asked for still belongs in its thread.
const PHONE_GONE_REASONS = new Set(['network', 'idle', 'abandoned', 'expired']);

function rejectUpgrade(socket, status, message) {
  try {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  } catch {
    // the peer is already gone
  }
  socket.destroy();
}

/** The median of a call's per-turn latencies, in ms; null when none happened. */
export function latencyMedian(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function latencyPercentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}

/** Combine Gate-clock time with a phone-reported duration, never its wall clock. */
export function playedLatencyMs(committedAt, firstPcmSentAt, phoneElapsedMs) {
  if (![committedAt, firstPcmSentAt, phoneElapsedMs].every(Number.isFinite)) return null;
  return Math.max(0, firstPcmSentAt - committedAt) + Math.max(0, phoneElapsedMs);
}

export function attachVoiceMediaSocket({
  server,
  deviceTokens,
  tokenStore = null,
  registry,
  createEngine,
  runTurn,
  audit = null,
  notifyPush = null,
  log = () => {},
  callsEnabled,
  switchPollMs = 1000,
  now = () => Date.now(),
  noAudioTimeoutMs = NO_AUDIO_TIMEOUT_MS,
  resumeTimeoutMs = RESUME_TIMEOUT_MS,
  maxBufferedAudioMs = MAX_BUFFERED_AUDIO_MS,
  maxBufferedFrames = MAX_BUFFERED_FRAMES,
  parkedTurnMaxMs = PARKED_TURN_MAX_MS,
  turnTimeoutMs = TURN_TIMEOUT_MS,
  engineOpenTimeoutMs = ENGINE_OPEN_TIMEOUT_MS,
  speculationWindowMs = SPECULATION_WINDOW_MS,
  allowSpeculativeTurns = true,
  utteranceHoldMs = UTTERANCE_HOLD_MS,
  utteranceSettleMs = UTTERANCE_SETTLE_MS,
  continuationMs = CONTINUATION_MS,
  supersededGraceMs = SUPERSEDED_SOCKET_GRACE_MS,
  // `Infinity` sends reply audio as fast as it is synthesised and reports the
  // speech done the moment synthesis is: the behaviour before pacing, kept for
  // harnesses that measure the Gate without a loudspeaker on the other end.
  playoutLeadMs = PLAYOUT_LEAD_MS,
  playoutTailMs = PLAYOUT_TAIL_MS,
  playoutStallMs = PLAYOUT_STALL_MS,
  earlyAudioHoldMs = EARLY_AUDIO_HOLD_MS,
} = {}) {
  const wss = new WebSocketServer({ noServer: true });
  const calls = new Map();

  server.on('upgrade', async (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, 'http://127.0.0.1');
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }
    if (url.pathname !== VOICE_STREAM_PATH) {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }
    const requestedProtocol = url.searchParams.get('protocol');
    if (requestedProtocol !== null && requestedProtocol !== '1' && requestedProtocol !== '2') {
      rejectUpgrade(socket, 400, 'Unsupported Voice Protocol');
      return;
    }
    const protocolVersion = requestedProtocol === '2' ? 2 : 1;

    const grant = await deviceTokens.verify(req.headers.authorization).catch(() => null);
    // A phone holding the Gate's own token has no grant; voice-rpc files its
    // sessions as `bootstrap:<id>`, and only those may be opened with it.
    const bootstrap = !grant && tokenStore
      ? await Promise.resolve(tokenStore.verify(req.headers.authorization)).catch(() => false)
      : false;
    if (!grant && !bootstrap) {
      log('voice.stream reject status=401 reason=unauthorized');
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }

    const voiceSessionId = url.searchParams.get('voiceSessionId');
    const session = voiceSessionId ? registry.get(voiceSessionId) : null;
    if (!session) {
      log(`voice.stream reject status=404 session=${voiceSessionId ?? 'missing'}`);
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }
    const owns = grant
      ? session.deviceId === grant.deviceId
      : typeof session.deviceId === 'string' && session.deviceId.startsWith('bootstrap:');
    if (!owns) {
      log(`voice.stream reject status=403 session=${session.voiceSessionId}`);
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }
    if (callsEnabled?.() === false) {
      registry.end(session.voiceSessionId, 'voice-disabled');
      rejectUpgrade(socket, 409, 'Voice Calls Disabled');
      return;
    }
    if (session.ended) {
      log(`voice.stream reject status=409 session=${session.voiceSessionId} reason=ended`);
      rejectUpgrade(socket, 409, 'Conflict');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const existing = calls.get(session.voiceSessionId);
      if (existing && !existing.ended) {
        existing.attach(ws, { first: false, protocolVersion });
        return;
      }
      const call = createCall(session, ws, protocolVersion);
      calls.set(session.voiceSessionId, call);
    });
  });

  function createCall(session, firstWs, protocolVersion) {
    const engine = createEngine(session, firstWs);
    log(`voice.stream open session=${session.voiceSessionId} engine=${session.engine}`);
    const maxBufferedAudioBytes = (maxBufferedAudioMs / 1000) * OUTPUT_SAMPLE_RATE * 2 * OUTPUT_CHANNELS;
    // The call's thread, held by value: the registry clears its own reference
    // when it ends the session, and a parked turn still has to name the session
    // and the Bot its reply belongs to.
    const thread = session.thread;
    let ws = null;
    let ended = false;
    let outboundSeq = 0;
    let inboundSeq = 0;
    const monotonicStartedAt = performance.now();
    let endingNow = false;
    let call = INITIAL_VOICE_SESSION;
    const trace = {
      startedAt: now(),
      audioFrames: 0,
      audioBytes: 0,
      // Audio the phone sent before the engine could hear it: dropped, and
      // counted so the end line says what was thrown away rather than letting
      // a deaf call look like a quiet one.
      audioFramesEarly: 0,
      partials: 0,
      finals: 0,
      utterances: 0,
      queued: 0,
      continued: 0,
      // The endpoints the call refused or gave up: a final with no speech in
      // it, an operator talking over the reply, and speech the worker's echo
      // gate refused while the loudspeaker was live. Counts only.
      spuriousDrops: 0,
      bargeIns: 0,
      echoGated: 0,
      speechChunks: 0,
      firstReplyAt: 0,
      // How many turns ran on after the phone went away, so a call that lost its
      // link reads differently from a call that simply finished quietly.
      parkedTurns: 0,
      // One sample per turn: how long the commit was followed by that turn's
      // first reply delta, and by its first speech chunk.
      replyLatencies: [],
      audioLatencies: [],
      eosCommitLatencies: [],
      decodeDurations: [],
      sentencePcmLatencies: [],
      playedLatencies: [],
    };
    let turnAbort = null;
    let turnTimer = null;
    let holdTimer = null;
    // Whether `engine.open` has resolved. Nothing is pushed into an engine that
    // is not open, and `ready`/`listening` is claimed only once it is.
    let engineReady = false;
    // The newest audio the phone sent before that: held, never written
    // anywhere, and handed to the engine first when it opens.
    const earlyAudio = [];
    let earlyAudioBytes = 0;
    const earlyAudioMaxBytes = Math.max(0, (earlyAudioHoldMs / 1000) * INPUT_SAMPLE_RATE * 2);
    let turnCommittedAt = 0;
    let turnFirstReplyAt = 0;
    let turnFirstAudioAt = 0;
    let turnSentencePcmMs = null;
    let latestFinalTiming = null;
    // This turn's end-of-speech timings, captured at commit: the final's timing is
    // cleared then, so the played line must not read it later.
    let turnEosToCommitMs = null;
    let turnDecodeMs = null;
    let turnSentenceAt = 0;
    let turnGen = null;
    let turnPlayed = false;
    let speculative = null;
    // The transcript the socket confirmed on the engine's behalf, and how long it
    // may still be echoed by a `final` that was merely late: the worker emits
    // both `earlyEnd` and `final` for one utterance, so folding the late copy in
    // would send the same sentence twice. It is spent by any other transcript and
    // by the window itself, so a person who really does repeat themselves is
    // heard both times.
    let confirmed = null;
    // A speculative replacement starts a new turn on the same call, so a call
    // session id alone cannot tell the old turn's stages from the new one's.
    // Each startTurn gets its own attempt id, and every stage names it.
    let turnAttempts = 0;
    let resumeTimer = null;
    let audioTimer = null;
    let parkedTimer = null;
    let lastAudioAt = now();
    let turns = 0;
    let listeningMs = 0;
    let speakingMs = 0;
    let phaseSince = now();
    // Whether the turn in flight is parked: it kept running after the phone went
    // away, so the end it is being torn down by is not also its cancellation.
    let parkingTurn = false;
    // The call's outbound replay log: every control frame and every audio chunk
    // produced while no socket was there, in the order they were produced.
    const replay = [];
    let bufferedAudioBytes = 0;
    let audioDropped = false;
    let replayBytes = 0;
    // What the log holds that no socket has been handed: the frames produced
    // while the phone was away. Only these count against the replay budget.
    let undeliveredFrames = 0;
    let undeliveredBytes = 0;
    let resumeExpected = false;
    let muteSyncPending = false;
    const speechStartSeq = new Map();
    const speechLifecycle = new Map();
    let v2ProbeFrame = null;

    // ─── Playout: reply audio leaves at the pace it is heard ──────────────
    // The engine hands over PCM as soon as each phrase is synthesised. It
    // is queued here and sent no more than `playoutLeadMs` ahead of the phone's
    // loudspeaker, so the Gate's clock is the playback clock: `speaking` lasts
    // as long as the reply is audible, the echo gate stays up for exactly that
    // long, and a barge-in has at most the lead to discard.
    const paced = Number.isFinite(playoutLeadMs);
    const playout = {
      queue: [],
      // When everything sent so far will have been played, on the monotonic clock.
      headAt: 0,
      // Per generation: speak requests not yet answered (one may batch sentences).
      owed: new Map(),
      // Generations no more will be asked of, and ones already reported done.
      closed: new Set(),
      finished: new Set(),
      // Generations that put at least one chunk on the wire.
      audible: new Set(),
      pumpTimer: null,
      finishTimers: new Map(),
      // Whether the engine has been told the loudspeaker is live.
      live: false,
    };
    const clock = () => performance.now();
    const ttsJobs = new Map();
    let nextTtsId = 0;
    const forgetTts = (gen) => {
      for (const [id, job] of ttsJobs) {
        if (job.gen === gen) ttsJobs.delete(id);
      }
    };
    const logTts = (timing, sent) => {
      if (!timing) return;
      const at = clock();
      log(`voice.tts session=${session.voiceSessionId} turn=${timing.turnId ?? 'none'}`
        + ` gen=${timing.gen} job=${timing.ttsId ?? 'null'} sentence=${timing.sentence ?? 1}`
        + ` workerQueueMs=${timing.queueMs} synthToPcmMs=${timing.synthMs}`
        + ` effectToWorkerPcmMs=${timing.effectToPcm ?? 'null'}`
        + ` pcmToSendMs=${sent ? Math.round(at - timing.pcmAt) : 'null'}`
        + ` effectToSendMs=${sent && timing.effectAt != null ? Math.round(at - timing.effectAt) : 'null'}`);
    };

    const setLoudspeaker = (on) => {
      if (playout.live === on) return;
      playout.live = on;
      engine.setPlayback?.(on);
    };

    const clearFinishTimer = (gen) => {
      const timer = playout.finishTimers.get(gen);
      if (timer) clearTimeout(timer);
      playout.finishTimers.delete(gen);
    };

    /** Report a reply's speech done once it has been asked for, made and heard. */
    const settlePlayout = (gen) => {
      if (ended || playout.finished.has(gen) || !playout.closed.has(gen)) return;
      clearFinishTimer(gen);
      // Still being sent: the pump settles again when the queue has drained.
      if (playout.queue.some((chunk) => chunk.gen === gen)) return;
      const waitingOnEngine = (playout.owed.get(gen) ?? 0) > 0;
      const finish = () => {
        playout.finishTimers.delete(gen);
        if (ended || playout.finished.has(gen)) return;
        playout.finished.add(gen);
        playout.owed.delete(gen);
        forgetTts(gen);
        playout.closed.delete(gen);
        if (!playout.queue.length) setLoudspeaker(false);
        dispatch({ type: 'speechDone', gen });
      };
      let wait;
      if (waitingOnEngine) {
        // Sentences are still being synthesised. This is only the bound on an
        // engine that never answers: every chunk and every answer for this
        // generation clears it, and it starts again once the queue is empty.
        wait = playoutStallMs;
      } else {
        const heard = paced ? Math.max(0, playout.headAt - clock()) : 0;
        wait = heard + (paced && playout.audible.has(gen) ? playoutTailMs : 0);
      }
      // Always a timer, even at zero: this is reached from inside a reducer
      // step's effects, and the phase change must not land in the middle of one.
      const timer = setTimeout(() => {
        if (waitingOnEngine) {
          log(`voice.speech stalled session=${session.voiceSessionId} gen=${gen} afterMs=${playoutStallMs}`);
          // The rest of this reply is given up on, so the engine is told to
          // stop making it: a worker that was only slow would otherwise finish
          // the sentence later and hand it over after the call had moved on.
          engine.cancelSpeech?.(gen);
        }
        finish();
      }, wait);
      timer.unref?.();
      playout.finishTimers.set(gen, timer);
    };

    const pumpPlayout = () => {
      if (playout.pumpTimer) {
        clearTimeout(playout.pumpTimer);
        playout.pumpTimer = null;
      }
      while (playout.queue.length && !ended) {
        const head = playout.queue[0];
        // A barge-in or a skip has moved the call on: what was queued for the
        // reply it cancelled is never sent.
        if (head.gen !== call.gen) {
          playout.queue.shift();
          logTts(head.timing, false);
          continue;
        }
        const at = clock();
        const ahead = playout.headAt - at;
        if (paced && ahead >= playoutLeadMs) {
          playout.pumpTimer = setTimeout(pumpPlayout, Math.max(5, ahead - playoutLeadMs + 5));
          playout.pumpTimer.unref?.();
          return;
        }
        playout.queue.shift();
        // On underrun, resume at the next real PCM. Do not send silence to
        // catch up to the clock or make padding eat into the phone's lead.
        playout.headAt = Math.max(playout.headAt, at) + head.ms;
        playout.audible.add(head.gen);
        setLoudspeaker(true);
        const sent = dispatch({ type: 'speechAudio', pcm: head.pcm, gen: head.gen });
        logTts(head.timing, sent);
      }
      for (const gen of playout.closed) settlePlayout(gen);
    };

    const queuePlayout = (pcm, gen, timing) => {
      if (ended || !pcm?.length) return;
      // A reply that is over stays over: audio that turns up for it afterwards
      // (a sentence finished after its reply was cancelled or given up on) is
      // never played into whatever the call is doing now.
      if (playout.finished.has(gen)) return;
      const bytesPerMs = (OUTPUT_SAMPLE_RATE * OUTPUT_CHANNELS * 2) / 1000;
      const maxBytes = bytesPerMs * MAX_SPEECH_CHUNK_MS;
      for (let offset = 0; offset < pcm.length; offset += maxBytes) {
        // PCM16 samples must not be split between chunks.
        const stop = Math.min(offset + maxBytes, pcm.length) & ~1;
        if (stop <= offset) continue;
        const chunk = pcm.subarray(offset, stop);
        playout.queue.push({ pcm: chunk, gen, ms: chunk.length / bytesPerMs, timing: offset === 0 ? timing : null });
      }
      // The engine is alive and working on this generation.
      clearFinishTimer(gen);
      pumpPlayout();
    };

    /** The engine answered one speak request, including all of its PCM. */
    const synthesisedPlayout = (gen) => {
      const owed = playout.owed.get(gen) ?? 0;
      if (owed > 0) playout.owed.set(gen, owed - 1);
      settlePlayout(gen);
    };

    const cancelPlayout = (gen) => {
      playout.queue = playout.queue.filter((chunk) => {
        if (chunk.gen !== gen) return true;
        logTts(chunk.timing, false);
        return false;
      });
      playout.owed.delete(gen);
      forgetTts(gen);
      playout.closed.delete(gen);
      // A cancelled reply is over without being finished: nothing reports it.
      playout.finished.add(gen);
      clearFinishTimer(gen);
      // The phone flushes what it holds, so nothing sent is still to be heard.
      playout.headAt = clock();
      if (!playout.queue.length) setLoudspeaker(false);
    };

    const stopPlayout = () => {
      if (playout.pumpTimer) clearTimeout(playout.pumpTimer);
      playout.pumpTimer = null;
      for (const timer of playout.finishTimers.values()) clearTimeout(timer);
      playout.finishTimers.clear();
      for (const head of playout.queue) logTts(head.timing, false);
      playout.queue.length = 0;
      ttsJobs.clear();
    };

    const api = { attach, end, get ended() { return ended; } };

    // The registry ends sessions from the outside too: a stale reservation
    // released as abandoned, a `voice.session.stop` that landed after the
    // phone's own teardown. The call has to end in that same turn, or it would
    // keep running beside the session that took its device — two media calls
    // for one device — until its own timers eventually noticed.
    const leaveRegistry = registry.onEnd?.((endedSession, reason) => {
      if (endedSession.voiceSessionId === session.voiceSessionId) end(reason);
    });

    const clearTurnTimer = () => {
      if (turnTimer) {
        clearTimeout(turnTimer);
        turnTimer = null;
      }
    };

    const clearHoldTimer = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const clearResumeTimer = () => {
      if (resumeTimer) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
      }
    };
    const clearAudioTimer = () => {
      if (audioTimer) {
        clearInterval(audioTimer);
        audioTimer = null;
      }
    };
    const startAudioTimer = () => {
      // One call owns one audio timer. `audioTimer` is a single handle, so
      // arming over an existing one orphans that interval: the stale socket's
      // close handler ignores itself because `ws` is no longer it, and `end()`
      // clears only the newest. A second upgrade while the first socket is
      // still open — a half-open socket on Tailscale, which is exactly what the
      // resume window exists for — would then leak a 1 Hz timer per re-attach.
      clearAudioTimer();
      audioTimer = setInterval(() => {
        // A muted phone intentionally sends no PCM, even if it muted while
        // the engine was still opening. Only unmuted silence is audio idle.
        if (ws && !call.muted && now() - lastAudioAt > noAudioTimeoutMs) end('no-audio-timeout');
      }, Math.min(noAudioTimeoutMs, 1000));
      audioTimer.unref?.();
    };

    /** Append to the replay log, keeping it inside both of its bounds. */
    const append = (entry) => {
      replay.push(entry);
      if (entry.frame) replayBytes += Buffer.byteLength(entry.frame);
      if (entry.pcm) bufferedAudioBytes += entry.pcm.length;
      if (protocolVersion === 2) {
        // The log is two things. While a phone is attached it is a window of
        // what was last written to its socket, kept in case that socket turns
        // out to have been dead: it slides, oldest out, and never ends a call
        // (it used to — every control frame of a live call was kept for ever,
        // so any call ended itself with `backpressure` at the thousandth frame,
        // about twenty turns in). While no phone is attached it is the frames
        // that phone is owed, and those are never silently evicted: running
        // out of room for them is an explicit terminal backpressure failure.
        if (ws) {
          while (replay.length > maxBufferedFrames || replayBytes > V2_MAX_REPLAY_BYTES) {
            const dropped = replay.shift();
            if (dropped.frame) replayBytes -= Buffer.byteLength(dropped.frame);
          }
          return;
        }
        if (entry.frame) {
          undeliveredFrames += 1;
          undeliveredBytes += Buffer.byteLength(entry.frame);
        }
        if (undeliveredFrames > maxBufferedFrames || undeliveredBytes > V2_MAX_REPLAY_BYTES) {
          if (!endingNow) setImmediate(() => end('backpressure'));
        }
        return;
      }
      while (replay.length > maxBufferedFrames || bufferedAudioBytes > maxBufferedAudioBytes) {
        const oldest = replay.findIndex((item) => item.pcm);
        // Audio is dropped from its head — the tail of a reply is more useful
        // than its start — and a control frame is never dropped: the phone's
        // only trigger to reload the thread arrives as one. So a log with no
        // audio in it grows past the frame bound rather than lose a frame.
        if (oldest === -1) break;
        const [dropped] = replay.splice(oldest, 1);
        bufferedAudioBytes -= dropped.pcm.length;
        audioDropped = true;
      }
      if (audioDropped && protocolVersion === 2) {
        audioDropped = false;
        const gap = {
          t: 'speech',
          gen: call.gen,
          state: 'gap',
          v: 2,
          callId: session.voiceSessionId,
          seq: ++outboundSeq,
          ts: Math.max(0, Math.floor(performance.now() - monotonicStartedAt)),
        };
        replay.push({ frame: serializeFrame(gap) });
      }
    };

    const flush = () => {
      if (!ws) return;
      for (const entry of replay) {
        if (entry.acked) continue;
        if (!entry.pcm) {
          ws.send(entry.frame);
          continue;
        }
        // Whatever audio was dropped left a hole in front of this: name it once,
        // so the phone never joins two halves of a reply it did not hear.
        if (audioDropped) {
          audioDropped = false;
          sendFrame({ t: 'speech', gen: entry.gen ?? call.gen, state: 'gap' });
        }
        ws.send(entry.pcm, { binary: true });
      }
      replay.length = 0;
      bufferedAudioBytes = 0;
      replayBytes = 0;
      // The hole went with the log: a later reply's audio has nothing in front
      // of it to be missing.
      audioDropped = false;
    };

    const sendFrame = (frame, fromAudio = false) => {
      if (ended) return;
      if (frame.t === 'speech') {
        const lifecycle = speechLifecycle.get(frame.gen);
        if (frame.state === 'start') {
          // The reducer knows when reply text exists, but playback has not
          // started until the first PCM chunk actually leaves this socket.
          if (!fromAudio) {
            if (lifecycle === undefined) speechLifecycle.set(frame.gen, 'pending');
            return;
          }
          if (lifecycle === 'active' || lifecycle === 'ended' || lifecycle === 'cancelled') return;
          speechLifecycle.set(frame.gen, 'active');
        } else if (frame.state === 'end' || frame.state === 'cancelled') {
          if (lifecycle !== 'active') return;
          speechLifecycle.set(frame.gen, frame.state === 'end' ? 'ended' : 'cancelled');
        }
      }
      // Tool lifecycle is v2-only. A v1 phone never declared the type, so the
      // Gate keeps its old byte stream rather than sending a frame that peer
      // cannot read.
      if (protocolVersion === 1 && frame.t === 'tool') return;
      // A detached link cannot deliver the intermediate live transcript. Keep
      // the latest adjacent partial at the same sequence slot rather than
      // growing the bounded replay log with superseded text.
      let coalescedPartial = null;
      if (protocolVersion === 2 && !ws && frame.t === 'partial' && replay.length) {
        const tail = replay[replay.length - 1];
        if (tail.seq !== undefined && JSON.parse(tail.frame).t === 'partial') coalescedPartial = tail;
      }
      // The reducer's turn ids are per-commit. Preserve the historical v1
      // payload exactly; only negotiated v2 peers observe the new identities.
      const turnId = protocolVersion === 1 && 'turnId' in frame
        ? session.voiceSessionId
        : frame.turnId;
      const prepared = {
        ...frame,
        ...('turnId' in frame ? { turnId } : {}),
        ...(protocolVersion === 1 && frame.t === 'reply' ? { offset: undefined } : {}),
      };
      if (prepared.offset === undefined) delete prepared.offset;
      if (frame.t === 'speech' && frame.state === 'cancelled') {
        // A detached phone must not replay audio that was cancelled while it
        // was away; keep the cancellation control frame in the replay stream.
        for (let index = replay.length - 1; index >= 0; index -= 1) {
          const entry = replay[index];
          if (entry.pcm && entry.gen === frame.gen) {
            bufferedAudioBytes -= entry.pcm.length;
            replay.splice(index, 1);
          }
        }
      }
      const wireFrame = protocolVersion === 2
        ? {
            ...prepared,
            v: 2,
            callId: session.voiceSessionId,
            seq: coalescedPartial?.seq ?? ++outboundSeq,
            ts: Math.max(0, Math.floor(performance.now() - monotonicStartedAt)),
          }
        : prepared;
      const data = serializeFrame(wireFrame);
      if (protocolVersion === 2) {
        if (frame.t === 'call' && frame.state === 'opening') v2ProbeFrame = data;
        if (frame.t === 'speech' && frame.state === 'start') speechStartSeq.set(frame.gen, wireFrame.seq);
        if (coalescedPartial) {
          const grew = Buffer.byteLength(data) - Buffer.byteLength(coalescedPartial.frame);
          replayBytes += grew;
          // Only ever coalesced while detached: it replaces an undelivered frame.
          undeliveredBytes += grew;
          coalescedPartial.frame = data;
        } else append({ frame: data, seq: wireFrame.seq });
      }
      if (ws) {
        if (protocolVersion === 2 && ws.bufferedAmount + Buffer.byteLength(data) > V2_MAX_REPLAY_BYTES) {
          if (!endingNow) setImmediate(() => end('backpressure'));
          return;
        }
        ws.send(data);
        return;
      }
      if (protocolVersion !== 2) append({ frame: data });
    };

    const sendAudio = (pcm, gen) => {
      if (ended) return;
      // The reducer's generation is the truth about which reply a chunk belongs
      // to. A barge-in or a skip has already moved it on, so a chunk left over
      // from the cancelled reply would play straight over the operator who
      // interrupted it.
      if (typeof gen === 'number' && gen !== call.gen) return;
      const maxBytes = OUTPUT_SAMPLE_RATE * OUTPUT_CHANNELS * 2 * MAX_SPEECH_CHUNK_MS / 1000;
      let sent = false;
      for (let offset = 0; offset < pcm.length; offset += maxBytes) {
        // PCM16 samples must not be split between messages.
        const end = Math.min(offset + maxBytes, pcm.length) & ~1;
        if (end <= offset) continue;
        const chunk = pcm.subarray(offset, end);
        if (ws && protocolVersion === 2) {
          const liveLimit = (V2_MAX_BUFFERED_AUDIO_MS / 1000) * OUTPUT_SAMPLE_RATE * 2 * OUTPUT_CHANNELS;
          if (ws.bufferedAmount + chunk.length + 8 > liveLimit) {
            audioDropped = true;
            continue;
          }
        }
        if (typeof gen === 'number' && (ws || protocolVersion !== 2)
          && speechLifecycle.get(gen) !== 'active') {
          sendFrame({ t: 'speech', gen, state: 'start' }, true);
        }
        if (ws && protocolVersion === 2) {
          if (audioDropped) {
            audioDropped = false;
            sendFrame({ t: 'speech', gen, state: 'gap' });
          }
          const startSeq = speechStartSeq.get(gen) ?? 0;
          const header = Buffer.allocUnsafe(8);
          header.writeUInt32BE(gen >>> 0, 0);
          header.writeUInt32BE(startSeq >>> 0, 4);
          ws.send(Buffer.concat([header, chunk]), { binary: true });
          sent = true;
        } else if (ws) {
          ws.send(chunk, { binary: true });
          sent = true;
        } else if (protocolVersion === 2) {
          // Do not turn a disconnected link into an unbounded PCM queue. Resume
          // reports the omission before any later audio can be accepted.
          audioDropped = true;
        } else append({ pcm: chunk, gen });
      }
      return sent;
    };

    const runEffect = (effect) => {
      switch (effect.kind) {
        case 'send':
          // Counted where the reducer decided to send it, so the line cannot
          // count a transcript the call would never have shown the phone.
          if (effect.frame.t === 'partial') trace.partials += 1;
          sendFrame(effect.frame);
          break;
        case 'sendAudio':
          return sendAudio(effect.pcm, effect.gen);
        case 'engine.speak': {
          if (!turnSentenceAt) {
            turnSentenceAt = now();
            turnGen = effect.gen;
          }
          // Counted before the engine is asked: a scripted engine answers
          // inside the call, and its answer must find the sentence owed.
          playout.owed.set(effect.gen, (playout.owed.get(effect.gen) ?? 0) + 1);
          const tts = {};
          if (engine.reportsTtsTiming) {
            tts.ttsId = ++nextTtsId;
            ttsJobs.set(tts.ttsId, { gen: effect.gen, turnId: call.turnId, effectAt: clock() });
          }
          // Submit as soon as text is ready, not at the previous sentence's
          // playback end. The local worker serializes inference independently.
          engine.speak?.(effect.text, {
            gen: effect.gen, final: effect.final, splitOpening: effect.splitOpening === true, ...tts,
            ...(effect.openingPrefixWords ? { openingPrefixWords: effect.openingPrefixWords } : {}),
          });
          break;
        }
        case 'engine.cancelSpeech':
          cancelPlayout(effect.gen);
          engine.cancelSpeech?.(effect.gen);
          break;
        // No more will be asked of this generation: its speech is done once
        // what was asked has been synthesised, sent and heard.
        case 'speech.close':
          playout.closed.add(effect.gen);
          settlePlayout(effect.gen);
          break;
        case 'engine.setMuted':
          engine.setMuted?.(effect.muted);
          break;
        // The reducer names when the person has stopped talking; the socket owns
        // the clock. One timer per call: re-arming replaces the running hold, so
        // a long utterance cannot leave a timer behind that commits it early.
        case 'hold.start':
          clearHoldTimer();
          if (!(effect.ms > 0)) break;
          holdTimer = setTimeout(() => {
            holdTimer = null;
            dispatch({ type: 'holdElapsed' });
          }, effect.ms);
          holdTimer.unref?.();
          break;
        case 'turn.run':
          if (speculative) {
            const entry = speculative;
            clearTimeout(entry.timer);
            if (entry.text === effect.text) {
              // `final` promotes the turn the early end already started.
              entry.committed = true;
              speculative = null;
              turns += 1;
              // The backend can answer before the final transcript arrives.
              // Deliver its buffered events only after the reducer is thinking.
              for (const event of entry.pending) dispatch(event);
              entry.pending.length = 0;
              break;
            }
            entry.controller.abort();
            speculative = null;
          }
          // A turn still running here was talked over (a barge-in stops the speech
          // but not the turn), so it is aborted before its replacement starts.
          // Otherwise its late deltas would land in this turn's reply.
          turnAbort?.abort();
          turnAbort = null;
          turns += 1;
          void startTurn(effect.text);
          break;
        case 'turn.cancel':
          // The end of a call whose phone went away parks the turn that is
          // still running instead of cancelling it; the reducer cannot tell the
          // two apart, so the socket, which knows why the call ended, does.
          if (parkingTurn) break;
          if (speculative) {
            clearTimeout(speculative.timer);
            speculative = null;
          }
          turnAbort?.abort();
          turnAbort = null;
          break;
        // What the reducer decided about the speech, counted and named here: the
        // call log says what was sent, what waited and what merged, so a call
        // cannot look complete while speech was quietly folded into a reply.
        case 'utterance.commit':
          trace.utterances += 1;
          turnCommittedAt = now();
          turnFirstReplyAt = 0;
          turnFirstAudioAt = 0;
          turnSentenceAt = 0;
          turnSentencePcmMs = null;
          turnGen = null;
          turnPlayed = false;
          turnEosToCommitMs = latestFinalTiming ? Math.max(0, turnCommittedAt - latestFinalTiming.eosMs) : null;
          turnDecodeMs = latestFinalTiming?.decodeMs ?? null;
          if (latestFinalTiming) {
            trace.eosCommitLatencies.push(Math.max(0, turnCommittedAt - latestFinalTiming.eosMs));
            trace.decodeDurations.push(latestFinalTiming.decodeMs);
          }
          latestFinalTiming = null;
          log(
            `voice.utterance commit session=${session.voiceSessionId}`
            + ` chars=${effect.chars} finals=${effect.finals} turn=${call.turnId ?? 'none'}`
            + ` eosToCommitMs=${turnEosToCommitMs ?? 'null'}`,
          );
          break;
        case 'utterance.merge':
          trace.continued += 1;
          log(`voice.final merged session=${session.voiceSessionId} chars=${effect.chars}`);
          break;
        case 'utterance.queue':
          trace.queued += 1;
          log(`voice.final queued session=${session.voiceSessionId} chars=${effect.chars}`);
          break;
        case 'audit':
          // The reducer names the end; the line carries counts and names only.
          audit?.({
            deviceId: session.deviceId,
            botId: session.thread?.botId ?? null,
            engine: session.engine,
            fellBackFrom: session.fellBackFrom ?? null,
            turns,
            utterances: trace.utterances,
            finals: trace.finals,
            partials: trace.partials,
            queued: trace.queued,
            continued: trace.continued,
            spuriousDrops: trace.spuriousDrops,
            bargeIns: trace.bargeIns,
            echoGated: trace.echoGated,
            parkedTurns: trace.parkedTurns,
            secondsListening: Math.round(listeningMs / 1000),
            secondsSpeaking: Math.round(speakingMs / 1000),
            p50FirstAudioMs: latencyMedian(trace.audioLatencies),
            p90FirstAudioMs: latencyPercentile(trace.audioLatencies, 0.9),
            p50FirstReplyMs: latencyMedian(trace.replyLatencies),
            p90FirstReplyMs: latencyPercentile(trace.replyLatencies, 0.9),
            p50EosToCommitMs: latencyMedian(trace.eosCommitLatencies),
            p90EosToCommitMs: latencyPercentile(trace.eosCommitLatencies, 0.9),
            p50DecodeMs: latencyMedian(trace.decodeDurations),
            p90DecodeMs: latencyPercentile(trace.decodeDurations, 0.9),
            p50SentenceToPcmMs: latencyMedian(trace.sentencePcmLatencies),
            p90SentenceToPcmMs: latencyPercentile(trace.sentencePcmLatencies, 0.9),
            p50PlayedMs: latencyMedian(trace.playedLatencies),
            p90PlayedMs: latencyPercentile(trace.playedLatencies, 0.9),
            error: effect.reason ?? null,
          });
          break;
        default:
          // Anything newer is inert here.
          break;
      }
    };

    const dispatch = (event) => {
      // The phone hears Gate-written copy, never an upstream error; the host
      // log names the failure and its size, while the stage line above names the
      // backend and step, so a wrong backend still reads differently from a
      // flaky model without the backend's words reaching disk (S3).
      if (event.type === 'replyFailed') {
        // The backend's own words can quote the prompt or transcript it failed
        // on, so the log names the failure by its code and its size, never the
        // text. The message here is already the Gate's own sentence.
        log(
          `voice.turn fail session=${session.voiceSessionId}`
          + `${event.code ? ` code=${event.code}` : ''} reason=${redactedLogText(event.message)}`,
        );
      }
      // One line per step a call takes, so "it never answered" can be placed:
      // no audio, no transcript, a transcript but no turn, or a turn with no
      // speech. Text is logged by length only; what was said stays off disk.
      // `finals` is what the engine heard; what was done with each one is
      // counted and logged by the reducer's decisions (below), so the two
      // reconcile on the end line instead of quietly disagreeing.
      if (event.type === 'final') {
        trace.finals += 1;
        log(`voice.final session=${session.voiceSessionId} chars=${String(event.text ?? '').length} afterMs=${now() - trace.startedAt}`);
      } else if (event.type === 'noSpeechDrop') {
        // The worker decoded a final and found no speech in it. It is not a
        // final the call can answer, but a call that kept dropping speech must
        // not read like a quiet one.
        trace.spuriousDrops += 1;
        log(`voice.final dropped session=${session.voiceSessionId} reason=no-speech`);
      } else if (event.type === 'echoGated') {
        // The worker's playback gate refused speech-like audio while the PC
        // was speaking, so leaked loudspeaker echo did not barge the reply.
        trace.echoGated += Number.isFinite(event.count) ? event.count : 1;
        log(`voice.echo gated session=${session.voiceSessionId}`);
      } else if (event.type === 'replyDelta') {
        if (turnCommittedAt && !turnFirstReplyAt) {
          turnFirstReplyAt = now();
          trace.replyLatencies.push(turnFirstReplyAt - turnCommittedAt);
        }
        if (!trace.firstReplyAt) {
          trace.firstReplyAt = now();
          log(`voice.reply first session=${session.voiceSessionId} afterMs=${trace.firstReplyAt - trace.startedAt}`);
        }
      } else if (event.type === 'speechAudio') {
        trace.speechChunks += 1;
        if (turnCommittedAt && !turnFirstAudioAt) {
          turnFirstAudioAt = now();
          trace.audioLatencies.push(turnFirstAudioAt - turnCommittedAt);
        }
        if (turnSentenceAt) {
          turnSentencePcmMs = Math.max(0, now() - turnSentenceAt);
          trace.sentencePcmLatencies.push(turnSentencePcmMs);
          turnSentenceAt = 0;
        }
      } else if (['userSpeechStart', 'skip', 'end', 'error', 'mute', 'unmute'].includes(event.type)) {
        // The worker's speech onset means the operator talked over the reply.
        // Skip is a control, not a barge-in, and a speech onset while nothing is
        // being spoken is just listening.
        if (event.type === 'userSpeechStart' && call.phase === 'speaking') {
          trace.bargeIns += 1;
        }
        log(`voice.event session=${session.voiceSessionId} type=${event.type}${event.code ? ` code=${event.code}` : ''}${event.message ? ` message=${redactedLogText(event.message)}` : ''}`);
      } else if (event.type === 'socketClosed') {
        log(
          `voice.end session=${session.voiceSessionId} reason=${event.reason}`
          + ` audioFrames=${trace.audioFrames} audioBytes=${trace.audioBytes} partials=${trace.partials}`
          + ` finals=${trace.finals} speechChunks=${trace.speechChunks} utterances=${trace.utterances}`
          + ` queued=${trace.queued} continued=${trace.continued} turns=${turns}`
          + ` parkedTurns=${trace.parkedTurns} phase=${call.phase}`
          + ` audioFramesEarly=${trace.audioFramesEarly}`
          + ` spuriousDrops=${trace.spuriousDrops} bargeIns=${trace.bargeIns} echoGated=${trace.echoGated}`,
        );
      }
      // The reducer keeps its own clocks out, so the socket stamps the time it
      // decided on and hands it over with the event.
      const at = now();
      const out = reduceVoiceSession(call, { ...event, nowMs: at });
      if (out.state.phase !== call.phase) {
        const elapsed = at - phaseSince;
        if (call.phase === 'listening' || call.phase === 'muted') listeningMs += elapsed;
        else if (call.phase === 'speaking') speakingMs += elapsed;
        phaseSince = at;
      }
      call = out.state;
      let sentAudio = false;
      for (const effect of out.effects) {
        if (runEffect(effect) === true) sentAudio = true;
      }
      // Every terminal path converges on `ending`; the socket's own end()
      // closes the WebSocket, frees the registry and deletes the call. Without
      // this a user hang-up left the call half-alive: the socket open, the
      // registry occupied, and a new start answered call_in_progress until the
      // client happened to close the socket. `endingNow` is the re-entry
      // guard: end() dispatches the terminal event itself.
      if (call.phase === 'ending' && !ended && !endingNow) end(call.endedReason ?? 'ended');
      return sentAudio;
    };

    const startTurn = async (text, { speculative: isSpeculative = false } = {}) => {
      if (typeof runTurn !== 'function') {
        dispatch({ type: 'replyFailed', message: 'No backend is available for this call.' });
        return;
      }
      const attempt = String(++turnAttempts);
      const turnStartedAt = now();
      const controller = new AbortController();
      const entry = isSpeculative
        ? { text, controller, committed: false, pending: [], timer: null }
        : null;
      turnAbort = controller;
      // A backend that never answers must not park the call in thinking: the
      // turn is failed and listening reopens, exactly as the phone engine's
      // reply watchdog does. Aborting also discharges a late resolution.
      let timedOut = false;
      // Which backend ran the turn, once the resolve names it: a failure is
      // told to the phone by who failed, never in the backend's own words.
      let turnBackend;
      const failed = (error) => {
        const failure = describeTurnFailure(error, { backend: turnBackend });
        return {
          type: 'replyFailed',
          message: failure.message,
          code: failure.code,
          ...(failure.planId ? { planId: failure.planId } : {}),
          ...(failure.resetsAt ? { resetsAt: failure.resetsAt } : {}),
        };
      };
      // What the turn has said so far. A parked turn has no socket to deliver
      // the deltas to, so this is the only place its reply survives.
      let said = '';
      const deliver = (event) => {
        if (entry && !entry.committed) {
          if (speculative === entry) entry.pending.push(event);
          return;
        }
        // Only the turn the call is still waiting on may speak. One that was
        // cancelled, or superseded by a newer turn, has no reply left to give.
        if (turnAbort !== controller) return;
        dispatch(event);
      };
      const approvalStates = new Map();
      const announceApproval = (approval) => {
        const approvalId = approval?.approvalId;
        const state = approval?.state ?? 'pending';
        const summary = voiceApprovalSummary(approval?.summary);
        let speech;
        if (typeof approvalId === 'string' && approvalId) {
          const previous = approvalStates.get(approvalId);
          // A replay cannot re-speak or reopen a card after it was settled.
          if (previous && (previous !== 'pending' || state === 'pending')) return;
          approvalStates.set(approvalId, state);
          if (state === 'pending' && summary) {
            // Use the ordinary reply's W16 path, which strips markdown and
            // URLs in the worker before synthesis. Close an unfinished fence
            // so it can't swallow the fixed tap instruction.
            const action = summary.replace(/[.!?]+$/u, '');
            const fence = (action.match(/```/g)?.length ?? 0) % 2 ? '```' : '';
            speech = `Jarvis wants to ${action}${fence}. Tap Approve or Deny on your phone.`;
          } else if (state === 'expired' && previous === 'pending') {
            speech = 'Denied, no answer';
          }
        }
        deliver({
          type: 'approvalRequired', approvalId, summary: summary ?? 'Approval needed', state, speech,
          gateDecision: approval?.gateDecision === true,
        });
      };
      const timer = setTimeout(() => {
        timedOut = true;
        if (turnAbort === controller) {
          deliver(failed({ code: 'turn_timeout' }));
        }
        controller.abort();
      }, turnTimeoutMs);
      turnTimer = timer;
      timer.unref?.();
      if (entry) {
        entry.timer = setTimeout(() => {
          // The worker normally emits final immediately after earlyEnd. If
          // that frame is lost, its already-finalized transcript still needs
          // to release the answer rather than strand the call in listening —
          // but only while nothing has been heard: the hold already gathering
          // that transcript must not count it a second time.
          if (speculative === entry && !ended && call.phase === 'listening' && !call.pendingText) {
            confirmed = { text: entry.text, untilMs: now() + speculationWindowMs };
            dispatch({ type: 'final', text: entry.text, turnId: session.voiceSessionId });
          }
        }, speculationWindowMs);
        entry.timer.unref?.();
        speculative = entry;
      }
      try {
        const result = await runTurn(session, text, {
          signal: controller.signal,
          attempt,
          onDelta: (delta) => {
            said += delta;
            deliver({ type: 'replyDelta', text: delta });
          },
          // The source travels with the turn so backends can apply their voice
          // approval policy without changing the shared typed-turn contract.
          source: 'voice',
          onApproval: announceApproval,
          // The phone gets the tool's lifecycle, not its content: the runner's
          // detail holds arguments and output, so only a bounded name/status
          // summary crosses the wire. A running event may arrive twice (start,
          // then progress); the phone keys it by toolId.
          onToolCall: (tool) => {
            const name = String(tool?.name ?? 'tool').slice(0, 80);
            const status = tool?.status === 'error'
              ? 'error'
              : tool?.status === 'complete' ? 'complete' : 'running';
            deliver({
              type: 'toolUpdate',
              toolId: String(tool?.callId ?? `tool-${tool?.index ?? 0}`).slice(0, 80),
              name,
              status,
              summary: `${name} ${status}`,
            });
          },
          // How far the runner got, so a silent turn is placed in the log: which
          // backend answered, was the turn sent, was it accepted, did any
          // activity arrive, and if it stalled, which step it was waiting on.
          // Elapsed is from this turn's own start, not from after resolution,
          // and the attempt id tells a replacement turn from the one it replaced.
          onStage: (detail) => {
            if (typeof detail?.backend === 'string') turnBackend = detail.backend;
            log(
              `voice.turn stage session=${session.voiceSessionId} attempt=${attempt}`
              + ` stage=${detail?.stage} afterMs=${now() - turnStartedAt}`
              + `${detail?.backend ? ` backend=${detail.backend}` : ''}`
              + `${detail?.path ? ` path=${detail.path}` : ''}`
              + `${detail?.blockedOn ? ` blockedOn=${detail.blockedOn}` : ''}`
              + `${detail?.cause ? ` cause=${detail.cause}` : ''}`,
            );
          },
        });
        if (controller.signal.aborted) return;
        if (timedOut) return;
        if (result && result.hasContent === false) {
          deliver(failed({ code: 'empty_turn' }));
        } else {
          deliver({ type: 'replyDone' });
        }
        // The reply already lives in the native thread; the push reaches the
        // phone that is not on the call, once for the turn that completed.
        if (parkingTurn && said.trim()) {
          notifyPush?.({
            trigger: 'final-response',
            sessionId: thread?.sessionId ?? null,
            ...(thread?.botId ? { botId: thread.botId } : {}),
            text: said.trim(),
          });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          deliver(failed(error));
        }
      } finally {
        // A changed final may have started a replacement while this aborted
        // speculative turn was unwinding. Clear only this turn's timer.
        clearTimeout(timer);
        if (turnTimer === timer) turnTimer = null;
        if (turnAbort === controller) turnAbort = null;
        if (parkedTimer) {
          clearTimeout(parkedTimer);
          parkedTimer = null;
        }
        parkingTurn = false;
        if (entry && speculative === entry && controller.signal.aborted) {
          clearTimeout(entry.timer);
          speculative = null;
        }
      }
    };

    const onMessage = (data, isBinary) => {
      if (isBinary) {
        const frame = Buffer.isBuffer(data) ? data : Buffer.from(data);
        if (frame.length > MAX_MEDIA_FRAME_BYTES) {
          ws?.close(1009, 'frame too large');
          return;
        }
        lastAudioAt = now();
        registry.markActivity(session.voiceSessionId);
        trace.audioFrames += 1;
        trace.audioBytes += frame.length;
        if (call.muted) return;
        // The frame counts as traffic whether or not it can be used: it keeps
        // the call's liveness lease alive while a cold worker is still loading,
        // and the no-audio watchdog from closing a socket that is speaking into
        // a pipe which is about to be read.
        if (!engineReady) {
          trace.audioFramesEarly += 1;
          earlyAudio.push(frame);
          earlyAudioBytes += frame.length;
          while (earlyAudio.length && earlyAudioBytes > earlyAudioMaxBytes) {
            earlyAudioBytes -= earlyAudio.shift().length;
          }
          return;
        }
        engine.pushAudio(frame);
        return;
      }
      try {
        // Any frame proves the phone is there, even one too malformed to act
        // on: the lease tracks liveness, not protocol correctness.
        registry.markActivity(session.voiceSessionId);
        const raw = data.toString();
        const candidate = JSON.parse(raw);
        if (protocolVersion === 2) {
          const envelope = parsePhoneFrame(candidate, { callId: session.voiceSessionId });
          if (envelope.v !== 2 || envelope.seq <= inboundSeq) throw new Error('invalid v2 sequence');
          inboundSeq = envelope.seq;
        } else if (candidate?.v !== undefined) {
          throw new Error('unexpected protocol envelope');
        }
        const control = parsePhoneFrame(candidate, { callId: session.voiceSessionId });
        if (protocolVersion === 2 && resumeExpected) {
          if (control.t !== 'resume') throw new Error('resume must be the first control after reconnect');
          if (control.lastSeq > outboundSeq) throw new Error('resume cursor is ahead of Gate stream');
          while (replay.length && replay[0].seq !== undefined && replay[0].seq <= control.lastSeq) {
            const removed = replay.shift();
            replayBytes -= Buffer.byteLength(removed.frame);
          }
          // The window slid past what this phone last saw: it was away, or its
          // socket was dead, for longer than the window holds. What is left is
          // still replayed in order; the hole is named so it is not a mystery.
          const oldest = replay.find((entry) => entry.seq !== undefined)?.seq;
          if (oldest !== undefined && oldest > control.lastSeq + 1) {
            log(
              `voice.stream resume gap session=${session.voiceSessionId}`
              + ` missing=${oldest - control.lastSeq - 1}`,
            );
          }
          undeliveredFrames = 0;
          undeliveredBytes = 0;
          resumeExpected = false;
          // Controls replay in their original sequence order. Audio is never
          // replayed; its gap marker is sequenced after the retained controls.
          for (const entry of replay) if (entry.frame) ws.send(entry.frame);
          if (audioDropped) {
            audioDropped = false;
            sendFrame({ t: 'speech', gen: call.gen, state: 'gap' });
          }
          return;
        }
        if (protocolVersion === 2 && control.t === 'resume') throw new Error('resume is only valid after reconnect');
        if (control.t === 'mute') {
          lastAudioAt = now();
          if (control.on && !engineReady) {
            earlyAudio.length = 0;
            earlyAudioBytes = 0;
          }
          const phaseBefore = call.phase;
          dispatch({ type: control.on ? 'mute' : 'unmute' });
          // Resume can replay an old phase, or no phase at all. An idempotent
          // mute still gets the current phase as confirmation once ready.
          if (muteSyncPending && engineReady && call.phase === phaseBefore) {
            sendFrame({ t: 'phase', phase: call.phase });
          }
          muteSyncPending = false;
        } else if (control.t === 'played') {
          if (!turnPlayed && control.gen === turnGen && turnCommittedAt) {
            turnPlayed = true;
            trace.playedLatencies.push(playedLatencyMs(
              turnCommittedAt,
              turnFirstAudioAt,
              control.atMs,
            ));
            log(
              `voice.turn latency session=${session.voiceSessionId}`
              + ` turn=${call.turnId ?? 'none'}`
              + ` eosToCommitMs=${turnEosToCommitMs ?? 'null'}`
              + ` decodeMs=${turnDecodeMs ?? 'null'}`
              + ` commitToFirstReplyMs=${turnFirstReplyAt ? turnFirstReplyAt - turnCommittedAt : 'null'}`
              + ` commitToFirstPcmSentMs=${turnFirstAudioAt ? turnFirstAudioAt - turnCommittedAt : 'null'}`
              + ` sentenceToPcmMs=${turnSentencePcmMs ?? 'null'}`
              + ` playedMs=${playedLatencyMs(turnCommittedAt, turnFirstAudioAt, control.atMs)}`,
            );
          }
        }
        else if (control.t === 'skip') {
          dispatch({ type: 'skip' });
        } else {
          dispatch({ type: 'end' });
        }
      } catch (error) {
        sendFrame({ t: 'error', code: 'bad_frame', message: error.message, fatal: false });
      }
    };

    /**
     * Free a socket the call has moved off, once it proves it cannot answer.
     * A ping separates a live phone (which closes its own old connection) from
     * a half-open one that would otherwise stay open for the life of the Gate.
     */
    const retireSuperseded = (stale) => {
      let answered = false;
      const timer = setTimeout(() => {
        if (answered) return;
        try {
          stale.terminate();
        } catch {
          // the peer is already gone
        }
      }, supersededGraceMs);
      timer.unref?.();
      stale.once('pong', () => {
        answered = true;
        clearTimeout(timer);
      });
      try {
        stale.ping();
      } catch {
        // Already closing or gone: nothing to wait for.
        answered = true;
        clearTimeout(timer);
        try {
          stale.terminate();
        } catch {
          // the peer is already gone
        }
      }
    };

    function attach(newWs, { first = false, protocolVersion: requestedVersion = protocolVersion } = {}) {
      // A call that has already ended has no loop left to serve a socket; close
      // the arrival rather than leaving it open with no listeners.
      if (ended) {
        try {
          newWs.close(1000, 'ended');
        } catch {
          // the peer is already gone
        }
        return;
      }
      if (requestedVersion !== protocolVersion) {
        newWs.close(1002, 'protocol mismatch');
        return;
      }
      // A re-attach supersedes the old socket. Take its listeners off first, so
      // a half-open phone connection can no longer feed the call, then retire
      // it: the Gate used to leave it open for ever, and on Tailscale that is a
      // dead socket holding a lease nobody will ever close.
      const previous = ws;
      ws = newWs;
      muteSyncPending = !first;
      clearResumeTimer();
      lastAudioAt = now();
      // Explicit, though `startAudioTimer` clears too: this is the path that
      // replaced a socket without the old one closing, so it is the one that
      // must not leave the previous call's timer running.
      clearAudioTimer();
      startAudioTimer();
      // The grant is real: a socket carrying this session actually arrived.
      registry.markAttached(session.voiceSessionId);

      newWs.on('message', onMessage);
      // OkHttp's ping proves the silent/muted phone is still here. Renew its
      // reservation, not the no-audio clock (unmuted silence must still close).
      newWs.on('ping', () => {
        if (ws === newWs) registry.markActivity(session.voiceSessionId);
      });
      newWs.on('close', (code) => {
        if (ws === newWs) detach(code);
      });
      newWs.on('error', () => {
        if (ws === newWs) detach();
      });

      if (previous && previous !== newWs) {
        // Its message handler must go: a superseded socket must not feed the
        // call. Its close and error handlers stay — they ignore themselves by
        // identity — because a socket with no error listener would turn a late
        // transport error into an exception out of the Gate.
        previous.off('message', onMessage);
        retireSuperseded(previous);
      }

      // A first attach is the phone arriving at an engine that may still be
      // loading its models, so it gets the reducer's own `opening` phase and
      // nothing else: `ready` and `listening` are the engine's word, sent below
      // once `engine.open` resolves. A re-attach is a phone rejoining a call
      // that is already running and keeps today's behaviour.
      if (first) {
        if (protocolVersion === 2) sendFrame({ t: 'call', state: 'opening' });
        else sendFrame({ t: 'phase', phase: 'opening' });
      } else {
        // A re-attach rejoins a call that may still be opening its engine. Send
        // the reducer's own phase verbatim — `opening` is a real phase both
        // phone parsers know — and claim `ready` only once `engineReady` is
        // true, the same gate the engine-open path uses: a call must never say
        // `ready`/`listening` while the engine cannot yet hear, or the operator
        // speaks into a pipe nobody reads and no error is ever shown.
        if (protocolVersion === 2) {
          resumeExpected = true;
          // Do not emit fresh sequenced frames ahead of the replay cursor.
          // The original opening frame is a harmless handshake probe: the app
          // deduplicates it, while native learns v2 and sends resume immediately.
          if (v2ProbeFrame) newWs.send(v2ProbeFrame);
        } else {
          if (engineReady) sendFrame({ t: 'ready', engine: session.engine, resumeWindowMs: resumeTimeoutMs });
          sendFrame({ t: 'phase', phase: call.phase });
          flush();
        }
      }
    }

    function detach(code) {
      if (ended) return;
      clearAudioTimer();
      ws = null;
      // The call is no longer one a phone is on: it waits for a re-connect, and
      // a phone that dials afresh instead supersedes it (voice-rpc.mjs).
      registry.markDetached?.(session.voiceSessionId);
      // Which side closed the link, and how far the call got, is what decides
      // what to look at next: the phone closes its own socket with 1000 after a
      // stop it made itself, the Gate closes with the end reason it named, and a
      // link that simply went away arrives as 1006. Counts and timings only —
      // never what was said.
      log(
        `voice.stream close session=${session.voiceSessionId} code=${code ?? 'none'}`
        + ` afterMs=${now() - trace.startedAt} audioFrames=${trace.audioFrames}`
        + ` partials=${trace.partials} phase=${call.phase}`,
      );
      // Hold the call for a re-connect; if none comes, it ends as network.
      resumeTimer = setTimeout(() => end('network'), resumeTimeoutMs);
      resumeTimer.unref?.();
    }

    function end(reason) {
      // `endingNow` guards re-entry (end() dispatches the terminal event); the
      // `ended` flag only goes up once the terminal frames are on the wire, so
      // sendFrame's guard must not swallow the reducer's own `ended` frame.
      if (ended || endingNow) return;
      endingNow = true;
      // Detach before the registry is told again below: the call is already
      // leaving, so it must not re-enter through its own notification.
      leaveRegistry?.();
      clearResumeTimer();
      clearAudioTimer();
      clearTurnTimer();
      clearHoldTimer();
      stopPlayout();
      earlyAudio.length = 0;
      earlyAudioBytes = 0;
      if (speculative) {
        clearTimeout(speculative.timer);
        speculative = null;
      }
      // A phone that is no longer there is not a reason to throw away the turn
      // its call was working on: the reply is owed to the thread whether or not
      // anyone is listening, and a parked turn pushes it when it lands. A
      // hang-up, a fatal engine error and a Gate restart are a person or a
      // process saying stop, and those cancel the turn as they always have.
      parkingTurn = PHONE_GONE_REASONS.has(reason) && turnAbort != null;
      if (parkingTurn) {
        trace.parkedTurns += 1;
        log(`voice.turn parked session=${session.voiceSessionId} maxMs=${parkedTurnMaxMs}`);
        parkedTimer = setTimeout(() => {
          log(`voice.turn parked timeout session=${session.voiceSessionId} maxMs=${parkedTurnMaxMs}`);
          turnAbort?.abort();
          turnAbort = null;
        }, parkedTurnMaxMs);
        parkedTimer.unref?.();
      }
      dispatch({ type: 'socketClosed', reason });
      ended = true;
      endingNow = false;
      registry.end(session.voiceSessionId, reason);
      if (!parkingTurn) {
        turnAbort?.abort();
        turnAbort = null;
      }
      try {
        ws?.close(1000, reason);
      } catch {
        // the socket is already gone
      }
      ws = null;
      calls.delete(session.voiceSessionId);
      Promise.resolve(engine.close?.()).catch(() => undefined);
    }

    engine.on?.('final', (event) => {
      const text = String(event.text ?? '').trim();
      if (confirmed && text === confirmed.text && now() <= confirmed.untilMs) {
        // The transcript the socket already confirmed for this utterance, as an
        // echo of it: the words are in the turn, so sending them again would
        // answer the same sentence twice.
        confirmed = null;
        log(`voice.final duplicate session=${session.voiceSessionId} chars=${text.length}`);
        return;
      }
      confirmed = null;
      if (Number.isFinite(event.eosMs) && Number.isFinite(event.decodeMs)) {
        latestFinalTiming = { eosMs: event.eosMs, decodeMs: event.decodeMs };
      }
      dispatch({
        type: 'final',
        text: event.text,
        turnId: session.voiceSessionId,
        eosMs: event.eosMs,
        positionMs: event.positionMs,
      });
    });
    engine.on?.('partial', (event) => dispatch({ type: 'partial', text: event.text }));
    engine.on?.('speechAudio', (event) => {
      // Outbound speech is traffic too: a call the phone is listening to has not
      // gone silent, so its reservation lease must not lapse mid-reply.
      registry.markActivity(session.voiceSessionId);
      let timing = null;
      if (event.gen === call.gen && !ended && Number.isFinite(event.queueMs) && Number.isFinite(event.synthMs)) {
        const job = ttsJobs.get(event.ttsId);
        const pcmAt = clock();
        timing = {
          gen: event.gen, ttsId: event.ttsId, sentence: event.sentence, queueMs: event.queueMs, synthMs: event.synthMs,
          pcmAt, turnId: job?.turnId ?? call.turnId, effectAt: job?.effectAt,
          effectToPcm: job ? Math.round(pcmAt - job.effectAt) : turnSentenceAt ? now() - turnSentenceAt : null,
        };
      }
      queuePlayout(event.pcm, event.gen, timing);
    });
    // The engine finished synthesising one sentence. That is not the reply
    // being over: more sentences may follow, and the phone is still playing.
    engine.on?.('speechDone', (event) => {
      ttsJobs.delete(event.ttsId);
      synthesisedPlayout(event.gen);
    });
    engine.on?.('hearing', (event) => dispatch({
      type: 'hearing',
      active: Boolean(event?.active),
      positionMs: event?.positionMs,
    }));
    engine.on?.('endOfSpeech', (event) => dispatch({
      type: 'endOfSpeech',
      eosMs: event?.eosMs,
      positionMs: event?.positionMs,
    }));
    engine.on?.('utteranceOpen', () => {
      dispatch({ type: 'hearing', active: true });
      dispatch({ type: 'userSpeaking' });
    });
    engine.on?.('earlyEnd', (event) => {
      // Hearing-aware engines announce the endpoint separately, so the settle
      // can overlap decode. Their text-bearing earlyEnd is not a second,
      // speculative turn; an engine without hearing still gets its head start.
      if (engine.reportsHearing) return;
      if (!allowSpeculativeTurns || call.phase !== 'listening' || turnAbort || speculative) return;
      void startTurn(event.text, { speculative: true });
    });
    engine.on?.('userSpeechStart', () => {
      if (speculative && !speculative.committed) {
        clearTimeout(speculative.timer);
        speculative.controller.abort();
        speculative = null;
      }
      dispatch({ type: 'userSpeechStart' });
    });
    // Endpointing outcomes the worker knows and the call must count: a final
    // it dropped as no-speech, and speech its playback echo gate refused. Both
    // stay out of the reducer, which has nothing to send for either.
    engine.on?.('noSpeechDrop', () => dispatch({ type: 'noSpeechDrop' }));
    engine.on?.('echoGated', (event) => dispatch({ type: 'echoGated', count: event?.count }));
    engine.on?.('error', (event) =>
      dispatch({
        type: 'error',
        code: event.code ?? 'engine_error',
        message: event.message ?? 'error',
        fatal: Boolean(event.fatal),
      }),
    );

    // The engine must be open before the phone is told it can be heard and
    // before any audio reaches it: for the local engine `open` takes a lease on
    // the shared worker and waits for its models (a cold worker took 17.9 s on a
    // live call, 2026-10-02) plus the `voice.open` acknowledgement. A call
    // created without it pushed PCM into an engine that never loaded a model, so
    // no transcription ever came back and every call idled out (M6 regression).
    // A failed open used to be swallowed, so the phone saw a live call that
    // never transcribed.
    const openEngine = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`The PC voice engine did not start within ${engineOpenTimeoutMs}ms.`));
      }, engineOpenTimeoutMs);
      timer.unref?.();
      Promise.resolve()
        .then(() => engine.open?.(session))
        .then(
          (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          (error) => {
            clearTimeout(timer);
            reject(error);
          },
        );
    });

    void openEngine()
      .then(() => {
        if (ended) return;
        engineReady = true;
        // What was said while the engine was opening is heard first, in order.
        // A call that was muted before it could hear keeps nothing: mute means
        // the microphone was off, whatever arrived.
        const held = earlyAudio.splice(0);
        earlyAudioBytes = 0;
        if (!call.muted) for (const frame of held) engine.pushAudio(frame);
        // The reducer owns the phase frames; `ready` says which engine answered.
        dispatch({
          type: 'ready',
          turnId: session.voiceSessionId,
          utteranceHoldMs: engine.reportsHearing ? utteranceSettleMs : utteranceHoldMs,
          utteranceSettleMs: engine.reportsHearing ? utteranceSettleMs : 0,
          reportsHearing: Boolean(engine.reportsHearing),
          continuationMs,
          ttsChunkWords: engine.ttsChunkWords,
        });
        sendFrame({ t: 'ready', engine: session.engine, resumeWindowMs: resumeTimeoutMs });
        log(`voice.engine open session=${session.voiceSessionId} afterMs=${now() - trace.startedAt}`);
      })
      .catch((error) => {
        const message = error?.message ?? 'The PC voice engine would not start.';
        // An engine that fails to open is a worker error by the time it gets
        // here; its words can carry a traceback, so only the size is logged.
        log(`voice.stream engine-open fail session=${session.voiceSessionId} reason=${redactedLogText(message)}`);
        sendFrame({
          t: 'error',
          code: 'engine_open_failed',
          message: 'The voice engine on your computer could not start.',
          fatal: true,
        });
        end('engine');
      });

    api.attach(firstWs, { first: true, protocolVersion });
    return api;
  }

  /** End every live call with one reason (a Gate restart, M7 task 7.2). */
  wss.endAll = (reason = 'gate-restart') => {
    for (const call of [...calls.values()]) call.end(reason);
  };
  if (callsEnabled) {
    const switchTimer = setInterval(() => {
      if (calls.size && callsEnabled() === false) wss.endAll('voice-disabled');
    }, switchPollMs);
    switchTimer.unref?.();
    wss.once('close', () => clearInterval(switchTimer));
  }

  return wss;
}
