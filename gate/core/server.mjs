import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { webCors } from './cors.mjs';
import { enableJsonCompression } from './http-compress.mjs';
import { sseHeaders, startSseKeepalive, createSseFrameTracker, KEEPALIVE_MS } from './sse.mjs';
import { loadCapabilities, describeKinds, resolveManifestInstances } from './capabilities/registry.mjs';
import { buildInstanceHandlers } from './capabilities/dispatch.mjs';
import { createRegistryMethods } from './capabilities/registry-methods.mjs';
import { createGatewayMethods } from './capabilities/gateway-methods.mjs';
import { createTerminalSessions } from './cli-environments/terminal.mjs';
import { createPtySessions, loadPtyRuntime } from './cli-environments/pty-terminal.mjs';
import { restoreGitDiscard } from './cli-environments/git-changes.mjs';
import { createChatModes } from './chat-modes.mjs';
import { createRemovedChats } from './removed-chats.mjs';
import { createCommandRunner, CommandError } from './commands/runner.mjs';
import { foldersFor } from './folders.mjs';
import { createWorkHandler, createSendGuard } from './routes/work.mjs';
import { createDesk } from './work/desk.mjs';
import { createCopies } from './work/copies.mjs';
import { createWorkspaceFiles, FilesError, MAX_UPLOAD_BYTES } from './workspace-files.mjs';
import { getSecret } from './capabilities/secrets.mjs';
import { buildManifest } from './manifest.mjs';
import { tailnetIpv4FromInterfaces } from './reachability.mjs';
import { createSerialReload, createDebouncedReload } from './serial-reload.mjs';
import { createSessionIndex, parseSessionIndexKey, sessionIndexKey } from './session-index.mjs';
import { createTurnJournal, GATE_RESTART_FRAME } from './turns/turn-journal.mjs';
import { toGatewaySession } from './cli-environments/backends/hermes.mjs';
import { ProviderStore } from './providers/store.mjs';
import { providerOffersModels } from './providers/health.mjs';
import { migrateLegacyProviders } from './providers/migrate-v1.mjs';
import { ProviderService } from './providers/service.mjs';
import { CredentialVault } from './credentials/vault.mjs';
import { createProviderAdapter } from './providers/factory.mjs';
import { createProviderRpc } from './providers/rpc.mjs';
import { OAuthManager } from './providers/oauth/refresh.mjs';
import { releaseOAuthProfiles } from './providers/oauth/profiles.mjs';
import { CliEnvironmentStore } from './cli-environments/store.mjs';
import { CliAdapterRegistry } from './cli-environments/adapter-registry.mjs';
import { CliEnvironmentService, chatEndpointForPort } from './cli-environments/supervisor.mjs';
import { createEnvironmentRpc, sanitizeEnvironment } from './cli-environments/rpc.mjs';
import { ACP_TOOLS, assertSafeProfileRecord, detectCodingTools, findToolPath, installCommandFor, inspectTool, isAcpTool, profileRecord } from './cli-environments/acp-tools.mjs';
import { createApprovalRpc } from './approvals/rpc.mjs';
import { QuestionService } from './questions/service.mjs';
import { createQuestionRpc } from './questions/rpc.mjs';
import { createDecisionLedger } from './approvals/decision-ledger.mjs';
import { ApprovalService } from './cli-environments/approvals.mjs';
import { createBackendManager } from './cli-environments/backend-manager.mjs';
import { createBotGroupStore, transcriptEntriesForSend } from './cli-environments/bot-groups.mjs';
import { createBackendRunStreams } from './cli-environments/backend-run-streams.mjs';
import { decodeBackendRunHandle, scopeBackendRunResponse, backendRunArchiveKey } from './cli-environments/backend-run-handle.mjs';
import { buildCliEnvironment } from './cli-environments/process-environment.mjs';
import { TokenStore } from './tokens.mjs';
import { PairingStore } from './pairing.mjs';
import { createDeviceStreams } from './device-streams.mjs';
import { DeviceTokenStore } from './device-tokens.mjs';
import { PushTokenStore } from './push-tokens.mjs';
import { createPushRpc } from './push-rpc.mjs';
import { createPushSend } from './push-send.mjs';
import { createPushNotifier, widgetSnapshot } from './push-notifier.mjs';
import { createVoiceRpc } from './voice/voice-rpc.mjs';
import { attachVoiceMediaSocket } from './voice/media-socket.mjs';
import { mirrorVoiceApprovals } from './voice/voice-approvals.mjs';
import { createVoiceAudit } from './voice/audit.mjs';
import { createVoiceHandoff, visibleVoiceHandoffMessage } from './voice/handoff.mjs';
import { LocalEngine, spawnVoiceWorker } from './voice/engines/local-engine.mjs';
import { createVoiceWorkerPool } from './voice/engines/worker-pool.mjs';
import { voicePaths, voiceStatus, readVoiceConfig, installVoice, uvRunner } from './voice/runtime.mjs';
import { runBackendTurn, modelReport } from './voice/turn-runner.mjs';
import { describeTurnFailure } from './voice/turn-failure.mjs';
import { createRoutineRegistry } from './scheduler/registry.mjs';
import { alertsDeviceId, createUsageAlerts } from './usage/alerts.mjs';
import { effortForTurn } from './usage/effort.mjs';
import { createGateUsageService } from './usage/wire.mjs';
import {
  findSessionEnvironment,
  locateVoiceThread,
  newVoiceCallTitle,
  resolveVoiceBackendScope,
  startVoiceBackendLease,
} from './voice/voice-backend.mjs';
import { ScriptedEngine, scriptedEngineEnabled } from './voice/engines/scripted-engine.mjs';
import { verifySignedAccessRequest, ReplayCache } from './signature.mjs';
import { handlePublicRoute } from './routes/public.mjs';
import { handlePairingPage } from './routes/pairing-page.mjs';
import { createRelayService } from './relay/service.mjs';
import { RELAY_MARK, RELAY_MARK_HEADER } from './relay/tunnel.mjs';
import { loadGateIdentity } from './gate-identity.mjs';
import { handleProviderRoute } from './routes/providers.mjs';
import { createAutomationStore } from './automations/store.mjs';
import { createAutomationSchedule } from './automations/schedule.mjs';
import { createAutomationRunner } from './automations/runner.mjs';
import { createAutomationTurns } from './automations/turns.mjs';
import {
  AUTOMATION_WRITE_SCOPES,
  createAutomationHandler,
  isAutomationRoute,
} from './routes/automations.mjs';
import { describeAuthFailure } from './auth-failure.mjs';
import { selectDefaultBackend, unresolvedBackendResponse } from './backend-resolution.mjs';
import {
  createBackendModelRouter,
  CATALOGUE_TTL_MS,
  CATALOGUE_STALE_MS,
  CATALOGUE_RESPONSE_TIMEOUT_MS,
  qualifiedModelId,
} from './backend-model-route.mjs';
import { createModelHealth, healthScopeId, modelHealthKey } from './model-health.mjs';
import { isModelFault } from './model-fault.mjs';
import { collectActivity, parseActivitySince, readActivitySessions } from './activity.mjs';
import { collectRoutines, routineBackends } from './routines.mjs';
import { createAlerts } from './alerts/service.mjs';
import { createBriefComposer } from './brief/brief.mjs';
import { ALERT_WRITE_SCOPES, createAlertHandler, isAlertRoute } from './routes/alerts.mjs';
import { createResults } from './results/service.mjs';
import { createResultsHandler, isResultsRoute, RESULTS_WRITE_SCOPES } from './routes/results.mjs';
import { createHeldActivity } from './activity-held.mjs';
import { createPcHealth } from './pc-health.mjs';
import { createMadeToday } from './made-today.mjs';
import { curateModels } from './model-curation.mjs';
import { backendUpstreamRefusal } from './upstream-refusal.mjs';
import * as openaiFlavor from '../flavors/openai.mjs';
import * as anthropicFlavor from '../flavors/anthropic.mjs';

const FLAVOR_MODULES = { openai: openaiFlavor, anthropic: anthropicFlavor };

// Authenticated routes get a generous body cap because chat turns can carry
// base64 images.
const AUTH_MAX_BODY_BYTES = 64 * 1024 * 1024;
const SESSION_PATCH_MAX_BYTES = 200 * 1024;
/** The calls that read or write one Bot's own record, not its chats. */
const BOT_RECORD_METHODS = new Set(['getBot', 'getBotMemory', 'setBotMemory']);

// A phone that names its turn can detach from it: a backgrounded app has its
// socket suspended or killed by Android, which says nothing about the turn
// still running on the Gate. A close is therefore NOT a cancel and NOT a
// countdown - it is a subscriber going away (docs/design/durable-turns.md 3.4).
// A detached turn ends only when it finishes, when the phone says Stop, when it
// goes quiet for this long, or at the twelve-hour safety ceiling below. A tool
// that takes twenty minutes is working, not hanging - but only for as long as it
// keeps saying so: its progress frames re-arm the stall clock like any other
// event, so a tool card nobody ever closes cannot pin a turn open forever.
const TURN_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const DEFAULT_DETACHED_TURN_MAX_MS = 12 * 60 * 60 * 1000;
// Node holds a timer's delay in a signed 32-bit integer: anything larger is
// replaced with 1 ms (it warns and fires at once). A ceiling read from the
// environment is therefore bounded here, at the timer that arms it — an
// operator asking for a ceiling longer than a timer can express must not get
// the opposite, every detached turn ended the moment the phone left.
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
const DEFAULT_DETACHED_STALL_MS = 30 * 60 * 1000;
// How many turns one caller may leave running unseen. A runaway guard, not a
// reaper: past it a NEW detach is refused (with a log line) and the turn keeps
// streaming attached, because the alternative - reading the ninth close as a
// Stop - killed a turn the operator had asked for and was told nothing about.
const DEFAULT_DETACHED_TURN_LIMIT = 256;
// A vendor that accepts the request and never answers would otherwise hold it
// for undici's default forever. This bounds the wait for RESPONSE HEADERS
// only: a slow stream keeps streaming for as long as it is making progress.
const DEFAULT_UPSTREAM_HEADERS_TIMEOUT_MS = 120 * 1000;
// How long one RPC method may run before the Gate answers 504. Streaming
// routes are not this bound — they end when the client leaves or the stream
// does. `voice.install` can take minutes, so this is generous; a handler that
// never settles is not.
const DEFAULT_RPC_HANDLER_TIMEOUT_MS = 10 * 60 * 1000;
// The same vendor one step further on. Once the headers are in the header
// watchdog is cleared and `reader.read()` has no deadline of its own, so a
// vendor that sends 200 and then goes silent holds the vendor socket, the
// phone's socket, the in-flight turn and the journal record for the life of the
// process -- while the 15 s keepalive keeps telling the phone the turn is alive.
// Only silence is bounded: a stream that keeps producing is a thinking model, and
// it is never cut off for being slow.
const DEFAULT_UPSTREAM_IDLE_TIMEOUT_MS = 120 * 1000;
// Provider states the operator has to fix, not faults a turn ran into: a
// disabled provider, a provider with no key and a stored key this machine
// cannot decrypt are all answered 409, and none of them says anything about
// whether the provider can complete a turn — so none of them is recorded as a
// chat outcome either. Reported as 502 they read as a vendor that was tried and
// failed, and the readiness they wrote was a verdict on a provider nobody asked.
const CONFIGURATION_ERROR_CODES = new Set(['disabled', 'missing_credentials', 'credential_unreadable']);
// How long a burst of chat outcomes is allowed to wait before the manifest is
// rebuilt to match. Injected so the tests do not have to wait a real second.
const DEFAULT_OUTCOME_RELOAD_DELAY_MS = 1000;
// The Gate's own copy of a session list, and the bounds around it
// (session-index.mjs, hermes.mjs). A Hermes list is answered from the copy and
// refilled in the background, because the read it saves is one that measured
// 3-38 s against a 6.2 GB `state.db` on 2026-10-01. A screen waits
// DEFAULT_SESSION_READ_BOUND_MS for that refill — the same 30 s the read bound
// has always been — while the refill itself is given the long bound a cold read
// needs to finish at all, and the copy is refilled once it is older than
// DEFAULT_SESSION_INDEX_STALE_MS. Injected so a test can watch each one fire in
// milliseconds.
const DEFAULT_SESSION_READ_BOUND_MS = 30_000;
const DEFAULT_SESSION_REFRESH_TIMEOUT_MS = 180_000;
const DEFAULT_SESSION_INDEX_STALE_MS = 30_000;
/**
 * The `source` the app recognises a thread of its own by
 * (`APP_SESSION_SOURCE`, src/lib/gateway/messages.ts). Named here because the
 * copy states it on rows nothing has measured — see `createGateSessionIndex`.
 */
const APP_SESSION_SOURCE = 'api_server';
// How long one attached environment gets in the scope-less session-id sweep
// before it counts as "not here". Generous next to the ~0.1 s a warm
// `GET /api/sessions/{id}` takes and next to the 3-38 s a whole Hermes
// catalogue costs, while still keeping a wedged environment from holding a
// thread tap open. Injected so a test can watch it fire in milliseconds.
const DEFAULT_SESSION_LOOKUP_BOUND_MS = 8_000;
// How long a shutdown waits for the copy's coalesced write to land before it
// stops caring. The write is a small JSON file, so this is only reached by a
// filesystem that has stopped answering.
const DEFAULT_SESSION_INDEX_FLUSH_MS = 2_000;
// What a caller sees when the copy is empty AND the refill is still running.
// The read is not abandoned — it keeps going and fills the copy — so the honest
// answer names that rather than reporting a failure the operator cannot act on.
const SESSION_LIST_SLOW_MESSAGE = 'Hermes is slow to list sessions right now. The Gate is still reading them in the background - try again in a moment.';

/** The caller's turn id, or null when it sent none (or an unusable one). */
function readTurnId(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' && TURN_ID_PATTERN.test(raw) ? raw : null;
}

/** What a stream race yields once the client is gone, so `next.done` stays a real result. */
const CLOSED_STREAM = Object.freeze({ closed: true, done: true, value: undefined });

/** The turn to send onward. A native session already holds the history. */
function lastUserText(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== 'user') continue;
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map((part) => part?.text ?? '').join('');
  }
  return '';
}

/**
 * The image parts of the last user message, in the OpenAI shape the provider
 * path already forwards verbatim.
 *
 * `lastUserText` reduces a content array to its text, so an `image_url` part
 * contributed `''` and the caption alone was what the backend was asked: the
 * model answered a picture it was never shown, with nothing anywhere saying so.
 * Read from the same message `lastUserText` reads, so a question asked later in
 * a thread never inherits an earlier turn's attachment. Null when it carries
 * none, so a text-only turn is unchanged.
 */
function lastUserImages(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== 'user') continue;
    const images = (Array.isArray(message.content) ? message.content : [])
      .filter((part) => part?.type === 'image_url' && typeof part.image_url?.url === 'string')
      .map((part) => ({ type: 'image_url', image_url: { url: part.image_url.url } }));
    return images.length > 0 ? images : null;
  }
  return null;
}

/** File content parts attached to the latest user turn only. */
function lastUserFiles(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== 'user') continue;
    const files = (Array.isArray(message.content) ? message.content : [])
      .filter((part) =>
        part?.type === 'file' &&
        typeof part.file?.filename === 'string' &&
        typeof part.file?.file_data === 'string' &&
        part.file.file_data.length > 0,
      )
      .map((part) => ({
        type: 'file',
        file: { filename: part.file.filename, file_data: part.file.file_data },
      }));
    return files.length > 0 ? files : null;
  }
  return null;
}

/** How the Gate says it ended a turn itself, per reason (design 3.4). */
const GATE_STOP_FRAMES = {
  stalled: {
    code: 'turn_stalled',
    message: 'The backend stopped producing anything, so the Gate ended this turn.',
  },
  max_age: {
    code: 'turn_max_age',
    message: 'This turn ran past the Gate\'s ceiling, so the Gate ended it.',
  },
};

/**
 * How many of one caller's turns are running with nobody watching them.
 *
 * Per caller, because the count is about one phone's behaviour: a second phone
 * leaving mid-turn says nothing about what the first one may still have in
 * flight.
 */
function detachedTurnCount(inFlightTurns, callerId) {
  let count = 0;
  for (const entry of inFlightTurns.values()) {
    if (entry.detached && entry.callerId === callerId) count += 1;
  }
  return count;
}

/**
 * Replay a journalled turn into a response and then follow it live.
 *
 * One implementation for two callers: the phone re-attaching at
 * `/v1/turns/{id}/events?after=<seq>`, and a retry of a send the Gate already
 * accepted, which must not run a second turn (design 3.3). The frames are the
 * ones the live stream carried, so the app's existing stream parser reads a
 * replay with no new code.
 *
 * Answers false without touching the response when this caller has no such
 * turn, which is the caller's cue to write its own 404.
 */
async function replayTurnStream(journal, callerId, turnId, res, {
  after = 0,
  keepaliveIntervalMs,
  headers = {},
} = {}) {
  const known = await journal.get(callerId, turnId);
  if (!known) return false;
  res.writeHead(200, sseHeaders({
    ...headers,
    // The same header a live turn answers with, so the phone knows which thread
    // this stream belongs to without reading a body.
    ...(safeHeaderValue(known.sessionId) ? { 'X-Versutus-Session-Id': known.sessionId } : {}),
  }));
  // The heartbeat stops itself on the response's own close/finish, which is what
  // a finished turn and a phone that walked away both produce.
  startSseKeepalive(res, { intervalMs: keepaliveIntervalMs });
  let ended = false;
  let unsubscribe = () => {};
  // The last frame a replay carried: a turn that was recovered after a Gate
  // restart ends on the restart error frame, and must not then be given the
  // `[DONE]` that means "complete".
  let lastFrame = null;
  // The phone leaving a replay releases the subscription and touches nothing
  // else: the turn keeps running, and the journal is there to replay again.
  res.on('close', () => { ended = true; unsubscribe(); });
  unsubscribe = await journal.subscribe(callerId, turnId, after, (event) => {
    if (ended) return;
    if (!event) {
      ended = true;
      // Same ending `finishStream` gives a turn that was still attached when the
      // Gate went down: the error frame is the last thing the phone sees, and a
      // `[DONE]` after a half answer would finalise it as a success.
      if (known.reason !== 'gate_restart' && lastFrame !== GATE_RESTART_FRAME) {
        res.write('data: [DONE]\n\n');
      }
      res.end();
      return;
    }
    lastFrame = event.data;
    res.write(`id: ${event.seq}\ndata: ${event.data}\n\n`);
  });
  // A phone that left while the replay was still reading the file would
  // otherwise hold a subscription nothing will ever release.
  if (ended) unsubscribe();
  return true;
}

/**
 * Bind a named turn to the Gate rather than to this HTTP request.
 *
 * Shared by the native-environment path and the Gate's own provider path so
 * the detach policy exists once (design 3.4): closing the phone is a
 * subscriber going away, Stop / a stall / the ceiling / a restart are the only
 * things that end the turn, and every frame is journalled as it happens. An
 * unnamed request (no turn id) keeps the old meaning of a close.
 *
 * Does not write the status line — the caller does, once it knows it is
 * streaming. A request that loses the `turn_exists` race is answered as a
 * replay and this returns `{ replayed: true }`.
 */
async function bindDurableTurn(res, {
  callerId = 'anonymous',
  turnId = null,
  sessionId = null,
  backendId = null,
  botId = null,
  model = null,
  effort = null,
  inFlightTurns,
  journal = null,
  keepaliveIntervalMs,
  detachedTurnMaxMs = DEFAULT_DETACHED_TURN_MAX_MS,
  detachedStallMs = DEFAULT_DETACHED_STALL_MS,
  detachedTurnLimit = DEFAULT_DETACHED_TURN_LIMIT,
  onGateStopped = null,
  cancelOnClose = false,
} = {}) {
  const key = turnId && inFlightTurns ? `${callerId}:${turnId}` : null;

  // A response that closes before we finish is a subscriber walking away (a
  // locked screen, a lost network, the app being killed) — not the turn
  // failing. `res.end()` is only ever called from `finishStream`, so any
  // 'close' observed before that point is premature.
  let clientDisconnected = false;

  // Every frame leaves through here: recorded first, then written to the phone
  // if it is still listening. That is the whole durability contract — a replay
  // carries exactly what the live stream carried, in the same order.
  //
  // The turn's journal is opened BEFORE the status line, so a request that
  // finds the turn id already running can still answer as a replay of it
  // instead of taking its record over.
  let journalTurn = null;
  if (journal && turnId) {
    try {
      journalTurn = journal.begin({
        callerId, turnId, sessionId, backendId, botId, model,
        ...(typeof effort === 'string' && effort ? { effort } : {}),
      });
    } catch (error) {
      if (error?.code !== 'turn_exists') throw error;
      // Two requests both found this id unused and then both started one
      // (design 3.3): a retry is never a second turn, so this one becomes a
      // subscriber of the turn already running, exactly as a retry over HTTP is.
      await replayTurnStream(journal, callerId, turnId, res, {
        after: 0,
        keepaliveIntervalMs,
        headers: { 'X-Versutus-Turn-Resumed': '1' },
      });
      return { replayed: true };
    }
  }

  const emit = (data) => {
    try {
      journalTurn?.append(data);
    } catch {
      // The journal already swallows its own faults; this is the belt to that
      // braces, because a live reply is worth more than its record.
    }
    if (!clientDisconnected && !res.writableEnded && !res.destroyed) {
      res.write(`data: ${data}\n\n`);
    }
    // Every frame is a sign of life, so the stall watchdog is measured from the
    // last one rather than from the moment the phone left: a turn that keeps
    // streaming is working, however long it takes.
    if (turn?.detached) armStall();
  };

  const controller = new AbortController();
  const turn = key
    ? {
      key,
      callerId,
      controller,
      startedAt: Date.now(),
      detached: false,
      finished: false,
      stallTimer: null,
      ageTimer: null,
      endedBy: null,
    }
    : null;

  function clearDetachTimers() {
    if (!turn) return;
    if (turn.stallTimer) clearTimeout(turn.stallTimer);
    if (turn.ageTimer) clearTimeout(turn.ageTimer);
    turn.stallTimer = null;
    turn.ageTimer = null;
  }

  /**
   * Close the turn's journal with the one status that describes how it ended,
   * and release the map entry Stop finds it through. Called from every ending,
   * and idempotent: the first ending is the true one.
   */
  function endTurn(status, detail) {
    if (!turn || turn.finished) return;
    turn.finished = true;
    clearDetachTimers();
    try {
      journalTurn?.finish(status, detail);
    } catch {
      // As above: the record is worth less than the reply.
    }
    // Only the turn that owns the key may release it: a turn that outlived a
    // close() that cleared the map must not evict an entry its Stop is found
    // through.
    if (inFlightTurns.get(turn.key) === turn) inFlightTurns.delete(turn.key);
  }

  const sessionHeaders = safeHeaderValue(sessionId) ? { 'X-Versutus-Session-Id': sessionId } : {};

  /**
   * End the phone's HTTP stream. A restart omits `[DONE]` so the half answer
   * cannot look finished. Marks the subscriber gone so a later emit cannot
   * write after `end` (and throw) while upstream abort is still unwinding.
   */
  function finishStream() {
    if (clientDisconnected || res.destroyed || res.writableEnded) {
      clientDisconnected = true;
      return;
    }
    if (!res.headersSent) {
      clientDisconnected = true;
      return;
    }
    // A restart ends the stream with its error frame and NO terminator: the
    // phone's stream parser reads `[DONE]` as "this reply is complete", and
    // finalising a half answer — tool cards and all — as a finished one is
    // exactly what a restart must not do.
    if (turn?.endedBy !== 'gate_restart') res.write('data: [DONE]\n\n');
    res.end();
    clientDisconnected = true;
  }

  /**
   * The Gate ending a turn itself: a stall, the safety ceiling, or a restart.
   *
   * Recorded, told to the phone, pushed (a phone that walked away is the only
   * one that needs telling) and only then aborted — in that order, so a turn
   * that ends this way is never a turn that ends as a success.
   */
  function endByGate(reason) {
    if (!turn || turn.finished) return;
    turn.endedBy = reason;
    // The frame is journalled BEFORE the turn is closed: a closed journal entry
    // takes no more events, so a frame written after `endTurn` would reach the
    // attached phone only, and a follower or a later replay would end on `[DONE]`
    // with the half answer looking finished.
    //
    // Provider turns write SSE headers only once the vendor answers, so a
    // restart before that would otherwise `res.write` under the JSON
    // Content-Type the request handler set. Open the stream first.
    if (!res.headersSent && !res.destroyed) {
      res.writeHead(200, sseHeaders(sessionHeaders));
    }
    if (reason === 'gate_restart') emit(GATE_RESTART_FRAME);
    else emit(JSON.stringify({ error: GATE_STOP_FRAMES[reason] }));
    endTurn('interrupted', { reason });
    onGateStopped?.({ reason, turnId, sessionId, botId });
    // Release the phone before aborting upstream work. Otherwise `server.close()`
    // waits on this request until the vendor notices the abort — a silent
    // vendor would hold a restart open, and a slow one would hold it for the
    // rest of the body.
    finishStream();
    controller.abort();
  }

  /**
   * The stall watchdog, re-armed by every event this turn produces.
   *
   * A long tool is kept off the clock by its progress, not by the mere fact that
   * it is open: `onToolCall` calls in here like any other frame, so a tool that
   * starts and then never reports again (a wedged CLI, a card the backend
   * forgets to close) runs out the same bound as a silent model. Freezing the
   * clock while a tool was open would have handed the only unbounded case -
   * a tool that never ends - the one bound there is.
   */
  function armStall() {
    if (!turn || turn.finished) return;
    if (turn.stallTimer) clearTimeout(turn.stallTimer);
    turn.stallTimer = setTimeout(() => endByGate('stalled'), detachedStallMs);
    turn.stallTimer.unref?.();
  }

  function armCeiling() {
    if (!turn || turn.finished || turn.ageTimer) return;
    // The ceiling runs from the moment the phone left, for the full bound. How
    // long the turn had already been running attached says nothing about whether
    // it is still working — the old arithmetic took that as the remaining budget
    // and killed a healthy turn the instant its socket closed.
    turn.ageTimer = setTimeout(
      () => endByGate('max_age'),
      Math.min(detachedTurnMaxMs, MAX_TIMER_DELAY_MS),
    );
    turn.ageTimer.unref?.();
  }

  if (turn) {
    turn.endByGate = endByGate;
    inFlightTurns.set(key, turn);
  }
  res.on('close', () => {
    clientDisconnected = true;
    if (cancelOnClose && !turn?.finished) {
      controller.abort();
      return;
    }
    if (!turn) {
      // A client that walks away from an unnamed turn must also stop the
      // upstream turn, or the request keeps streaming into a socket nobody is
      // reading.
      controller.abort();
      return;
    }
    // Node emits `close` after `finish` on a normal completion, so a turn that
    // already ran to its end reaches this handler too; and a Stop has already
    // ended it. Neither is a detach.
    if (turn.finished || turn.detached || controller.signal.aborted) return;
    // The runaway guard, per caller. Past it a NEW detach is refused and the
    // turn keeps running: reading this close as the Stop it used to be killed a
    // turn the operator had asked for, and told them nothing at all.
    const unseen = detachedTurnCount(inFlightTurns, callerId);
    if (unseen >= detachedTurnLimit) {
      console.warn(
        `Refusing to detach turn ${turnId}: ${unseen} of this caller's turns are already running unseen.`,
      );
      return;
    }
    // No wall-clock countdown starts here and nothing is cancelled: from this
    // point the turn is only reachable through the journal.
    turn.detached = true;
    armStall();
    armCeiling();
  });

  return {
    replayed: false,
    get clientDisconnected() { return clientDisconnected; },
    turn,
    controller,
    journalTurn,
    emit,
    endTurn,
    endByGate,
    armStall,
    sessionHeaders,
    finishStream,
  };
}

/**
 * A spent plan borrows the last cached reset when the failure itself named
 * none. Peek never starts a read: a turn that already failed must not wait
 * on another plan reader.
 */
function annotateQuotaReset(failure, peek) {
  if (!failure || failure.code !== 'backend_quota' || failure.resetsAt || !failure.planId) return failure;
  let body = null;
  try {
    body = typeof peek === 'function' ? peek() : null;
  } catch {
    body = null;
  }
  const plan = Array.isArray(body?.plans)
    ? body.plans.find((row) => row?.id === failure.planId && row?.state === 'ok')
    : null;
  const limit = Array.isArray(plan?.limits)
    ? plan.limits.find((row) => row?.out === true && typeof row.resetsAt === 'string' && Number.isFinite(Date.parse(row.resetsAt)))
    : null;
  if (!limit) return failure;
  return { ...failure, resetsAt: new Date(limit.resetsAt).toISOString() };
}

/**
 * Relay a native-environment turn as OpenAI-shaped SSE, through the one turn
 * runner typed and spoken turns share. The runner reports deltas, tool calls
 * and the model that ran; this writer only shapes them onto the wire and adds
 * the empty-turn guarantee.
 *
 * A turn that named itself belongs to the Gate, not to this request (design
 * section 2). So every frame is journalled as it happens, and closing the phone
 * is a subscriber going away rather than a cancel: the turn finishes here and
 * the answer reaches the phone as a push, or as a replay it asks for later. An
 * unnamed turn (every client before the turn-id header existed) keeps the old
 * meaning of a close, because a turn nobody can name is a turn nobody can find
 * again.
 */
async function streamBackendTurn(backend, sessionId, { text, model, images, files, effort }, res, {
  callerId = 'anonymous',
  turnId = null,
  backendId = null,
  botId = null,
  modelLabel = null,
  inFlightTurns,
  journal = null,
  keepaliveIntervalMs,
  detachedTurnMaxMs = DEFAULT_DETACHED_TURN_MAX_MS,
  detachedStallMs = DEFAULT_DETACHED_STALL_MS,
  detachedTurnLimit = DEFAULT_DETACHED_TURN_LIMIT,
  // How this turn's verdict reaches the model-health table, and under which
  // qualifier (see createGate). Optional: a caller with no table to write
  // passes neither and the turn is scored by nobody.
  recordOutcome,
  healthKey,
  onGateStopped = null,
  voiceGate = null,
  handoff = null,
  peekUsage = null,
} = {}) {
  const durable = await bindDurableTurn(res, {
    callerId,
    turnId,
    sessionId,
    backendId,
    botId,
    model: modelLabel,
    ...(effort ? { effort } : {}),
    inFlightTurns,
    journal,
    keepaliveIntervalMs,
    detachedTurnMaxMs,
    detachedStallMs,
    detachedTurnLimit,
    onGateStopped,
    cancelOnClose: Boolean(voiceGate),
  });
  if (durable.replayed) return null;

  res.writeHead(200, sseHeaders({
    // The streamed turn is the only chat answer that carries no body to read
    // the session out of, so a phone with no session of its own would open a
    // new one every turn and lose the thread.
    ...(safeHeaderValue(sessionId) ? { 'X-Versutus-Session-Id': sessionId } : {}),
  }));
  const stopKeepalive = startSseKeepalive(res, { intervalMs: keepaliveIntervalMs });
  const { emit, controller, turn, journalTurn, endTurn, armStall } = durable;

  // The reply text so far (capped): what this turn's verdict is judged by. The
  // push carries the journal's own assembled text instead (design 3.6).
  let collected = '';
  const collectDelta = (delta) => {
    if (typeof delta !== 'string' || !delta) return;
    if (collected.length >= 2000) return;
    collected += delta.slice(0, 2000 - collected.length);
  };

  let stopped = false;
  const mirror = voiceGate && mirrorVoiceApprovals({
    ...voiceGate, sessionId, backendId, signal: controller.signal,
    onApproval: (approval) => emit(JSON.stringify({
      choices: [], voiceApproval: { t: 'approval', turnId: turnId ?? sessionId, ...approval },
    })),
  });
  try {
    const scope = { backend, environmentId: backendId, botId, sessionId };
    const send = (input, includesHandoff) => runBackendTurn(backend, sessionId, {
      text: input, model, images, files, ...(effort ? { effort } : {}),
    }, {
      signal: controller.signal,
      onDelta: collectDelta,
      includesHandoff,
      ...(voiceGate ? {
        source: 'voice',
        voiceGate,
        voiceDeviceId: voiceGate.deviceId,
        onApproval: mirror.open,
      } : {}),
      // Tool frames are progress the Gate can see, so they re-arm the stall
      // watchdog exactly as a delta does (design 3.4).
      onToolCall: () => {
        if (turn?.detached) armStall();
      },
      // Raw OpenAI-shaped payloads, relayed verbatim so a frame the runner
      // cannot read is still forwarded rather than dropped — and journalled.
      onChunk: (data) => emit(data),
    });
    const successful = (result) => result?.hasContent && !result.aborted && !controller.signal.aborted;
    const outcome = handoff && !voiceGate
      ? await handoff.sendTyped(scope, text, send, (result) => successful(result) && !backendUpstreamRefusal(collected), {
        isCancelled: () => controller.signal.aborted,
      })
      : await send(text);
    const { hasContent, report, aborted } = outcome ?? { hasContent: false, report: {}, aborted: true };

    // An aborted turn came back empty BECAUSE it was stopped, and `empty_turn`
    // is the phone's verdict that nothing answered. The runner reports an abort
    // as contentless (turn-runner's ABORTED_OUTCOME), so without this a turn the
    // caller itself ended — Stop, which cancels over /v1/chat/cancel while the
    // socket is deliberately still open — arrives as "The backend completed the
    // turn with no assistant content.", which the app raises as a
    // streamError before it checks its own abort and shows as "The model did
    // not answer", with advice to pick another model. The caller stopped it, so
    // the only thing left to say is that the stream is over.
    stopped = aborted === true || controller.signal.aborted;

    // What this turn says about the model. Nothing is recorded for a turn the
    // caller ended or walked away from — Stop, a dropped phone, or the Gate's
    // own bound on an unseen turn are the caller's business, not evidence
    // about the model. A refusal or an empty turn is a failure; an answer
    // clears it.
    if (!stopped && !durable.clientDisconnected) recordOutcome?.(healthKey, { text: collected, hasContent });

    // Same truth the non-streaming path reports: which model actually ran.
    if (report.model) emit(JSON.stringify({ ...report, choices: [] }));

    if (!stopped && !hasContent) {
      // The backend reported the turn as done, but nothing came back that
      // the user could see — a clean [DONE] here would render as a silent
      // empty bubble with no indication anything went wrong.
      const error = { message: 'The backend completed the turn with no assistant content.', code: 'empty_turn' };
      emit(JSON.stringify({ error }));
      endTurn('failed', { error });
    } else if (!stopped) {
      endTurn('done');
    }
  } catch (error) {
    // Same truth as above, from the other direction: an abort that surfaced as
    // a throw is still the caller's stop, not a backend failure to report.
    if (!controller.signal.aborted) {
      // A throw is where the app's turns actually end: it always streams, so a
      // backend that refuses a turn outright (non-2xx, 429, 5xx, a stall) never
      // reaches the outcome recorded above and would otherwise never be scored.
      const named = typeof error?.code === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(error.code)
        ? error.code : 'backend_error';
      // A backend that is signed out, or one whose plan is spent, is the one
      // failure the operator can fix from the sentence alone — so the Gate names
      // it exactly as a call does (voice/turn-failure.mjs), and the CLI's own
      // words ride behind as `details`. Every other ending keeps the backend's
      // text, which is the only account of it anyone has.
      const failure = annotateQuotaReset(
        describeTurnFailure(error, { backend: backend?.kind ?? backendId ?? undefined }),
        peekUsage,
      );
      const actionable = failure.code === 'backend_signed_out' || failure.code === 'backend_quota';
      const ending = {
        message: actionable ? failure.message : error.message,
        code: actionable ? failure.code : named,
        ...(actionable && failure.details ? { details: failure.details } : {}),
        ...(failure.code === 'backend_quota' && failure.planId ? { planId: failure.planId } : {}),
        ...(failure.code === 'backend_quota' && failure.resetsAt ? { resetsAt: failure.resetsAt } : {}),
      };
      if (!durable.clientDisconnected) {
        recordOutcome?.(healthKey, { reason: error?.message, error });
      }
      // The frame is journalled however the request ended: a phone that was away
      // when this turn failed must still be told so when it replays the turn, or
      // the replay ends on a clean [DONE] over a half answer. `emit` guards the
      // socket write with `clientDisconnected` itself, so this reaches the event
      // log and the attached phone, and nothing else. Only the model-health
      // verdict needs the caller to have been there to see the failure.
      emit(JSON.stringify({ error: ending }));
      endTurn('failed', { error: ending });
    }
  } finally {
    // Every other ending is recorded by the code that caused it (Stop through
    // the cancel route, a Gate ending through endByGate). A named turn still
    // open here was stopped by the phone.
    if (turn && !turn.finished && (stopped || controller.signal.aborted)) endTurn('cancelled');
    mirror?.close();
    stopKeepalive();
    durable.finishStream();
  }
  // An aborted turn never earned a notice, however much text it had already
  // streamed: the phone asked it to stop. A detached turn that ran to its end
  // has an answer, and this is the only way that answer can reach the phone —
  // as the journal's own text, not a 2000-character sample of it.
  const reply = journalTurn ? journalTurn.text : collected;
  return controller.signal.aborted || !reply ? null : reply;
}

/**
 * Whether a value can be written into a response header at all.
 *
 * A session id can arrive from the client, and Node throws ERR_INVALID_CHAR
 * from inside writeHead for a value carrying a newline — an unhandled throw in
 * the middle of opening a stream.
 */
function safeHeaderValue(value) {
  return typeof value === 'string' && /^[\t -~\x80-\xff]{1,512}$/.test(value);
}

/**
 * Whether a device grant's recorded scopes allow an action. What a token was
 * issued with is the whole grant — a grant that names no scope is a grant of
 * nothing — and the Gate issues no wildcard of its own, so a route asks for
 * its scope by name.
 */
function grantHasScope(scopes, scope) {
  return Array.isArray(scopes) && scopes.includes(scope);
}

/**
 * What a device grant must name to act, route by route. The shell was the
 * first route a scope had to decide; every route that spawns or mutates is
 * listed here with the scope it needs, and one check below refuses a grant
 * that does not name it with the same envelope. Reads are not listed — they
 * stay caller-scoped — and the Gate's own token carries no device grant, so
 * it stays the operator's unrestricted credential.
 */
const commandRead = /^\/v1\/commands\/runs(?:\/((?:[a-zA-Z0-9_:-]|%3[Aa]){1,128}))?$/;
const commandWrite = /^\/v1\/commands\/runs(?:\/((?:[a-zA-Z0-9_:-]|%3[Aa]){1,128})\/stop)?$/;
const DEVICE_ACT_SCOPES = [
  { method: 'GET', path: commandRead, scope: 'terminal:use', action: 'run a command' },
  { method: 'POST', path: commandWrite, scope: 'terminal:use', action: 'run a command' },
  { method: 'GET', path: /^\/v1\/terminal\/stream$/, scope: 'terminal:use', action: 'open a shell' },
  // A shell that waits is still a shell: finding and ending one ask the same.
  { method: 'GET', path: /^\/v1\/terminal\/sessions$/, scope: 'terminal:use', action: 'open a shell' },
  { method: 'POST', path: /^\/v1\/terminal\/close$/, scope: 'terminal:use', action: 'open a shell' },
  // Files in the agents' folders: a phone that may open a shell can already
  // read and write them, so the same grant covers it (workspace-files.mjs).
  // What the PC is busy with: a shell could read it.
  { method: 'GET', path: /^\/v1\/system\/health$/, scope: 'terminal:use', action: 'open a shell' },
  { method: 'GET', path: /^\/v1\/folders$/, scope: 'terminal:use', action: 'open a shell' },
  { method: 'PUT', path: /^\/v1\/folders$/, scope: 'terminal:use', action: 'open a shell' },
  { method: 'PUT', path: /^\/v1\/folders\/[^/]+$/, scope: 'terminal:use', action: 'open a shell' },
  { method: 'POST', path: /^\/v1\/folders\/[^/]+\/files$/, scope: 'terminal:use', action: 'open a shell' },
  { method: 'GET', path: /^\/v1\/files\/(?:roots|list|read|recent)$/, scope: 'terminal:use', action: 'open a shell' },
  { method: 'PUT', path: /^\/v1\/files\/write$/, scope: 'terminal:use', action: 'open a shell' },
  // Discarding an agent's changes writes in its folder, as Files does.
  { method: 'POST', path: /^\/v1\/sessions\/[^/]+\/changes\/(?:discard|restore)$/, scope: 'terminal:use', action: 'open a shell' },
  // Auto lets an agent run commands unasked, which is what a shell can do.
  { method: 'PUT', path: /^\/v1\/sessions\/[^/]+\/mode$/, scope: 'terminal:use', action: 'open a shell' },
  { method: 'POST', path: /^\/v1\/chat\/completions$/, scope: 'chat:send', action: 'send a chat turn' },
  { method: 'POST', path: /^\/p\/[^/]+\/v1\/chat\/completions$/, scope: 'chat:send', action: 'send a chat turn' },
  { method: 'POST', path: /^\/v1\/runs$/, scope: 'runs:start', action: 'start a run' },
  { method: 'POST', path: /^\/v1\/runs\/[^/]+\/stop$/, scope: 'runs:start', action: 'stop a run' },
  { method: 'POST', path: /^\/v1\/runs\/[^/]+\/approval$/, scope: 'runs:start', action: 'decide a run approval' },
  { method: 'POST', path: /^\/v1\/environments\/tools\/[^/]+$/, scope: 'environments:manage', action: 'connect a coding tool' },
  { method: 'POST', path: /^\/v1\/environments\/[^/]+\/runs$/, scope: 'runs:start', action: 'start a run' },
  { method: 'POST', path: /^\/v1\/environments\/[^/]+\/runs\/[^/]+\/cancel$/, scope: 'runs:start', action: 'cancel a run' },
  { method: 'POST', path: /^\/v1\/environments\/[^/]+\/runs\/[^/]+\/approve$/, scope: 'runs:start', action: 'decide a run approval' },
  { method: 'POST', path: /^\/v1\/sessions$/, scope: 'sessions:manage', action: 'create a session' },
  { method: 'POST', path: /^\/v1\/sessions\/[^/]+\/copy$/, scope: 'sessions:manage', action: 'create a session' },
  { method: 'DELETE', path: /^\/v1\/sessions\/[^/]+$/, scope: 'sessions:manage', action: 'delete a session' },
  // Bots: provisioning, editing, a mention handoff, and every act on a room —
  // a room's creation, rename, disband, membership and the message that makes
  // every member speak. The app's New Agent sheet and group panes are those
  // callers; a Bot's memory travels by RPC method instead (bots.memory.write).
  { method: 'POST', path: /^\/v1\/bots$/, scope: 'bots:manage', action: 'create a Bot' },
  { method: 'PATCH', path: /^\/v1\/bots\/[^/]+$/, scope: 'bots:manage', action: 'edit a Bot' },
  { method: 'POST', path: /^\/v1\/bots\/handoff$/, scope: 'bots:manage', action: 'hand a message to a Bot' },
  { method: 'POST', path: /^\/v1\/bot-groups$/, scope: 'bots:manage', action: 'create a Bot group' },
  { method: 'PATCH', path: /^\/v1\/bot-groups\/[^/]+$/, scope: 'bots:manage', action: 'edit a Bot group' },
  { method: 'DELETE', path: /^\/v1\/bot-groups\/[^/]+$/, scope: 'bots:manage', action: 'disband a Bot group' },
  { method: 'POST', path: /^\/v1\/bot-groups\/[^/]+\/leave$/, scope: 'bots:manage', action: 'leave a Bot group' },
  { method: 'POST', path: /^\/v1\/bot-groups\/[^/]+\/messages$/, scope: 'bots:manage', action: 'send a message to a Bot group' },
  // Routines: the Routines pane speaks these, and the RPC table below asks the
  // same scope of the same acts by method name.
  { method: 'POST', path: /^\/v1\/jobs$/, scope: 'routines:manage', action: 'create a routine' },
  { method: 'POST', path: /^\/v1\/jobs\/[^/]+\/run$/, scope: 'routines:manage', action: 'run a routine' },
  { method: 'POST', path: /^\/v1\/jobs\/[^/]+\/pause$/, scope: 'routines:manage', action: 'pause a routine' },
  { method: 'POST', path: /^\/v1\/jobs\/[^/]+\/resume$/, scope: 'routines:manage', action: 'resume a routine' },
  { method: 'DELETE', path: /^\/v1\/jobs\/[^/]+$/, scope: 'routines:manage', action: 'delete a routine' },
  { method: 'PATCH', path: /^\/v1\/jobs\/[^/]+$/, scope: 'routines:manage', action: 'edit a routine' },
  ...AUTOMATION_WRITE_SCOPES,
  ...RESULTS_WRITE_SCOPES,
  ...ALERT_WRITE_SCOPES,
];

/**
 * What a device grant must name to call an RPC method that acts, method by
 * method. The route table above reads paths, and an RPC method is named in the
 * POST body instead, so the acting methods are listed here by name and refused
 * with the same envelope. Reads — list, get, adapters, transcripts — are not
 * listed and stay caller-scoped, and the Gate's own token carries no device
 * grant, so it stays the operator's unrestricted credential.
 *
 * A Map, not an object: the method comes from the request body, and an object
 * would answer `constructor` or `toString` from the prototype.
 */
const DEVICE_RPC_SCOPES = new Map([
  // Provider custody: the registration, its credential and its catalog.
  ['providers.create', { scope: 'providers:manage', action: 'register a provider' }],
  ['providers.update', { scope: 'providers:manage', action: 'edit a provider' }],
  ['providers.delete', { scope: 'providers:manage', action: 'delete a provider' }],
  ['providers.health.check', { scope: 'providers:manage', action: 'check a provider' }],
  ['providers.catalog.refresh', { scope: 'providers:manage', action: 'refresh a provider catalog' }],
  ['providers.auth.setApiKey', { scope: 'providers:manage', action: 'write a provider key' }],
  ['providers.auth.begin', { scope: 'providers:manage', action: 'start a provider sign-in' }],
  ['providers.auth.disconnect', { scope: 'providers:manage', action: 'disconnect a provider' }],
  // An environment is a host process: adding, editing, probing and starting one.
  ['environments.create', { scope: 'environments:manage', action: 'add an environment' }],
  ['environments.update', { scope: 'environments:manage', action: 'edit an environment' }],
  ['environments.delete', { scope: 'environments:manage', action: 'remove an environment' }],
  ['environments.check', { scope: 'environments:manage', action: 'probe an environment' }],
  ['environments.lifecycle.start', { scope: 'environments:manage', action: 'start an environment' }],
  ['environments.lifecycle.stop', { scope: 'environments:manage', action: 'stop an environment' }],
  // Routines: the Routines pane and /cron both speak these.
  ['jobs.create', { scope: 'routines:manage', action: 'create a routine' }],
  ['jobs.run', { scope: 'routines:manage', action: 'run a routine' }],
  ['jobs.pause', { scope: 'routines:manage', action: 'pause a routine' }],
  ['jobs.resume', { scope: 'routines:manage', action: 'resume a routine' }],
  ['jobs.remove', { scope: 'routines:manage', action: 'delete a routine' }],
  // The capability registry and the secrets stored through it.
  ['registry.instances.create', { scope: 'capabilities:manage', action: 'add a capability' }],
  ['registry.instances.update', { scope: 'capabilities:manage', action: 'edit a capability' }],
  ['registry.instances.delete', { scope: 'capabilities:manage', action: 'remove a capability' }],
  ['registry.secrets.set', { scope: 'capabilities:manage', action: 'write a stored secret' }],
  // Paired devices, the voice call and a Bot's memory.
  ['device.revoke', { scope: 'devices:manage', action: 'revoke a paired device' }],
  ['voice.install.start', { scope: 'voice:manage', action: 'install the voice models' }],
  ['voice.session.start', { scope: 'voice:manage', action: 'start a voice call' }],
  ['voice.session.stop', { scope: 'voice:manage', action: 'stop a voice call' }],
  ['voice.session.chat', { scope: 'voice:manage', action: 'read the chat a call is using' }],
  ['bots.memory.write', { scope: 'bots:manage', action: "write a Bot's memory" }],
  // Deciding an approval is the act the REST run-approval route already gates
  // with runs:start, so it asks for the scope the app is paired with.
  ['approval.approve', { scope: 'runs:start', action: 'decide a run approval' }],
  ['approval.deny', { scope: 'runs:start', action: 'decide a run approval' }],
  ['question.answer', { scope: 'runs:start', action: 'answer an agent question' }],
  ['question.decline', { scope: 'runs:start', action: 'answer an agent question' }],
]);

/**
 * The one refusal a missing scope makes, route and RPC method alike: a client
 * reads one code and one sentence wherever it acted without the scope the
 * surface asked for.
 */
function writeScopeRefusal(res, requirement) {
  res.writeHead(403, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    error: {
      message: `This device was paired without the ${requirement.scope} scope, so it cannot ${requirement.action}.`,
      code: 'scope_required',
    },
  }));
}

/**
 * A turn this caller cannot see is a 404, never somebody else's turn and never
 * a different status: the routes are scoped by the authenticated device, so
 * "no such turn" is the whole truth about an id that belongs to another phone.
 */
function writeUnknownTurn(res) {
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    error: { message: 'No such turn for this caller.', code: 'unknown_turn' },
  }));
}

/**
 * Read a list route's `limit` query parameter.
 *
 * `null` means no limit was asked for: the parameter is absent or empty.
 *
 * Anything else must be a positive whole number, and every other value is
 * refused rather than handed to `Array.prototype.slice`. `Number(x) ||
 * undefined` used to turn a bad limit into a confident lie: `limit=-5` sliced
 * from the END of a session list (every row but the newest five) and emptied
 * every message page, while `limit=abc` became "the whole list". Both came
 * back as 200 with real-looking rows, so a caller could not tell a malformed
 * request from a truthful answer.
 *
 * `limit=0` is refused too instead of reading as "no limit": zero rows is a
 * request no screen makes, and choosing between "nothing" and "everything"
 * is exactly the ambiguity being removed. The documented range is therefore
 * 1..Number.MAX_SAFE_INTEGER, plus "absent" for the whole list.
 */
function parseListLimit(raw) {
  if (raw === null || raw === '') return { limit: null };
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    return { error: `limit must be a positive whole number, got "${raw}"` };
  }
  return { limit: value };
}

/** Refuse a list read whose `limit` is not a positive whole number. */
function writeInvalidLimit(res, message) {
  res.writeHead(400, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { message, code: 'invalid_limit' } }));
}

/** Backend models are `providerId/modelId`, since a CLI reaches many vendors. */
/**
 * Title for a session this turn has to open.
 *
 * Must be unique. Hermes keeps session titles unique and the backend recovers
 * a refused title by returning the EXISTING session — correct for Bot Chat,
 * which is a Bot's one permanent conversation, and quietly wrong here: the
 * fixed title this used to pass ("Versutus") meant every fresh thread on the
 * Gate was handed back the same session, opened days earlier and pinned for
 * life to whatever model it was born with. Pinning the model at creation
 * cannot help if creation keeps resolving to a session that already exists.
 */
let threadTitleSeq = 0;
function newThreadTitle() {
  // Milliseconds plus a monotonic discriminator: Hermes recovers a duplicate
  // title by returning the EXISTING session, so two implicit opens in the same
  // second must not collide.
  threadTitleSeq += 1;
  const stamp = new Date().toISOString().replace('T', ' ').replace('Z', '');
  return `Versutus ${stamp} ${threadTitleSeq.toString(36)}`;
}

function parseQualifiedModel(model) {
  const separator = String(model).indexOf('/');
  if (separator === -1) return { modelId: String(model) };
  return { providerId: String(model).slice(0, separator), modelId: String(model).slice(separator + 1) };
}

/**
 * One upstream provider call, on a clock, and owned by either the caller's
 * socket (unnamed turns) or the turn's own controller (named durable turns).
 *
 * Without this the vendor keeps generating (and billing) a turn whose client
 * pressed Stop, and a vendor that accepts the connection and never answers
 * holds the request for undici's default instead of being told it timed out.
 * The bound covers the RESPONSE HEADERS and, for a non-streamed reply, the
 * whole body: `clearWatchdog()` runs at the headers only when what follows is
 * a stream that may take as long as it makes progress, so a slow stream is
 * never cut off while a vendor that says `200` and then nothing is. A named
 * turn's abort is the turn's Stop / stall / restart, never the
 * phone leaving: that is a subscriber going away (design 3.4). An unnamed
 * turn still dies with the socket, because a turn nobody can name is a turn
 * nobody can find again.
 */
function providerUpstreamCall(res, { headersTimeoutMs = DEFAULT_UPSTREAM_HEADERS_TIMEOUT_MS, abortSignal = null } = {}) {
  const client = new AbortController();
  if (!abortSignal) res.once('close', () => client.abort());
  const watchdog = new AbortController();
  const timer = setTimeout(() => watchdog.abort(), headersTimeoutMs);
  timer.unref?.();
  const sources = abortSignal ? [abortSignal, watchdog.signal] : [client.signal, watchdog.signal];
  return {
    signal: AbortSignal.any(sources),
    get clientGone() { return abortSignal ? abortSignal.aborted : client.signal.aborted; },
    get timedOut() { return watchdog.signal.aborted; },
    clearWatchdog() { clearTimeout(timer); },
  };
}

async function proxyChat(root, provider, requestBody, res, { headersTimeoutMs, keepaliveIntervalMs, durable } = {}) {
  const flavorModule = FLAVOR_MODULES[provider.config.flavor];
  if (!flavorModule) {
    const error = { message: `Chat is not implemented for flavor "${provider.config.flavor}"`, code: 'flavor_not_implemented' };
    failDurableBeforeStream(durable, error);
    res.writeHead(501, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error }));
    return null;
  }

  const wantsStream = requestBody.stream === true;
  if (wantsStream && provider.config.streaming === false) {
    const error = { message: `Provider "${provider.id}" does not support streaming`, code: 'streaming_unsupported' };
    failDurableBeforeStream(durable, error);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error }));
    return null;
  }

  // Reading the credential is part of the turn, not a preamble to it: it is
  // what the vendor call is made with. Left outside the `try` below, a vault
  // that could not answer threw out of `proxyChat` before anything ended the
  // turn `bindDurableTurn` had already registered and journalled as running —
  // the record was never settled, the phone got the Gate's generic 500, and
  // the only trace of why was a stack in the log.
  let apiKey;
  try {
    apiKey = (await getSecret(root, provider.config.apiKeyEnv)) ?? process.env[provider.config.apiKeyEnv] ?? '';
  } catch (error) {
    // The detail stays in the Gate's log: a filesystem error carries absolute
    // paths, and this refusal is answered to the caller verbatim.
    console.error(`provider credential read failed for "${provider.id}":`, error);
    const body = {
      message: 'The Gate could not read this provider\'s stored credential.',
      code: 'credential_unreadable',
    };
    failDurableBeforeStream(durable, body);
    res.writeHead(409, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: body }));
    return null;
  }
  let upstreamRequest;
  try {
    upstreamRequest = flavorModule.buildChatRequest(provider.config, apiKey, {
      model: requestBody.model,
      messages: requestBody.messages ?? [],
      stream: wantsStream,
    });
  } catch (error) {
    const body = { message: error.message, code: 'invalid_model' };
    failDurableBeforeStream(durable, body);
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: body }));
    return null;
  }

  // The codecs deliberately emit no auth header — auth moved into provider
  // profiles — but this legacy path has no profile to add one, so the key
  // resolved above goes on the wire here or nowhere.
  if (apiKey) {
    upstreamRequest.init.headers = {
      ...upstreamRequest.init.headers,
      ...(provider.config.flavor === 'anthropic'
        ? { 'x-api-key': apiKey }
        : { Authorization: `Bearer ${apiKey}` }),
    };
  }

  const upstream = providerUpstreamCall(res, { headersTimeoutMs, abortSignal: durable?.controller.signal });
  let upstreamResponse;
  try {
    upstreamResponse = await fetch(upstreamRequest.url, { ...upstreamRequest.init, signal: upstream.signal });
  } catch (error) {
    // Nothing is left to read on this path: the clock has no more work to do,
    // whichever half of the reply it was bounding.
    upstream.clearWatchdog();
    if (upstream.clientGone) {
      if (durable && !durable.turn?.finished) durable.endTurn('cancelled');
      durable?.finishStream();
      return null;
    }
    if (upstream.timedOut) {
      const body = {
        message: 'The provider did not answer within the header timeout.',
        code: 'upstream_timeout',
      };
      failDurableBeforeStream(durable, body);
      res.writeHead(504, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: body }));
      return null;
    }
    const body = { message: `Upstream request failed: ${error.message}`, code: 'upstream_unreachable' };
    failDurableBeforeStream(durable, body);
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: body }));
    return null;
  } finally {
    // A STREAM is over at its headers: the clock has done its job and the
    // stream itself may take as long as it makes progress. Everything else — a
    // non-streamed reply, or a refusal whose text is still arriving — is not
    // over until its body is, so the deadline stays armed through the reads
    // below, which clear it. A vendor that answered `200` and then said nothing
    // used to hold this request (and the phone's socket) until undici's own
    // default gave up.
    if (wantsStream && upstreamResponse?.ok) upstream.clearWatchdog();
  }

  if (!upstreamResponse.ok) {
    let text = '';
    try {
      text = await upstreamResponse.text();
    } catch {
      // The deadline fired mid-body, or the client left: there is no refusal
      // text to quote, but the status is still the vendor's own answer.
    } finally {
      upstream.clearWatchdog();
    }
    const body = { message: text || 'Upstream rejected the request', code: 'upstream_error' };
    failDurableBeforeStream(durable, body);
    res.writeHead(upstreamResponse.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: body }));
    return null;
  }

  if (!wantsStream) {
    let json;
    try {
      json = await upstreamResponse.json();
    } catch {
      // The client left, the body tore, or the deadline that bounded the
      // headers fired again mid-body. A body that never arrived is the same
      // failure as headers that never did, and answers the same way.
      if (upstream.clientGone) return null;
      if (upstream.timedOut) {
        const body = {
          message: 'The provider accepted the request but did not send its reply in time.',
          code: 'upstream_timeout',
        };
        failDurableBeforeStream(durable, body);
        res.writeHead(504, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: body }));
        return null;
      }
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Upstream returned an unreadable body', code: 'upstream_error' } }));
      return null;
    } finally {
      upstream.clearWatchdog();
    }
    const text = flavorModule.parseResponseText(json);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: `gate-${Date.now()}`,
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    }));
    return null;
  }

  const outcome = await relayNormalizedSse(upstreamResponse, flavorModule, res, { upstream, keepaliveIntervalMs, durable });
  if (durable) return concludeDurableProviderTurn(durable, outcome).reply;
  return null;
}

/**
 * One read from the vendor body, bounded by silence rather than by total length.
 *
 * The reader is deliberately left alone when the bound fires -- the relay's
 * `finally` cancels it, and that is what returns the connection to undici. The
 * error is thrown, so it lands on the same path as a torn body and the turn is
 * recorded as the failure it is instead of completing as a success carrying half
 * an answer.
 */
async function readWithin(reader, timeoutMs) {
  let timer;
  const idle = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error('The provider stopped sending before the reply finished');
      error.code = 'upstream_idle';
      reject(error);
    }, timeoutMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([reader.read(), idle]);
  } finally {
    clearTimeout(timer);
  }
}

function endProviderStreamWithError(res, error, emit) {
  const message = typeof error?.message === 'string' && error.message.trim()
    ? error.message : 'Provider stream interrupted before completion';
  const code = typeof error?.code === 'string' && error.code
    ? error.code : 'upstream_error';
  const payload = JSON.stringify({ error: { message, code } });
  // A named turn journals the error and leaves the stream's terminator to
  // `finishStream` (so a restart can still omit `[DONE]`). An unnamed turn
  // ends here, never with a success-shaped [DONE] marker.
  if (typeof emit === 'function') {
    emit(payload);
    return;
  }
  if (res.destroyed || res.writableEnded) return;
  res.end(`data: ${payload}\n\n`);
}

/**
 * The vendor's body closed without the frame that says its reply was finished.
 *
 * A body that simply stops is the shape of a truncated reply: the connection
 * dropped, a proxy gave up, or the process died mid-answer. Relayed as if it
 * were the end, the phone renders half an answer as a whole one and the
 * provider is recorded as having completed a turn. `endProviderStreamWithError`
 * already sends exactly this shape, so there is no second vocabulary here.
 */
function streamTruncatedError() {
  return Object.assign(
    new Error('The provider cut the reply short: the stream ended before the reply was finished'),
    { code: 'upstream_error' },
  );
}

/**
 * Read an upstream SSE body and re-emit it in the OpenAI delta shape the app's
 * clients parse, whatever dialect the vendor speaks.
 *
 * `upstream` is the caller's abort. For an unnamed turn, that is the phone
 * leaving: the vendor's stream is cancelled instead of being relayed into a
 * socket nobody reads (and billed to the end). For a named durable turn it is
 * the turn's own controller — Stop, a stall, a restart — and the phone leaving
 * is ignored here; frames keep going into the journal.
 *
 * A reasoning model can be silent for a long time before its first token, which
 * is exactly the quiet stream a client would otherwise read as dead, so the
 * heartbeat the headers advertise is really sent here.
 *
 * Resolves with how the turn ENDED, not with the fact that headers were sent:
 * `{ ok: true }` for a stream that reached the flavour's own terminal frame,
 * `{ ok: false, error }` for one that died — including a body that closed
 * before that frame, which is a reply cut short — and `{ abandoned: true }` for
 * a turn that was cancelled. A caller that records the turn has nothing to
 * learn from a stream whose outcome is still open, and the legacy twin ignores
 * the answer entirely.
 */
async function relayNormalizedSse(upstreamResponse, flavorModule, res, {
  upstream,
  keepaliveIntervalMs,
  durable,
  idleTimeoutMs = DEFAULT_UPSTREAM_IDLE_TIMEOUT_MS,
} = {}) {
  if (!res.headersSent && !res.destroyed) {
    res.writeHead(200, sseHeaders(durable?.sessionHeaders ?? {}));
  }
  const stopKeepalive = (res.destroyed || res.writableEnded)
    ? () => {}
    : startSseKeepalive(res, { intervalMs: keepaliveIntervalMs });

  const reader = upstreamResponse.body.getReader();
  const release = () => reader.cancel().catch(() => {});
  // A named turn keeps reading after the phone leaves, so cancelling the
  // vendor's reader on socket close would undo the detach. Stop / a stall /
  // a restart still have to cancel it, or `close()` waits for the vendor.
  // An abort that already fired (close() racing the listener) must still
  // cancel: addEventListener does not replay a past abort.
  if (!durable) res.once('close', release);
  else if (durable.controller) {
    if (durable.controller.signal.aborted) void release();
    else durable.controller.signal.addEventListener('abort', release, { once: true });
  }
  // Read, not merely listened for: a phone can give up while the vendor is
  // still answering, so the close has already fired by the time we get here and
  // the listener above will never fire. A named turn ignores the socket: the
  // abort that matters is the turn's.
  const turnGone = () => (durable
    ? Boolean(upstream?.clientGone || durable.turn?.finished)
    : (res.destroyed || res.writableEnded || upstream?.clientGone === true));
  const decoder = new TextDecoder();
  let buffer = '';
  // The vendor's own "this reply is finished" frame. Before this, the body
  // closing means the turn was cut, not that the vendor finished talking.
  let sawTerminal = false;
  const MAX_BUFFER_BYTES = 1024 * 1024; // 1MB — a single SSE line has no legitimate reason to exceed this
  const writeDelta = (text) => {
    const payload = JSON.stringify({ choices: [{ delta: { content: text } }] });
    if (durable) durable.emit(payload);
    else res.write(`data: ${payload}\n\n`);
  };
  /**
   * One `data:` line from the vendor: text, its terminal marker, or a failure
   * it announced mid-reply. Returns the failure to end the turn with, or null.
   */
  const handleLine = (line) => {
    if (!line.startsWith('data:')) return null;
    const data = line.slice(5).trim();
    // The vendor's terminal frame is not a delta: it is the only proof that
    // the reply was finished rather than cut off where the body stopped.
    if (flavorModule.isStreamTerminal(data)) {
      sawTerminal = true;
      return null;
    }
    // A vendor that announces a failure mid-reply (`overloaded_error`, a
    // gateway's quota refusal) sends it as an ordinary `data:` frame, and
    // `parseDelta` answers '' for it — the same answer as "no text here". So
    // the failure was dropped, the body closed cleanly, and the turn was
    // recorded as a success that promoted a broken provider to `ready`.
    const announced = flavorModule.parseStreamError?.(data);
    if (announced) {
      return Object.assign(new Error(announced.message), {
        code: announced.code ?? 'upstream_error',
        // Only where the vendor documented one: `classifyProviderError`
        // reads `status`, and a rate limit with no status is filed as an
        // unknown transient fault instead of as a rate limit.
        ...(Number.isInteger(announced.status) ? { status: announced.status } : {}),
      });
    }
    const text = flavorModule.parseDelta(data);
    if (text) writeDelta(text);
    return null;
  };
  try {
    while (!turnGone()) {
      const { done, value } = await readWithin(reader, idleTimeoutMs);
      if (done) {
        // Flush what the vendor wrote without a trailing newline: its terminal
        // frame, or one last delta. The marker is what says "finished", not
        // the delimiter after it; and text that arrived before the cut is
        // still real output the phone is owed.
        buffer += decoder.decode();
        for (const line of buffer.split('\n')) {
          const failure = handleLine(line);
          if (failure) {
            await release();
            endProviderStreamWithError(res, failure, durable?.emit);
            return { ok: false, error: failure };
          }
        }
        buffer = '';
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_BUFFER_BYTES) {
        await release();
        const error = Object.assign(
          new Error('Upstream sent an oversized line without a delimiter'),
          { code: 'upstream_error' },
        );
        endProviderStreamWithError(res, error, durable?.emit);
        return { ok: false, error };
      }
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const failure = handleLine(line);
        if (failure) {
          await release();
          endProviderStreamWithError(res, failure, durable?.emit);
          return { ok: false, error: failure };
        }
      }
    }
  } catch (error) {
    // A cancelled turn is not a stream failure: there is nothing left to
    // report it to, and the upstream is already being cancelled.
    if (turnGone()) return { abandoned: true };
    endProviderStreamWithError(res, error, durable?.emit);
    return { ok: false, error };
  } finally {
    stopKeepalive();
    if (!durable) {
      res.off('close', release);
      await release();
    } else {
      durable.controller?.signal.removeEventListener('abort', release);
      // The fetch is already aborted with the turn. Awaiting cancel() on a
      // silent vendor can hang the HTTP handler, and `server.close()` waits
      // on that handler even after the phone's stream has ended.
      void release();
    }
  }
  if (durable) {
    if (turnGone()) return { abandoned: true };
    // The body closed without the vendor's own terminal frame: the reply was
    // cut, and a success would hand the phone half an answer as a whole one.
    if (!sawTerminal) {
      const error = streamTruncatedError();
      endProviderStreamWithError(res, error, durable.emit);
      return { ok: false, error };
    }
    return { ok: true };
  }
  if (turnGone()) return { abandoned: true };
  if (!sawTerminal) {
    const error = streamTruncatedError();
    endProviderStreamWithError(res, error);
    return { ok: false, error };
  }
  res.write('data: [DONE]\n\n');
  res.end();
  return { ok: true };
}

/**
 * The same relay for the other provider shape: an async iterator of
 * already-parsed SSE events instead of a raw response, so there is no reader to
 * cancel and leaving is read off the socket between events. Returns the same
 * three outcomes as `relayNormalizedSse`.
 */
async function relayIteratorSse(events, res, { upstream, keepaliveIntervalMs, durable } = {}) {
  if (!res.headersSent && !res.destroyed) {
    res.writeHead(200, sseHeaders(durable?.sessionHeaders ?? {}));
  }
  // The same silence a reasoning model produces before its first token, on the
  // path where the local interface hands over an iterator instead of a
  // response: the heartbeat the headers advertise has to be sent here too.
  const stopKeepalive = (res.destroyed || res.writableEnded)
    ? () => {}
    : startSseKeepalive(res, { intervalMs: keepaliveIntervalMs });
  const turnGone = () => (durable
    ? Boolean(upstream?.clientGone || durable.turn?.finished)
    : (res.destroyed || res.writableEnded || upstream?.clientGone === true));
  try {
    for await (const event of events) {
      if (turnGone()) return { abandoned: true };
      // The same blindness `relayNormalizedSse` had: an error event reaches this
      // loop as one more item with no text in it, and the iterator then ends.
      const announced = event?.error;
      if (announced) {
        const error = Object.assign(
          new Error(typeof announced === 'string' ? announced : announced.message ?? 'the provider ended the stream with an error'),
          { code: typeof announced === 'string' ? 'upstream_error' : announced.code ?? 'upstream_error' },
        );
        endProviderStreamWithError(res, error, durable?.emit);
        return { ok: false, error };
      }
      const text = typeof event === 'string' ? event : event?.choices?.[0]?.delta?.content;
      if (text) {
        const payload = JSON.stringify({ choices: [{ delta: { content: text } }] });
        if (durable) durable.emit(payload);
        else res.write(`data: ${payload}\n\n`);
      }
    }
  } catch (error) {
    // A cancelled turn is the caller's own doing, not a stream failure.
    if (turnGone()) return { abandoned: true };
    endProviderStreamWithError(res, error, durable?.emit);
    return { ok: false, error };
  } finally {
    stopKeepalive();
  }
  if (durable) {
    if (turnGone()) return { abandoned: true };
    return { ok: true };
  }
  if (turnGone()) return { abandoned: true };
  res.write('data: [DONE]\n\n');
  res.end();
  return { ok: true };
}

/**
 * A named turn that never reached the vendor stream still has to be
 * journalled as a failure the phone can replay. The live request answers
 * as JSON with the original status; writing that error as an SSE frame onto
 * the same socket would mix the two. The frame is for the retry.
 */
function failDurableBeforeStream(durable, error) {
  if (!durable) return;
  try {
    durable.journalTurn?.append(JSON.stringify({ error }));
  } catch {
    // Same belt as emit: a live reply is worth more than its record.
  }
  durable.endTurn('failed', { error });
}

/**
 * Close a named provider turn with one honest status after the vendor stream
 * has settled. Returns the reply the push should carry, or null when the turn
 * was stopped, failed, or interrupted. Unnamed turns never call this.
 */
function concludeDurableProviderTurn(durable, outcome) {
  if (!durable || durable.replayed) return { reply: null, record: null };
  const { turn, controller, journalTurn, emit, endTurn } = durable;
  const stopped = controller.signal.aborted && !turn?.endedBy;
  // Snapshot before finishStream: ending an attached response also marks
  // the subscriber gone, and that is not a phone that walked away.
  const clientLeft = durable.clientDisconnected;
  let refusal = null;
  // The same verdict `streamBackendTurn` reaches: the vendor finished the turn,
  // but no frame it sent carried text the user could see. A provider that
  // streams only reasoning, only tool calls, or only role/terminal frames leaves
  // `journalTurn.text` empty, and a clean `[DONE]` there is an empty bubble with
  // no sign anything went wrong.
  let emptyTurn = null;
  if (turn && !turn.finished) {
    if (stopped) {
      endTurn('cancelled');
    } else if (outcome?.error) {
      const message = typeof outcome.error?.message === 'string' && outcome.error.message.trim()
        ? outcome.error.message : 'Provider stream interrupted before completion';
      const code = typeof outcome.error?.code === 'string' && outcome.error.code
        ? outcome.error.code : 'upstream_error';
      endTurn('failed', { error: { message, code } });
    } else {
      refusal = backendUpstreamRefusal(journalTurn?.text);
      if (refusal) {
        emit(JSON.stringify({ error: { message: refusal, code: 'upstream_error' } }));
        endTurn('failed', { error: { message: refusal, code: 'upstream_error' } });
      } else if (journalTurn && journalTurn.text.length === 0) {
        // Wording and shape are the backend path's own (streamBackendTurn), so
        // the phone tells the two paths apart by neither.
        const error = { message: 'The backend completed the turn with no assistant content.', code: 'empty_turn' };
        emit(JSON.stringify({ error }));
        endTurn('failed', { error });
        emptyTurn = error;
      } else {
        endTurn('done');
      }
    }
  }
  durable.finishStream();
  // Stop, a dropped phone, or the Gate ending the turn are the caller's
  // business, not evidence about the provider. Same guard as streamBackendTurn.
  const recordable = !stopped && !clientLeft && !turn?.endedBy;
  if (controller.signal.aborted || refusal || emptyTurn || outcome?.error) {
    const record = !recordable
      ? null
      : (refusal
        ? Object.assign(new Error(refusal), { code: 'upstream_error' })
        : (emptyTurn ?? outcome?.error ?? null));
    return { reply: null, record };
  }
  return { reply: journalTurn?.text || null, record: recordable ? 'success' : null };
}

// ─── Voice turn start: resolve a backend truthfully, then run it ─────────
// A spoken turn has two waits before the first byte of a reply: choosing the
// backend for the thread, and the backend's own send. Both are named as stages
// so a call that produces nothing can be placed instead of only being reported
// as "no reply". This module owns the first:
//
//   resolve.start / resolve.ready / resolve.failed — which backend answers,
//     with its descriptor carried into the runner's stages too.
//
// Acceptance is never emitted here: only the runner knows whether a backend
// actually answered. The caller's abort releases the resolve wait at once,
// without waiting for resolution to cooperate — a late resolve must run no
// send, and touch no session, that a newer turn may now own.
const VOICE_TURN_ABORTED = Object.freeze({ hasContent: false, aborted: true });
// Isolated runtimes deliberately do not resume typed threads. Keep a bounded
// memory of that call's own turns for follow-ups, never a second disk transcript.

function voiceBackendDescriptor(backend) {
  if (!backend || typeof backend !== 'object') return 'backend';
  // `kind` is what every environment backend carries; the others are fakes
  // and older adapters. A plain object's constructor name is "Object", which is
  // what the log said for every live call before this named the kind.
  const named = backend.kind ?? backend.id ?? backend.name ?? backend.adapterId;
  if (typeof named === 'string' && named) return named;
  const ctor = backend.constructor?.name;
  return ctor && ctor !== 'Object' ? ctor : 'backend';
}

function raceVoiceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(VOICE_TURN_ABORTED);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort);
      resolve(VOICE_TURN_ABORTED);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

/**
 * Resolve which backend answers a spoken turn, naming each stage. Aborting the
 * signal settles the wait without the resolver's cooperation and reports
 * `aborted` so a late resolution never reaches a send.
 *
 * A call brings its own lease (`session.backendLease`): the resolve started when
 * the phone asked for the session, not a new one per turn.
 */
export async function resolveVoiceTurnBackend(backendManager, thread, {
  signal,
  attempt,
  lease = null,
  onStage = () => {},
  selection,
  locate = null,
} = {}) {
  const startedAt = Date.now();
  const meta = attempt === undefined ? {} : { attempt };
  const stage = (name, extra = {}) => {
    try {
      onStage({ stage: name, elapsedMs: Date.now() - startedAt, ...meta, ...extra });
    } catch {
      // Telemetry is a witness, never a failure mode.
    }
  };

  stage('resolve.start');
  let scope;
  try {
    scope = await raceVoiceAbort(
      lease
        ? Promise.resolve(lease.backend()).then((backend) => lease.scope?.() ?? {
          backend, backendId: thread?.backendId, botId: thread?.botId,
        })
        : locateVoiceThread(thread, locate)
          .then((located) => resolveVoiceBackendScope(backendManager, located.thread, { selection })),
      signal,
    );
  } catch (error) {
    stage('resolve.failed', { cause: error?.code ?? error?.name ?? 'resolve_error' });
    throw error;
  }
  if (scope === VOICE_TURN_ABORTED || signal?.aborted) {
    return { backend: null, descriptor: null, aborted: true };
  }
  const backend = scope?.backend;
  if (!backend) {
    const error = new Error('No chat backend could answer this call.');
    error.code = 'no_voice_backend';
    stage('resolve.failed', { cause: error.code });
    throw error;
  }
  const descriptor = voiceBackendDescriptor(backend);
  stage('resolve.ready', { backend: descriptor });
  return { backend, descriptor, aborted: false, scope };
}

/**
 * Resolve then run one voice turn, forwarding the backend descriptor.
 * `selection` is the Gate's readiness view (state, probe, configured default);
 * with it an unscoped thread picks its backend the way a typed request with no
 * backendId does.
 */
export async function runVoiceTurn(backendManager, session, text, handlers = {}, {
  noted = (backend, who, turn) => turn(),
  selection, locate, approvals, approvalTimeoutMs,
} = {}) {
  const resolved = await resolveVoiceTurnBackend(backendManager, session?.thread, {
    signal: handlers?.signal,
    attempt: handlers?.attempt,
    // A call resolves once, at `voice.session.start`; anything else resolves
    // per turn as it always has.
    lease: session?.backendLease ?? null,
    onStage: handlers?.onStage,
    selection,
    locate,
  });
  if (resolved.aborted) return VOICE_TURN_ABORTED;
  // A spoken turn runs on the model the thread's typed turns run on. Without
  // it the backend answers on its own default, so a call in a thread pinned to
  // one model was answered by another.
  const model = voiceThreadModel(session?.thread);
  const effort = await voiceEffort(session, resolved.backend, model);
  const voiceGate = {
    approvals, backendId: resolved.scope.backendId,
    botId: session?.thread?.botId ?? resolved.backend.bot ?? null,
    sessionId: session?.thread?.sessionId,
    timeoutMs: approvalTimeoutMs,
  };
  const mirror = mirrorVoiceApprovals({
    ...voiceGate, deviceId: session?.deviceId, onApproval: handlers.onApproval, signal: handlers.signal,
  });
  try {
    return await noted(resolved.backend, { environmentId: resolved.scope.backendId, botId: voiceGate.botId, owner: session?.deviceId }, () => runBackendTurn(resolved.backend, session?.thread?.sessionId, {
      text, ...(model ? { model } : {}), ...(effort ? { effort } : {}),
    }, {
      ...handlers,
      source: 'voice',
      voiceDeviceId: session?.deviceId,
      voiceGate,
      onApproval: mirror.open,
      backendId: resolved.descriptor,
    }));
  } finally {
    mirror.close();
  }
}

/** The model a call's thread names, in the shape a typed turn carries it. */
export function voiceThreadModel(thread) {
  const named = typeof thread?.model === 'string' ? thread.model.trim() : '';
  if (!named || named.length > 256) return undefined;
  return parseQualifiedModel(named);
}

/**
 * The effort a call's turns go out with, checked against the backend's models
 * once a call: reading that list before every spoken turn would be heard. One
 * that cannot be used is left off, because the words matter more.
 */
const callEfforts = new WeakMap();
function voiceEffort(session, backend, model) {
  const asked = session?.thread?.effort;
  if (typeof asked !== 'string' || !asked) return undefined;
  if (!callEfforts.has(session)) {
    callEfforts.set(session, effortForTurn(backend, model, asked).catch(() => undefined));
  }
  return callEfforts.get(session);
}

/** Whether the mark is the tunnel's own, and the relay room it names. */
function readRelayMark(value) {
  const [mark, roomId] = typeof value === 'string' ? value.split('.') : [''];
  const supplied = Buffer.from(mark);
  const expected = Buffer.from(RELAY_MARK);
  const viaRelay = supplied.length === expected.length && timingSafeEqual(supplied, expected);
  return { viaRelay, roomId: viaRelay ? roomId : undefined };
}

/**
 * The Gate's own copy of every backend's session list, under the Gate home.
 *
 * Exported so a test that needs to drive the copy's clock builds it exactly the
 * way the Gate does — including `rowTemplate`, which is what a session the Gate
 * heard about from its own action is stored as: the keys a live Hermes row has,
 * with honest empties for the values nobody has measured. The app reads those
 * keys, and a missing one is not a zero, it is a hole in the list.
 *
 * `source` is the one value the template states rather than empties. Every row
 * built here is a session a chat turn just streamed through this Gate's own API,
 * which is exactly the `api_server` the app recognises a thread of its own by
 * (`APP_SESSION_SOURCE`, src/lib/gateway/messages.ts). Left at Hermes's default
 * it read as another surface's session: `pickAppSession` skipped the phone's own
 * thread, and a cold start resumed the newest OTHER app session in the page —
 * an unrelated conversation, with the operator's real thread orphaned. A read
 * that measures the row still overwrites this (`mergeRow`), so only a session
 * the copy has never seen carries it.
 */
export function createGateSessionIndex({ gateHome, now, writeDelayMs } = {}) {
  return createSessionIndex({
    dir: join(gateHome, 'state', 'session-index'),
    ...(now ? { now } : {}),
    ...(writeDelayMs ? { writeDelayMs } : {}),
    rowTemplate: (id) => toGatewaySession({
      id,
      source: APP_SESSION_SOURCE,
      started_at: Date.now(),
      last_active: Date.now(),
      preview: '',
    }),
  });
}

/**
 * A run approval answer, checked before it goes upstream. Only `once` or `deny`
 * can be said here; an app that sends just `approved` has its choice added.
 * Null when the body is malformed.
 */
function readApprovalAnswer(body) {
  const { approved, choice, request_id: requestId, execution_generation: executionGeneration } = body;
  if (approved !== undefined && typeof approved !== 'boolean') return null;
  if (choice !== undefined && choice !== 'once' && choice !== 'deny') return null;
  if (approved === undefined && choice === undefined) return null;
  if (approved !== undefined && choice !== undefined && approved !== (choice === 'once')) return null;
  if (requestId !== undefined && (typeof requestId !== 'string' || !requestId || requestId.length > 256)) return null;
  if (executionGeneration !== undefined
    && (!Number.isSafeInteger(executionGeneration) || executionGeneration < 0)) return null;
  return {
    approved: approved ?? choice === 'once',
    choice: choice ?? (approved ? 'once' : 'deny'),
    ...(requestId !== undefined ? { requestId } : {}),
    ...(executionGeneration !== undefined ? { executionGeneration } : {}),
  };
}

/**
 * Create and configure a Versutus Gate HTTP server
 * @param {Object} config
 * @param {string} config.root - Root directory for the Gate (capabilities and token store location)
 * @param {number} [config.port=0] - Port to listen on (0 = OS chooses)
 * @param {string} [config.name='Versutus Gate'] - Gateway name
 * @param {string} [config.version] - Gateway version
 * @returns {Promise<Object>} Gate object with token, providers, port, listen(), close()
 */
export async function createGate(config = {}) {
  const {
    root,
    port = 0,
    // Loopback unless the caller says otherwise (design spec: 127.0.0.1
    // behind Tailscale Serve; every interface only by explicit choice).
    host = '127.0.0.1',
    // Which environment answers a request that names no backendId, when it
    // is usable; otherwise the first ready one does.
    defaultBackendId = process.env.VERSUTUS_GATE_DEFAULT_BACKEND || undefined,
    name = 'Versutus Gate',
    version,
    gateHome = process.env.VERSUTUS_GATE_HOME || join(root, '.gate-home'),
    // The Versutus relay this Gate dials out to, so a paired phone can reach
    // it from any network with no open port (core/relay/service.mjs). Off
    // unless set; Tailscale and same-Wi-Fi access do not depend on it.
    relayUrl = process.env.VERSUTUS_RELAY_URL || undefined,
    relayService: injectedRelayService,
    vault: injectedVault,
    environmentRegistry: injectedRegistry,
    // Injected by tests so a probe never starts a real coding tool on the PC.
    codingToolsEnv = process.env,
    codingToolsAccess,
    codingToolsInspect,
    backendServerFactory,
    terminalSessions: injectedTerminalSessions,
    // A real terminal (pty-terminal.mjs). Tests inject one; otherwise it is
    // built on first use when the optional packages are installed.
    ptySessions: injectedPtySessions,
    pushFetch,
    // Bounds the three things that cannot be inferred from a socket: how long a
    // detached turn may go without producing anything, how long it may run
    // unseen at all, how many turns one caller may leave unseen, how often a
    // silent stream proves it is alive, and how long a vendor may take to send
    // response headers. Injected so the tests can watch each one fire in
    // milliseconds.
    detachedTurnMaxMs = Number(process.env.VERSUTUS_GATE_DETACHED_TURN_MAX_MS) || DEFAULT_DETACHED_TURN_MAX_MS,
    detachedStallMs = DEFAULT_DETACHED_STALL_MS,
    detachedTurnLimit = DEFAULT_DETACHED_TURN_LIMIT,
    keepaliveIntervalMs,
    upstreamHeadersTimeoutMs = DEFAULT_UPSTREAM_HEADERS_TIMEOUT_MS,
    rpcTimeoutMs = DEFAULT_RPC_HANDLER_TIMEOUT_MS,
    sseDrainTimeoutMs,
    outcomeReloadDelayMs = DEFAULT_OUTCOME_RELOAD_DELAY_MS,
    // The Gate's own copy of every backend's session list. Injected whole so a
    // test can drive its clock and its bounds; the three below are the bounds
    // a screen waits, a refill is given, and a copy goes stale after.
    sessionIndex,
    sessionReadBoundMs = DEFAULT_SESSION_READ_BOUND_MS,
    sessionRefreshTimeoutMs = DEFAULT_SESSION_REFRESH_TIMEOUT_MS,
    sessionIndexStaleMs = DEFAULT_SESSION_INDEX_STALE_MS,
    // The per-environment bound on the scope-less session-id sweep the RPC
    // session reads fall back to. Injected with the three above for the same
    // reason: a test cannot afford to wait eight seconds for a timeout.
    sessionLookupBoundMs = DEFAULT_SESSION_LOOKUP_BOUND_MS,
    // The two catalogue-cache windows, injected so the tests can watch the
    // stale-while-refresh answer fire in milliseconds instead of waiting a
    // minute for the live one.
    catalogueTtlMs = CATALOGUE_TTL_MS,
    catalogueStaleMs = CATALOGUE_STALE_MS,
    // The clock those two windows are measured on — cache AGE, not a deadline.
    // A test that shrinks the windows has to be able to say when a copy has
    // aged, or the age it tests is whatever the host's scheduler happened to
    // spend between two requests. Forwarded to the router's existing `now`
    // option; `Date.now` unless a caller hands over another clock.
    catalogueNow = Date.now,
    // The bound on a `/v1/models` cold read, separate from the routing lookup's
    // 5 s because one Hermes `/api/model/options` measures 3.9 s on the live
    // host. Injected with the two windows above for the same reason.
    catalogueResponseTimeoutMs = CATALOGUE_RESPONSE_TIMEOUT_MS,
    modelHealthFile = join(gateHome, 'model-health.json'),
    // The PC voice worker: one process shared by every call, warmed before the
    // first one arrives. Both are injectable so a test can watch the warm start
    // and the shutdown without a python, a GPU or twenty seconds of model load.
    voicePool = null,
    voiceWarmStart = true,
    // In-process diagnostics can feed a final transcript into the actual
    // engine. This is not a wire command and cannot be enabled by a client.
    observeVoiceEngine,
    // The turn journal and where it lives (docs/design/durable-turns.md 3.2).
    // Injected whole, or by directory, so a test can watch a restart recover
    // what the previous process left running without waiting for one.
    turnJournal: injectedTurnJournal,
    turnsDir,
    usageService: injectedUsageService,
    usageAlerts: injectedUsageAlerts,
    // Injected by tests so a reading never starts a program on the PC.
    pcHealth: injectedPcHealth,
    alerts: injectedAlerts,
  } = config;

  await migrateLegacyProviders({ sourceRoot: root, gateHome });
  /**
   * Turns running on this Gate, keyed `${callerId}:${turnId}`.
   *
   * Caller-scoped so one phone's Stop can never abort another's turn, and owned
   * by this Gate instance so two of them in one process cannot abort each
   * other's turns or share the detached-turn bound. A turn registers here before
   * the first byte of upstream work and leaves in streamBackendTurn's `finally`;
   * close() aborts whatever is left.
   */
  const inFlightTurns = new Map();
  /**
   * Every named chat turn, recorded as it happens.
   *
   * A turn belongs to the Gate rather than to the request that started it, and
   * the journal is what makes that true across a disconnect AND across a
   * restart: the frames are on disk under the Gate home before the first
   * upstream byte, so a phone that comes back can replay them, and a Gate that
   * comes back can say honestly what it interrupted.
   */
  const turnJournal = injectedTurnJournal ?? createTurnJournal({
    dir: turnsDir ?? join(gateHome, 'turns'),
    log: (line) => console.warn(line),
  });
  const providerStore = new ProviderStore(gateHome);
  const vault = injectedVault ?? new CredentialVault({ gateHome });
  const oauth = new OAuthManager({ vault, profiles: releaseOAuthProfiles });
  const providerService = new ProviderService({
    store: providerStore,
    vault,
    oauth,
    createAdapter: (registration) => createProviderAdapter(registration, { vault, store: providerStore, oauth }),
  });
  const providerRpc = createProviderRpc({
    service: providerService,
    vault,
    oauth,
    // The manifest advertises providers, so a newly registered one must be
    // visible without restarting the Gate.
    onChanged: () => reload(),
  });
  const environmentStore = new CliEnvironmentStore(gateHome);
  // Group membership writes cross-check the same roster the Bots screen
  // reads, so a typo'd or stale bot id dies at the door (400 naming it)
  // instead of surviving until the room's first message fails wholesale.
  // Walked capability-first like resolveBackendFor, but response-free: the
  // store turns an unreachable roster into its own honest refusal. The
  // backendManager binding is declared below; resolution happens per write,
  // long after setup finishes.
  // A Bot id two environments both use is logged the first time it is seen and
  // not again: the phone refetches the roster on every visit, and one hidden Bot
  // would otherwise write the same line for the life of the Gate. The roster's
  // `warnings` carries it every time; the log exists so the id can be grepped
  // after the fact. Gate scope, because the route table is rebuilt per request.
  const reportedBotIdClashes = new Set();
  const botGroups = createBotGroupStore(gateHome, {
    listBotIds: async () => {
      // Every environment that can list Bots answers, not just the first: a Bot
      // on the second environment is still one this Gate can address. The union
      // keeps the first environment's ids first and drops repeats; an
      // environment that throws is skipped, but if none answered the write is
      // still refused rather than guessed at.
      const ids = new Set();
      let answered = false;
      let firstError = null;
      for (const entry of await backendManager.list()) {
        if (!await backendCanServe(entry, 'listBots')) continue;
        const backend = await backendManager.get(entry.id).catch((error) => {
          // A backend that will not build is as much a failure to answer as one
          // whose roster read throws; keep the cause for the refusal below.
          firstError ??= error;
          return null;
        });
        if (!backend || typeof backend.listBots !== 'function') continue;
        try {
          // listBots speaks the wire shape ({ object: 'list', data: [...] });
          // a bare array is accepted too, but never guessed from anything else.
          const roster = await backend.listBots();
          const rows = Array.isArray(roster) ? roster : Array.isArray(roster?.data) ? roster.data : [];
          for (const row of rows) {
            const id = String(row?.id ?? '');
            if (id) ids.add(id);
          }
          answered = true;
        } catch (error) {
          // One unreachable roster cannot deny the environments that answered.
          // Its failure is kept for the case where none did, so the refusal
          // names the real cause instead of a generic "no backend".
          firstError ??= error;
        }
      }
      if (!answered) throw firstError ?? new Error('no attached backend can list bots');
      return [...ids];
    },
  });
  // Live Hermes-kind run streams are teed here so a finished run still
  // replays after Hermes drops its live-only event buffer — and across a
  // Gate restart. Separate from the environments archive (<gateHome>/runs):
  // that one is JSONL keyed by environment, this one is raw SSE bytes keyed
  // by run id.
  const runStreams = createBackendRunStreams(join(gateHome, 'run-streams'));
  // Gate-owned, like the run streams: a Hermes session list is answered from
  // this copy and refilled in the background, so Hermes's own data is never
  // written to and its state.db is never opened. Under <gateHome>/state, apart
  // from the other config, because it is state rather than a registration.
  const sessionListIndex = sessionIndex ?? createGateSessionIndex({ gateHome });
  const heldActivity = createHeldActivity({
    index: sessionListIndex,
    staleMs: sessionIndexStaleMs,
    refreshTimeoutMs: sessionRefreshTimeoutMs,
  });
  const environmentRegistry = injectedRegistry ?? new CliAdapterRegistry();
  const environmentService = new CliEnvironmentService({
    store: environmentStore,
    registry: environmentRegistry,
    approvals: new ApprovalService({ ledger: createDecisionLedger({ dir: join(gateHome, 'approvals') }) }),
    // Bound credential references resolve into the CLI's environment at run
    // start — same vault the providers and backend-manager read.
    vault,
    // Run history outlives the process: every event is appended under
    // <gateHome>/runs, and init() (below, before listen) reloads finished
    // runs at startup so Recent runs + replay survive a Gate restart.
    archiveDir: join(gateHome, 'runs'),
  });
  const environmentRpc = createEnvironmentRpc({
    store: environmentStore,
    service: environmentService,
    registry: environmentRegistry,
    // The manifest advertises backends and the capabilities they provide, so a
    // newly attached CLI must be visible without restarting the Gate.
    onChanged: () => reload(),
  });

  // D1: the pending-approval list the CLI environment supervisor already holds,
  // over RPC, so a paired phone can triage an approval it did not open the run
  // for. The class and summary are the supervisor's own; the inbox adds none.
  const approvalRpc = createApprovalRpc({ approvals: environmentService.approvals });

  // Solution A — true push: runs, approvals, replies, routines and agent
  // questions report here. The widget companion reads the same live state the
  // manifest does. Created ahead of the services that emit through it.
  const pushTokens = new PushTokenStore(join(gateHome, 'push-tokens.json'));
  const pushSend = createPushSend({ fetchImpl: pushFetch ?? globalThis.fetch });
  const notificationMethods = createPushRpc({ tokens: pushTokens, send: pushSend.send });
  const pushNotifier = createPushNotifier({
    tokens: pushTokens,
    send: pushSend.send,
    collectReceipts: pushSend.collectReceipts,
    snapshot: () => {
      // Runs, not environments: the card words this as "N runs in flight".
      const busyRuns = environmentService.liveRunCount();
      const pending = environmentService.approvals && typeof environmentService.approvals.list === 'function'
        ? environmentService.approvals.list().length
        : 0;
      return widgetSnapshot({ busyRuns, approvalsPending: pending });
    },
  });
  // Best-effort by design: a push failure must never break the Gate turn,
  // run or approval it reports on. It is logged, though — the reply it reports
  // is still on the Gate, and an operator whose phone was never told has to be
  // able to see that. The reason only: a push payload carries device tokens.
  const logPushFailure = (error) => {
    const reason = typeof error?.message === 'string' ? error.message : String(error ?? 'unknown');
    console.warn('Push delivery failed:', reason);
  };
  const notifyPush = (event) => {
    try {
      // A delivery that never happened comes back either as a rejection or as a
      // refusal the sender reported (`{ ok: false }`), so both are watched.
      Promise.resolve(pushNotifier.notify(event)).then(
        (result) => { if (result?.ok === false) logPushFailure(result.error); },
        (error) => logPushFailure(error),
      );
    } catch {
      // The notifier already swallows observer faults; this guards sync throws.
    }
  };

  // One QuestionService per Gate. Opening a question pushes only its ids, never
  // the prompt text; the phone reads the prompts from questions.pending.
  const questions = new QuestionService({
    onOpen: (record) => notifyPush({
      trigger: 'question',
      questionId: record.questionId,
      sessionId: record.sessionId,
      botId: record.botId,
    }),
  });
  const questionRpc = createQuestionRpc({ questions });

  // Environments that expose a native server become chat backends: they own
  // their own sessions, models and tools, and the Gate proxies to them rather
  // than reimplementing any of it.
  const copies = createCopies({ file: join(gateHome, 'work', 'copies.json') });
  await copies.list();
  // Each chat's Ask, Auto or Planning. The approval service asks it before it
  // puts a request in front of the phone (chat-modes.mjs, ADR 0028).
  const chatModes = createChatModes({ gateHome });
  await chatModes.ready();
  environmentService.approvals.chatRuling = (request) => chatModes.ruling(request);
  const removedChats = createRemovedChats({ gateHome });
  await removedChats.ready();
  const backendManager = createBackendManager({
    store: environmentStore,
    registry: environmentRegistry,
    approvals: environmentService.approvals,
    questions,
    copies,
    chatModes,
    removedChats,
    vault,
    environmentState: environmentService.environmentState,
    buildEnvironment: async ({ record, credentials }) =>
      buildCliEnvironment(process.env, {
        environmentId: record.id,
        runId: `serve-${record.id}`,
        endpoints: { chat: `http://127.0.0.1:${gateObj?.port ?? port}/v1/chat/completions` },
        credentials,
      }),
    createServer: backendServerFactory,
  });
  const usageService = injectedUsageService ?? createGateUsageService({
    gateHome,
    listEnvironments: () => environmentStore.list(),
    liveCodexRpc: (id) => backendManager.liveStdioRpc(id),
    credentialsFor: (id) => backendManager.credentialsOf(id),
    parentEnv: process.env,
  });
  const usageAlerts = injectedUsageAlerts ?? createUsageAlerts({
    gateHome,
    notify: (event) => pushNotifier.notify(event),
    readUsage: (options) => usageService.read(options),
    listPushDevices: () => pushTokens.listRegistered(),
  });
  void usageAlerts.start?.();
  const pcHealth = injectedPcHealth ?? createPcHealth();
  const madeToday = createMadeToday({
    gateHome,
    places: async (environmentId, owner) => {
      const record = (await environmentStore.list()).find((entry) => entry?.id === environmentId);
      const mine = owner ? await foldersFor(gateHome, owner).list() : [];
      return {
        label: record?.label,
        roots: (record?.workspacePolicy?.roots ?? []).map((path, root) => ({ environmentId, root, path })),
        mine: mine.map((row) => ({ environmentId: `folder:${row.id}`, root: 0, path: row.path })),
      };
    },
  });
  // Runs a turn, then notes what changed in its folder. The reply never waits.
  async function noted(backend, who, turn) {
    const since = Date.now();
    try {
      return await turn();
    } finally {
      void madeToday.note({ ...who, workFolder: backend?.workFolder, since });
    }
  }
  const routineRegistry = createRoutineRegistry({
    directory: join(gateHome, 'routines'),
    listEnvironments: () => environmentStore.list(),
    getBackend: (environmentId) => backendManager.get(environmentId),
    now: config.routineNow,
    setTimer: config.routineSetTimer,
    runTurn: async (backend, sessionId, prompt, { environmentId, botId } = {}) => {
      let output = '';
      const result = await noted(backend, { environmentId, botId }, () => runBackendTurn(backend, sessionId, { text: prompt }, {
        onDelta: (delta) => { output += delta; },
        stallTimeoutMs: 0,
        unattended: true,
      }));
      if (!result.hasContent) throw new Error('Backend completed the routine without a reply');
      return { output };
    },
  });

  const automationStore = createAutomationStore({ directory: join(gateHome, 'automations') });
  const results = createResults({
    gateHome, manager: backendManager, automationStore,
    schedulers: async () => {
      const sources = [];
      for (const entry of await environmentStore.list()) {
        if (!await routineRegistry.isScheduled(entry.id)) continue;
        try {
          const scheduler = await routineRegistry.forEnvironment(entry.id, null, { start: false });
          if (scheduler) sources.push({ backendId: entry.id, jobs: (await scheduler.listJobs()).jobs });
        } catch { /* the other histories still answer */ }
      }
      return sources;
    },
  });
  const alerts = injectedAlerts ?? createAlerts({
    gateHome,
    listEnvironments: () => environmentStore.list(),
    manager: backendManager,
    readRoutines: async ({ only, scheduled }) => collectRoutines({
      backends: await routineBackends({ entries: await backendManager.list(), manager: backendManager, routineRegistry, only, scheduled, onJobs: results.note }),
    }),
    phones: pushTokens,
    notify: (event) => pushNotifier.notify(event),
    composeBrief: createBriefComposer({ results, approvals: environmentService.approvals, questions, automationStore }),
  });
  alerts.start();

  // OpenCode's CLI protocol probe can time out while its native HTTP backend
  // is already usable. This fallback proves the actual chat path with a
  // read-only model catalogue request, without rewriting the CLI probe state.
  async function nativeBackendReady(environmentId, { signal } = {}) {
    const record = await environmentStore.get(environmentId).catch(() => null);
    if (signal?.aborted || !record?.enabled || record.adapterId !== 'opencode') return false;

    let adapter;
    try {
      adapter = environmentRegistry.get(record.adapterId);
    } catch {
      return false;
    }
    // OpenCode's descriptor omits `transport` for its native HTTP server; an
    // explicit stdio or per-turn transport must never qualify here.
    if (adapter?.adapterId !== 'opencode' || !adapter.server || (adapter.server.transport ?? 'http') !== 'http') {
      return false;
    }

    let backend;
    try {
      backend = await backendManager.get(environmentId);
    } catch {
      return false;
    }
    if (signal?.aborted || typeof backend?.listModels !== 'function') return false;
    try {
      const models = await backend.listModels();
      return !signal?.aborted && Array.isArray(models);
    } catch {
      return false;
    }
  }

  // How a request or a spoken turn that names no backend picks one: the
  // configured default if usable, else the first ready environment. Shared by
  // the REST routes' `resolveBackend` and the voice path's `runVoiceTurn`.
  const defaultBackendSelection = {
    stateOf: (environmentId) => environmentService.environmentState.get(environmentId)?.state,
    probe: async (environmentId) => (await environmentService.check(environmentId)).state,
    nativeReady: nativeBackendReady,
    defaultId: defaultBackendId,
  };

  /**
   * Whether an environment's backend could serve `method`, answered without
   * starting it.
   *
   * `get()` starts the environment's native server, so a walk that started every
   * attached backend in order to ask whether it implements one method
   * cold-started Codex and opencode on the first roster, skills or jobs read
   * after a Gate restart — only to learn it does not. A `null` verdict means the
   * answer is unknown, and unknown keeps the old behaviour: start it and let the
   * method check decide.
   */
  async function backendCanServe(entry, method) {
    const methods = await backendManager.methodsOf(entry.id);
    return methods === null || methods.has(method);
  }

  async function scheduledRoutineFor(backendId, botId = null, method = 'listJobs') {
    if (botId && !backendId) return null;
    if (backendId) {
      if (!await routineRegistry.isScheduled(backendId)) return null;
      return routineRegistry.forEnvironment(backendId, botId);
    }
    // Preserve ordering and the old fronting contract without starting a
    // backend merely to learn whether it owns routine methods.
    for (const entry of await backendManager.list()) {
      if (await routineRegistry.isScheduled(entry.id)) {
        return routineRegistry.forEnvironment(entry.id, botId);
      }
      const methods = await backendManager.methodsOf(entry.id);
      if (!methods || methods.has(method)) return null;
    }
    return null;
  }

  /**
   * Which attached environment serves a model, for a turn that named a provider
   * this Gate does not own (see core/backend-model-route.mjs).
   *
   * Only ever asked for such a turn: an id the Gate holds a record for is that
   * provider's turn to answer, and the app now sends this thread's environment
   * with every turn. Catalogs are cached per environment for a minute, so the
   * burst of turns a retry storm produces costs one read each. `/v1/models`
   * reads the same cache, so opening the picker warms the routing lookup too.
   */
  const modelRouter = createBackendModelRouter({
    listBackends: () => backendManager.list(),
    listModels: async (entry) => {
      const backend = await backendManager.get(entry.id);
      return backend.listModels();
    },
    ttlMs: catalogueTtlMs,
    staleMs: catalogueStaleMs,
    // Cache age is read on this clock only; the read deadlines race real
    // timers (`catalogueBoundTimers`), because those are two different
    // controls. This is the router's own `now`, left at its `Date.now` default.
    now: catalogueNow,
    responseTimeoutMs: catalogueResponseTimeoutMs,
  });

  /**
   * How the models on this host have actually behaved. Judged from real turns
   * only — a catalogue says what an environment claims to serve, and two
   * refused turns say whether it can (see core/model-health.mjs).
   */
  const modelHealth = createModelHealth({ file: modelHealthFile });

  /**
   * One turn's verdict, as the catalogue reads it: an upstream refusal or a
   * turn that completed with nothing to show is a failure, an answer clears
   * the model, and a turn the caller stopped — or that failed on a bug in this
   * Gate — says nothing at all about it (see core/model-fault.mjs).
   */
  function recordTurnOutcome(key, { text = '', hasContent = false, reason = '', error = null } = {}) {
    if (!key) return;
    const refusal = backendUpstreamRefusal(text);
    if (refusal) {
      modelHealth.recordFailure(key, refusal);
      return;
    }
    if (error !== undefined && error !== null) {
      // A throw is evidence about the model only when the model or its provider
      // produced it. Scored as a failure, a defect in the Gate hides the
      // operator's models for six hours and nothing in the picker says why
      // (2026-10-02); scored as a success it would clear a verdict the model
      // really earned. So it records nothing.
      if (isModelFault(error)) modelHealth.recordFailure(key, reason || String(error));
      return;
    }
    if (hasContent) modelHealth.recordSuccess(key);
    else modelHealth.recordFailure(key, reason || 'the backend completed the turn with no assistant content');
  }

  // Shell sessions for the app's Shell tab. See terminal.mjs for why this is a
  // piped shell rather than a PTY — it is what this client actually consumes.
  const terminalSessions = injectedTerminalSessions ?? createTerminalSessions();
  const commands = createCommandRunner({ file: join(gateHome, 'command-runs.json'), onFinished: notifyPush });
  const filesFor = (owner) => createWorkspaceFiles({ folders: foldersFor(gateHome, owner), listEnvironments: () => environmentStore.list() });
  const phoneCreated = new Set();
  const desk = createDesk({
    ...(config.deskRun ? { run: config.deskRun } : {}),
    ownTurns: () => new Set([
      ...phoneCreated,
      ...[...inFlightTurns.values()].map((turn) => turn.sessionId).filter(Boolean),
    ]),
  });
  const guardSend = createSendGuard({
    desk,
    isOwn: (id) => phoneCreated.has(id),
  });
  const handleWork = createWorkHandler({
    backendManager,
    foldersFor: (owner) => foldersFor(gateHome, owner),
    claudeHome: config.claudeHome ?? join(homedir(), '.claude'),
    desk,
  });
  // A real terminal when the phone asks for one and the optional packages are
  // installed; null otherwise, and the Shell tab stays in line mode.
  let ptySessionsPromise = injectedPtySessions !== undefined ? Promise.resolve(injectedPtySessions) : null;
  const ptySessions = () => {
    ptySessionsPromise ??= loadPtyRuntime().then((runtime) => (runtime ? createPtySessions({ runtime }) : null));
    return ptySessionsPromise;
  };
  let livePtySessions = injectedPtySessions ?? null;
  /** The session for an id, whichever kind it is. */
  const anyTerminalSession = (sid) => terminalSessions.get(sid) ?? livePtySessions?.get(sid) ?? null;
  /** A real terminal the caller owns; another caller's reads as missing. */
  const ownPtyShell = (sid, callerId) => {
    const session = livePtySessions?.get(sid) ?? null;
    return session && (session.owner === null || session.owner === callerId) ? session : null;
  };
  // Which response each real terminal is being sent to, by sid. A shell can be
  // taken over, so a closing stream has to know whether the shell is still its.
  const ptyStreams = new Map();
  const endPtyStream = (sid) => {
    const stream = ptyStreams.get(sid);
    ptyStreams.delete(sid);
    stream?.end();
  };
  // Open SSE responses, tracked so shutdown can end them. `server.close()`
  // waits for in-flight connections, and a terminal stream never finishes on
  // its own — without this a Gate with the Shell tab open cannot shut down.
  const terminalStreams = new Set();
  // The same for the two run-event relays. A run parked on an approval emits
  // nothing at all, so these streams last as long as the run does and
  // `server.close()` waits on every one of them: without ending them a shutdown
  // with a Runs sheet open never settles, and the SIGINT handler waits on it
  // forever.
  const runEventStreams = new Set();

  const tokenPath = join(root, '.tokens.json');

  // Live, mutable capability state. Recomputed by reload() after any
  // registry.instances.* mutation, so a new/edited/deleted instance is
  // reflected in routing, the manifest, and the RPC dispatch table without
  // restarting the Gate.
  /**
   * RPC method tables.
   *
   * Declared above `computeState()` because the manifest advertises their
   * names (`rpcMethods`), and a manifest built before they exist would ship an
   * empty list — which reads to the app as "this gateway dispatches nothing".
   * Both close over `state`/`reload` lazily, so the order is safe.
   */
  const registryMethods = {
    ...createRegistryMethods({ root, getState: () => state, reload: () => reload(), gateHome }),
    ...providerRpc,
    ...environmentRpc,
  };

  // Device tokens are Gate-owned, not a backend's. The store is created here
  // so `device.list` is on gatewayMethods before computeState advertises
  // rpcMethods — a method added after that first build would be dispatchable
  // but invisible until the next reload.
  const deviceTokens = new DeviceTokenStore(join(root, '.device-tokens.json'));
  // Everything a removed phone has open ends here, however it was removed.
  async function endDevice(deviceId) {
    // A waiting shell would otherwise run on for a phone that is no longer
    // allowed one, and an attached one would keep being sent to.
    for (const { sid } of livePtySessions?.list(deviceId) ?? []) endPtyStream(sid);
    livePtySessions?.closeFor(deviceId);
    terminalSessions.closeFor?.(deviceId);
    deviceStreams.endStreams(deviceId);
    for (let call; (call = voiceRpc.registry.liveForDevice(deviceId));) {
      voiceRpc.registry.end(call.voiceSessionId, 'device-revoked');
    }
    await commands.closeFor(deviceId);
    await pushTokens.remove(deviceId);
  }
  const deviceStreams = createDeviceStreams({
    deviceTokens,
    hasShells: (deviceId) => Boolean(livePtySessions?.list(deviceId).length),
    endDevice,
  });
  async function revokeDevice(deviceId) {
    const revoked = await deviceTokens.revoke(deviceId);
    if (revoked) await endDevice(deviceId);
    return revoked;
  }
  // A chat Session earns one notification per completed turn, and two replies
  // can read the same. The notifier keys a chat reply on the turn id this
  // seam attaches; a per-session sequence keeps it strictly per-turn, so a
  // replay of the same turn's event still collapses while a later turn with
  // identical text still notifies.
  const turnSeqs = new Map();
  function nextTurnId(sessionId) {
    const seq = (turnSeqs.get(sessionId) ?? 0) + 1;
    turnSeqs.set(sessionId, seq);
    return `turn-${seq}`;
  }
  function providerTurnOpts(callerId, turnId, sessionId) {
    return {
      callerId,
      turnId,
      sessionId: typeof sessionId === 'string' ? sessionId : null,
      onGateStopped: ({ reason, turnId: stoppedTurn, sessionId: stoppedIn }) => {
        if (typeof stoppedIn !== 'string' || !stoppedIn) return;
        notifyPush({
          trigger: 'final-response',
          sessionId: stoppedIn,
          turnId: stoppedTurn ?? nextTurnId(stoppedIn),
          text: `stopped: ${reason}`,
        });
      },
    };
  }
  async function finishProviderChat(providerId, body, res, callerId, turnId) {
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : null;
    const streamed = await dispatchChat(providerId, body ?? {}, res, providerTurnOpts(callerId, turnId, sessionId));
    if (streamed && sessionId) {
      notifyPush({
        trigger: 'final-response',
        sessionId,
        turnId: turnId ?? nextTurnId(sessionId),
        text: streamed,
      });
    }
  }
  environmentService.onRunEvent = notifyPush;
  // One worker for the whole Gate, spawned only when something asks for it to
  // be warm. The process starts without its models (about 4.7 GB): the first
  // call's `voice.open` loads them, later calls reuse them, and once they go
  // idle the process is replaced by a fresh one that holds none.
  const voiceWorkerPool = voicePool ?? createVoiceWorkerPool({
    spawn: () => spawnVoiceWorker({ paths: voicePaths() }),
    respawnAfterIdle: true,
    log: (line) => console.log(line),
  });
  const voiceHandoff = createVoiceHandoff({ gateHome, log: (line) => console.warn(line) });
  // A call must not pay for the model load, and neither must the operator who
  // only opened the call sheet: `voice.capabilities` warms the worker too. The
  // warm never blocks the caller (it is idempotent and a failure is named once),
  // and a warm that failed is simply retried by the next call's lease.
  let warmFailureNamed = false;
  const warmVoiceWorker = (state) => {
    if (!voiceWarmStart || state !== 'ready') return;
    Promise.resolve()
      .then(() => voiceWorkerPool.warm())
      .catch((error) => {
        if (warmFailureNamed) return;
        warmFailureNamed = true;
        console.log(`voice.worker warm failed ${error?.message ?? error}`);
      });
  };
  const voiceState = () => {
    const state = voiceStatus({ paths: voicePaths() });
    warmVoiceWorker(state.engines?.local?.state);
    return state;
  };

  // Voice sessions live on the Gate; the media socket (M2 task 2.2) reads the
  // same registry the RPC writes, so a grant and its socket cannot disagree.
  // Capabilities are read from the installed runtime (M5 task 5.2): `local` is
  // `ready` only once the venv and models are on disk, so `auto` cannot pick an
  // engine that is not there — and an engine that is there is warmed, so the
  // call that follows it does not pay for the load either.
  const voiceRpc = createVoiceRpc({
    log: (line) => console.log(line),
    capabilities: voiceState,
    install: {
      // The phone starts the same install the CLI runs, over the same runtime.
      start: () =>
        installVoice({
          paths: voicePaths(),
          runUv: uvRunner(),
          fetch: globalThis.fetch,
          log: () => {},
        }),
      status: () => voiceStatus({ paths: voicePaths() }).engines.local,
    },
    // One resolve per call: the backend that will answer is chosen when the
    // phone asks for the session, not when it first speaks, and every turn of
    // the call takes that one answer.
    prepareCallBackend: ({ voiceSessionId, thread }) => startVoiceBackendLease(backendManager, thread, {
      selection: defaultBackendSelection,
      locate: locateCallThread,
      // One line per call saying who will answer it and how that was decided:
      // the phone named it, the session's own environment was found, or the
      // Gate fell back to its default.
      onResolved: ({ backend, backendId, via }) => console.log(
        `voice.call backend session=${voiceSessionId} backend=${voiceBackendDescriptor(backend)}`
        + `${backendId ? ` environment=${backendId}` : ''} via=${via}`,
      ),
    }),
    // A thread with no session yet is not a reason to refuse a call: the Gate
    // opens the chat the call will answer in, the same way a first typed turn
    // opens one (VS-124).
    createCallSession: ({ thread }) => createCallThreadSession(thread),
  });

  /**
   * Which environment holds a call's session, when the phone did not say.
   *
   * The Gate keeps its own copy of the session lists it indexes, keyed by
   * environment and Bot, so for those a session id names where it lives and
   * the newest list that holds it wins (`keysWithSession` orders them). That
   * copy only covers Hermes: an OpenCode or Codex session is in no list the
   * Gate keeps, so the environments themselves are asked next, all at once.
   * A session nobody claims leaves the thread as it came, and the default rule
   * applies.
   */
  async function locateCallThread(thread) {
    const sessionId = typeof thread?.sessionId === 'string' ? thread.sessionId : '';
    if (!sessionId) return thread;
    for (const key of await sessionListIndex.keysWithSession(sessionId)) {
      const scope = parseSessionIndexKey(key);
      if (!scope.backendId) continue;
      return { ...thread, backendId: scope.backendId, ...(scope.botId ? { botId: scope.botId } : {}) };
    }
    const environmentId = await findSessionEnvironment(backendManager, sessionId);
    return environmentId ? { ...thread, backendId: environmentId } : thread;
  }

  /**
   * The chat a call answers in when the phone's thread names no session.
   *
   * A brand-new chat, and a Bot Chat the phone has never sent in, have no
   * session yet — and a call used to be refused there with "send a message
   * first" (VS-124). This opens it the way a first typed turn does: the thread's
   * own environment (or the Gate's default), the model the phone named, pinned
   * at creation so the thread is not born on the host default, and written
   * through to the Gate's copy of the session list so the next list shows it as
   * the newest conversation.
   *
   * The thread's own `backendId`/`botId` are honoured first, and a thread that
   * named neither is located exactly as a call's backend is (`locateCallThread`):
   * a session-less thread is unscoped, so that resolution is the default rule.
   */
  async function createCallThreadSession(thread) {
    const located = await locateCallThread(thread);
    const { backend, environmentId } = await resolveConversationScopeOrThrow(
      located.backendId,
      located.botId,
    );
    if (typeof backend?.createSession !== 'function') {
      throw namedRefusal(
        'This chat backend cannot open a conversation for a call',
        'session_unavailable',
        501,
      );
    }
    const named = typeof thread?.model === 'string' ? thread.model.trim() : '';
    const model = named ? parseQualifiedModel(named) : undefined;
    const created = await backend.createSession({ title: newVoiceCallTitle(), model });
    if (!created?.id) {
      throw namedRefusal(
        'This chat backend answered without a conversation',
        'session_start_failed',
        502,
      );
    }
    if (backend.kind === 'hermes') {
      await sessionListIndex.upsert(sessionIndexKey(environmentId, located.botId), {
        id: created.id,
        last_active: Date.now(),
        ...(created.title ? { title: created.title } : {}),
        ...(model?.modelId ? { model: model.modelId } : {}),
      }).catch(() => undefined);
    }
    return { sessionId: created.id, backendId: environmentId };
  }

  /**
   * A refusal that names itself.
   *
   * The RPC dispatcher puts `.code`/`.status` on the wire itself and the REST
   * routes wrap these in their own response, so one refusal serves both and the
   * two surfaces cannot drift on what an unknown Bot or an unroutable backend
   * is called.
   */
  function namedRefusal(message, code, status) {
    return Object.assign(new Error(message), { code, status });
  }

  /**
   * Scope a backend to a Bot, or refuse by name.
   *
   * A Bot is a Hermes profile, so the rules are the backend's to answer and the
   * Gate only relays them: no `forBot` is 501 (this backend has no Bots at all),
   * a profile that does not exist is 404 `unknown_bot`, and one with no key of
   * its own is 409 `bot_not_routable` — the three answers the REST routes have
   * always given, now reachable from the RPC dispatcher too.
   */
  async function forBotOrThrow(backend, botId) {
    if (typeof backend.forBot !== 'function') {
      throw namedRefusal('This backend does not implement bots', 'backend_unsupported', 501);
    }
    try {
      return await backend.forBot(botId);
    } catch (error) {
      const code = error?.code ?? 'backend_unsupported';
      throw namedRefusal(
        error?.message ?? `Could not route to bot "${botId}"`,
        code,
        code === 'unknown_bot' ? 404 : code === 'bot_not_routable' ? 409 : 501,
      );
    }
  }

  /**
   * Which attached environment owns a Bot (ADR 0016), or null. Ask each that can
   * scope to a Bot, in order: `unknown_bot` moves on; any other refusal means the
   * Bot is known but unhealthy there, so that environment still owns it and the
   * caller gets its honest refusal instead of a misleading "unknown bot".
   */
  async function findBotOwner(botId) {
    for (const entry of await backendManager.list()) {
      if (!await backendCanServe(entry, 'forBot')) continue;
      const candidate = await backendManager.get(entry.id).catch(() => null);
      if (typeof candidate?.forBot !== 'function') continue;
      try {
        await candidate.forBot(botId);
        return entry.id;
      } catch (error) {
        if (error?.code === 'unknown_bot') continue;
        return entry.id;
      }
    }
    return null;
  }

  /**
   * The first attached environment that owns Bots, or null.
   *
   * Shared by the resolver below and by the index key a Bot-scoped lookup
   * retires its row under: a Bot names its own environment, so both places need
   * the same answer to the same question and neither may answer it differently.
   */
  async function environmentWithBots(botId) {
    // Hermes profiles and OpenCode agents share one roster (ADR 0016), so a named
    // Bot is looked up rather than assumed to live on the first environment.
    if (botId) {
      const ownerId = await findBotOwner(botId);
      if (ownerId) return (await backendManager.list()).find((entry) => entry.id === ownerId) ?? { id: ownerId };
    }
    for (const entry of await backendManager.list()) {
      if (!await backendCanServe(entry, 'forBot')) continue;
      const candidate = await backendManager.get(entry.id).catch(() => null);
      if (candidate && typeof candidate.forBot === 'function') return entry;
    }
    return null;
  }

  /**
   * The one scope resolution behind every backend read, and it throws.
   *
   * The REST routes answer its refusals themselves; the RPC dispatcher puts
   * them on the wire. Both resolve the same way, so `bot=` means the same thing
   * to `GET /v1/sessions/{id}/messages` and to `session.restore` — the gap
   * where REST carried Bot scope and RPC ignored it entirely is what made a
   * session the operator could see read as "not found".
   *
   * Naming a Bot names the environment: a Bot is a Hermes profile, and Claude
   * Code / Codex / OpenCode have no notion of one, so the fallback cannot be
   * "whichever is attached first" (which sorts before Hermes on a typical Gate
   * and answered every Bot read from Claude Code). An explicit `backendId` still
   * wins over the Bot, so a deliberate pin is told the truth rather than
   * silently overridden.
   *
   * The environment id comes back with the backend because the session index is
   * keyed by it: a copy of "the sessions" only means something next to the
   * environment and the Bot it was read from.
   */
  async function resolveConversationScopeOrThrow(backendId, botId) {
    if (botId && !backendId) {
      const owner = await environmentWithBots(botId);
      if (owner) {
        return { backend: await forBotOrThrow(await backendManager.get(owner.id), botId), environmentId: owner.id };
      }
    }
    let environmentId = backendId;
    if (!environmentId && !botId) {
      // An unscoped read names no environment. The first attached one is wrong:
      // on a Mac that was a Hermes that could not start, while a ready OpenCode
      // sat beside it. The configured default wins when it is usable; otherwise
      // the first ready environment does.
      const picked = await selectDefaultBackend({
        entries: await backendManager.list(),
        ...defaultBackendSelection,
      });
      if (!picked.id) {
        const failure = picked.body?.error ?? {};
        throw namedRefusal(
          failure.message ?? 'No chat backend is attached to this Gate',
          failure.code ?? 'no_backend',
          picked.status ?? 404,
        );
      }
      environmentId = picked.id;
    }
    environmentId = environmentId ?? (await backendManager.list())[0]?.id;
    if (!environmentId) {
      throw namedRefusal('No chat backend is attached to this Gate', 'no_backend', 404);
    }
    let backend;
    try {
      backend = await backendManager.get(environmentId);
    } catch (error) {
      throw namedRefusal(error?.message ?? `Unknown backend "${environmentId}"`, 'unknown_backend', 404);
    }
    if (!botId) return { backend, environmentId };
    return { backend: await forBotOrThrow(backend, botId), environmentId };
  }

  /** The phone engine uses the same native adapter path as the media socket. */
  async function servePhoneVoiceTurn({ botId, body, res, callerId, deviceId, turnId }) {
    try {
      const thread = {
        botId,
        backendId: body.backendId,
        sessionId: body.sessionId,
      };
      const located = thread.backendId || thread.botId ? thread : await locateCallThread(thread);
      const { backend, environmentId } = await resolveConversationScopeOrThrow(located.backendId, located.botId);
      const text = lastUserText(body.messages);
      if (!text || lastUserImages(body.messages) || lastUserFiles(body.messages)) {
        throw namedRefusal('A call needs a spoken message, without attachments.', 'invalid_request', 400);
      }
      const model = body.model ? parseQualifiedModel(body.model) : undefined;
      const effort = await effortForTurn(backend, model, body.effort);
      const sessionId = body.sessionId ?? (await backend.createSession({ title: newVoiceCallTitle(), model })).id;
      if (res.destroyed) return;
      const voiceGate = {
        approvals: environmentService.approvals,
        botId: botId ?? backend.bot ?? null,
        deviceId: deviceId ?? 'bootstrap:phone-chat',
      };
      if (body.stream === true) {
        await noted(backend, { environmentId, botId: voiceGate.botId, owner: callerId }, () => streamBackendTurn(backend, sessionId, { text, model, ...(effort ? { effort } : {}) }, res, {
          callerId, turnId, backendId: environmentId, botId: located.botId, inFlightTurns, journal: turnJournal,
          keepaliveIntervalMs, detachedTurnMaxMs, detachedStallMs, detachedTurnLimit, voiceGate,
          peekUsage: () => usageService.peek(),
        }));
        return;
      }
      let reply = '';
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      const mirror = mirrorVoiceApprovals({ ...voiceGate, sessionId, backendId: environmentId, signal: controller.signal });
      let result;
      try {
        result = await noted(backend, { environmentId, botId: voiceGate.botId, owner: callerId }, () => runBackendTurn(backend, sessionId, { text, model, ...(effort ? { effort } : {}) }, {
          source: 'voice', voiceGate, voiceDeviceId: voiceGate.deviceId, signal: controller.signal,
          onDelta: (delta) => { reply += delta; },
          onApproval: mirror.open,
        }));
      } finally {
        mirror.close();
      }
      if (result.aborted || res.destroyed) return;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ session_id: sessionId, choices: [{ message: { role: 'assistant', content: reply } }] }));
    } catch (error) {
      if (res.headersSent) return;
      res.writeHead(error?.status ?? 502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: {
        code: error?.code ?? 'backend_error',
        message: error?.message ?? 'The backend could not answer this call.',
      } }));
    }
  }

  // A folder id travels with a chat and is checked on every read and every
  // message, not only when the chat starts. The switch belongs to the calling
  // phone, just like the folders in My folders.
  async function bindFolder(backend, folderId, callerId) {
    const store = foldersFor(gateHome, callerId);
    const row = (await store.list()).find((entry) => entry.id === folderId);
    if (!row || row.chats !== true) {
      throw namedRefusal('Chats can\u2019t work in that folder. You can allow it in My folders.', 'folder_not_allowed', 403);
    }
    const path = await store.chatPathFor(folderId);
    if (!path) {
      throw namedRefusal('That folder isn\u2019t on this PC any more.', 'folder_missing', 409);
    }
    if (typeof backend.inFolder !== 'function') {
      throw namedRefusal('Chats can\u2019t work in that folder on this backend', 'folder_not_supported', 400);
    }
    return backend.inFolder(path);
  }

  // The Hermes-dialect methods the app's command registry actually sends.
  // Resolution throws rather than writing a response: the RPC dispatcher below
  // owns the reply shape, unlike the REST routes' `resolveBackend`.
  const gatewayMethods = {
    ...createGatewayMethods({
      folderBackend: (backend, folderId, deviceId) => bindFolder(backend, folderId, deviceId ?? 'bootstrap-token'),
      routineScheduler: async (params) => {
        const botId = params?.botId ?? params?.bot;
        const environmentId = params?.backendId;
        if (environmentId) {
          if (!await routineRegistry.isScheduled(environmentId)) return null;
          return routineRegistry.forEnvironment(environmentId, botId ?? null);
        }
        if (botId) return null;
        for (const entry of await backendManager.list()) {
          if (await routineRegistry.isScheduled(entry.id)) {
            return routineRegistry.forEnvironment(entry.id, null);
          }
          const methods = await backendManager.methodsOf(entry.id);
          if (!methods || methods.has('listJobs')) return null;
        }
        return null;
      },
      listDevices: () => deviceTokens.list(),
      revokeDevice,
      // The scopes whose Gate-held lists contain an id, and where a confirmed
      // miss retires the row: this file owns the index, so the RPC path reads
      // and writes it through the same key the REST routes use.
      sessionScopes: async (sessionId) => (await sessionListIndex.keysWithSession(sessionId))
        .map(parseSessionIndexKey),
      allBackendScopes: async () => {
        const scopes = [];
        for (const entry of await backendManager.list()) {
          if (await backendCanServe(entry, 'getSession') || await backendCanServe(entry, 'listSessions')) {
            scopes.push({ backendId: entry.id });
          }
        }
        return scopes;
      },
      forgetSession: async (backendId, botId, sessionId) => {
        // The window the row was listed under is keyed by the environment the
        // list resolved to, and a Bot-only lookup (which is what the app sends
        // whenever a Bot is selected) names no environment at all. Keying on the
        // raw params would look under `|default`, a window nothing was ever
        // written to, and the stale row would survive the miss that retired it.
        const environmentId = backendId ?? (botId ? (await environmentWithBots(botId))?.id : undefined);
        await sessionListIndex.remove(sessionIndexKey(environmentId, botId), sessionId);
        turnSeqs.delete(sessionId);
      },
      // One session out of the Gate's own copy of that scope's list. It answers
      // the exact-id lookup for an environment whose backend has no get-by-id
      // read of its own, where the only alternative is listing the whole
      // catalogue: 3-38 s against a 6.2 GB `state.db`, paid on every tap of the
      // thread sheet. A miss still goes to the backend, so a row the copy has
      // outlived is reported gone rather than answered from here.
      cachedSession: async (backendId, botId, sessionId) => {
        const environmentId = backendId ?? (botId ? (await environmentWithBots(botId))?.id : undefined);
        if (!environmentId) return null;
        const held = await sessionListIndex.get(sessionIndexKey(environmentId, botId));
        return held?.sessions.find((row) => row?.id === sessionId) ?? null;
      },
      sessionSearchBoundMs: sessionLookupBoundMs,
      async getBackend(backendId, botId, method) {
        // A named Bot or a named environment resolves through the shared scope
        // rules, so `bot=` routes the same way here as it does for every REST
        // route and an unroutable Bot fails by name instead of falling through
        // to whichever environment sorts first.
        // A Bot's own record is read and written unscoped: one that cannot be
        // messaged still has a soul and memory.
        if (!backendId && botId && BOT_RECORD_METHODS.has(method)) {
          const owner = await findBotOwner(botId);
          if (owner) return backendManager.get(owner);
        } else if (backendId || botId) {
          return (await resolveConversationScopeOrThrow(backendId, botId)).backend;
        }
        const entries = await backendManager.list();
        // No scope named: same rule as the REST routes, prefer a backend that
        // can answer rather than whichever happens to be attached first.
        if (method) {
          for (const entry of entries) {
            if (!await backendCanServe(entry, method)) continue;
            const backend = await backendManager.get(entry.id).catch(() => null);
            if (backend && typeof backend[method] === 'function') return backend;
          }
        }
        const id = entries[0]?.id;
        if (!id) throw namedRefusal('No chat backend is attached to this Gate', 'no_backend', 404);
        return backendManager.get(id);
      },
    }),
    ...notificationMethods,
    // A phone that has just registered has its usage notices on.
    'notifications.register': async (params, ctx) => {
      const registered = await notificationMethods['notifications.register'](params, ctx);
      void usageAlerts.start().catch(() => {});
      alerts.start();
      return registered;
    },
    ...voiceRpc.methods,
    ...approvalRpc.methods,
    ...questionRpc.methods,
  };

  // Resolve the backend that answers a spoken turn the same way a typed turn
  // does: a named Bot owns its environment, an explicit backendId wins, and no
  // Bot means the first attached backend. Returns null instead of writing an
  // HTTP response, because a voice turn has none.

  /**
   * The provider roster, for the surfaces that can carry on without it.
   *
   * A roster whose directory could not be read is not an empty roster, and every
   * one of these three reads it as one when it is handed `[]`: the manifest
   * advertises no models, the model catalogue offers none, and routing finds no
   * advertised provider. The store already named the failure; this names it again
   * where the consequence shows. `/v1/providers` does not swallow it — a caller
   * asking for the roster is answered 503, because "you have none" and "I could
   * not read them" must not look the same.
   */
  async function listProvidersOrEmpty() {
    return providerService.list().catch((error) => {
      console.error(`gate: the provider roster is unavailable for this request (${error.message})`);
      return [];
    });
  }

  async function computeState() {
    const { kinds, instances } = await loadCapabilities(root);
    const providers = instances
      .filter((instance) => instance.kind === 'provider')
      .map((instance) => ({ id: instance.id, label: instance.label, config: instance.config }));
    // Sessions and tools are only advertised because a backend actually
    // provides them; a Gate with no environment attached must not claim either.
    const backends = await backendManager.describe().catch(() => []);
    // v2 providers live under Gate home and are owned by ProviderService, so
    // loadCapabilities(root) — which only reads the legacy registry — cannot
    // see them. A failure here must not take the manifest down.
    const providerSnapshots = await listProvidersOrEmpty();
    // Built before the manifest so its keys can be advertised: a capability
    // instance that contributes methods must appear in `rpcMethods` on the
    // same reload that registers it, not on the next restart.
    const dispatch = buildInstanceHandlers(kinds, instances);
    const manifest = buildManifest({
      name,
      version,
      backends,
      providerSnapshots,
      capabilityKinds: describeKinds(kinds),
      capabilityInstances: resolveManifestInstances(kinds, instances),
      rpcMethods: [...new Set([
        ...Object.keys(registryMethods),
        ...Object.keys(gatewayMethods),
        ...dispatch.keys(),
      ])].sort(),
      ipv4: tailnetIpv4FromInterfaces(),
    });
    return { kinds, instances, providers, manifest, dispatch };
  }

  // Assigning a whole snapshot is only safe while the snapshots arrive in the
  // order their reads did: two RPC surfaces reload this same state, and an older
  // read that finished last used to hide a provider or an instance that had
  // already been created. See `createSerialReload`.
  let state = await computeState();
  const reload = createSerialReload(async () => {
    const next = await computeState();
    state = next;
    return next;
  });
  // The manifest advertises readiness, and readiness is only as good as the last
  // real turn — so a turn that moved the verdict has to be able to move it.
  // Debounced because turns arrive in bursts and a phone retrying would
  // otherwise rebuild the whole state once per attempt.
  const scheduleOutcomeReload = createDebouncedReload(
    () => reload().catch(() => undefined),
    { delayMs: outcomeReloadDelayMs },
  );

  /**
   * Whether the Gate itself owns this provider id — a v2 store record or a
   * legacy registry entry, the same two sources `dispatchChat` resolves.
   *
   * Asked before a scope-less turn is routed to an environment: a provider the
   * Gate holds is that vendor's turn, and an environment that happens to list
   * the same string is a coincidence this route must not act on.
   */
  async function gateOwnsProvider(providerId) {
    if (!providerId) return false;
    const record = await providerStore.get(providerId).catch(() => null);
    return Boolean(record) || state.providers.some((item) => item.id === providerId);
  }

  /**
   * The models a provider itself declares, for a turn that names none.
   *
   * The v2 record is authoritative when the Gate has one: its legacy twin is a
   * stale bootstrap copy whose `models[]` must never win (see `dispatchChat`).
   * Only a provider with no v2 record reads its registry entry's list.
   *
   * A row the provider marks runnable is preferred, but a catalogue whose rows
   * are all unavailable is still this provider's catalogue: the caller named
   * this provider, so its own refusal is the honest answer — never another
   * provider's model. Keyless and disabled providers are included for the same
   * reason; their turn then fails on their own credentials, not someone else's.
   */
  function declaredModelsFor(providerId, snapshots) {
    const snapshot = snapshots.find((item) => item?.id === providerId);
    if (snapshot) {
      const rows = snapshot.catalog?.models ?? [];
      const runnable = rows
        .filter((model) => model?.id && model.available !== false)
        .map((model) => model.id);
      return runnable.length > 0
        ? runnable
        : rows.map((model) => model?.id).filter(Boolean);
    }
    const legacy = state.providers.find((item) => item?.id === providerId);
    return (legacy?.config?.models ?? []).filter((model) => typeof model === 'string' && model);
  }

  /**
   * Send a chat request to whichever component actually owns the provider's
   * credentials.
   *
   * `migrateLegacyProviders` copies `registry/<id>.json` into the v2 store but
   * leaves the original file in place, so `loadCapabilities` keeps surfacing a
   * legacy twin under the same id forever. That twin must never win: the flavor
   * codecs deliberately emit no auth header (auth moved into provider profiles
   * — see gate/flavors/openai.mjs), and its `apiKeyEnv`/static `models[]` are
   * the stale bootstrap values. Routing a migrated provider through proxyChat
   * reaches the vendor unauthenticated and rejects every model discovered since.
   */
  async function dispatchChat(providerId, body, res, durableOpts = {}) {
    const record = await providerStore.get(providerId);
    const legacy = state.providers.find((item) => item.id === providerId);

    if (!record && !legacy) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `Unknown provider "${providerId}"`, code: 'unknown_provider' } }));
      return null;
    }

    // `streaming: false` is declared on the registry record and has no v2
    // equivalent yet, so the twin stays authoritative for that one capability.
    if (body.stream === true && legacy?.config.streaming === false) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: { message: `Provider "${providerId}" does not support streaming`, code: 'streaming_unsupported' },
      }));
      return null;
    }

    let durable = null;
    if (body.stream === true && durableOpts.turnId) {
      durable = await bindDurableTurn(res, {
        callerId: durableOpts.callerId ?? 'anonymous',
        turnId: durableOpts.turnId,
        sessionId: durableOpts.sessionId ?? null,
        model: body.model ?? null,
        inFlightTurns,
        journal: turnJournal,
        keepaliveIntervalMs,
        detachedTurnMaxMs,
        detachedStallMs,
        detachedTurnLimit,
        onGateStopped: durableOpts.onGateStopped ?? null,
      });
      if (durable.replayed) return null;
    }

    if (record) return await chatViaProviderService(providerId, record, body, res, durable);
    return await proxyChat(root, legacy, body, res, {
      headersTimeoutMs: upstreamHeadersTimeoutMs,
      keepaliveIntervalMs,
      durable,
    });
  }

  /**
   * Record how a turn really went, and let the manifest follow when it moved the
   * verdict. A streamed turn is only ever recorded from the relay's answer, once
   * the final frame is written, so the store write is the only thing left between
   * the client and the handler settling and `end()` never waits for it. A failure
   * here is swallowed: the turn has already been answered, and a store that
   * cannot record it is not the phone's problem.
   */
  async function noteTurnOutcome(providerId, error) {
    const outcome = await providerService.noteChatOutcome(providerId, error).catch(() => undefined);
    if (outcome?.changed) scheduleOutcomeReload();
  }

  /** Chat through the v2 ProviderService, which resolves the vault credential. */
  async function chatViaProviderService(providerId, record, body, res, durable = null) {
    const wantsStream = body.stream === true;
    const flavorModule =
      record.config?.registration?.protocol === 'anthropic_messages' ? anthropicFlavor : openaiFlavor;

    // The adapter threads this into its own fetch. An unnamed turn still dies
    // with the socket; a named one is aborted only by Stop, a stall, or a restart.
    const upstream = providerUpstreamCall(res, {
      headersTimeoutMs: upstreamHeadersTimeoutMs,
      abortSignal: durable?.controller.signal,
    });
    let result;
    try {
      result = await providerService.chat({
        providerId,
        model: body.model,
        messages: body.messages ?? [],
        stream: wantsStream,
      }, upstream.signal);
    } catch (error) {
      if (upstream.clientGone) {
        if (durable && !durable.turn?.finished) durable.endTurn('cancelled');
        durable?.finishStream();
        return null;
      }
      if (upstream.timedOut) {
        const bodyError = { message: 'The provider did not answer within the header timeout.', code: 'upstream_timeout' };
        failDurableBeforeStream(durable, bodyError);
        res.writeHead(504, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: bodyError }));
        return null;
      }
      // A configuration state is not a verdict on the provider: nothing was
      // asked of it, so nothing it answered says whether it can complete a turn.
      const configured = CONFIGURATION_ERROR_CODES.has(error.code);
      // Readiness is only as good as its last real turn: a catalog probe passes
      // on a provider whose account cannot pay for a completion. A phone that
      // already left is not that turn — same guard as streamBackendTurn.
      if (!configured && !durable?.clientDisconnected) await noteTurnOutcome(providerId, error);
      const status = configured
        ? 409
        : Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
          ? error.status
          : 502;
      const bodyError = { message: error.message, code: error.code || 'upstream_error' };
      failDurableBeforeStream(durable, bodyError);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: bodyError }));
      return null;
    } finally {
      // Headers (or the whole answer) are in: a slow stream is not a timeout.
      upstream.clearWatchdog();
    }

    // A streamed turn is not decided at its headers. Headers only say the
    // vendor accepted the request: the relay reports how it ENDED, and until it
    // does there is nothing honest to record. So the answer, the frames and the
    // record all come from the same run — which is the only way a vendor whose
    // stream dies mid-reply stops being advertised as ready.
    if (!wantsStream) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: `gate-${Date.now()}`,
        object: 'chat.completion',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: flavorModule.parseResponseText(result) },
          finish_reason: 'stop',
        }],
      }));
      await noteTurnOutcome(providerId, null);
      return null;
    }

    // Profile adapters hand back the raw upstream Response; the local-interface
    // adapter hands back an async iterator of already-parsed SSE events.
    // The registration's own budget bounds how long the vendor may be silent
    // mid-reply -- the same number its first byte was bounded by, so one answer
    // cannot sit in one place forever and the next in another.
    const idleTimeoutMs = record.config?.requestPolicy?.timeoutMs ?? DEFAULT_UPSTREAM_IDLE_TIMEOUT_MS;
    const outcome = typeof result?.body?.getReader === 'function'
      ? await relayNormalizedSse(result, flavorModule, res, { upstream, keepaliveIntervalMs, durable, idleTimeoutMs })
      : await relayIteratorSse(result, res, { upstream, keepaliveIntervalMs, durable });
    if (durable) {
      const { reply, record } = concludeDurableProviderTurn(durable, outcome);
      // Stop, a dropped phone, or the Gate ending the turn are the caller's
      // business, not evidence about the provider. A real completion or a
      // vendor error, watched through to the end, still is.
      if (record === 'success') await noteTurnOutcome(providerId, null);
      else if (record) await noteTurnOutcome(providerId, record);
      return reply;
    }
    // A turn the client stopped is not a failure and not a success: it says
    // nothing about the provider, so nothing is written for it.
    if (outcome?.ok) await noteTurnOutcome(providerId, null);
    else if (outcome?.error) await noteTurnOutcome(providerId, outcome.error);
    return null;
  }

  // Initialize token store
  const tokenStore = new TokenStore(tokenPath);
  const token = await tokenStore.ensureToken();

  const pairing = new PairingStore(join(root, '.pairing.json'));
  const relay = injectedRelayService ?? (relayUrl
    ? createRelayService({ home: gateHome, relayUrl, pairing, getPort: () => server.address()?.port ?? port })
    : null);
  const replayCache = new ReplayCache();

  async function servePairingPageBeforeMiddleware(req, res) {
    let pathname;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      return false;
    }
    return await handlePairingPage({
      req,
      res,
      pathname,
      method: req.method,
      pairing,
      deviceTokens,
      removeDevice: revokeDevice,
      relay,
      port: server.address()?.port ?? port,
    });
  }

  // Routines this Gate runs itself. The turns are the same journaled path a
  // chat uses, under a Gate-owned caller, so a step's approval or question
  // reaches the phone the way a chat's does.
  const automationTurns = createAutomationTurns({
    runTurn: (backend, sessionId, input, options) => noted(backend, options.noteAs, () => runBackendTurn(backend, sessionId, input, options)),
    journal: turnJournal,
    approvals: environmentService.approvals,
    questions,
    resolveBackend: async ({ botId, backendId } = {}) => {
      const scope = await resolveConversationScopeOrThrow(backendId, botId);
      return { backend: scope.backend, backendId: scope.environmentId, botId: botId ?? null };
    },
  });
  const automationRunner = createAutomationRunner({
    store: automationStore,
    turns: automationTurns,
    // A routine waiting on an approval cannot hang past its own ten-minute limit.
    waitingLimitMs: 10 * 60 * 1000,
    notify: (event) => notifyPush(event),
  });
  const automationSchedule = createAutomationSchedule({
    store: automationStore,
    startRun: (snapshot, options) => automationRunner.occupy(snapshot, options),
  });

  // Create HTTP server
  const server = createServer(async (req, res) => {
    // Whether this came through the Gate's own relay tunnel. The mark is read
    // once and removed, so nothing further on can pass it along.
    const { viaRelay, roomId: relayRoom } = readRelayMark(req.headers[RELAY_MARK_HEADER]);
    delete req.headers[RELAY_MARK_HEADER];

    // This operator-only page has to reject remote and forwarded requests
    // before any middleware can consume their body.
    if (await servePairingPageBeforeMiddleware(req, res)) return;

    // Web CORS: opt-in via --allow-origin / VERSUTUS_GATE_ALLOW_ORIGIN. Until
    // the operator names origins this handles nothing at all (core/cors.mjs).
    if (webCors(req, res)) return;

    // One-shot JSON answers go out gzipped for the clients that ask; streams and
    // small answers are handed straight back to node:http (core/http-compress.mjs).
    enableJsonCompression(req, res);

    // Set common headers
    res.setHeader('Content-Type', 'application/json');

    // Parse URL and method. A malformed Host (spaces, extra colons) makes
    // `new URL` throw; sitting outside the try that used to mean an
    // unhandled rejection, an unanswered socket, and — past 20 in a minute —
    // the process-guard restart.
    let url;
    try {
      url = new URL(req.url ?? '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      res.writeHead(400);
      res.end(JSON.stringify({ error: { message: 'Invalid Host or request URL', code: 'invalid_host' } }));
      return;
    }
    const pathname = url.pathname;
    const method = req.method;

    const invalidJsonBody = new Error('Request body must be valid JSON');
    const bodyTooLarge = new Error('Request body is too large');
    // Count bytes as they arrive and stop at the limit: an unauthenticated
    // caller must never be able to exhaust memory (or disk) by streaming a
    // body no route could ever use.
    async function readBytesBody(req, { maxBytes } = {}) {
      const chunks = [];
      let total = 0;
      let exceeded = false;
      for await (const chunk of req) {
        total += chunk.length;
        if (maxBytes !== undefined && total > maxBytes) {
          exceeded = true;
          break;
        }
        chunks.push(chunk);
      }
      if (exceeded) {
        throw bodyTooLarge;
      }
      return Buffer.concat(chunks);
    }

    async function readJsonBody(req, { maxBytes } = {}) {
      const text = (await readBytesBody(req, { maxBytes })).toString('utf8');
      // Bodyless Routine actions are valid; nonempty invalid JSON is not.
      if (text.length === 0) return null;
      try {
        return JSON.parse(text);
      } catch {
        throw invalidJsonBody;
      }
    }

    try {
      if (await handlePublicRoute({
        req,
        res,
        pathname,
        method,
        state,
        replayCache,
        deviceTokens,
        pairing,
        port: server.address()?.port ?? port,
        verifySignedAccessRequest,
        readJsonBody,
        viaRelay,
      })) return;

      // Check if route exists before requiring authentication
      // This allows us to return 404 for unknown routes
      const commandRoute = method === 'GET' ? commandRead.exec(pathname) : method === 'POST' ? commandWrite.exec(pathname) : null;
      const isKnownAuthenticatedRoute =
        !!commandRoute ||
        (pathname === '/v1/models' && method === 'GET') ||
        (pathname === '/v1/gate' && method === 'GET') ||
        (pathname === '/v1/activity' && method === 'GET') ||
        (pathname === '/v1/routines' && method === 'GET') ||
        isResultsRoute(method, pathname) ||
        isAlertRoute(method, pathname) ||
        (pathname === '/v1/usage' && method === 'GET') ||
        (pathname === '/v1/usage/alerts' && (method === 'GET' || method === 'PUT')) ||
        (pathname === '/v1/usage/tell-me' && method === 'POST') ||
        (pathname === '/v1/providers' && method === 'GET') ||
        /^\/v1\/providers\/[^/]+$/.test(pathname) ||
        /^\/p\/[^/]+\/v1\/models$/.test(pathname) ||
        (pathname === '/v1/chat/completions' && method === 'POST') ||
        (pathname === '/v1/chat/cancel' && method === 'POST') ||
        (pathname === '/v1/turns' && method === 'GET') ||
        /^\/v1\/turns\/[^/]+\/events$/.test(pathname) ||
        (method === 'GET' && /^\/v1\/turns\/[^/]+$/.test(pathname)) ||
        /^\/p\/[^/]+\/v1\/chat\/completions$/.test(pathname) ||
        (pathname === '/v1/backends' && method === 'GET') ||
        (pathname === '/v1/toolsets' && method === 'GET') ||
        (pathname === '/v1/terminal/stream' && method === 'GET') ||
        (pathname === '/v1/terminal/input' && method === 'POST') ||
        (pathname === '/v1/terminal/resize' && method === 'POST') ||
        (pathname === '/v1/terminal/sessions' && method === 'GET') ||
        (pathname === '/v1/terminal/close' && method === 'POST') ||
        (/^\/v1\/files\/(?:roots|list|read|recent)$/.test(pathname) && method === 'GET') ||
        (pathname === '/v1/folders' && (method === 'GET' || method === 'PUT')) ||
        (method === 'PUT' && /^\/v1\/folders\/[^/]+$/.test(pathname)) ||
        (method === 'POST' && /^\/v1\/folders\/[^/]+\/files$/.test(pathname)) ||
        (pathname === '/v1/work' && method === 'GET') ||
        (pathname === '/v1/system/health' && method === 'GET') ||
        (pathname === '/v1/files/write' && method === 'PUT') ||
        (pathname === '/v1/terminal/history' && method === 'GET') ||
        (pathname === '/v1/skills' && method === 'GET') ||
        (pathname === '/v1/bots' && method === 'GET') ||
        (pathname === '/v1/bots' && method === 'POST') ||
        (method === 'GET' && /^\/v1\/bots\/[^/]+$/.test(pathname)) ||
        (method === 'PATCH' && /^\/v1\/bots\/[^/]+$/.test(pathname)) ||
        (pathname === '/v1/bots/handoff' && method === 'POST') ||
        (pathname === '/v1/bot-groups' && (method === 'GET' || method === 'POST')) ||
        /^\/v1\/bot-groups\/[^/]+\/messages$/.test(pathname) ||
        /^\/v1\/bot-groups\/[^/]+\/leave$/.test(pathname) ||
        (method === 'PATCH' && /^\/v1\/bot-groups\/[^/]+$/.test(pathname)) ||
        (method === 'DELETE' && /^\/v1\/bot-groups\/[^/]+$/.test(pathname)) ||
        // Note the divergence from plain /health, which is unauthenticated:
        // detailed diagnostics expose backend internals and need a token.
        (pathname === '/health/detailed' && method === 'GET') ||
        (pathname === '/v1/jobs' && (method === 'GET' || method === 'POST')) ||
        /^\/v1\/jobs\/[^/]+\/(run|pause|resume)$/.test(pathname) ||
        (method === 'DELETE' && /^\/v1\/jobs\/[^/]+$/.test(pathname)) ||
        (method === 'PATCH' && /^\/v1\/jobs\/[^/]+$/.test(pathname)) ||
        (pathname === '/v1/sessions' && (method === 'GET' || method === 'POST')) ||
        (method === 'DELETE' && /^\/v1\/sessions\/[^/]+$/.test(pathname)) ||
        /^\/v1\/sessions\/[^/]+\/messages$/.test(pathname) ||
        (method === 'POST' && /^\/v1\/sessions\/[^/]+\/copy$/.test(pathname)) ||
        (method === 'GET' && /^\/v1\/sessions\/[^/]+\/changes$/.test(pathname)) ||
        (method === 'POST' && /^\/v1\/sessions\/[^/]+\/changes\/(?:discard|restore)$/.test(pathname)) ||
        ((method === 'GET' || method === 'PUT') && /^\/v1\/sessions\/[^/]+\/mode$/.test(pathname)) ||
        (pathname === '/v1/environments' && method === 'GET') ||
        (pathname === '/v1/environments/tools' && method === 'GET') ||
        /^\/v1\/environments\/tools\/[^/]+$/.test(pathname) ||
        /^\/v1\/environments\/[^/]+\/runs$/.test(pathname) ||
        /^\/v1\/environments\/[^/]+\/runs\/[^/]+\/events$/.test(pathname) ||
        /^\/v1\/environments\/[^/]+\/runs\/[^/]+\/cancel$/.test(pathname) ||
        /^\/v1\/environments\/[^/]+\/runs\/[^/]+\/approve$/.test(pathname) ||
        (pathname === '/v1/runs' && method === 'POST') ||
        (method === 'GET' && /^\/v1\/runs\/[^/]+$/.test(pathname)) ||
        /^\/v1\/runs\/[^/]+\/(events|stop|approval)$/.test(pathname) ||
        (pathname === '/v1/capabilities/rpc' && method === 'POST') ||
        /^\/p\/[^/]+\/v1\/capabilities\/rpc$/.test(pathname) ||
        isAutomationRoute(method, pathname);

      if (!isKnownAuthenticatedRoute) {
        // Unknown route - return 404
        res.writeHead(404);
        res.end(JSON.stringify({
          error: 'Not Found',
          message: `${method} ${pathname} not found`,
        }));
        return;
      }

      // All authenticated endpoints require authentication
      const authHeader = req.headers.authorization;
      // The device grant is kept, not just counted: it is the only caller
      // identity the Gate has, and terminal sessions are bound to it.
      let deviceGrant;
      try {
        deviceGrant = await deviceTokens.verify(authHeader);
      } catch (error) {
        // A Windows read lock is not "no such token": answering 401 here
        // tells the operator to re-pair every phone.
        if (error?.code === 'EBUSY' || error?.code === 'EPERM' || error?.code === 'EACCES') {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'Service Unavailable',
            message: 'Device token store is temporarily unreadable',
          }));
          return;
        }
        throw error;
      }
      const isAuthenticated = (await tokenStore.verify(authHeader)) || Boolean(deviceGrant);
      const callerId = deviceGrant?.deviceId ?? 'bootstrap-token';

      if (!isAuthenticated) {
        // The log is the only place a refusal can be diagnosed from; the line
        // names the credential's shape, never its value (auth-failure.mjs).
        console.warn(describeAuthFailure({
          method,
          pathname,
          authorization: authHeader,
          remoteAddress: req.socket.remoteAddress,
        }));
        res.writeHead(401);
        res.end(JSON.stringify({
          error: 'Unauthorized',
          message: 'Bearer token required',
        }));
        return;
      }

      if (deviceGrant) {
        deviceStreams.track(deviceGrant.deviceId, res);
        // So that Remove on the pairing page can take this device's key too.
        if (relayRoom) {
          void relay?.noteDevice?.(relayRoom, deviceGrant.deviceId)
            ?.catch((error) => console.error(`[gate] could not note a phone's device: ${error.message}`));
        }
      }

      // Authenticated endpoints

      if (pathname === '/v1/gate' && method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(await loadGateIdentity(gateHome)));
        return;
      }

      if (pathname === '/v1/activity' && method === 'GET') {
        const parsedSince = parseActivitySince(url.searchParams.get('since'));
        if (parsedSince.error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: parsedSince.error, code: 'invalid_since' } }));
          return;
        }
        const requestedBackendId = url.searchParams.get('backendId') || undefined;
        let entries;
        try {
          entries = (await backendManager.list())
            .filter((entry) => !requestedBackendId || entry.id === requestedBackendId);
        } catch (error) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error?.message ?? 'Could not list backends', code: 'activity_read_failed' } }));
          return;
        }
        const backends = await Promise.all(entries.map(async (entry) => {
          const canListSessions = await backendCanServe(entry, 'listSessions');
          return {
            id: entry.id,
            label: entry.label,
            listRuns: () => environmentService.listRuns(entry.id, 100),
            ...(canListSessions ? {
              // The start is bounded separately from the read: a cold OpenCode
              // server takes far longer than 8 s to come up, and counting that
              // against the read reported it as a failed backend.
              listSessions: () => readActivitySessions({
                start: () => backendManager.get(entry.id),
                ...(entry.adapterId === 'hermes' ? {
                  readSessions: (backend, limit) => heldActivity.read({
                    backend, environmentId: entry.id, since: parsedSince.timestamp, limit,
                  }),
                } : {}),
              }),
            } : {}),
          };
        }));
        try {
          const result = await collectActivity({
            since: parsedSince.since,
            backendId: requestedBackendId,
            backends,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (error) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error?.message ?? 'Could not read activity', code: 'activity_read_failed' } }));
        }
        return;
      }

      // Every backend's routines in one read, mirroring /v1/activity's coverage
      // contract. It is a read, so it needs no device scope, and the per-host
      // timeout keeps one unresponsive environment from holding the list.
      if (pathname === '/v1/routines' && method === 'GET') {
        const requestedBackendId = url.searchParams.get('backendId') || undefined;
        let entries;
        try {
          entries = (await backendManager.list())
            .filter((entry) => !requestedBackendId || entry.id === requestedBackendId);
        } catch (error) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error?.message ?? 'Could not list backends', code: 'routines_read_failed' } }));
          return;
        }
        const backends = await routineBackends({ entries, manager: backendManager, routineRegistry, onJobs: results.note });
        try {
          const result = await collectRoutines({ backendId: requestedBackendId, backends });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (error) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error?.message ?? 'Could not read routines', code: 'routines_read_failed' } }));
        }
        return;
      }

      // Plan limits. Same access as routines: a read, no device scope. The
      // body is percents, times and plan names. Reader failures stay in the
      // service, which keeps the last good numbers.
      if (pathname === '/v1/usage' && method === 'GET') {
        try {
          const result = await usageService.read({ fresh: url.searchParams.get('fresh') === '1' });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Could not read usage', code: 'usage_read_failed' } }));
        }
        return;
      }

      if ((pathname === '/v1/usage/alerts' && (method === 'GET' || method === 'PUT'))
        || (pathname === '/v1/usage/tell-me' && method === 'POST')) {
        let deviceId;
        try {
          deviceId = alertsDeviceId(deviceGrant, url.searchParams.get('deviceId'));
        } catch (error) {
          const status = error?.status === 403 ? 403 : 400;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              message: status === 403 ? 'A paired device grant is required' : 'Choose on or off for each notice.',
              code: status === 403 ? 'pairing_required' : 'invalid_alerts',
            },
          }));
          return;
        }
        try {
          if (method === 'GET') {
            const settings = await usageAlerts.get(deviceId);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(settings));
            return;
          }
          const body = await readJsonBody(req);
          const result = method === 'PUT'
            ? await usageAlerts.put(deviceId, body)
            : await usageAlerts.tellMe(deviceId, body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (error) {
          if (error === invalidJsonBody || error === bodyTooLarge) throw error;
          const status = error?.status === 400 ? 400 : 500;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              message: status === 400 ? error.message : 'Could not save usage alerts',
              code: status === 400 ? 'invalid_alerts' : 'usage_alerts_failed',
            },
          }));
        }
        return;
      }

      // A device grant acts only where its recorded scopes say it may. The
      // acting routes are listed above; the check is central so a new route
      // that forgets it is a missing table entry, not a silent hole. The
      // Gate's own token carries no device grant and stays unrestricted.
      if (deviceGrant) {
        const requirement = DEVICE_ACT_SCOPES.find(
          (rule) => rule.method === method && rule.path.test(pathname),
        );
        if (requirement && !grantHasScope(deviceGrant.scopes, requirement.scope)) {
          writeScopeRefusal(res, requirement);
          return;
        }
      }

      if (isAlertRoute(method, pathname)) {
        const handle = createAlertHandler({ alerts, readBody: (request) => readJsonBody(request, { maxBytes: AUTH_MAX_BODY_BYTES }) });
        if (await handle({ req, res, method, pathname, url, deviceGrant })) return;
      }

      if (isResultsRoute(method, pathname)) {
        const handle = createResultsHandler({
          results,
          manager: backendManager,
          environmentStore,
          automationStore,
          readBody: (request) => readJsonBody(request, { maxBytes: AUTH_MAX_BODY_BYTES }),
        });
        if (await handle({ req, res, method, pathname, url })) return;
      }

      if (isAutomationRoute(method, pathname)) {
        const handle = createAutomationHandler({
          store: automationStore,
          runner: automationRunner,
          readBody: (request) => readJsonBody(request, { maxBytes: AUTH_MAX_BODY_BYTES }),
        });
        if (await handle({ req, res, method, pathname, url })) return;
      }

      if ((pathname === '/v1/providers' || /^\/v1\/providers\/[^/]+$/.test(pathname)) &&
          await handleProviderRoute({
            req,
            res,
            url,
            pathname,
            method,
            providerService,
            providerStore,
            state,
            backendManager,
            modelRouter,
            modelHealth,
            listProvidersOrEmpty,
            resolveConversationScope,
            curateModels,
          })) return;

      // ─── Backends: native environments that own sessions, models, tools ───

      if (pathname === '/v1/backends' && method === 'GET') {
        res.writeHead(200);
        res.end(JSON.stringify({ backends: await backendManager.describe() }));
        return;
      }

      /** Resolve the backend for a request, or answer 404 and return null. */
      async function resolveBackend(backendId) {
        let id = backendId;
        if (!id) {
          // Not simply the first registered environment: a configured default
          // if usable, else the first ready one, else a 503 naming each state.
          const picked = await selectDefaultBackend({
            entries: await backendManager.list(),
            ...defaultBackendSelection,
          });
          if (!picked.id) {
            res.writeHead(picked.status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(picked.body));
            return null;
          }
          id = picked.id;
        }
        try {
          return await backendManager.get(id);
        } catch (error) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: 'unknown_backend' } }));
          return null;
        }
      }

      /**
       * Guard a route that needs one specific backend method.
       *
       * Answers 501 and returns false when the backend cannot serve it. The
       * point is that it always *writes*: the earlier
       * `if (!backend || typeof backend.x !== 'function') return;` shape left
       * the socket hanging with no response whenever the backend existed but
       * lacked the method, because nothing downstream answers either (the
       * `isKnownAuthenticatedRoute` 404 fires far earlier, on the path).
       */
      function requireBackendMethod(backend, name) {
        if (typeof backend?.[name] === 'function') return true;
        res.writeHead(501, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: { message: `This backend does not implement ${name}`, code: 'backend_unsupported' },
        }));
        return false;
      }

      /**
       * Resolve a backend that can actually serve `method`.
       *
       * `resolveBackend` picks the configured default when it is usable, else
       * the first ready environment. It is wrong for the fronted
       * Hermes surfaces: a Gate with claude/codex/hermes/opencode attached
       * would answer /v1/skills from claude-local and 501, while hermes-local
       * sat there able to serve it. An explicit ?backendId= still wins, so a
       * caller can pin the environment; otherwise pick by capability, exactly
       * as resolveRunBackend already does for runs.
       */
      function readBotId(requestUrl, body) {
        return requestUrl.searchParams.get('bot') || body?.bot || undefined;
      }

      /**
       * The REST half of `resolveConversationScopeOrThrow`: same resolution,
       * this one's refusals answered here because a route owns its response.
       */
      async function resolveConversationScope(backendId, botId, folderId) {
        try {
          const scope = await resolveConversationScopeOrThrow(backendId, botId);
          if (!scope?.backend || !folderId) return scope;
          return { ...scope, backend: await bindFolder(scope.backend, folderId, callerId) };
        } catch (error) {
          res.writeHead(error.status ?? 404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code ?? 'unknown_backend' } }));
          return null;
        }
      }

      async function resolveConversationBackend(backendId, botId, folderId) {
        const scope = await resolveConversationScope(backendId, botId, folderId);
        return scope?.backend ?? null;
      }

      function sessionReadError(error, botId, fallbackCode) {
        const rawMessage = typeof error?.message === 'string' && error.message
          ? error.message : 'Could not read sessions';
        const missing = error?.code === 'unknown_session' || /not found/i.test(rawMessage);
        const upstreamStatus = Number(error?.status);
        const status = Number.isInteger(upstreamStatus) && upstreamStatus >= 400 && upstreamStatus < 600
          ? upstreamStatus : missing ? 404 : 502;
        const safeText = (text) => text
          .replace(/\b(?:Bearer|Basic)\s+[^\s,;"'}]+/gi, '[redacted]')
          .replace(/\b((?:listen[ _-]?key|api[ _-]?(?:server[ _-]?)?key|access[ _-]?token|refresh[ _-]?token|token|password|secret|authorization)["']?\s*(?:[:=]\s*)?)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1[redacted]');
        const code = typeof error?.code === 'string' && error.code
          ? safeText(error.code) : missing ? 'unknown_session' : botId ? 'bot_read_failed' : fallbackCode;
        const message = safeText(rawMessage);
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: { message: botId ? `Bot ${botId}: ${message}` : message, code, ...(botId ? { botId } : {}) },
        }));
      }

      /**
       * Whether the Gate keeps its own copy of this backend's sessions.
       *
       * Only a Hermes list is copied: its backend answers the query out of one
       * SQLite `state.db` that measured 3-38 s at 6.2 GB (2026-10-01), while
       * opencode answers in 0.03 s. Every other kind stays live, because a copy
       * of a cheap read is a cost with no read saved.
       */
      function indexesSessions(backend) {
        return backend?.kind === 'hermes';
      }

      /**
       * Whether a list read may be answered out of that copy.
       *
       * The copy holds one contiguous newest-first window per key, so a request
       * that carries a cursor or an offset the Gate does not understand as a page
       * bound cannot be served from it: it would silently answer the newest page
       * again. The route reads `limit`, `bot` and `backendId`; anything else
       * stays live.
       */
      function readIsIndexable(requestUrl) {
        for (const name of requestUrl.searchParams.keys()) {
          if (name !== 'limit' && name !== 'bot' && name !== 'backendId') return false;
        }
        return true;
      }

      /**
       * Answer a session list from the Gate's own copy, refilling it when the
       * copy cannot cover what was asked.
       *
       * A read the copy can cover is answered from it in microseconds and only
       * starts a refill — one the caller never waits for — when the copy has
       * gone stale. A read it cannot cover (a bigger page, or no copy at all)
       * joins a refill and waits for it up to the screen bound, because a caller
       * asking for rows the copy has never held deserves the real thing.
       *
       * The refill is NOT the screen's read: it keeps running past the bound
       * that made the screen give up, which is the whole point of the copy. A
       * cold read that needs longer than a screen will wait still lands and
       * serves every later read.
       */
      async function readIndexedSessions(backend, environmentId, botId, requestedLimit) {
        const key = sessionIndexKey(environmentId, botId);
        const cached = await sessionListIndex.get(key);
        const limit = Number.isFinite(requestedLimit) && requestedLimit > 0 ? requestedLimit : null;
        const isStale = (refreshedAt) => Date.now() - refreshedAt > sessionIndexStaleMs;
        const page = (sessions) => sessions.slice(0, limit ?? sessions.length);
        // Rows fewer than the limit the caller sent are a SHORT page, and the
        // caller has to be able to tell: the app compares the rows it got with
        // the limit it sent (sessionListMayHaveOlder) and concludes there is
        // nothing older when the page is short — so an unmarked short page hides
        // a Bot Chat that is really there, and the caller opens a second one.
        //
        // Shortness is a fact about the ROWS, not about the ask. The copy
        // records the window it asked for, so a backend that answers 30 rows to
        // a 200-row ask leaves the copy believing it was filled at 200 — and the
        // read that says "I asked for 200" marks nothing, exactly when the page
        // is most likely to be short. Hermes answers /api/sessions with its own
        // page when its own limit is the smaller one.
        const isShort = (answered) => limit !== null && answered.length < limit;
        const refreshWindow = (window) => sessionListIndex.refresh(
          key,
          // The long bound belongs to the copy's own refill, not to the screen:
          // a cold read that needs 38 s is one this route is happy to keep
          // running after the screen has been answered.
          (asked) => backend.listSessions(asked, { timeoutMs: sessionRefreshTimeoutMs }),
          { limit: window },
        );
        // `index` is additive: `object` and `data` keep their meaning, and the
        // app's parser reads only `data` (manifest-client.ts getSessions).
        const answer = (sessions, { refreshedAt, stale = false, partial = false } = {}) => {
          res.writeHead(200);
          res.end(JSON.stringify({
            object: 'list',
            data: sessions,
            ...(partial ? { partial: true } : {}),
            index: { refreshedAt: refreshedAt ?? null, stale },
          }));
        };

        // The copy can answer this read. A stale one refills in the background;
        // a fresh one is not asked again, which is what makes a warm list free.
        if (cached && cached.fetchedLimit > 0 && (limit === null || limit <= cached.fetchedLimit)) {
          const stale = isStale(cached.refreshedAt);
          if (stale) void refreshWindow(cached.fetchedLimit).catch(() => undefined);
          const held = page(cached.sessions);
          answer(held, { refreshedAt: cached.refreshedAt, stale, partial: isShort(held) });
          return;
        }

        // It cannot: wait for a real read, bounded by what a screen will wait.
        // The window asked for is the caller's, capped at what the copy keeps.
        const outcome = await boundedOutcome(
          refreshWindow(Math.min(limit ?? sessionListIndex.maxRows, sessionListIndex.maxRows)),
          sessionReadBoundMs,
        );
        if (outcome.settled) {
          if (outcome.error) {
            sessionReadError(outcome.error, botId, 'session_list_failed');
            return;
          }
          const shown = page(outcome.value.sessions);
          answer(shown, {
            refreshedAt: outcome.value.refreshedAt,
            partial: isShort(shown),
          });
          return;
        }
        // Out of time with the read still running. Whatever the copy holds is
        // true and worth showing; an empty copy has nothing to say but the wait.
        const held = await sessionListIndex.get(key);
        if (held?.sessions.length) {
          const shown = page(held.sessions);
          answer(shown, {
            refreshedAt: held.refreshedAt,
            stale: true,
            partial: isShort(shown),
          });
          return;
        }
        sessionReadError(
          Object.assign(new Error(SESSION_LIST_SLOW_MESSAGE), { code: 'backend_timeout' }),
          botId,
          'session_list_failed',
        );
      }

      /**
       * Wait for `promise` up to `boundMs`, as a value rather than a race.
       *
       * Never rejects: a caller that walked away at the bound still needs the
       * read's own failure to reach it, and a read nobody awaits any more must
       * not surface as an unhandled rejection in the Gate's own process.
       */
      function boundedOutcome(promise, boundMs) {
        return new Promise((resolve) => {
          const timer = setTimeout(() => resolve({ settled: false }), boundMs);
          timer.unref?.();
          promise.then(
            (value) => { clearTimeout(timer); resolve({ settled: true, value }); },
            (error) => { clearTimeout(timer); resolve({ settled: true, error }); },
          );
        });
      }

      /**
       * A backend that refuses a delete is answering about the request, not
       * crashing the Gate. Unwrapped, every refusal became a generic 500 with
       * a logged stack, and the app could not tell "that job is already gone"
       * from "the Gate is broken" — so it retried, or showed nothing.
       */
      function deleteRefusal(error, fallbackCode) {
        const message = typeof error?.message === 'string' && error.message
          ? error.message : 'The backend refused the delete';
        const missing = error?.code === 'unknown_session' || /not found/i.test(message);
        const upstreamStatus = Number(error?.status);
        const status = Number.isInteger(upstreamStatus) && upstreamStatus >= 400 && upstreamStatus < 600
          ? upstreamStatus : missing ? 404 : 502;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: {
            message,
            code: typeof error?.code === 'string' && error.code ? error.code : fallbackCode,
          },
        }));
      }

      /** The roster error envelope, used by the merged and single-backend reads alike. */
      function rosterFailure(error) {
        const upstreamStatus = Number(error?.status);
        const status = Number.isInteger(upstreamStatus) && upstreamStatus >= 400 && upstreamStatus < 600
          ? upstreamStatus : 502;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: {
          message: typeof error?.message === 'string' && error.message ? error.message : 'Could not read the Bot roster',
          code: typeof error?.code === 'string' && error.code ? error.code : 'bot_read_failed',
        } }));
      }

      /** How a failed environment is named beside the rows that did answer. */
      function rosterWarning(backendId, error) {
        return {
          backendId,
          code: typeof error?.code === 'string' && error.code ? error.code : 'bot_read_failed',
          message: typeof error?.message === 'string' && error.message ? error.message : 'Could not read the Bot roster',
        };
      }

      /**
       * Every Bot-capable environment's roster, rows tagged with where each lives.
       *
       * A failed read used to disappear: `firstError` was collected and never
       * read, so an environment that could not be reached looked exactly like
       * one with no Bots, and the phone quietly claimed the roster was complete.
       * A failure beside rows that did answer is now named in `warnings` on the
       * same envelope; a failure with nothing to show is reported instead of
       * turning into an empty list.
       *
       * A Bot id two environments both use is a clash rather than a duplicate:
       * first-wins still decides which row is shown, but the hidden row is named
       * in `warnings` and in the Gate log instead of vanishing.
       */
      async function mergedBotRoster() {
        const listed = [];
        const warnings = [];        let firstError = null;
        for (const entry of await backendManager.list()) {
          if (!await backendCanServe(entry, 'listBots')) continue;
          const backend = await backendManager.get(entry.id).catch((error) => {
            firstError ??= error;
            warnings.push(rosterWarning(entry.id, error));
            return null;
          });
          if (typeof backend?.listBots !== 'function') continue;
          try {
            const roster = await backend.listBots();
            const rows = Array.isArray(roster) ? roster : Array.isArray(roster?.data) ? roster.data : [];
            listed.push({ id: entry.id, kind: backend.kind ?? entry.adapterId, rows, roster });
          } catch (error) {
            firstError ??= error;
            warnings.push(rosterWarning(entry.id, error));
          }
        }
        // Nothing listed and nothing failed: no environment reached this route
        // at all, so the single-backend path reports it the way it always has.
        if (listed.length === 0) return firstError ? { failure: firstError } : null;
        // One environment and nothing failed: nothing to merge, relabel or warn
        // about, so its own answer goes out verbatim.
        if (listed.length === 1 && warnings.length === 0) return { roster: listed[0].roster };
        const seen = new Set();
        const owners = new Map();
        const data = [];
        for (const { id, kind, rows } of listed) {
          for (const row of rows) {
            const rowId = String(row?.id ?? '');
            if (!rowId) continue;
            if (seen.has(rowId)) {
              // First-wins is the rule, and the kept environment is the one
              // findBotOwner must resolve to: both walks read
              // backendManager.list() in that same order, and a backend's
              // roster and forBot() describe the same profiles. The clash is
              // said out loud so the hidden Bot is not simply gone.
              const keptId = owners.get(rowId);
              const message = `Bot "${rowId}" from ${id} is hidden by ${keptId}: two environments use the same Bot id, and only the first is shown. Rename one to see both.`;
              warnings.push({ backendId: id, code: 'bot_id_conflict', message });
              const clashKey = `${id}\u0000${keptId}\u0000${rowId}`;
              if (!reportedBotIdClashes.has(clashKey)) {
                reportedBotIdClashes.add(clashKey);
                console.warn(message);
              }
              continue;
            }
            seen.add(rowId);
            owners.set(rowId, id);
            data.push({ ...row, backendId: id, runtime: row.runtime ?? kind });
          }
        }
        // Additive, and absent when nothing failed: a healthy roster is byte-for-
        // byte what it was before.
        return { roster: warnings.length ? { object: 'list', data, warnings } : { object: 'list', data } };
      }

      /** The environment that already has a Bot of this name, other than `backend`. */
      async function botIdOwnedElsewhere(name, backend) {
        const wanted = typeof name === 'string' ? name.trim().toLowerCase() : '';
        if (!wanted) return null;
        for (const entry of await backendManager.list()) {
          if (!await backendCanServe(entry, 'listBots')) continue;
          const other = await backendManager.get(entry.id).catch(() => null);
          if (!other || other === backend || typeof other.listBots !== 'function') continue;
          try {
            const roster = await other.listBots();
            const rows = Array.isArray(roster) ? roster : Array.isArray(roster?.data) ? roster.data : [];
            if (rows.some((row) => String(row?.id ?? '').toLowerCase() === wanted)) return entry.id;
          } catch {
            // an unreachable roster cannot prove a clash; the create proceeds
          }
        }
        return null;
      }

      async function resolveBackendFor(method, botId) {
        let explicit = url.searchParams.get('backendId');
        if (!explicit && botId) {
          // A named Bot is served by whichever environment owns it. If that
          // environment does not implement this operation (OpenCode agents have
          // no memory files), say so rather than asking Hermes about a Bot it
          // has never heard of.
          explicit = (await findBotOwner(botId)) ?? null;
          if (explicit) {
            const owner = await backendManager.get(explicit).catch(() => null);
            if (owner && typeof owner[method] !== 'function') {
              res.writeHead(501, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                error: { message: `Bot "${botId}" does not support this on its runtime`, code: 'backend_unsupported' },
              }));
              return null;
            }
          }
        }
        if (explicit) {
          const backend = await resolveBackend(explicit);
          if (!backend) return null;
          return requireBackendMethod(backend, method) ? backend : null;
        }
        // A backend that fails to start is recorded, not forgotten: if nothing
        // reachable implements the method, an outage must not be reported as
        // "unsupported" (backend-resolution.mjs).
        const failures = [];
        for (const entry of await backendManager.list()) {
          // A backend that is known not to implement the method is not evidence
          // of an outage, so it never has to answer — or start — at all.
          if (!await backendCanServe(entry, method)) continue;
          const backend = await backendManager.get(entry.id).catch((error) => {
            failures.push({ id: entry.id, error });
            return null;
          });
          if (backend && typeof backend[method] === 'function') return backend;
        }
        const unresolved = unresolvedBackendResponse(method, failures);
        res.writeHead(unresolved.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(unresolved.body));
        return null;
      }

      /**
       * Agentic runs, delegated to whichever backend implements them.
       *
       * The Gate's CLI backends run a turn synchronously and have no notion of
       * a run id, so runs were simply absent and the app correctly reported
       * "Runs not offered". Hermes has the full lifecycle, so fronting it gives
       * the Gate a runs API without reimplementing an agent loop. Paths mirror
       * Hermes exactly, which is also what the app's client already speaks.
       */
      async function resolveRunBackend(backendId, botId = readBotId(url)) {
        const explicit = backendId ?? url.searchParams.get('backendId');
        if (botId) {
          let selected = explicit;
          if (!selected) selected = (await findBotOwner(botId)) ?? undefined;
          if (!selected) {
            for (const entry of await backendManager.list()) {
              if (!await backendCanServe(entry, 'forBot')) continue;
              const candidate = await backendManager.get(entry.id).catch(() => null);
              if (typeof candidate?.forBot === 'function') {
                selected = entry.id;
                break;
              }
            }
          }
          const backend = await resolveConversationBackend(selected, botId);
          if (!backend || !requireBackendMethod(backend, 'startRun')) return null;
          return { backend, backendId: selected, botId };
        }
        if (explicit) {
          const backend = await resolveBackend(explicit);
          if (!backend) return null;
          if (typeof backend.startRun !== 'function') {
            res.writeHead(501, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: { message: `Backend "${explicit}" does not implement runs`, code: 'runs_unsupported' },
            }));
            return null;
          }
          return { backend, backendId: explicit };
        }
        // No backend named: pick the first that can actually run one.
        for (const entry of await backendManager.list()) {
          if (!await backendCanServe(entry, 'startRun')) continue;
          const backend = await backendManager.get(entry.id).catch(() => null);
          if (backend && typeof backend.startRun === 'function') return { backend, backendId: entry.id };
        }
        res.writeHead(501, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          error: { message: 'No attached backend implements runs', code: 'runs_unsupported' },
        }));
        return null;
      }

      function runRequestError(error, fallbackCode, fallbackMessage = 'Run request failed') {
        const upstreamStatus = Number(error?.status);
        const status = Number.isInteger(upstreamStatus) && upstreamStatus >= 400 && upstreamStatus < 600
          ? upstreamStatus : 502;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: {
          message: typeof error?.message === 'string' && error.message ? error.message : fallbackMessage,
          code: typeof error?.code === 'string' && error.code ? error.code : fallbackCode,
        } }));
      }

      async function frontedRequest(request, fallbackCode) {
        try {
          const body = JSON.stringify(await request());
          res.writeHead(200);
          res.end(body);
        } catch (error) {
          runRequestError(error, fallbackCode, 'Gateway request failed');
        }
      }

      function readRunHandle(encoded) {
        try {
          const handle = decodeURIComponent(encoded);
          return { handle, ...(decodeBackendRunHandle(handle) ?? { runId: handle }) };
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Invalid Gate run handle', code: 'invalid_request' } }));
          return null;
        }
      }

      async function validateRunScope(run) {
        const botId = readBotId(url);
        if (run.botId && botId && run.botId !== botId) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: {
            message: 'This run belongs to a different Bot', code: 'run_bot_mismatch',
          } }));
          return false;
        }
        const explicit = url.searchParams.get('backendId');
        if (run.backendId && explicit && explicit !== run.backendId) {
          if (!await resolveRunBackend(explicit)) return false;
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: {
            message: 'This run belongs to a different CLI environment', code: 'run_backend_mismatch',
          } }));
          return false;
        }
        return true;
      }

      async function resolveExistingRun(run) {
        if (!await validateRunScope(run)) return null;
        const explicit = url.searchParams.get('backendId');
        const resolved = await resolveRunBackend(explicit || run.backendId, run.botId || readBotId(url));
        return resolved?.backend ?? null;
      }

      if (pathname === '/v1/runs' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const resolved = await resolveRunBackend(body.backendId, readBotId(url, body));
        if (!resolved) return;
        const { backend, backendId, botId } = resolved;
        const prompt = typeof body.input === 'string'
          ? body.input
          : lastUserText(Array.isArray(body.input) ? body.input : body.messages);
        if (!prompt) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: "Missing 'input'", code: 'invalid_request' } }));
          return;
        }
        let started;
        try {
          started = await backend.startRun(prompt, {
            sessionId: body.session_id ?? body.sessionId,
            model: body.model,
          });
        } catch (error) {
          runRequestError(error, 'run_start_failed');
          return;
        }
        res.writeHead(200);
        res.end(JSON.stringify(scopeBackendRunResponse(started, backendId, botId)));
        return;
      }

      const runEventsMatch = pathname.match(/^\/v1\/runs\/([^/]+)\/events$/);
      if (runEventsMatch && method === 'GET') {
        const run = readRunHandle(runEventsMatch[1]);
        if (!run || !await validateRunScope(run)) return;
        // Handles preserve scope even when the CLI environment is offline.
        // Legacy requests with an explicit Bot must not share an unscoped archive.
        const botId = run.botId || readBotId(url);
        let backend;
        let handle = run.handle;
        if (botId && !run.botId) {
          const resolved = await resolveRunBackend(run.backendId, botId);
          if (!resolved) return;
          backend = resolved.backend;
          handle = scopeBackendRunResponse({ id: run.runId }, resolved.backendId, botId).id;
        }
        const runId = backendRunArchiveKey(handle);
        // Replay answers from the Gate's own archive when one exists: Hermes
        // buffers a run's events only while it is live, so replaying a
        // finished run upstream 404s. The archived bytes are exactly what was
        // relayed, and they stay readable after a Gate restart or while
        // Hermes is down. An actively-teed run is still live, so it proxies
        // through (the archive would only be a growing snapshot). And a file
        // WITHOUT its completeness marker is a partial from a relay that
        // never reached the stream's end — serving it as the verdict would
        // silently truncate the run, so an unmarked file re-streams live
        // (and heals) instead.
        const archived = runStreams.isActive(runId) ? null : await runStreams.read(runId);
        if (archived !== null && runStreams.isComplete(runId)) {
          // Whole history, in one write: there is nothing to wait for, so this
          // response advertises no heartbeat (see sseHeaders).
          res.writeHead(200, sseHeaders({}, { keepalive: false }));
          res.write(archived);
          res.end();
          return;
        }
        backend ??= await resolveExistingRun(run);
        if (!backend) return;
        if (!requireBackendMethod(backend, 'runEvents')) return;
        // A phone that navigates away, locks, or drops the relay is a subscriber
        // going away, not a reason to hold this run's stream for the rest of it.
        // The signal releases the upstream fetch (hermes.mjs forwards it), and
        // the read below is raced against the close so the loop can end: with
        // neither, the fetch, its reader, the tee slot and a synchronous append
        // per frame all live for as long as the run does — and while `isActive`
        // holds, every later replay of this run skips its own archive and
        // re-streams live.
        const subscription = new AbortController();
        res.once('close', () => subscription.abort());
        let upstream;
        try {
          upstream = await backend.runEvents(run.runId, { signal: subscription.signal });
        } catch (error) {
          if (archived !== null) {
            // Best evidence fallback: a partial archive exists but the
            // upstream refuses to re-stream (the run finished and its live
            // buffer is gone, or Hermes is down). Serve what was captured —
            // but FLAGGED, so a truncated history can never read as a
            // complete verdict.
            res.writeHead(200, sseHeaders({ 'X-Run-Archive-Incomplete': 'true' }, { keepalive: false }));
            res.write(archived);
            res.end();
            return;
          }
          // FAIL-HONEST: an upstream refusal is a real status, never a 500.
          // Hermes answering 404 means the run is finished or unknown and its
          // live buffer is gone — the caller should hear exactly that.
          const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
            ? error.status
            : 502;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              message: error.message,
              code: error.code ?? (status === 404 ? 'run_events_unavailable' : 'upstream_error'),
            },
          }));
          return;
        }
        res.writeHead(200, sseHeaders());
        // Relay bytes unchanged: the app already parses Hermes run events.
        // The single tee-holder also archives them (backend-run-streams.mjs)
        // so a completed run replays from disk after the live buffer is gone.
        // The claim is a LIVE claim: a relay opened alongside this one may
        // only reach it after the first relay completed and released the run,
        // and re-teeing then would append the same frames to a marked file a
        // second time. A refused claim still relays every byte to its client.
        runEventStreams.add(res);
        res.once('close', () => runEventStreams.delete(res));
        const tee = runStreams.claimLive(runId);
        const reader = upstream.body?.getReader?.();
        if (!reader) {
          res.end();
          if (tee) runStreams.end(runId);
          return;
        }
        // A run with nothing to say can be quiet for minutes, and a quiet
        // stream behind a NAT is a dead stream the phone cannot tell apart.
        // The heartbeat has to wait for a frame boundary: the bytes below are
        // relayed exactly as they arrive, and a comment written into the middle
        // of a half-written line would terminate it and hand the client a
        // truncated frame.
        const frames = createSseFrameTracker();
        const stopKeepalive = startSseKeepalive(res, {
          intervalMs: keepaliveIntervalMs,
          canWrite: () => frames.atBoundary,
        });
        // The relay's other exit. A read parked on a run with nothing to say
        // would otherwise never come back, and the stream would stay open to a
        // client that is no longer there.
        const closed = new Promise((resolve) => res.once('close', resolve));
        try {
          for (;;) {
            const read = await Promise.race([reader.read(), closed.then(() => CLOSED_STREAM)]);
            if (read === CLOSED_STREAM) {
              // Cancel the reader as well as the fetch: a backend that ignores
              // the abort signal would leave the socket behind this parked read
              // open for the rest of the run. The archive stays unmarked, so a
              // later replay re-streams live and heals it.
              try { await reader.cancel(); } catch { /* already released */ }
              break;
            }
            const { done, value } = read;
            if (done) {
              // Clean end of the upstream stream: the archive now holds the
              // whole story and may be served as a verdict later. A torn relay
              // (catch below) or a client that walked away (the branch above)
              // leaves the file unmarked, so a truncated snapshot can never read
              // as complete.
              if (tee) runStreams.markComplete(runId);
              res.end();
              break;
            }
            // A response the Gate has already ended (a shutdown ending this
            // relay) can take no more bytes: writing one anyway throws inside
            // the relay, and the frames still upstream are the run's, not this
            // response's.
            if (res.writableEnded || res.destroyed) break;
            const chunk = Buffer.from(value);
            res.write(chunk);
            frames.push(chunk);
            if (tee) runStreams.append(runId, chunk);
          }
        } catch {
          // A torn relay closes the response; the partial archive stays
          // readable but UNMARKED (the client drops one malformed trailing
          // frame, and a later replay re-streams live instead of trusting it).
          try { res.end(); } catch { /* socket already gone */ }
        } finally {
          stopKeepalive();
          if (tee) runStreams.end(runId);
        }
        return;
      }

      const runStopMatch = pathname.match(/^\/v1\/runs\/([^/]+)\/stop$/);
      if (runStopMatch && method === 'POST') {
        const run = readRunHandle(runStopMatch[1]);
        if (!run) return;
        const backend = await resolveExistingRun(run);
        if (!backend) return;
        try {
          await backend.stopRun(run.runId);
        } catch (error) {
          runRequestError(error, 'run_stop_failed');
          return;
        }
        res.writeHead(200);
        res.end(JSON.stringify({ stopped: true }));
        return;
      }

      const runApprovalMatch = pathname.match(/^\/v1\/runs\/([^/]+)\/approval$/);
      if (runApprovalMatch && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const run = readRunHandle(runApprovalMatch[1]);
        if (!run) return;
        const backend = await resolveExistingRun(run);
        if (!backend) return;
        if (!requireBackendMethod(backend, 'replyApproval')) return;
        const answer = readApprovalAnswer(body);
        if (!answer) {
          runRequestError(
            Object.assign(new Error('The approval answer is not valid'), { status: 400 }),
            'invalid_approval_request',
          );
          return;
        }
        try {
          await backend.replyApproval(run.runId, { ...answer, feedback: body.feedback });
        } catch (error) {
          runRequestError(error, 'run_approval_failed');
          return;
        }
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      const runStatusMatch = pathname.match(/^\/v1\/runs\/([^/]+)$/);
      if (runStatusMatch && method === 'GET') {
        const run = readRunHandle(runStatusMatch[1]);
        if (!run) return;
        const backend = await resolveExistingRun(run);
        if (!backend) return;
        let status;
        try {
          status = await backend.getRunStatus(run.runId);
        } catch (error) {
          runRequestError(error, 'run_status_failed');
          return;
        }
        res.writeHead(200);
        res.end(JSON.stringify(run.backendId ? scopeBackendRunResponse(status, run.backendId, run.botId || readBotId(url)) : status));
        return;
      }

      // Tools, from whichever backend owns them. The Gate has claimed
      // `tools: true` since the adapter declared the capability; this is the
      // route that makes the claim true.
      if (pathname === '/v1/toolsets' && method === 'GET') {
        const backend = await resolveBackendFor('listToolsets');
        if (!backend) return;
        await frontedRequest(() => backend.listToolsets(), 'toolsets_read_failed');
        return;
      }

      // Shell: SSE out, POST in. Line mode has no size; a real terminal
      // (mode=pty) takes /resize and /history, and with wait=1 outlives its
      // stream: &sid= joins it again, /sessions lists and /close ends it.
      if (pathname === '/v1/terminal/stream' && method === 'GET') {
        // A shell runs a process on the host, so the scope check above has
        // already refused a grant paired without `terminal:use`.
        res.writeHead(200, sseHeaders());
        // A shell at an idle prompt says nothing for as long as the user reads
        // it, and the socket is exactly the thing a locked phone loses.
        startSseKeepalive(res, { intervalMs: keepaliveIntervalMs, drainTimeoutMs: sseDrainTimeoutMs });
        const send = (event, data) => {
          if (event) res.write(`event: ${event}\n`);
          res.write(`data: ${data}\n\n`);
        };
        let session;
        // `mode=pty` asks for a real terminal; a Gate without the optional
        // packages answers in line mode and says so, so an older app and a
        // newer one both get a working shell.
        const wantsPty = url.searchParams.get('mode') === 'pty';
        const pty = wantsPty ? await ptySessions() : null;
        if (pty) livePtySessions = pty;
        // The phone may have gone while the terminal packages loaded. Its
        // close has already fired, so nothing would ever let the shell go.
        if (res.destroyed) return;
        // Only a phone that asks gets waiting: closing the stream is how an
        // older app ends its shell.
        const waiting = wantsPty && url.searchParams.get('wait') === '1';
        const joinSid = waiting ? url.searchParams.get('sid') : null;
        const screen = {
          onFrame: (frame) => send('screen', JSON.stringify(frame)),
          onExit: (code) => { send('exit', JSON.stringify({ code })); res.end(); },
        };
        const cols = url.searchParams.get('cols');
        const rows = url.searchParams.get('rows');
        try {
          if (joinSid) {
            session = ownPtyShell(joinSid, callerId);
            if (!session) {
              send('session', JSON.stringify({ error: `unknown terminal session "${joinSid}"`, code: 'unknown_session' }));
              res.end();
              return;
            }
            if (cols || rows) session.resize(cols ?? session.cols, rows ?? session.rows);
            // The newest stream wins. The older one is only told and ended,
            // never waited on: it may be half open and never drain.
            const older = ptyStreams.get(session.sid);
            if (older) {
              older.write('event: detached\ndata: {}\n\n');
              endPtyStream(session.sid);
            }
            session.attach(screen);
          } else {
            session = pty
              ? pty.open({ owner: callerId, cols, rows, ...screen })
              : terminalSessions.open({
                owner: callerId,
                onChunk: (text) => send(null, Buffer.from(text, 'utf8').toString('base64')),
                onExit: screen.onExit,
                onError: (message) => { send('error', JSON.stringify({ error: message })); res.end(); },
              });
          }
        } catch (error) {
          // The client reads an `error` field on the session event as a failed
          // open, so a refusal arrives as a message rather than a dead stream.
          send('session', JSON.stringify({ error: error.message }));
          res.end();
          return;
        }
        send('session', JSON.stringify(pty
          ? { sid: session.sid, mode: 'pty', cols: session.cols, rows: session.rows }
          // A phone that did not ask for a real terminal gets exactly the
          // event it always got.
          : { sid: session.sid, ...(wantsPty ? { mode: 'line', reason: 'pty_unavailable' } : {}) }));
        terminalStreams.add(res);
        if (pty) ptyStreams.set(session.sid, res);
        if (pty && deviceGrant) deviceStreams.ownsShell(deviceGrant.deviceId);
        // TCP keepalive is what finds a half-open socket that never FINs
        // (locked phone, dropped Tailscale) — Node's HTTP server has no idle
        // timeout of its own, and our SSE keepalive writes are too small to
        // fill the buffer on their own.
        req.socket?.setKeepAlive?.(true, keepaliveIntervalMs ?? KEEPALIVE_MS);
        // A phone that drops off wifi must not leave a shell running on the
        // host forever: it ends with its stream, or, for a phone that asked,
        // waits a limited time to be joined again.
        res.on('close', () => {
          terminalStreams.delete(res);
          if (pty) {
            // A shell that another stream has since taken is not this one's.
            if (ptyStreams.get(session.sid) !== res) return;
            ptyStreams.delete(session.sid);
          }
          if (waiting && pty) session.detach();
          else session.close();
        });
        return;
      }

      if ((pathname === '/v1/terminal/resize' && method === 'POST') || (pathname === '/v1/terminal/history' && method === 'GET')) {
        const body = method === 'POST' ? ((await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {}) : {};
        const sid = method === 'POST' ? body.sid : url.searchParams.get('sid');
        // Line-mode shells have no size or scrollback, and a session the
        // caller does not own reads as missing, as for input.
        const session = ownPtyShell(sid, callerId);
        if (!session) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: `unknown terminal session "${sid ?? ''}"`, code: 'unknown_session' } }));
          return;
        }
        try {
          if (method === 'POST') {
            const size = session.resize(body.cols, body.rows);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, ...size }));
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ lines: session.history(url.searchParams.get('limit') ?? 500) }));
          }
        } catch {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: `unknown terminal session "${sid ?? ''}"`, code: 'unknown_session' } }));
        }
        return;
      }

      if (pathname === '/v1/terminal/sessions' && method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sessions: livePtySessions?.list(callerId) ?? [] }));
        return;
      }

      if (pathname === '/v1/terminal/close' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const session = ownPtyShell(body.sid, callerId);
        if (!session) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: `unknown terminal session "${body.sid ?? ''}"`, code: 'unknown_session' } }));
          return;
        }
        endPtyStream(session.sid);
        session.close();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (commandRoute) {
        const id = commandRoute[1]?.replace(/%3a/gi, ':');
        try {
          let result;
          if (method === 'GET') {
            result = id
              ? await commands.read(callerId, id, Number(url.searchParams.get('after') ?? 0))
              : { runs: await commands.list(callerId) };
          } else if (id) {
            const run = await commands.stop(callerId, id);
            result = run && { run };
          } else {
            const { runId, name, command, location } = (await readJsonBody(req, { maxBytes: 256 * 1024 })) ?? {};
            let cwd;
            try {
              cwd = await filesFor(callerId).directory(location?.environmentId, location?.root);
            } catch (error) {
              // A missing root is a durable failed result, even on a retry.
              if (!(error instanceof FilesError) || error.status >= 500) throw error;
            }
            result = { run: await commands.start(callerId, { runId, name, command, cwd }) };
          }
          if (!result) throw new CommandError('not_found', 'That run could not be found.', 404);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (error) {
          if (!(error instanceof CommandError || error instanceof FilesError)) throw error;
          res.writeHead(error.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code } }));
        }
        return;
      }

      if (pathname === '/v1/work' && method === 'GET') {
        try {
          const result = await handleWork(callerId);
          res.writeHead(200);
          res.end(JSON.stringify(result));
        } catch (error) {
          res.writeHead(error.status ?? 500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error?.message ?? 'Could not read PC work', code: error?.code ?? 'work_read_failed' } }));
        }
        return;
      }

      if (pathname === '/v1/system/health' && method === 'GET') {
        try {
          const reading = await pcHealth.read();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(reading));
        } catch {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Could not read this PC', code: 'health_read_failed' } }));
        }
        return;
      }

      // A photo or file from the phone into one of My folders. The body is the
      // bytes themselves.
      const upload = method === 'POST' ? /^\/v1\/folders\/([^/]+)\/files$/.exec(pathname) : null;
      if (upload) {
        const bytes = await readBytesBody(req, { maxBytes: MAX_UPLOAD_BYTES });
        try {
          const saved = await filesFor(callerId).receive(`folder:${upload[1]}`, url.searchParams.get('name'), bytes);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(saved));
        } catch (error) {
          if (!(error instanceof FilesError)) throw error;
          res.writeHead(error.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code } }));
        }
        return;
      }

      if ((pathname === '/v1/folders' && (method === 'GET' || method === 'PUT')) ||
        (method === 'PUT' && /^\/v1\/folders\/[^/]+$/.test(pathname)) ||
        (pathname.startsWith('/v1/files/') && (
        (method === 'GET' && /^\/v1\/files\/(?:roots|list|read|recent)$/.test(pathname))
        || (method === 'PUT' && pathname === '/v1/files/write')))) {
        try {
          let result;
          const workspaceFiles = filesFor(callerId);
          if (pathname === '/v1/folders') {
            const store = foldersFor(gateHome, callerId);
            result = { folders: method === 'GET' ? await store.list() : await store.replace((await readJsonBody(req, { maxBytes: 256 * 1024 }))?.paths) };
          } else if (method === 'PUT' && /^\/v1\/folders\/[^/]+$/.test(pathname)) {
            const body = (await readJsonBody(req, { maxBytes: 256 * 1024 })) ?? {};
            const store = foldersFor(gateHome, callerId);
            result = { folders: await store.setChats(decodeURIComponent(pathname.slice('/v1/folders/'.length)), body.chats === true) };
          } else if (pathname === '/v1/files/recent') {
            result = { files: await madeToday.list(workspaceFiles) };
          } else if (pathname === '/v1/files/roots') {
            result = { environments: await workspaceFiles.roots() };
          } else if (method === 'GET') {
            const environmentId = url.searchParams.get('environmentId') ?? '';
            const root = url.searchParams.get('root') ?? '0';
            const path = url.searchParams.get('path') ?? '';
            result = pathname === '/v1/files/list'
              ? await workspaceFiles.list(environmentId, root, path)
              : await workspaceFiles.read(environmentId, root, path, { image: url.searchParams.get('image') === '1' });
          } else {
            // A file is at most 1 MB; JSON escaping can roughly double that.
            const body = (await readJsonBody(req, { maxBytes: 3 * 1024 * 1024 })) ?? {};
            result = await workspaceFiles.write(body.environmentId ?? '', body.root ?? 0, body.path ?? '', {
              text: body.text,
              ifMatch: body.ifMatch === undefined ? undefined : body.ifMatch,
            });
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (error) {
          if (!(error instanceof FilesError)) throw error;
          res.writeHead(error.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code } }));
        }
        return;
      }

      if (pathname === '/v1/terminal/input' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const session = anyTerminalSession(body.sid);
        if (session && session.owner !== null && session.owner !== callerId) {
          // Answer as if it does not exist: confirming the id to a caller that
          // does not own it leaks which sessions are live.
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: { message: `unknown terminal session "${body.sid ?? ''}"`, code: 'unknown_session' },
          }));
          return;
        }
        if (!session) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: { message: `unknown terminal session "${body.sid ?? ''}"`, code: 'unknown_session' },
          }));
          return;
        }
        try {
          session.write(body.data ?? '');
        } catch (error) {
          // The shell can exit in the same tick the keystroke arrives: write()
          // throws, and the sid is about to vanish. Same class of miss as the
          // branch above, so the same 404.
          if (error?.message === 'terminal session has exited') {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: { message: `unknown terminal session "${body.sid ?? ''}"`, code: 'unknown_session' },
            }));
            return;
          }
          throw error;
        }
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      // Skills, diagnostics and cron, fronted from the backend. Each was
      // reachable on Hermes all along; the Gate could not offer them because
      // it served no route, so the app's tiles read "Not offered".
      if (pathname === '/v1/skills' && method === 'GET') {
        const backend = await resolveBackendFor('listSkills');
        if (!backend) return;
        await frontedRequest(() => backend.listSkills(), 'skills_read_failed');
        return;
      }

      if (pathname === '/health/detailed' && method === 'GET') {
        const backend = await resolveBackendFor('healthDetailed');
        if (!backend) return;
        await frontedRequest(() => backend.healthDetailed(), 'diagnostics_read_failed');
        return;
      }

      if (pathname === '/v1/bots/handoff' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const backend = await resolveBackendFor('handoffMention');
        if (!backend) return;
        try {
          const result = await backend.handoffMention({
            fromId: body.fromId,
            toId: body.toId,
            text: body.text,
          });
          res.writeHead(200);
          res.end(JSON.stringify(result ?? { ok: true }));
        } catch (error) {
          const status = error.status || 502;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code ?? 'handoff_failed' } }));
        }
        return;
      }

      if (pathname === '/v1/jobs' && method === 'GET') {
        const botId = readBotId(url);
        const scheduler = await scheduledRoutineFor(url.searchParams.get('backendId'), botId);
        if (scheduler) {
          await frontedRequest(() => scheduler.listJobs(), 'jobs_read_failed');
          return;
        }
        const backend = botId
          ? await resolveConversationBackend(url.searchParams.get('backendId'), botId)
          : await resolveBackendFor('listJobs');
        if (!backend) return;
        if (!requireBackendMethod(backend, 'listJobs')) return;
        await frontedRequest(() => backend.listJobs(), 'jobs_read_failed');
        return;
      }

      if (pathname === '/v1/jobs' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const botId = readBotId(url, body);
        const scheduler = await scheduledRoutineFor(body.backendId ?? url.searchParams.get('backendId'), botId, 'createJob');
        if (scheduler) {
          await frontedRequest(() => scheduler.createJob(body), 'job_create_failed');
          return;
        }
        const backend = botId
          ? await resolveConversationBackend(body.backendId ?? url.searchParams.get('backendId'), botId)
          : await resolveBackendFor('createJob');
        if (!backend) return;
        if (!requireBackendMethod(backend, 'createJob')) return;
        await frontedRequest(() => backend.createJob(body), 'job_create_failed');
        return;
      }

      if (pathname === '/v1/bots' && method === 'GET') {
        // No pinned environment: the roster is every environment's Bots in one
        // list (ADR 0016). A Gate with a single Bot-capable environment answers
        // exactly as it always did.
        if (!url.searchParams.get('backendId')) {
          const merged = await mergedBotRoster();
          if (merged?.failure) {
            rosterFailure(merged.failure);
            return;
          }
          if (merged) {
            res.writeHead(200);
            res.end(JSON.stringify(merged.roster));
            return;
          }
        }
        const backend = await resolveBackendFor('listBots');
        if (!backend) return;
        try {
          const roster = await backend.listBots();
          res.writeHead(200);
          res.end(JSON.stringify(roster));
        } catch (error) {
          rosterFailure(error);
        }
        return;
      }

      if (pathname === '/v1/bots' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        // Which environment the new Bot lives on. The query wins, as everywhere
        // else; the body is the same choice for clients that send JSON only.
        if (!url.searchParams.get('backendId') && typeof body.backendId === 'string' && body.backendId) {
          url.searchParams.set('backendId', body.backendId);
        }
        const backend = await resolveBackendFor('createBot');
        if (!backend) return;
        try {
          // Bot ids are one namespace across environments: @mention and Bot
          // Chat address a Bot by id alone, so a second Bot of the same name
          // on another environment would be unreachable.
          const taken = await botIdOwnedElsewhere(body.name, backend);
          if (taken) {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: `bot "${String(body.name).trim()}" already exists on ${taken}`, code: 'bot_exists' } }));
            return;
          }
          const created = await backend.createBot({
            name: body.name,
            soul: body.soul,
            inheritKeys: Boolean(body.inheritKeys),
            description: body.description,
            modelId: body.modelId,
            providerId: body.providerId,
          });
          res.writeHead(200);
          res.end(JSON.stringify(created));
        } catch (error) {
          const code = error.code ?? 'bot_create_failed';
          const status = error.status || (code === 'invalid_bot_name' ? 400 : code === 'bot_exists' ? 409 : 502);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code } }));
        }
        return;
      }

      const botMemoryMatch = pathname.match(/^\/v1\/bots\/([^/]+)\/memory$/);
      if (botMemoryMatch && method === 'GET') {
        // P2: a Bot's memory read, on demand like its soul. The backend owns
        // which files are memory; the Gate adds no path from the client.
        const backend = await resolveBackendFor('getBotMemory', decodeURIComponent(botMemoryMatch[1]));
        if (!backend) return;
        try {
          const memory = await backend.getBotMemory({ id: decodeURIComponent(botMemoryMatch[1]) });
          res.writeHead(200);
          res.end(JSON.stringify(memory));
        } catch (error) {
          const code = error.code ?? 'bot_memory_read_failed';
          const status = error.status || (code === 'unknown_bot' ? 404 : 502);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code } }));
        }
        return;
      }

      const botMemoryWriteMatch = pathname.match(/^\/v1\/bots\/([^/]+)\/memory\/([^/]+)$/);
      if (botMemoryWriteMatch && method === 'PUT') {
        // P2: a confirmed memory edit. The backend enforces the whitelist and
        // an unknown Bot is refused by name.
        const backend = await resolveBackendFor('setBotMemory', decodeURIComponent(botMemoryWriteMatch[1]));
        if (!backend) return;
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        try {
          const result = await backend.setBotMemory({
            id: decodeURIComponent(botMemoryWriteMatch[1]),
            name: decodeURIComponent(botMemoryWriteMatch[2]),
            text: typeof body.text === 'string' ? body.text : '',
          });
          res.writeHead(200);
          res.end(JSON.stringify(result));
        } catch (error) {
          const code = error.code ?? 'bot_memory_write_failed';
          const status = error.status || (code === 'unknown_bot' ? 404 : 502);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code } }));
        }
        return;
      }

      const botEditMatch = pathname.match(/^\/v1\/bots\/([^/]+)$/);
      if (botEditMatch && method === 'GET') {
        // One Bot, fetched only when a Bot is opened. Kept off /v1/bots so the
        // roster read stays small — a soul can be long and the list is re-read
        // constantly. The backend decides what is public; the listen key never
        // reaches this response.
        const backend = await resolveBackendFor('getBot', decodeURIComponent(botEditMatch[1]));
        if (!backend) return;
        try {
          const bot = await backend.getBot({ id: decodeURIComponent(botEditMatch[1]) });
          res.writeHead(200);
          res.end(JSON.stringify(bot));
        } catch (error) {
          const code = error.code ?? 'bot_read_failed';
          const status = error.status || (code === 'unknown_bot' ? 404 : 502);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code } }));
        }
        return;
      }

      if (botEditMatch && method === 'PATCH') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const backend = await resolveBackendFor('updateBot', decodeURIComponent(botEditMatch[1]));
        if (!backend) return;
        try {
          const updated = await backend.updateBot({
            id: decodeURIComponent(botEditMatch[1]),
            soul: body.soul,
            description: body.description,
            modelId: body.modelId,
            providerId: body.providerId,
          });
          res.writeHead(200);
          res.end(JSON.stringify(updated));
        } catch (error) {
          const code = error.code ?? 'bot_update_failed';
          const status = error.status
            || (code === 'invalid_bot_name' ? 400 : code === 'unknown_bot' ? 404 : 502);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code } }));
        }
        return;
      }

      if (pathname === '/v1/bot-groups' && method === 'GET') {
        res.writeHead(200);
        res.end(JSON.stringify({ object: 'list', data: await botGroups.list() }));
        return;
      }

      if (pathname === '/v1/bot-groups' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        try {
          const group = await botGroups.create({ name: body.name, memberIds: body.memberIds });
          res.writeHead(200);
          res.end(JSON.stringify(group));
        } catch (error) {
          res.writeHead(error.status || 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code ?? 'invalid_group' } }));
        }
        return;
      }

      const groupEditMatch = pathname.match(/^\/v1\/bot-groups\/([^/]+)$/);
      if (groupEditMatch && method === 'PATCH') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        // PATCH carries whichever room fields the caller is changing: name
        // (rename) and/or memberIds (append members). A request naming
        // neither is refused rather than answered with an unchanged room.
        if (!Array.isArray(body.memberIds) && typeof body.name !== 'string') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'nothing to update', code: 'invalid_group' } }));
          return;
        }
        // Validate BOTH halves of a patch before either mutates: a request
        // that adds members AND renames must never land half-applied because
        // the name turned out blank — the rename would have refused anyway,
        // just after the members were already written.
        if (typeof body.name === 'string' && !body.name.trim()) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'name required', code: 'invalid_group' } }));
          return;
        }
        try {
          let group = null;
          if (Array.isArray(body.memberIds)) {
            group = await botGroups.addMembers(decodeURIComponent(groupEditMatch[1]), body.memberIds);
          }
          if (typeof body.name === 'string') {
            group = await botGroups.rename(decodeURIComponent(groupEditMatch[1]), body.name);
          }
          res.writeHead(200);
          res.end(JSON.stringify(group));
        } catch (error) {
          res.writeHead(error.status || 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code ?? 'invalid_group' } }));
        }
        return;
      }

      if (groupEditMatch && method === 'DELETE') {
        try {
          const result = await botGroups.delete(decodeURIComponent(groupEditMatch[1]));
          res.writeHead(200);
          res.end(JSON.stringify({ ok: true, ...result }));
        } catch (error) {
          res.writeHead(error.status || 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code ?? 'group_delete_failed' } }));
        }
        return;
      }

      const groupLeaveMatch = pathname.match(/^\/v1\/bot-groups\/([^/]+)\/leave$/);
      if (groupLeaveMatch && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        try {
          const group = await botGroups.leave(decodeURIComponent(groupLeaveMatch[1]), body.memberId);
          res.writeHead(200);
          res.end(JSON.stringify(group));
        } catch (error) {
          res.writeHead(error.status || 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code ?? 'group_leave_failed' } }));
        }
        return;
      }

      const groupMessageMatch = pathname.match(/^\/v1\/bot-groups\/([^/]+)\/messages$/);
      if (groupMessageMatch && method === 'GET') {
        try {
          const entries = await botGroups.history(decodeURIComponent(groupMessageMatch[1]));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ object: 'list', data: entries }));
        } catch (error) {
          res.writeHead(error.status || 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code ?? 'group_history_failed' } }));
        }
        return;
      }
      if (groupMessageMatch && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const group = await botGroups.get(decodeURIComponent(groupMessageMatch[1]));
        if (!group) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'group not found', code: 'unknown_group' } }));
          return;
        }
        const backend = await resolveBackendFor('deliverGroupMessage');
        if (!backend) return;
        try {
          // The create-time door check is create-time truth; a room can sit
          // unvisited while the host's roster changes (a profile renamed or
          // removed, a backend reordered). Re-check the LIVE roster at the
          // send door so the first message refuses with the membership
          // verdict — naming the dead member — before any bot has spoken a
          // partial round.
          await botGroups.verifyMembers(group.memberIds);
          const result = await backend.deliverGroupMessage({
            name: group.name,
            memberIds: group.memberIds,
            mentionedIds: body.mentionedIds,
            text: body.text,
          });
          // The transcript is Gate-owned so the conversation survives the
          // visit; a persistence failure must not fail a send that already
          // succeeded — the replies are the response contract.
          try {
            await botGroups.appendMessages(
              group.id,
              transcriptEntriesForSend({ text: body.text, replies: result.replies }),
            );
          } catch (historyError) {
            // A room disbanded while the round ran (between the send door and
            // the append) is not a persistence glitch: the room is GONE and
            // nothing will ever replay. Answering a pristine success would let
            // the phone keep showing a live-looking conversation the Gate
            // deleted — the lost transcript is a fact the response must carry.
            if (historyError?.code === 'unknown_group') {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ...result, roomDisbanded: true }));
              return;
            }
            console.warn(`bot-groups: transcript append failed for ${group.id}:`, historyError?.message ?? historyError);
          }
          res.writeHead(200);
          res.end(JSON.stringify(result));
        } catch (error) {
          res.writeHead(error.status || 502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code ?? 'group_send_failed' } }));
        }
        return;
      }

      const jobActionMatch = pathname.match(/^\/v1\/jobs\/([^/]+)\/(run|pause|resume)$/);
      if (jobActionMatch && method === 'POST') {
        const [, rawJobId, action] = jobActionMatch;
        const jobId = decodeURIComponent(rawJobId);
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const botId = readBotId(url, body);
        const scheduler = await scheduledRoutineFor(
          body.backendId ?? url.searchParams.get('backendId'),
          botId,
          action === 'run' ? 'runJob' : 'setJobPaused',
        );
        if (scheduler) {
          await frontedRequest(async () => {
            const result = action === 'run'
              ? await scheduler.runJob(jobId)
              : await scheduler.setJobPaused(jobId, action === 'pause');
            return result ?? { ok: true };
          }, `job_${action}_failed`);
          return;
        }
        const methodName = action === 'run' ? 'runJob' : 'setJobPaused';
        const backend = botId
          ? await resolveConversationBackend(body.backendId ?? url.searchParams.get('backendId'), botId)
          : await resolveBackendFor(methodName);
        if (!backend) return;
        if (!requireBackendMethod(backend, methodName)) return;
        await frontedRequest(async () => {
          const result = action === 'run'
            ? await backend.runJob(jobId)
            : await backend.setJobPaused(jobId, action === 'pause');
          return result ?? { ok: true };
        }, `job_${action}_failed`);
        return;
      }

      const jobUpdateMatch = pathname.match(/^\/v1\/jobs\/([^/]+)$/);
      if (jobUpdateMatch && method === 'PATCH') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const update = {};
        for (const field of ['name', 'schedule', 'prompt']) {
          if (!Object.hasOwn(body, field)) continue;
          if (typeof body[field] !== 'string' || (field !== 'prompt' && !body[field].trim())) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: `${field} must be ${field === 'prompt' ? 'text' : 'non-empty text'}`, code: 'invalid_job_update' } }));
            return;
          }
          update[field] = body[field];
        }
        if (Object.keys(update).length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'No routine changes were provided', code: 'invalid_job_update' } }));
          return;
        }
        const botId = readBotId(url, body);
        if (!url.searchParams.has('backendId') && body.backendId) url.searchParams.set('backendId', body.backendId);
        const scheduler = await scheduledRoutineFor(url.searchParams.get('backendId'), botId, 'updateJob');
        if (scheduler) {
          await frontedRequest(
            () => scheduler.updateJob(decodeURIComponent(jobUpdateMatch[1]), update),
            'job_update_failed',
          );
          return;
        }
        const backend = botId
          ? await resolveConversationBackend(url.searchParams.get('backendId'), botId)
          : await resolveBackendFor('updateJob');
        if (!backend || !requireBackendMethod(backend, 'updateJob')) return;
        await frontedRequest(() => backend.updateJob(decodeURIComponent(jobUpdateMatch[1]), update), 'job_update_failed');
        return;
      }

      // Destructive counterpart to the run/pause/resume job routes above.
      // Mirrors their backend-resolution shape (bot-scoped via readBotId,
      // gateway-scoped via resolveBackendFor) and the same `requireBackendMethod`
      // guard so an unsupported backend answers 400 honestly instead of 404.
      const jobDeleteMatch = pathname.match(/^\/v1\/jobs\/([^/]+)$/);
      if (jobDeleteMatch && method === 'DELETE') {
        const [, rawJobId] = jobDeleteMatch;
        const jobId = decodeURIComponent(rawJobId);
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const botId = readBotId(url, body);
        const scheduler = await scheduledRoutineFor(body.backendId ?? url.searchParams.get('backendId'), botId, 'removeJob');
        if (scheduler) {
          await frontedRequest(() => scheduler.removeJob(jobId), 'job_delete_failed');
          return;
        }
        const backend = botId
          ? await resolveConversationBackend(body.backendId ?? url.searchParams.get('backendId'), botId)
          : await resolveBackendFor('removeJob');
        if (!backend) return;
        if (!requireBackendMethod(backend, 'removeJob')) return;
        try {
          await backend.removeJob(jobId);
        } catch (error) {
          deleteRefusal(error, 'job_delete_failed');
          return;
        }
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (pathname === '/v1/sessions' && method === 'GET') {
        // A malformed limit is refused before any Bot or backend is resolved:
        // the request is wrong on its own terms, and slicing by it would answer
        // a question nobody asked (`-5` returned all but the newest five).
        const parsedLimit = parseListLimit(url.searchParams.get('limit'));
        if (parsedLimit.error) {
          writeInvalidLimit(res, parsedLimit.error);
          return;
        }
        const botId = readBotId(url);
        const scope = await resolveConversationScope(url.searchParams.get('backendId'), botId, url.searchParams.get('folderId'));
        // `scope?.backend`, not `scope`: a Bot that cannot be resolved leaves a
        // scope whose backend is null AND has already written the refusal. Using
        // the scope alone fell through to `backend.listSessions`, threw, and the
        // catch answered a second time over a response that was already sent.
        if (!scope?.backend) return;
        const { backend, environmentId } = scope;
        const limit = parsedLimit.limit ?? undefined;
        // The limit must travel: slicing here cannot recover rows the backend
        // never returned. Hermes answers /api/sessions with its own default
        // page, so a request for 200 quietly meant 50 — and a Bot Chat older
        // than that window read as absent, which sent the caller off to create
        // a second one that Hermes then refused by title.
        //
        // A Hermes list is answered from the Gate's own copy of it (SPD-1/2):
        // that query costs 3-38 s against a 6.2 GB state.db, and this is the
        // read every screen that lists threads waits on.
        if (indexesSessions(backend) && readIsIndexable(url)) {
          await readIndexedSessions(backend, environmentId, botId, limit);
          return;
        }
        let sessions;
        try {
          sessions = await backend.listSessions(limit);
        } catch (error) {
          sessionReadError(error, botId, 'session_list_failed');
          return;
        }
        res.writeHead(200);
        res.end(JSON.stringify({ object: 'list', data: limit ? sessions.slice(0, limit) : sessions }));
        return;
      }

      if (pathname === '/v1/sessions' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const botId = readBotId(url, body);
        const scope = await resolveConversationScope(body.backendId, botId, body.folderId ?? url.searchParams.get('folderId'));
        if (!scope?.backend) return;
        const { backend, environmentId } = scope;
        let created;
        try {
          created = await backend.createSession({
            title: body.title, model: body.model, ...(body.fresh === true ? { fresh: true } : {}),
          });
        } catch (error) {
          // A backend refusing the request ("Title already in use") is its
          // answer, not a Gate crash: pass its status and words through so the
          // caller can act on them instead of seeing Internal Server Error.
          const status = Number(error?.status) >= 400 && Number(error?.status) < 600 ? Number(error.status) : 502;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: { message: error?.message ?? 'Could not create a session', code: error?.code ?? 'session_create_failed' },
          }));
          return;
        }
        // Written through to the Gate's own copy, so the new session is the
        // newest row of the very next list instead of one more slow read away.
        if (indexesSessions(backend)) {
          await sessionListIndex.upsert(sessionIndexKey(environmentId, botId), created);
        }
        phoneCreated.add(created.id);
        res.writeHead(200);
        res.end(JSON.stringify(created));
        return;
      }

      const copyMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/copy$/);
      if (copyMatch && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const botId = readBotId(url, body);
        const folderId = body.folderId ?? url.searchParams.get('folderId');
        const scope = await resolveConversationScope(body.backendId, botId, folderId);
        if (!scope?.backend) return;
        const { backend, environmentId } = scope;
        if (typeof backend.copySession !== 'function') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'This backend cannot make a copy of a chat.', code: 'copy_unsupported' } }));
          return;
        }
        const sourceId = decodeURIComponent(copyMatch[1]);
        const title = body.title ? `${body.title} (copy)` : 'Chat (copy)';
        let created;
        try {
          created = await backend.copySession(sourceId, { title });
        } catch (error) {
          const status = Number(error?.status) >= 400 && Number(error?.status) < 600 ? Number(error.status) : 502;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: { message: error?.message ?? 'Could not copy this chat', code: error?.code ?? 'copy_failed' },
          }));
          return;
        }
        await copies.register(created.id, {
          from: sourceId,
          backendId: environmentId,
          cwd: folderId ? await foldersFor(gateHome, callerId).chatPathFor(folderId) : backend.workFolder ?? null,
          title: created.title ?? title,
          at: Date.now(),
        });
        phoneCreated.add(created.id);
        res.writeHead(200);
        res.end(JSON.stringify(created));
        return;
      }

      const sessionMessagesMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/messages$/);
      if (sessionMessagesMatch && method === 'GET') {
        // Same rule as the session list: a page bound that is not a positive
        // whole number is a 400, not a slice. `-5` used to make `lower` exceed
        // `upper` and answer an empty page with a 200.
        const parsedLimit = parseListLimit(url.searchParams.get('limit'));
        if (parsedLimit.error) {
          writeInvalidLimit(res, parsedLimit.error);
          return;
        }
        const backend = await resolveConversationBackend(url.searchParams.get('backendId'), readBotId(url), url.searchParams.get('folderId'));
        if (!backend) return;
        const limit = parsedLimit.limit ?? undefined;
        const before = url.searchParams.get('before') || undefined;

        // Paging is done here rather than in the backends: all three read their
        // whole transcript upstream (a file, thread/read, /session/{id}/message)
        // and cannot ask for a slice, so pushing a cursor down would just be a
        // slice wearing a different hat. Doing it here still wins the part that
        // matters to the client -- a bounded, stable page instead of
        // re-downloading the entire window with an ever-larger limit.
        // A backend refusing a session id is an answer about the request, not
        // a crash in the Gate. Unwrapped, it fell to the outer catch as a 500
        // and printed "Request handler error" over the operator's log — while
        // the app, seeing only a server error, could not tell "this session is
        // gone, start a new one" from "the Gate is broken".
        let all;
        try {
          all = (await backend.listMessages(decodeURIComponent(sessionMessagesMatch[1]))).map(visibleVoiceHandoffMessage);
        } catch (error) {
          sessionReadError(error, readBotId(url), 'session_read_failed');
          return;
        }
        const cutoff = before ? all.findIndex((message) => message?.id === before) : -1;
        // An unknown cursor must not silently behave like "no cursor" and
        // re-serve the newest page; that would loop the client forever.
        if (before && cutoff === -1) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: `unknown cursor: ${before}` }));
          return;
        }

        const upper = cutoff === -1 ? all.length : cutoff;
        const lower = typeof limit === 'number' ? Math.max(0, upper - limit) : 0;
        const page = all.slice(lower, upper);

        res.writeHead(200);
        res.end(
          JSON.stringify({
            object: 'list',
            data: page,
            hasMore: lower > 0,
            nextBefore: lower > 0 ? (page[0]?.id ?? null) : null,
          }),
        );
        return;
      }

      const sessionChangesMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/changes$/);
      if (sessionChangesMatch && method === 'GET') {
        const scope = await resolveConversationScope(url.searchParams.get('backendId'), readBotId(url), url.searchParams.get('folderId'));
        if (!scope?.backend) return;
        const backend = scope.backend;
        if (typeof backend.getSessionChanges !== 'function') {
          res.writeHead(200);
          res.end(JSON.stringify({ files: [], supported: false }));
          return;
        }
        let changes;
        try {
          changes = await backend.getSessionChanges(decodeURIComponent(sessionChangesMatch[1]));
        } catch (error) {
          sessionReadError(error, readBotId(url), 'session_changes_failed');
          return;
        }
        const files = [];
        let patchBytes = 0;
        for (const file of Array.isArray(changes?.files) ? changes.files : []) {
          if (!file || typeof file.path !== 'string') continue;
          const row = {
            path: file.path,
            status: typeof file.status === 'string' ? file.status : 'modified',
            additions: Number.isFinite(file.additions) ? file.additions : 0,
            deletions: Number.isFinite(file.deletions) ? file.deletions : 0,
            ...(file.binary === true ? { binary: true } : {}),
            // What the file was when listed; a discard must name it (git-changes.mjs).
            ...(typeof file.fingerprint === 'string' && typeof backend.discardSessionChange === 'function'
              ? { fingerprint: file.fingerprint } : {}),
          };
          if (typeof file.patch === 'string') {
            const bytes = Buffer.byteLength(file.patch, 'utf8');
            if (patchBytes + bytes > SESSION_PATCH_MAX_BYTES) {
              row.status = 'too_large';
            } else {
              patchBytes += bytes;
              row.patch = file.patch;
            }
          }
          files.push(row);
        }
        res.writeHead(200);
        res.end(JSON.stringify({
          files,
          supported: changes?.supported === true,
          // `workspace`: the folder's uncommitted changes from git, not one
          // session's own diff (cli-environments/git-changes.mjs).
          ...(changes?.scope === 'workspace' ? { scope: 'workspace' } : {}),
          ...(changes?.truncated === true ? { truncated: true } : {}),
          ...(typeof changes?.reason === 'string' && changes?.supported !== true ? { reason: changes.reason } : {}),
        }));
        return;
      }

      // What the agent may do without asking in this chat: Ask, Auto or Planning.
      const modeMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/mode$/);
      if (modeMatch && (method === 'GET' || method === 'PUT')) {
        const body = method === 'PUT' ? ((await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {}) : {};
        const folderId = body.folderId ?? url.searchParams.get('folderId');
        const scope = await resolveConversationScope(body.backendId ?? url.searchParams.get('backendId'), readBotId(url, body), folderId);
        if (!scope?.backend) return;
        const sessionId = decodeURIComponent(modeMatch[1]);
        const answer = (status, payload) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
        };
        // Hermes settles its own requests, so a mode set here would do nothing.
        if (scope.backend.kind === 'hermes') {
          answer(400, { error: { message: 'Hermes chats have no mode to set here.', code: 'mode_unsupported' } });
          return;
        }
        if (method === 'GET') {
          const { modes, start } = chatModes.choices(scope.environmentId);
          answer(200, {
            mode: (await chatModes.get(scope.environmentId, sessionId)).mode,
            modes,
            // Named only for a tool whose chats start on something else.
            ...(start !== 'ask' ? { start } : {}),
            // What Auto approved and Planning refused here, for the chat to show.
            rulings: await chatModes.rulings(scope.environmentId, sessionId),
          });
          return;
        }
        try {
          // Auto's edits are approved only inside the folder this chat works in.
          answer(200, await chatModes.set(scope.environmentId, sessionId, body.mode, scope.backend.workFolder ?? null));
        } catch (error) {
          answer(error.status ?? 400, { error: { message: error.message, code: error.code ?? 'bad_mode' } });
        }
        return;
      }

      // Discard one listed file's changes, keeping a copy; and bring it back.
      // docs/plans/2026-12-28-review-code-changes.md.
      const discardMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/changes\/(discard|restore)$/);
      if (discardMatch && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const answer = (status, payload) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
        };
        const refuse = (error, fallback) => {
          const status = Number(error?.status) >= 400 && Number(error?.status) < 600 ? Number(error.status) : 500;
          answer(status, { error: { message: error?.message ?? 'The file could not be changed.', code: error?.code ?? fallback } });
        };
        if (discardMatch[2] === 'restore') {
          try {
            answer(200, await restoreGitDiscard({ home: gateHome, copyId: body.copyId }));
          } catch (error) {
            refuse(error, 'restore_failed');
          }
          return;
        }
        const folderId = body.folderId ?? url.searchParams.get('folderId');
        const scope = await resolveConversationScope(body.backendId, readBotId(url, body), folderId);
        if (!scope?.backend) return;
        if (typeof scope.backend.discardSessionChange !== 'function') {
          answer(400, { error: { message: 'This backend’s changes can’t be discarded from the phone.', code: 'discard_unsupported' } });
          return;
        }
        try {
          answer(200, await scope.backend.discardSessionChange(decodeURIComponent(discardMatch[1]), {
            path: body.path,
            fingerprint: body.fingerprint,
            home: gateHome,
          }));
        } catch (error) {
          refuse(error, 'discard_failed');
        }
        return;
      }

      const sessionMatch = pathname.match(/^\/v1\/sessions\/([^/]+)$/);
      if (sessionMatch && method === 'DELETE') {
        const botId = readBotId(url);
        const scope = await resolveConversationScope(url.searchParams.get('backendId'), botId, url.searchParams.get('folderId'));
        if (!scope?.backend) return;
        const { backend, environmentId } = scope;
        const sessionId = decodeURIComponent(sessionMatch[1]);
        try {
          await backend.deleteSession(sessionId);
        } catch (error) {
          deleteRefusal(error, 'session_delete_failed');
          return;
        }
        // Gone upstream, so gone from the copy too — otherwise the next list
        // would answer from the Gate's own rows and show a deleted session.
        if (indexesSessions(backend)) {
          await sessionListIndex.remove(sessionIndexKey(environmentId, botId), sessionId);
        }
        turnSeqs.delete(sessionId);
        res.writeHead(200);
        res.end(JSON.stringify({ deleted: true }));
        return;
      }

      if (pathname === '/v1/environments/tools' && method === 'GET') {
        const records = await environmentStore.list();
        res.writeHead(200);
        res.end(JSON.stringify(await detectCodingTools({
          records,
          env: codingToolsEnv,
          ...(codingToolsAccess ? { accessImpl: codingToolsAccess } : {}),
          ...(codingToolsInspect ? { inspect: codingToolsInspect } : {}),
        })));
        return;
      }

      const toolConnect = pathname.match(/^\/v1\/environments\/tools\/([^/]+)$/);
      if (toolConnect && method === 'POST') {
        const tool = decodeURIComponent(toolConnect[1]);
        if (!isAcpTool(tool)) {
          res.writeHead(404);
          res.end(JSON.stringify({ error: { message: `unknown coding tool "${tool}"`, code: 'unknown_tool' } }));
          return;
        }
        const executablePath = await findToolPath(tool, {
          env: codingToolsEnv,
          ...(codingToolsAccess ? { accessImpl: codingToolsAccess } : {}),
        });
        if (!executablePath) {
          res.writeHead(409);
          res.end(JSON.stringify({
            error: { message: `${ACP_TOOLS[tool].label} is not on your PC`, code: 'missing', installCommand: installCommandFor(tool) },
          }));
          return;
        }
        const inspected = codingToolsInspect
          ? await codingToolsInspect(tool, executablePath)
          : await inspectTool(tool, executablePath);
        if (inspected.state !== 'found') {
          res.writeHead(409);
          res.end(JSON.stringify({
            error: {
              message: inspected.state === 'signed-out'
                ? `${ACP_TOOLS[tool].label} is signed out`
                : `${ACP_TOOLS[tool].label} needs a newer version`,
              code: inspected.state,
              ...(inspected.state === 'signed-out' ? { signInCommand: ACP_TOOLS[tool].signInCommand } : {}),
              ...(inspected.state === 'old' ? { installCommand: installCommandFor(tool) } : {}),
            },
          }));
          return;
        }
        const record = profileRecord(tool, executablePath, { defaultRoot: process.cwd() });
        const validation = assertSafeProfileRecord(record);
        if (!validation.ok) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: { message: validation.errors.map((error) => `${error.field}: ${error.message}`).join('; '), code: 'invalid_record' } }));
          return;
        }
        await environmentStore.put(record);
        await reload();
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true, id: record.id, tool }));
        return;
      }

      if (pathname === '/v1/environments' && method === 'GET') {
        const records = await environmentStore.list();
        const environments = [];
        for (const record of records) {
          const status = environmentService.environmentState.get(record.id);
          environments.push(sanitizeEnvironment(record, status));
        }
        res.writeHead(200);
        res.end(JSON.stringify({ environments }));
        return;
      }

      const runStart = pathname.match(/^\/v1\/environments\/([^/]+)\/runs$/);
      if (runStart && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        try {
          const handle = await environmentService.startRun({
            ...body,
            // The path names the environment. A body field must not move the
            // run onto a different one.
            environmentId: decodeURIComponent(runStart[1]),
          });
          res.writeHead(200);
          res.end(JSON.stringify({ runId: handle.runId }));
        } catch (error) {
          // Both workspace rejections are operator-fixable request problems
          // (a path outside the roots, or a root that is not on disk), not
          // Gate-state conflicts — say so with 400, message verbatim.
          res.writeHead(
            error.code === 'workspace_policy_violation' || error.code === 'workspace_missing' ? 400 : 409,
          );
          res.end(JSON.stringify({ error: { message: error.message, code: error.code || 'run_failed' } }));
        }
        return;
      }

      if (runStart && method === 'GET') {
        try {
          // require() first so a typo'd environment id is a 404, not an
          // empty list pretending the environment has never run anything.
          await environmentService.require(decodeURIComponent(runStart[1]));
          const runs = environmentService.listRuns(decodeURIComponent(runStart[1]));
          res.writeHead(200);
          res.end(JSON.stringify({ runs }));
        } catch (error) {
          res.writeHead(error.code === 'environment_not_found' ? 404 : 500);
          res.end(JSON.stringify({ error: { message: error.message, code: error.code || 'runs_list_failed' } }));
        }
        return;
      }

      const runEvents = pathname.match(/^\/v1\/environments\/([^/]+)\/runs\/([^/]+)\/events$/);
      if (runEvents && method === 'GET') {
        res.writeHead(200, sseHeaders());
        runEventStreams.add(res);
        res.once('close', () => runEventStreams.delete(res));
        const stopKeepalive = startSseKeepalive(res, { intervalMs: keepaliveIntervalMs });
        // A run parked on an approval emits nothing at all, so the stream has
        // to prove it is alive (above) and a viewer who has left has to be let
        // go. Iterating to the end of a run kept the subscription alive for
        // every second of it — indefinitely for a run that is only waiting for
        // a decision, however many phones had already navigated away.
        //
        // Releasing it is this signal, not a `return()` on the stream: the event
        // log's generator re-parks at a fresh await on every loop, so a return
        // queued behind an in-flight `next()` is never honoured and the waiter
        // would sit in the log until the run happened to emit again.
        const subscription = new AbortController();
        res.once('close', () => subscription.abort());
        const closed = new Promise((resolve) => res.once('close', resolve));
        try {
          const subscriber = environmentService
            .events(decodeURIComponent(runEvents[2]), { signal: subscription.signal })[Symbol.asyncIterator]();
          for (;;) {
            const next = await Promise.race([subscriber.next(), closed.then(() => CLOSED_STREAM)]);
            if (next === CLOSED_STREAM || next.done) break;
            if (res.destroyed || res.writableEnded) break;
            res.write(`data: ${JSON.stringify(next.value)}\n\n`);
          }
        } catch (error) {
          if (!res.destroyed && !res.writableEnded) {
            res.write(`data: ${JSON.stringify({ type: 'run.failed', payload: { message: error.message } })}\n\n`);
          }
        } finally {
          subscription.abort();
          stopKeepalive();
          res.end();
        }
        return;
      }

      const runCancel = pathname.match(/^\/v1\/environments\/([^/]+)\/runs\/([^/]+)\/cancel$/);
      if (runCancel && method === 'POST') {
        try {
          const result = await environmentService.cancel(decodeURIComponent(runCancel[2]));
          res.writeHead(200);
          res.end(JSON.stringify(result));
        } catch (error) {
          // Wrapped like every neighbouring run route: a terminate() that
          // refuses is an answer about the request, and the outer catch turned
          // it into a bare 500 with a stack in the operator's log. The run is
          // finished either way (supervisor.cancel finishes it in a `finally`),
          // so this only has to say the tree could not be confirmed dead.
          runRequestError(error, 'run_cancel_failed', 'The run could not be cancelled');
        }
        return;
      }

      const runApprove = pathname.match(/^\/v1\/environments\/([^/]+)\/runs\/([^/]+)\/approve$/);
      if (runApprove && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        try {
          const result = await environmentService.approve(
            decodeURIComponent(runApprove[2]),
            body.approvalId,
            body.decision,
          );
          res.writeHead(200);
          res.end(JSON.stringify(result));
        } catch (error) {
          // An approval the Gate no longer holds is a 404 with a code, the same
          // refusal the inbox RPC gives: this route used to echo decide()'s
          // `{ decision: 'deny', reason: 'unknown approval' }` as a 200, which
          // told the operator their decision landed on a run still parked.
          runRequestError(error, 'approval_failed', 'The approval could not be decided');
        }
        return;
      }

      if (await handleProviderRoute({
        req,
        res,
        url,
        pathname,
        method,
        providerService,
        providerStore,
        state,
        backendManager,
        modelRouter,
        modelHealth,
        listProvidersOrEmpty,
        resolveConversationScope,
        curateModels,
      })) return;

      // /v1/chat/completions - unscoped chat (resolves provider from model)
      if (pathname === '/v1/chat/completions' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};

        // Exactly-once (design 3.3): a turn id this caller already used is a
        // RETRY of a send the Gate accepted, not a second turn. It is answered
        // as a replay-then-follow of the journalled turn, before any routing,
        // so the retry cannot open a session or reach a backend at all. This
        // replaces the old 409: refusing it left the phone with no way to learn
        // what happened, and letting it through ran the same prompt twice.
        const namedTurnId = readTurnId(req.headers['x-versutus-turn-id']);
        if (body.stream === true && namedTurnId) {
          const resumed = await replayTurnStream(turnJournal, callerId, namedTurnId, res, {
            after: 0,
            keepaliveIntervalMs,
            headers: { 'X-Versutus-Turn-Resumed': '1' },
          });
          if (resumed) return;
        }
        if (body.source === 'voice') {
          return await servePhoneVoiceTurn({
            botId: readBotId(url, body), body, res, callerId, deviceId: deviceGrant?.deviceId, turnId: namedTurnId,
          });
        }

        // A backend-addressed turn runs inside the native environment, which is
        // what gives it that platform's sessions, tools and approvals.
        // Naming a Bot is naming an environment, exactly as naming a backend
        // is. Gating this on `backendId` alone meant that once the app
        // correctly stopped pinning the thread's chat backend for Bot turns —
        // a Bot owns its own environment — every Bot message fell through to
        // the provider proxy below and came back as an upstream error from a
        // vendor that was never meant to serve it.
        const botForTurn = readBotId(url, body);
        // A turn that names no environment, no Bot, and a provider this Gate has
        // never heard of, is a client that lost the thread's scope: the provider
        // id it sent belongs to an environment's catalogue (`kilo` is a Hermes
        // provider, not one of ours). Ask the attached environments whether one
        // of them serves the model before this becomes a 404 — older APKs in the
        // field still send exactly this turn. Never for a provider the Gate owns:
        // that ambiguity is the client's scope to fix, not this route to guess.
        const gateOwnsProviderId = body.providerId ? await gateOwnsProvider(body.providerId) : false;
        const routedBackendId = body.backendId || botForTurn || gateOwnsProviderId
          ? undefined
          : await modelRouter.backendFor(body.model, body.providerId);
        if (body.backendId || botForTurn || routedBackendId) {
          const scope = await resolveConversationScope(body.backendId || routedBackendId, botForTurn, body.folderId ?? url.searchParams.get('folderId'));
          if (!scope?.backend) return;
          const { backend, environmentId } = scope;
          // The qualifier this turn's model is judged under: the environment
          // that answered it, and the Bot when there is one (a Bot is its own
          // Hermes profile, with its own provider keys), so a failure is only
          // ever held against the catalogue that offered the model. The
          // catalogue files its rows under the same scope (curateModels'
          // `scopeId`), and nothing here is filed under the Gate's own
          // providers' `gate` namespace.
          const healthKey = modelHealthKey(
            healthScopeId(environmentId, botForTurn),
            qualifiedModelId(body.model, body.providerId),
          );
          let chosenEffort;
          if (body.effort != null && body.effort !== '') {
            try {
              chosenEffort = await effortForTurn(
                backend,
                body.model ? parseQualifiedModel(body.model) : undefined,
                body.effort,
              );
            } catch (error) {
              const status = error?.status === 400 ? 400 : 500;
              res.writeHead(status, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                error: {
                  message: status === 400 ? error.message : 'Could not check that effort.',
                  code: status === 400 ? (error.code ?? 'invalid_effort') : 'effort_check_failed',
                },
              }));
              return;
            }
          }
          try {
            const text = lastUserText(body.messages);
            const images = lastUserImages(body.messages);
            const files = lastUserFiles(body.messages);
            // Nothing to ask. Refused here rather than after `createSession`,
            // because every refusal downstream of that leaves a real upstream
            // session and a newest-row entry in the Gate's own session list for a
            // turn that never said anything — the same 400 the sibling `/v1/runs`
            // route answers for an empty prompt.
            if (!text && !images && !files) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: { message: 'This chat carries no message content.', code: 'invalid_request' } }));
              return;
            }
            // Ask the desk freshly before writing to an existing chat. A chat
            // opened at the desk since the phone last looked is never written to.
            if (body.sessionId) {
              const refusal = await guardSend({
                backendId: environmentId,
                sessionId: body.sessionId,
                chat: { id: body.sessionId, backendId: environmentId, last_active: Math.round(Date.now() / 1000) },
                evenIfOpen: body.evenIfOpen === true,
              });
              if (refusal) {
                res.writeHead(refusal.status, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: { message: refusal.message, code: refusal.code } }));
                return;
              }
            }
            if ((images || files) && (body.stream !== true || backend.supportsContentParts !== true)) {
              res.writeHead(422, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                error: {
                  message: 'This backend cannot carry image or file attachments. Choose a provider-backed Hermes model to send them.',
                  code: 'attachments_unsupported',
                },
              }));
              return;
            }
            const model = body.model ? parseQualifiedModel(body.model) : undefined;
            // The model is parsed BEFORE the session exists so a session this
            // turn has to open is born pinned to it, and a later turn that
            // names no model still answers on the one the thread asked for.
            // The per-turn `model` below wins over that pin on the Hermes chat
            // route, so a thread can carry on with another model.
            const opened = body.sessionId ? null : await backend.createSession({ title: newThreadTitle(), model });
            const sessionId = body.sessionId ?? opened.id;
            if (opened) phoneCreated.add(opened.id);
            // The turn just touched this session, so it is the newest row of the
            // Gate's own copy of the list — so the next list shows the thread at
            // the top without waiting on the query that costs 3-38 s. A turn is
            // not a read: it knows the id and the time, and passes only those,
            // because the index merges field by field and a field it invents
            // (a null title, a `started_at` of now) would overwrite what the
            // copy's own read measured.
            if (indexesSessions(backend)) {
              await sessionListIndex.upsert(sessionIndexKey(environmentId, botForTurn), {
                id: sessionId,
                last_active: Date.now(),
                ...(opened ? { title: opened.title } : {}),
                ...(model?.modelId ? { model: model.modelId } : {}),
              });
            }

            if (body.stream === true) {
              const streamed = await noted(backend, { environmentId, botId: botForTurn, owner: callerId }, () => streamBackendTurn(backend, sessionId, {
                text, model, images, files, ...(chosenEffort ? { effort: chosenEffort } : {}),
              }, res, {
                callerId,
                turnId: namedTurnId,
                backendId: environmentId ?? null,
                botId: botForTurn ?? null,
                modelLabel: qualifiedModelId(body.model, body.providerId) ?? null,
                inFlightTurns,
                journal: turnJournal,
                keepaliveIntervalMs,
                detachedTurnMaxMs,
                detachedStallMs,
                detachedTurnLimit,
                recordOutcome: recordTurnOutcome,
                healthKey,
                handoff: voiceHandoff,
                peekUsage: () => usageService.peek(),
                // A turn the Gate ended itself is the one a detached phone is
                // owed a notice about: it has no answer to push, only the fact
                // that it is over.
                onGateStopped: ({ reason, turnId, sessionId: stoppedIn, botId: stoppedBot }) => notifyPush({
                  trigger: 'final-response',
                  sessionId: stoppedIn,
                  ...(stoppedBot ? { botId: stoppedBot } : {}),
                  turnId: turnId ?? nextTurnId(stoppedIn),
                  text: `stopped: ${reason}`,
                }),
              }));
              // A completed turn reports as a Bot reply (a cron routine
              // session classifies to `routine` inside the notifier). A turn
              // the phone stopped stays silent; a turn it walked away from
              // still reports, because that reply is the only notice it will get.
              if (streamed) {
                notifyPush({
                  trigger: 'final-response',
                  sessionId,
                  ...(botForTurn ? { botId: botForTurn } : {}),
                  // The turn's own id, so the notice is per turn: the same turn
                  // replayed collapses, and the session's next turn still
                  // notifies even with identical text.
                  turnId: namedTurnId ?? nextTurnId(sessionId),
                  text: streamed,
                });
              }
              return;
            }

            const result = await noted(backend, { environmentId, botId: botForTurn, owner: callerId }, () => voiceHandoff.sendTyped(
              { backend, environmentId, botId: botForTurn, sessionId },
              text,
              (input, includesHandoff) => backend.sendMessage(sessionId, {
                text: input,
                model,
                images,
                files,
                ...(chosenEffort ? { effort: chosenEffort } : {}),
                ...(includesHandoff ? { includesHandoff } : {}),
              }),
              (answer) => !backendUpstreamRefusal(answer?.text) && (
                Boolean(answer?.text?.trim()) || Boolean(answer?.message?.tool_calls?.length)
              ),
            ));
            // A turn that failed upstream arrives as a NORMAL completion whose
            // whole assistant text is the error (backendUpstreamRefusal).
            // Answering it 200 would render the error as the Bot's speech;
            // it is a refusal, and it answers as one.
            const refusal = backendUpstreamRefusal(result?.text);
            if (refusal) {
              // A phone that has gone is not evidence about the model.
              if (!res.destroyed) recordTurnOutcome(healthKey, { text: refusal });
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: { message: refusal, code: 'upstream_error' } }));
              return;
            }
            const hasContent = Boolean(result?.text && result.text.trim())
              || Boolean(result?.message?.tool_calls?.length);
            if (!hasContent) {
              // Same failure the streaming path guards against: the backend
              // says the turn is done, but there is nothing to show for it.
              if (!res.destroyed) recordTurnOutcome(healthKey, {});
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                error: { message: 'The backend completed the turn with no assistant content.', code: 'empty_turn' },
              }));
              return;
            }
            if (!res.destroyed) recordTurnOutcome(healthKey, { hasContent: true });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              id: `gate-${Date.now()}`,
              object: 'chat.completion',
              session_id: sessionId,
              ...modelReport(result?.runtime, model),
              choices: [{ index: 0, message: { role: 'assistant', content: result.text }, finish_reason: 'stop' }],
            }));
            if (result?.text && result.text.trim()) {
              notifyPush({
                trigger: 'final-response',
                sessionId,
                ...(botForTurn ? { botId: botForTurn } : {}),
                turnId: nextTurnId(sessionId),
                text: result.text,
              });
            }
          } catch (error) {
            // Thrown after the answer went out (the push notice, say): the turn
            // answered, so it is neither a failure nor a second response.
            if (res.headersSent) return;
            if (!res.destroyed) recordTurnOutcome(healthKey, { reason: error?.message, error });
            // VS-127: the same sentence a call and a streamed turn get. A CLI
            // that is signed out or out of plan is the one failure the operator
            // can fix from the answer alone, and a non-streaming caller must not
            // be handed that CLI's stderr as the headline.
            const failure = annotateQuotaReset(
              describeTurnFailure(error, { backend: backend?.kind ?? environmentId ?? undefined }),
              () => usageService.peek(),
            );
            const actionable = failure.code === 'backend_signed_out' || failure.code === 'backend_quota';
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: actionable
                ? {
                  message: failure.message,
                  code: failure.code,
                  ...(failure.details ? { details: failure.details } : {}),
                  ...(failure.code === 'backend_quota' && failure.planId ? { planId: failure.planId } : {}),
                  ...(failure.code === 'backend_quota' && failure.resetsAt ? { resetsAt: failure.resetsAt } : {}),
                }
                : { message: error.message, code: 'backend_error' },
            }));
          }
          return;
        }

        // Past this point the turn goes to one of the Gate's own providers, and
        // that needs a model to say which. With none named there is nothing to
        // route: this used to take the first model any provider advertised, so
        // a chat that had lost its Bot silently went to an arbitrary provider
        // and failed with that provider's error (2026-09-16).
        // A provider turn has no effort list. Naming one is refused in the
        // same sentence a model with no efforts gets, before any upstream call.
        if (body.effort != null && body.effort !== '') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: { message: 'This model does not take an effort.', code: 'invalid_effort' },
          }));
          return;
        }
        if (!body.model && !body.providerId) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              message: 'This chat names no Bot, backend or model, so the Gate has nowhere to send it. Open a Bot or pick a model.',
              code: 'scope_required',
            },
          }));
          return;
        }

        const snapshots = await listProvidersOrEmpty();
        // Only a provider that can answer contributes a model here: this list
        // decides which provider an explicitly named model is sent to, and a
        // keyless one would turn that turn into a guaranteed 409. The snapshot
        // already carries that verdict (see `providerOffersModels`). It is not
        // the source for a model-less turn; `declaredModelsFor` is.
        const advertised = snapshots
          .filter((snapshot) => providerOffersModels(snapshot))
          .flatMap((snapshot) => (
            snapshot.catalog?.models ?? []
          ).map((model) => ({ providerId: snapshot.id, modelId: model.id })));
        // Availability keeps keyless models out of the selectable list, but it
        // must not erase the ambiguity of an explicitly requested model name:
        // callers still need a providerId when more than one provider declares
        // it, even if those providers currently need credentials.
        const declaredProviderIds = new Set([
          ...snapshots
            .filter((snapshot) => (snapshot.catalog?.models ?? []).some((model) => model.id === body.model))
            .map((snapshot) => snapshot.id),
          ...state.providers
            .filter((provider) => (provider.config.models || []).includes(body.model))
            .map((provider) => provider.id),
        ]);
        if (body.model && !body.providerId && declaredProviderIds.size > 1) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              message: `Model "${body.model}" is declared by multiple providers`,
              code: 'ambiguous_model',
            },
          }));
          return;
        }
        for (const provider of state.providers) {
          const envName = provider.config?.apiKeyEnv;
          if (typeof envName !== 'string' || !envName || !process.env[envName]) continue;
          for (const modelId of provider.config.models || []) {
            if (!advertised.some((entry) => entry.providerId === provider.id && entry.modelId === modelId)) {
              advertised.push({ providerId: provider.id, modelId });
            }
          }
        }
        // A turn that names no model takes one from the provider it named, and
        // from that provider's catalogue alone. Filling it from the first model
        // ANY provider advertised is how a provider-scoped turn was answered by
        // another provider's model before routing began (VS-214). A named
        // provider whose catalogue declares nothing selects nothing here; the
        // refusal below says so instead of borrowing a model.
        if (!body.model && body.providerId) {
          const declared = declaredModelsFor(body.providerId, snapshots);
          if (declared.length > 0) body.model = declared[0];
        }
        const matches = advertised.filter((entry) => entry.modelId === body.model);
        if (body.providerId) {
          // Reached only for a provider the Gate owns, or one no environment
          // serves: the routing above answered the rest. What is left to say is
          // the whole picture — neither this Gate's providers nor any of its
          // environments has the model, so the way out is a different model and
          // not a re-send.
          if (!gateOwnsProviderId) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: {
                message: body.model
                  ? `Model "${body.model}" is not on this Gate's providers or any of its environments. Pick another model.`
                  : `Provider "${body.providerId}" is not one of this Gate's providers, and this chat names no model to route through an attached environment. Pick a model.`,
                code: 'unknown_provider',
              },
            }));
            return;
          }
          // A named provider with an empty catalogue has nothing to send. A
          // turn cannot be borrowed from another provider's first model — that
          // is the cross-provider answer VS-214 fixed — so say what is missing.
          if (!body.model) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: {
                message: `Provider "${body.providerId}" declares no model to send this chat to. Pick a model.`,
                code: 'model_required',
              },
            }));
            return;
          }
          await finishProviderChat(body.providerId, body, res, callerId, namedTurnId);
          return;
        }
        if (matches.length > 1) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: `Model "${body.model}" is declared by multiple providers`, code: 'ambiguous_model' } }));
          return;
        }
        const providerId = matches[0]?.providerId
          ?? state.providers.find((item) => (item.config.models || []).includes(body?.model))?.id;
        if (!providerId) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: `No provider declares model "${body?.model}"`, code: 'unknown_model' } }));
          return;
        }
        await finishProviderChat(providerId, body, res, callerId, namedTurnId);
        return;
      }

      // /v1/chat/cancel - the user's Stop, as a fact the Gate can act on.
      //
      // A detached turn outlives the socket it was streamed on, so "the client
      // left" can no longer mean "stop the turn": that would throw away the
      // reply the phone is about to be notified about. The phone therefore
      // says Stop here FIRST and closes afterwards, and this is the one request
      // that ends a turn on purpose.
      if (pathname === '/v1/chat/cancel' && method === 'POST') {
        const body = (await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES })) ?? {};
        const turnId = readTurnId(body?.turnId);
        // Scoped to the caller: one phone's Stop must never end another's turn.
        const turn = turnId ? inFlightTurns.get(`${callerId}:${turnId}`) : null;
        if (turn) turn.controller.abort();
        // The journal records the Stop as the ending it was. A turn still
        // running here is cancelled now; one this process does not own (a
        // replayed id, a restart survivor) is left with the status it really has,
        // because stopping a turn that already ended is not a new fact.
        if (turnId) await turnJournal.cancel(callerId, turnId);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ cancelled: Boolean(turn) }));
        return;
      }

      // ─── Durable turns: what happened to this caller's turns ─────────────
      // How a phone that was away learns what its turns did (design 4.2): ask
      // what is still running, follow a running turn from the sequence number
      // last seen, and settle a finished one from its meta and assembled text.
      // Caller-scoped like every other `/v1` route — a turn belongs to the
      // device that named it, so another device asking for it gets 404.
      if (pathname === '/v1/turns' && method === 'GET') {
        const data = await turnJournal.list(callerId, {
          sessionId: url.searchParams.get('sessionId') || null,
          status: url.searchParams.get('status') || null,
          limit: Number(url.searchParams.get('limit')) || 50,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data }));
        return;
      }

      const turnEventsMatch = pathname.match(/^\/v1\/turns\/([^/]+)\/events$/);
      if (turnEventsMatch && method === 'GET') {
        const after = Number(url.searchParams.get('after'));
        const replayed = await replayTurnStream(
          turnJournal,
          callerId,
          decodeURIComponent(turnEventsMatch[1]),
          res,
          { after: Number.isFinite(after) ? after : 0, keepaliveIntervalMs },
        );
        if (replayed) return;
        writeUnknownTurn(res);
        return;
      }

      const turnMatch = pathname.match(/^\/v1\/turns\/([^/]+)$/);
      if (turnMatch && method === 'GET') {
        const known = await turnJournal.get(callerId, decodeURIComponent(turnMatch[1]));
        if (!known) {
          writeUnknownTurn(res);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(known));
        return;
      }

      // /p/{provider}/v1/chat/completions - scoped chat
      const scopedChatMatch = pathname.match(/^\/p\/([^/]+)\/v1\/chat\/completions$/);
      if (scopedChatMatch && method === 'POST') {
        const body = await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES });
        const scopedTurnId = readTurnId(req.headers['x-versutus-turn-id']);
        if (body?.stream === true && scopedTurnId) {
          const resumed = await replayTurnStream(turnJournal, callerId, scopedTurnId, res, {
            after: 0,
            keepaliveIntervalMs,
            headers: { 'X-Versutus-Turn-Resumed': '1' },
          });
          if (resumed) return;
        }
        if (body?.source === 'voice') {
          return await servePhoneVoiceTurn({
            botId: readBotId(url, body), body, res, callerId, deviceId: deviceGrant?.deviceId, turnId: scopedTurnId,
          });
        }
        await finishProviderChat(decodeURIComponent(scopedChatMatch[1]), body ?? {}, res, callerId, scopedTurnId);
        return;
      }

      // /v1/capabilities/rpc — also remounted under /p/{id} so a child
      // profile whose baseUrl is /p/{id} can POST the advertised path.
      const rpcMatch = pathname === '/v1/capabilities/rpc' || /^\/p\/[^/]+\/v1\/capabilities\/rpc$/.test(pathname);
      if (rpcMatch && method === 'POST') {
        const body = await readJsonBody(req, { maxBytes: AUTH_MAX_BODY_BYTES });
        const rpcMethod = body?.method;
        const params = body?.params ?? {};
        if (typeof rpcMethod !== 'string' || !rpcMethod) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'method must be a non-empty string', code: 'invalid_request' } }));
          return;
        }
        // A device grant acts only where its recorded scopes say it may. The
        // method is in the body rather than the path, so it is matched against
        // its own table before the handler is even resolved: a refusal never
        // reaches the work, and a method the Gate cannot classify is not gated
        // here.
        const requirement = deviceGrant && DEVICE_RPC_SCOPES.get(rpcMethod);
        if (requirement && !grantHasScope(deviceGrant.scopes, requirement.scope)) {
          writeScopeRefusal(res, requirement);
          return;
        }
        // Own properties only. Both tables are object literals, so a plain
        // `registryMethods[rpcMethod]` also finds Object.prototype's members:
        // "constructor" came back as a function and answered 200 with the
        // params echoed as the result, and "toString"/"__proto__" answered 400
        // as if the handler had thrown. A name the Gate never registered must
        // reach the unknown-method answer below, not an inherited member.
        // `state.dispatch` is a Map, whose get() already ignores the prototype.
        const handler = (Object.hasOwn(registryMethods, rpcMethod) ? registryMethods[rpcMethod] : undefined)
          ?? (Object.hasOwn(gatewayMethods, rpcMethod) ? gatewayMethods[rpcMethod] : undefined)
          ?? state.dispatch.get(rpcMethod);
        if (!handler) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: `Unknown method "${rpcMethod}"`, code: 'unknown_method' } }));
          return;
        }
        try {
          // deviceGrant is established once above for every authenticated
          // request on this route. Existing handlers take one argument and
          // ignore the second; only notifications.* (push-rpc.mjs) reads it,
          // via requireDevice(ctx), to bind a registration to the caller's
          // own paired identity rather than a client-supplied device id.
          // `bootstrap` marks a caller holding the Gate's own token and no grant;
          // push-rpc.mjs lets it register only in its own namespace.
          const work = Promise.resolve().then(() => handler(params, {
            deviceId: deviceGrant?.deviceId ?? null,
            bootstrap: !deviceGrant,
          }));
          // A hang after we have already answered must not become an
          // unhandled rejection (that is the process-guard restart).
          work.catch(() => {});
          let timer;
          const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
              const error = new Error(`RPC method "${rpcMethod}" exceeded the Gate's time bound`);
              error.code = 'rpc_timeout';
              error.status = 504;
              reject(error);
            }, rpcTimeoutMs);
            timer.unref?.();
          });
          let result;
          try {
            result = await Promise.race([work, timeout]);
          } finally {
            clearTimeout(timer);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ result }));
        } catch (error) {
          // requireDevice (push-rpc.mjs) sets .status/.code on a rejected
          // bootstrap-token call so it reaches the caller as 403
          // pairing_required rather than a generic 400 - preserve them when
          // a handler sets them, default to the prior behavior otherwise.
          res.writeHead(error.status ?? 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: error.message, code: error.code ?? 'rpc_error' } }));
        }
        return;
      }

      // Known to the pre-auth table but claimed by no handler: answer rather
      // than returning with the socket still open (the same unanswered shape
      // a throw before the try used to leave).
      res.writeHead(404);
      res.end(JSON.stringify({
        error: 'Not Found',
        message: `${method} ${pathname} not found`,
      }));
    } catch (err) {
      if (err === invalidJsonBody) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: { message: err.message, code: 'bad_json' } }));
        return;
      }
      if (err === bodyTooLarge) {
        // The request stream is destroyed only after the 413 has flushed:
        // destroying it first would take the socket (and the response) with
        // it, and the caller would see a reset instead of the verdict.
        res.writeHead(413);
        res.end(JSON.stringify({ error: { message: err.message, code: 'body_too_large' } }), () => {
          req.destroy();
        });
        return;
      }
      console.error('Request handler error:', err);
      // This is the last line of defence, so it must not be able to throw.
      // A streaming route (SSE chat, run events, terminal) has already
      // committed its status line by the time an error reaches here; calling
      // writeHead again raises ERR_HTTP_HEADERS_SENT *inside this catch*,
      // where nothing handles it -- which took the whole Gate down whenever a
      // client asked about a session that no longer existed.
      if (res.headersSent) {
        res.end();
        return;
      }
      try {
        res.writeHead(500);
        // The caller is told the Gate failed, never why. This catch is also
        // behind the unauthenticated access route, and a filesystem or library
        // error carries absolute paths; the detail is on the line above, in the
        // Gate's own log, where an operator can read it and a caller cannot.
        res.end(JSON.stringify({
          error: 'Internal Server Error',
          message: 'The Gate hit an unexpected internal error. The Gate log has the details.',
        }));
      } catch {
        res.end();
      }
    }
  });

  // One media WebSocket per voice call, over the same HTTP server. M5 wires the
  // local engine for an `engine: 'local'` grant; the scripted engine still
  // drives tests and the phone smoke test (`VERSUTUS_VOICE_SCRIPTED=1`).
  const voiceAudit = createVoiceAudit({ dir: voicePaths().root });
  const voiceMedia = attachVoiceMediaSocket({
    server,
    deviceTokens,
    tokenStore,
    registry: voiceRpc.registry,
    callsEnabled: () => readVoiceConfig({ paths: voicePaths() }).enabled,
    log: (line) => console.log(line),
    audit: (summary) => voiceAudit.record(summary),
    createEngine: (session) => {
      const engine = session.engine === 'local' && !scriptedEngineEnabled()
        ? new LocalEngine({ paths: voicePaths(), pool: voiceWorkerPool, log: (line) => console.log(line) })
        : new ScriptedEngine();
      observeVoiceEngine?.(session, engine);
      return engine;
    },
    runTurn: (session, text, handlers) => runVoiceTurn(backendManager, session, text, handlers, {
      selection: defaultBackendSelection,
      locate: locateCallThread,
      approvals: environmentService.approvals,
      noted,
    }),
    allowSpeculativeTurns: false,
    // A turn whose phone went away runs to the end and its reply is pushed, the
    // same notice a completed chat turn gets. This is how the words reach a
    // phone that is not on the call, separately from native history continuity.
    notifyPush: (event) => notifyPush({
      ...event,
      turnId: event.turnId ?? nextTurnId(event.sessionId),
    }),
  });

  const closeVoiceHandoff = voiceHandoff.start();

  // Start listening immediately
  let relayStarting = null;
  const gateObj = {
    token,
    get providers() {
      return state.providers;
    },
    // The listener itself. Nothing outside this closure can reach the events a
    // live server raises on its own (an accept-side EMFILE/ENFILE, say), so it
    // is exposed rather than left to be taken on trust.
    httpServer: server,
    port,
    host,
    async listen() {
      return new Promise((resolve, reject) => {
        server.listen(port, host, () => {
          const actualPort = server.address().port;
          gateObj.port = actualPort;
          // The endpoint a run's CLI is told to call back on is only knowable
          // now: a console-started Gate resolves its own port but never exports
          // it, and with port 0 only the listener itself knows the real one.
          // Without this the supervisor has nothing to derive a chat endpoint
          // from, so those runs left VERSUTUS_GATE_CHAT out while still handing
          // the CLI an invocation token.
          environmentService.defaultEndpoints = chatEndpointForPort(actualPort);
          // The relay needs the port it replays requests into, so it starts
          // only now. A relay that cannot start is logged, never fatal: the
          // Gate still serves Tailscale and the local network.
          relayStarting = relay?.start().catch((error) => console.error(`[gate] relay did not start: ${error.message}`));
          resolve(actualPort);
        });
        // The listener outlives the promise it was made for. Once the Gate is
        // serving, `reject` is spent and a later 'error' (EMFILE/ENFILE from
        // accept under handle pressure, a re-listen onto a taken port) would be
        // swallowed: Node raises no uncaught exception once a listener exists,
        // and the process guards watch only rejections and exceptions. So the
        // Gate says so, rather than keeping running while refusing connections.
        // `server.listening` is the honest question — this is no longer a
        // promise about starting the listener.
        server.on('error', (error) => {
          if (server.listening) {
            console.error('[gate] HTTP server error while listening:', error);
            return;
          }
          reject(error);
        });
      });
    },
    async close() {
      // It writes its files as it starts: let it finish before letting go of the home.
      await relayStarting;
      await relay?.stop().catch(() => undefined);
      // Stop the clocks before the journal and the question list close, so a
      // tick cannot start a step into a Gate that is already going away.
      automationSchedule.stop();
      automationRunner.stop();
      environmentService.approvals.close();
      questions.close();
      await alerts.stop();
      await results.stop();
      await routineRegistry.stopAll();
      usageAlerts.stop?.();
      // The health table coalesces its write on a timer, so shutdown lands it
      // and seals it here, for the same reason the copy below is closed: a
      // verdict recorded by a turn that was still finishing must not create a
      // `model-health.json` — and the home directory around it — after this
      // returns. Its single atomic write is bounded by atomic-file's own retry
      // loop, so this cannot hold a shutdown open.
      await modelHealth.close();
      // Closing the copy lands its coalesced write and then seals it: a refill
      // that was still on the wire when shutdown began would otherwise land its
      // rows and schedule the write AFTER this returned, into a home the Gate had
      // already let go of. A coalesced index write must not be lost to a restart
      // either: a delete the operator just made would otherwise live only in this
      // process, and the next list would answer from the copy and show it again.
      // Bounded, because a filesystem that will not answer must not hold a
      // shutdown open.
      await Promise.race([
        sessionListIndex.close(),
        new Promise((resolve) => {
          const timer = setTimeout(resolve, DEFAULT_SESSION_INDEX_FLUSH_MS);
          timer.unref?.();
        }),
      ]);
      // Kill any live shells before the listener goes away, or they outlive it,
      // and end their streams or `server.close()` waits on them forever.
      await commands.close();
      deviceStreams.stop();
      terminalSessions.closeAll();
      livePtySessions?.closeAll();
      for (const stream of [...terminalStreams]) {
        terminalStreams.delete(stream);
        try { stream.end(); } catch { /* already gone */ }
      }
      // The two run-event relays are the same shape: a run parked on an
      // approval says nothing for minutes, so their responses are still in
      // flight here, and ending them is what lets `server.close()` below ever
      // call back. The loops behind them end on the close this causes, exactly
      // as they do for a phone that walked away.
      for (const stream of [...runEventStreams]) {
        runEventStreams.delete(stream);
        try { stream.end(); } catch { /* already gone */ }
      }
      // A restart is a named end for every turn the Gate is still holding: the
      // phone gets an honest error frame (attached streams only), the journal
      // says `interrupted`/`gate_restart`, and only then is the upstream turn
      // aborted. The old order — abort, and let the turn's `finally` write
      // `[DONE]` — ended every attached stream as a SUCCESS carrying half an
      // answer, and left no record anywhere that it had been cut off.
      for (const turn of [...inFlightTurns.values()]) {
        turn.endByGate?.('gate_restart');
        inFlightTurns.clear();
      }
      // The coalesced journal writes ARE that record, so they land before the
      // listener goes away — with the background retention sweep settled too, so
      // nothing is still touching the turns directory after this returns.
      await turnJournal.close();
      voiceMedia.endAll?.('gate-restart');
      voiceMedia.close();
      try {
        await new Promise((resolve, reject) => {
          // Each call's `close` releases its lease, but a call whose engine never
          // opened holds none and the warm worker is nobody's: shut the pool down
          // with the Gate or it outlives it, holding the GPU.
          Promise.resolve(voiceWorkerPool.shutdown?.()).catch(() => {});
          server.close((err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      } finally {
        await closeVoiceHandoff();
        await backendManager.stopAll();
      }
    },
  };

  // Reload archived run history before the first request can arrive: a
  // replaying phone must find the runs that finished under the previous
  // process, not an empty list.
  await environmentService.init();
  // And settle the turns that process left running: it is gone, so `close()`
  // never got to end them, and the only true thing to say is that the Gate
  // restarted while they ran. Without this the phone's next `GET /v1/turns`
  // would report a turn that died with the process as still running.
  await turnJournal.recoverInterrupted();
  try {
    await automationRunner.recover();
  } catch (error) {
    // A damaged routine list is no reason for chat and the relay to stay down.
    console.warn(`Routines were not checked after the restart: ${error?.message ?? 'the list could not be read.'}`);
  }

  // Start listening
  await gateObj.listen();
  automationRunner.start();
  try {
    await automationSchedule.start();
  } catch (error) {
    const reason = typeof error?.message === 'string'
      ? error.message
      : 'The routine list on this PC could not be read.';
    console.warn(`Routines did not start: ${reason}`);
  }
  await routineRegistry.startAll();

  // The Gate is up and serving; the worker is warmed behind that, so a call
  // that arrives now finds models already loaded. Never awaited: a Gate whose
  // worker takes twenty seconds to load must answer its first request in
  // milliseconds.
  warmVoiceWorker(voiceStatus({ paths: voicePaths() }).engines?.local?.state);

  return gateObj;
}
