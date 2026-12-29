import Constants from 'expo-constants';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, AppState, Platform } from 'react-native';

import { subscribeToApprovalPushes } from '@/context/approval-push';
import { catalogueRows } from '@/lib/gateway/model-rows';
import { effortAfterModelChange, effortForSend, keptEffort, modelRowFor, withCarriedModel, withEffort } from '@/lib/usage/effort';
import { noteBotWritten, subscribeUsage, usageSlot } from '@/lib/usage/reading-store';
import { quotaOfError } from '@/lib/usage/quota';
import { registerCrestFleet } from '@/lib/bot-avatar';
import { GatewayDiscoveryScanner, isNativeDiscoveryAvailable } from '@/lib/discovery/scanner';
import { beaconKindForUrl, buildExplicitHostCandidates, buildGatewayCandidates, friendlyPcName, matchSavedGateway, mergeTokenlessTwinGateways, normalizePcAddress, reachableAlternateIpv4 } from '@/lib/gateway/candidates';
import { createClientForKind, type PortalClient } from '@/lib/portal/adapters';
import { applyGatewayDownDecision, decideConnectionPhase } from '@/lib/connection/phase';
import { CONNECTION_WORDS } from '@/lib/gateway/connection-diagnostics';
import { relayHostKey } from '@/lib/relay/connection';
import { forgetRelayGate, isRelayUrl, relayStateOf, replaceRelaySocket, retryRelay } from '@/lib/relay/registry';
import {
  AUTO_RETRY_BASE_DELAY_MS,
  autoRetryDelayMs,
  autoRetryPulse,
  type AutoRetryPulse,
} from '@/lib/connection/retry-ladder';
import { abortAndClear } from '@/lib/gateway/abort';
import { serverSideCancelForCommand } from '@/lib/gateway/cancel';
import { saysPcUnreachable } from '@/lib/gateway/error-humanizer';
import { GatewayHttpError, isAuthRejection, isConnectionError, isUserAbort } from '@/lib/gateway/errors';
import { currentWebOrigin, savedAddressUnreachableCopy } from '@/lib/gateway/web-origin';
import { keyValueStorage } from '@/lib/storage/key-value';
import { captureTurnChange } from '@/lib/chat/turn-change-capture';
import { getSharedTurnChangeStore } from '@/hooks/use-turn-change-row';
import { useRelayWatch } from '@/hooks/use-relay-watch';
import {
  clearRecentBotShortcutsForGateway,
  createBotShortcutRecorder,
} from '@/lib/gateway/shortcut-donation';
import { carryDefinitions } from '@/lib/tools/carry-definitions';
import { clearToolButtonsForGateway } from '@/lib/tools/button-store';
import { clearBotHomeForGateway } from '@/lib/gateway/bot-home-store';
import { applyRecentBotShortcutsNative } from '@/lib/gateway/shortcut-donation-native';
import {
  addStreamingPlaceholder,
  addUserMessage,
  appendSystemNote,
  convertStreamError,
  finalizeStreamingMessage,
  interruptedRunIds,
  interruptedTurnIds,
  isStoppedTurn,
  markInterrupted,
  markTurnStreaming,
  preserveInterruptedAfterReload,
  preserveTurnBubbleAfterReload,
  settleInterruptedFromRuns,
  settleInterruptedFromTurns,
  stopStreamedTurns,
} from '@/lib/gateway/message-reducer';
import { interruptedTurnCopy } from '@/lib/gateway/interrupted-copy';
import { createTurnId, raceAbort } from '@/lib/gateway/client';
import {
  decideTurnResume,
  turnResumeBackoffMs,
  type TurnSettlementVerdict,
} from '@/lib/gateway/turn-resume';
import {
  isGateRestartFailure,
  streamFailure,
  turnClientOf,
  type TurnJournal,
  type TurnMeta,
  type TurnStreamResult,
} from '@/lib/gateway/turns';
import { createStreamBatcher, STREAM_BATCH_MS } from '@/lib/gateway/stream-batching';
import { readHistory } from '@/lib/gateway/history-read';
import {
  appendBounded,
  boundWindow,
  createMessageId,
  hasEarlierHistory,
  historyToChatMessages,
  prependEarlier,
} from '@/lib/gateway/messages';
import {
  placeLiveReplies,
  sameReplyScope,
  holdScope,
  type LiveReplies,
  type LiveReply,
  type ReplyScope,
} from '@/lib/gateway/live-reply';
import { liveSessionId, pinLiveSession, resolveResumeSession } from '@/lib/gateway/session-resume';
import {
  adoptTurnSession,
  clearThreadSessionPin,
  loadBotChatPins,
  loadThreadSessionPins,
  readBotChatPin,
  readThreadSessionPin,
  saveBotChatPins,
  saveThreadSessionPins,
  writeBotChatPin,
  writeThreadSessionPin,
  type BotChatPins,
  type ThreadSessionPins,
  type TurnThread,
} from '@/lib/gateway/thread-session-pins';
import { resolveCallThreadSession } from '@/lib/voice/call-session';
import { threadSwitchFailureText, validateThreadSwitch } from '@/lib/gateway/thread-switch';
import {
  applySessionListRead,
  beginSessionListRead,
  emptySessionList,
  nextSessionListLimit,
  readSessionPage,
  sessionListCopy,
  sessionListMayHaveOlder,
  SESSION_LIST_PAGE_SIZE,
  type SessionListState,
  type SessionPage,
} from '@/lib/gateway/session-list';
import { readSessionList } from '@/lib/gateway/session-list-read';
import { clearCachedForGateway, readCached, writeCached } from '@/lib/cache/swr-store';
import { loadOrCreateDeviceIdentity } from '@/lib/gateway/device-identity';
import { advertisedIpv4, rewriteHttpBaseHost } from '@/lib/gateway/host-lookup';
import { reconnectChoice } from '@/lib/gateway/reconnect-choice';
import {
  hasBotInventory as probeBotInventory,
  hasBotManagement as probeBotManagement,
  hasBotSessionScoping as probeBotSessionScoping,
  loadBotChat,
  publishBotInventoryAvailable,
  botChatReadSession,
  type ChatSurface,
  type PublicBot,
} from '@/lib/gateway/bots';
import { keepUnanswered, markPartialRoster, withoutLastSeen } from '@/lib/gateway/roster-gaps';
import {
  decideCallSend,
  isHandsfreeCallSource,
  type ChatInputSource,
} from '@/lib/gateway/chat-input-source';
import { pendingComposerFocus, type ComposerFocus } from '@/lib/gateway/composer-focus';
import {
  composeRequestArrival,
  pendingComposeRequest,
  type ComposeRequest,
} from '@/lib/gateway/compose-request';
import { pendingSurface } from '@/lib/gateway/surface-request';
import { onboardingCompletionForAddedGateway } from '@/lib/onboarding/completion-from-add';
import { needsGatewayOnboarding } from '@/lib/onboarding/bootstrap';
import {
  hasGroupRooms as probeGroupRooms,
  type BotGroupRoom,
  type GroupReply,
  type GroupTranscriptEntry,
  type GroupTurnError,
} from '@/lib/gateway/groups';
import { extractMentions, handoffFailedNote, rosterUnavailableNote } from '@/lib/gateway/mentions';
import { formatRunFailure, modelLockFallback, modelLockFor, modelSubstitutionNote, recordModelTurnFailure, shouldShowModelSubstitution, upstreamModelRefusal, clearModelLock as clearModelLockFn } from '@/lib/gateway/run-failures';
import { forgetModelChanges, insertModelChangeBefore, knownModelChanges, loadModelChanges, noteSend, seedModelChangeLast, withModelChanges } from '@/lib/chat/model-changes';
import { resolveDefaultBackend } from '@/lib/gateway/backend-defaults';
import { gatewayScopeKey, scopeForAttach } from '@/lib/gateway/client-scope';
import {
  decideEnvironmentProbe,
  environmentProbeFailureText,
  probeEnvironmentLifecycle,
} from '@/lib/gateway/environment-probe';
import { applyModelOverride, effectiveModel, firstAvailableModelId, keepsChat, modelSwitchAnnouncement, resolveSendModel, scopeModelsToBackend, shouldReleaseSessionForModel, staleModelPin, stalePinNote, withPickedModel, withSelectedModel, connectDefaultModel } from '@/lib/gateway/model-selection';
import {
  buildEarlyProbeUrls,
  dropAlreadyWavedCandidates,
  mergeDiscoveredProbeUrls,
} from '@/lib/gateway/auto-connect-candidates';
import {
  categorizeProbeError,
  GATEWAY_PROBE_PARALLEL_TIMEOUT_MS,
  GATEWAY_PROBE_TIMEOUT_MS,
  HIGH_PRIORITY_WAVE_SIZE,
  probeGatewayCandidates,
  probeGatewayUrl,
  probeHighPriorityCandidates,
} from '@/lib/gateway/probe';
import {
  executeGatewaySlashCommand,
  isRunSlashLine,
  isSlashCommandInput,
  shouldPassthroughSkillSlash,
} from '@/lib/gateway/slash-commands';
import { decideBusySlash } from '@/lib/gateway/busy-slash';
import type { Skill } from '@/lib/gateway/skills';
import { findConfirmableSlash } from '@/lib/gateway/command-match';
import { GATEWAY_COMMANDS, buildCapabilitySnapshot } from '@/lib/gateway/dashboard';
import { manifestUrlForGateway } from '@/lib/gateway/gateway-origin';
import { loadRecentCommands, pushRecentCommand } from '@/lib/gateway/recents';
import {
  ACTIVITY_EVENT_CAP,
  advanceRunEventSequence,
  executeRun,
  type ApprovalAsk,
  finishRunTranscript,
  isTerminalRunStatus,
  outcomeToActivityStatus,
  pushRunTranscriptEvent,
  runEventPreview,
  runStatusToActivityStatus,
  runsForGateway,
  settleUnresolvedRuns,
  type ActivityRun,
  type RunCapableClient,
  type RunEventSequenceMark,
  type RunTranscriptPage,
} from '@/lib/gateway/runs';
import { ALL_CHATS_READ_TIMEOUT_MS, allChatsStore } from '@/lib/gateway/all-chats-store';
import { folderMemory, type FolderLookup } from '@/lib/work/folder-memory';
import { deskRefusal, parseWork, type HeldSend, type Work } from '@/lib/work/work';
import type { AllChat } from '@/lib/gateway/all-chats';
import type { ApprovalDetail } from '@/lib/gateway/approval-detail';
import { routineJobsFromList } from '@/lib/gateway/routines';
import type { ActivityFeed, RoutineFeed, RoutineScope } from '@/lib/gateway/activity-feed';
import { beginFleetRoutineRead, fleetRoutineRead, type FleetRoutineRead } from '@/lib/fleet/routine-read';
import {
  durableQueueRows,
  isRunQueuedRow,
  loadActivityRunsFromStore,
  loadOfflineQueueFromStore,
  mergeOfflineQueueItems,
  removeOfflineQueueItemsForGateways,
  resurfaceOfflineQueue,
  saveActivityRuns,
  saveOfflineQueue,
  type OfflineQueueDestination,
  type OfflineQueueItem,
  type QueuedRunShape,
} from '@/lib/gateway/session-persistence';
import { retirementTookActiveGateway, syncChildProfiles } from '@/lib/gateway/child-sync';
import { beaconFingerprintDecision } from '@/lib/gateway/security';
import { gatewayIdentityKey } from '@/lib/gateway/profile-dedupe';
import {
  clearRunProgressThrottles,
  dismissGatewayDown,
  dismissRunProgress,
  dismissStaleRunProgress,
  notifyApprovalRequired,
  notifyGatewayDown,
  notifyQuestionRequired,
  notifyRunComplete,
  notifyRunProgress,
} from '@/lib/notifications/local';
import { deregisterWithGate, syncPushRegistration } from '@/lib/notifications/push-registration';
import { syncRunActivities } from '@/lib/notifications/run-activity-device';
import { pendingRunFocus, type RunFocus } from '@/lib/notifications/run-focus';
import { inFlightRunIds, runProgressNotice } from '@/lib/notifications/run-progress';
import { rearmRoutineNotifications } from '@/lib/notifications/routine-sync';
import { routineReadScope } from '@/lib/notifications/routine-scope';
import type {
  ChatMessage,
  CommandTranscriptEntry,
  ConnectionStatus,
  GatewayActionPreview,
  GatewayCapabilities,
  GatewayCapabilitySnapshot,
  GatewayHelloOk,
  GatewayProfile,
  HermesSession,
  PairingDetails,
  RunEvent,
  SessionMessage,
} from '@/lib/gateway/types';
import {
  addGatewayProfile,
  createGatewayProfile,
  loadActiveGatewayId,
  loadGateways,
  removeGateway,
  renameGateway as renameStoredGateway,
  repairDuplicateGateways,
  saveActiveGatewayId,
  saveGateways,
  saveGateWho,
  upsertGateway,
} from '@/lib/gateway/storage';
import { readGateWho } from '@/lib/gateway/gate-who';
import {
  fetchGatewayManifestWithLookupRetry,
  manifestAuthSchemes,
  manifestCapabilityInstances,
  manifestDynamicCommands,
  manifestKindLabel,
  manifestProviders,
  manifestRequiresToken,
  type GatewayCapabilityCommand,
  type GatewayManifest,
} from '@/lib/portal/manifest';
import {
  cachedManifestIpv4ByProfileId,
  createManifestReread,
  lateManifestUpgradesClient,
  loadCachedGateManifest,
  manifestForAttach,
  saveCachedGateManifest,
  type AttachManifestSource,
} from '@/lib/portal/attach-manifest';
import { identifyGateway, type GatewayIdentity } from '@/lib/portal/identify';
import { requestGatewayAccess } from '@/lib/portal/access';
import { loadAppSettings, saveAppSettings, type AppSettings } from '@/lib/settings/app-settings';
import {
  appendTranscript,
  clearTranscriptsForGateway,
  flushTranscripts,
  loadTranscripts,
  removeTranscript,
  removeTranscriptsForSession,
  reportTranscriptWriteFailure,
  updateTranscript,
} from '@/lib/gateway/transcript';
import { clearSessionLabelsForGateway } from '@/lib/gateway/session-labels';
import { clearLastSeen } from '@/lib/home/last-seen';
import { SESSION_SPEND_LIST_LIMIT } from '@/lib/gateway/session-analytics';
import { authorizeBudgetRun, botBudget, botSpendFromSessions, checkBotBudget, loadBudgets } from '@/lib/gateway/budgets';
import { botOpenFailureKeepsScope } from '@/lib/gateway/bot-open-failure';
import {
  approvalPolicyDecision,
  loadApprovalPolicies,
  normalizeApprovalClass,
  recordApprovalDecision,
} from '@/lib/gateway/approval-policy';
import { approvalRowsFromUnknown, type ApprovalRow } from '@/lib/gateway/approvals';
import { parseQuestions, type AgentQuestion, type QuestionAnswer } from '@/lib/gateway/questions';
import { buildChatContent, type ChatAttachment } from '@/lib/gateway/chat-parts';
import { workflowStorage, type Workflow } from '@/lib/gateway/workflows';
import { createAutomationClient, transportFromFetch } from '@/lib/routines/automation-client';
import {
  phoneRunInProgress,
  readMovedIds,
  runWorkflowOnGate,
  workflowRunTarget,
} from '@/lib/routines/workflow-import';
import { canAskBots } from '@/lib/gateway/ask-bot';
import { deviceScope } from '@/lib/tools/device-scope';
import { useWorkflowOwner } from '@/lib/tools/workflow-owner';
import { glanceableSnapshot } from '@/lib/widget/snapshot';
import { clearWidgetSnapshot, writeWidgetSnapshot } from '@/lib/widget/widget-device';
import {
  widgetWriteGate,
  WIDGET_WRITE_FLOOR_MS,
  WIDGET_WRITE_RETRY_MAX_MS,
  WIDGET_WRITE_RETRY_MS,
  type WidgetWriteGateState,
} from '@/lib/widget/widget-write-gate';
import { loadWidgetResultHidden, subscribeWidgetPrivacy } from '@/lib/settings/widget-privacy';
import { gatewayName } from '@/lib/gateway/gateway-name';
/**
 * A pairing the Gate has not finished: this phone asked, the PC has not
 * approved, and no device token exists yet.
 */
type PendingPairingRecord = {
  gatewayId: string;
  url: string;
  requestId?: string;
};

/** Where half-finished pairing survives a relaunch. */
const PENDING_PAIRING_KEY = 'versutus:pending-pairing';

const APPROVE_ON_PC_HINT =
  'Approve this phone on your PC. Run node gate/cli.mjs pair list on the Gate machine.';

/**
 * Write down that a saved profile is waiting for the PC's approval.
 *
 * The profile alone cannot say it: a token-less gateway looks the same whether
 * it is mid-pairing or merely missing a key, and the approve instructions are
 * tied to this pending request. Without the record, a relaunch mid-pairing
 * marked onboarding complete and landed on Chat telling the phone to pair
 * again.
 */
async function rememberPendingPairing(record: PendingPairingRecord): Promise<void> {
  try {
    await keyValueStorage.setItem(PENDING_PAIRING_KEY, JSON.stringify(record));
  } catch {
    // Best-effort: the in-memory pairing sheet is still the state on screen.
  }
}

async function loadPendingPairing(): Promise<PendingPairingRecord | null> {
  try {
    const raw = await keyValueStorage.getItem(PENDING_PAIRING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingPairingRecord> | null;
    if (!parsed || typeof parsed.gatewayId !== 'string' || typeof parsed.url !== 'string') return null;
    return {
      gatewayId: parsed.gatewayId,
      url: parsed.url,
      ...(typeof parsed.requestId === 'string' ? { requestId: parsed.requestId } : {}),
    };
  } catch {
    return null;
  }
}

async function forgetPendingPairing(): Promise<void> {
  try {
    await keyValueStorage.removeItem(PENDING_PAIRING_KEY);
  } catch {
    // Best-effort, like the write: a stale marker is filtered on load.
  }
}

export type ConnectionPhase =
  | 'idle'
  | 'booting'
  | 'searching'
  | 'connecting'
  | 'connected'
  | 'pairing'
  | 'failed'
  | 'onboarding';

/**
 * How a `sendChatInput` call resolved, so callers that own a draft (like
 * Activity Start-a-run) can keep it when nothing actually ran. Only
 * `complete` means the command finished — every other outcome left the
 * draft unsent, queued, or refused, and the caller should not clear it.
 * `cancelled` is the operator's own stop, not a refusal.
 *
 * For a CHAT line, `sent` is the Gate's having accepted the turn — its stream
 * started, or it replayed the turn this line already named — not merely "the
 * call returned". `failed` is the one outcome that means the words never left
 * this phone, and it is what keeps a queued line owed, turn id and all.
 */
export type SendChatInputOutcome =
  | 'empty'
  | 'queued'
  | 'sent'
  | 'failed'
  | 'busy'
  | 'offline'
  | 'confirmation'
  | 'complete'
  | 'cancelled'
  | 'error';

/**
 * Whether a queued outbox row's send means the words have LEFT this phone, so
 * the row may be released at last.
 *
 * The durable copy may only lose a row once the Gate — or the sheet that is
 * about to run it — is holding the line. `sent` is the Gate having taken the
 * turn (or replayed it); the slash-command outcomes are a line that was
 * dispatched, refused BY the Gate, cancelled, or handed to a confirmation sheet,
 * which is still not owed to anybody; `empty` is nothing to send at all.
 *
 * Everything else leaves the row owed, turn id and all: `failed` (the request
 * never reached the Gate), `busy` (a live turn owns the thread, or the client
 * went away between two rows) and `queued`/`offline` (nothing was sent). Only
 * `failed` used to end the batch, so a `busy` row — the reply to another line
 * starting between two rows — was deleted from the durable copy with the
 * operator's words still on it.
 */
function queuedRowIsSent(outcome: SendChatInputOutcome): boolean {
  return (
    outcome === 'sent' ||
    outcome === 'complete' ||
    outcome === 'error' ||
    outcome === 'cancelled' ||
    outcome === 'confirmation' ||
    outcome === 'empty'
  );
}

type PcAddressSetupResult =
  | { kind: 'connected' }
  | { kind: 'pending-approval' }
  | { kind: 'new-address'; gatewayName: string; address: string }
  | { kind: 'unreachable'; message?: string }
  | { kind: 'not-connected' }
  | { kind: 'tls-fingerprint-change'; gatewayName: string };

type GatewayContextValue = {
  gateways: GatewayProfile[];
  activeGateway: GatewayProfile | null;
  activeHello: GatewayHelloOk | null;
  status: ConnectionStatus;
  /** The gateway or its relay refused this phone; only a new key or pairing helps. */
  authRefused: boolean;
  statusDetail: string;
  connectionPhase: ConnectionPhase;
  probeMessage: string;
  lastError: string | null;
  /** Clear the banner. The surface showing an error owns dismissing it. */
  clearLastError: () => void;
  deviceId: string | null;
  /**
   * The deferred identity read: `loading` until it lands, `failed` with the
   * kept cause when secure storage refuses — so a null `deviceId` never has
   * to mean both an in-flight read and a settled failure.
   */
  deviceIdState: 'loading' | 'ready' | 'failed';
  /** Why the last identity read failed; null unless `deviceIdState` is `failed`. */
  deviceIdError: string | null;
  /** Re-issue the identity read — the This-device card's Retry. */
  reloadDeviceId: () => void;
  pairingDetails: PairingDetails | null;
  submitPairingCode: (code: string) => Promise<import('@/lib/portal/access').AccessRequestResult>;
  settings: AppSettings;
  isBootstrapped: boolean;
  needsOnboarding: boolean;
  refreshGateways: () => Promise<void>;
  addGateway: (input: {
    name: string;
    url: string;
    kind?: GatewayProfile['kind'];
    token?: string;
    bootstrapToken?: string;
    tlsFingerprint?: string;
    sessionKey?: string;
    sessionId?: string;
    agentId?: string;
    discoverySource?: GatewayProfile['discoverySource'];
    hostName?: string;
    gateId?: string;
  }) => Promise<GatewayProfile>;
  /** A PC saved by relay, paired again: same entry, new route and key. */
  replaceGatewayRoute: (
    id: string,
    route: Pick<GatewayProfile, 'url' | 'token' | 'kind' | 'hostName' | 'gateId'>,
  ) => Promise<GatewayProfile>;
  gatewayRequest: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;
  /** Authenticated fetch for non-RPC gateway routes (CLI runs and their SSE stream). */
  gatewayFetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** Native environments this gateway can converse through, if any. */
  backends: import('@/lib/portal/manifest').GatewayBackend[];
  /**
   * The connected Gate's manifest (name, kind, version, vendor, capability
   * flags), when it reported one. Read-only — screens render it, nobody
   * refetches through it.
   */
  activeManifest: import('@/lib/portal/manifest').GatewayManifest | null;
  selectedBackendId: string | undefined;
  /** Route chat and sessions through a different native environment. */
  selectBackend: (backendId: string | undefined) => void;
  selectedBotId: string | undefined;
  listBots: () => Promise<PublicBot[]>;
  /**
   * The connected gateway's routine read (`cron.list()`), read once per
   * connected transition for the widget write — the fleet map consumes the
   * same state, so one read feeds both surfaces. A failed read keeps the
   * last list; a disconnect does NOT clear it (the widget's rule), so the
   * map masks it by status itself.
   */
  routineRead: FleetRoutineRead;
  /**
   * Whether this gateway can be asked for one Bot's own session catalogue.
   * P5's per-Bot spend section gates on it, so a gateway that could only
   * refuse the scoped read is never asked for one.
   */
  canReadBotSessions: boolean;
  /**
   * One Bot's own catalogue, with the Bot named in the query rather than taken
   * from the app's stored Bot scope — the per-Bot spend read. The capability
   * gate is `canReadBotSessions`; a client without the scoped read makes this
   * throw rather than answer. `signal` is the spend fan-out's walk-away: it
   * travels on into the client's retry ladder, so a Bot the caller stopped
   * reading grows no further attempt.
   */
  readBotSessions: (botId: string, limit: number, signal?: AbortSignal) => Promise<unknown>;
  createBot: (input: {
    name: string;
    soul?: string;
    inheritKeys?: boolean;
    description?: string;
    modelId?: string;
    providerId?: string;
    backendId?: string;
  }) => Promise<PublicBot>;
  /** Edit an existing Bot's soul, description or model pin; null clears a description or a pin — Gate adapters only. */
  updateBot: (input: {
    id: string;
    soul?: string;
    description?: string | null;
    modelId?: string | null;
    providerId?: string | null;
  }) => Promise<PublicBot>;
  /** Whether this gateway can create and edit Bots at all — creation affordances gate on it. */
  hasBotManagement: boolean;
  /** Whether this gateway hosts Gate-owned group rooms at all — room creation gates on it. */
  hasGroupRooms: boolean;
  /**
   * Open a Bot's canonical Bot Chat (ADR 0012) and make it the session a send
   * goes to. Answers WHETHER it opened: a gateway whose client cannot scope
   * Bots at all refuses this — `false`, with nothing opened — so a caller only
   * moves onto a Bot surface on a landed open. A genuine failure still rejects,
   * which is what a caller's own catch is for.
   */
  /** `fresh` starts a new conversation instead of the one this Bot reopens. */
  openBot: (botId: string, options?: { fresh?: boolean }) => Promise<boolean>;
  /** Leaves any Bot and starts a new conversation with no Bot in it. */
  openDirectChat: () => Promise<boolean>;
  clearBot: () => void;
  /**
   * A surface the chat screen should move to, or null. Requested from outside
   * the screen (a quick reply opens a Bot Chat and the screen has to follow,
   * so its header names the thread whose transcript is on it); the screen
   * applies it and clears it.
   */
  requestedSurface: ChatSurface | null;
  /** Ask the chat screen to show a surface. A repeat of the pending one is a no-op. */
  requestSurface: (surface: ChatSurface) => void;
  /** Mark the pending request as applied. */
  clearRequestedSurface: () => void;
  /**
   * A Bot Chat whose composer the operator asked for — the Bot Chat link opens
   * a thread and puts the cursor in it (item 8) — or null. Held on the provider
   * for the same reason the requested surface is: the open is a gateway read,
   * and the request is applied when the Chat screen can honour it.
   */
  requestedComposerFocus: ComposerFocus | null;
  /** Ask for the cursor in a Bot Chat's composer. A repeat of the pending one is a no-op. */
  requestComposerFocus: (focus: ComposerFocus) => void;
  /** Mark the pending focus request as applied. */
  clearRequestedComposerFocus: () => void;
  /**
   * Text a shared link asked to put in a thread's composer — item 5's compose
   * handoff — together with the thread it named, or null. Held on the provider
   * beside the requested composer focus and for the same reason: the link is
   * answered in the router, while the draft it feeds belongs to the Chat
   * screen, so the request waits for the screen that can write it.
   */
  requestedComposeRequest: ComposeRequest | null;
  /** Ask the Chat screen to put a shared text in the thread it names. A repeat of the pending one is a no-op. */
  requestComposeRequest: (request: ComposeRequest) => void;
  /** Mark the pending compose request as applied. */
  clearRequestedComposeRequest: () => void;
  /**
   * A run a notification tap named, waiting for the Activity tab to drop any
   * Bot filter that could be hiding it, or null. Requested from outside the tab
   * (the tap router has no other way to reach the screen); the tab applies it
   * and clears it.
   */
  requestedRunFocus: RunFocus | null;
  /** Ask the Activity tab to drop its filter for the run a tap named. */
  requestRunFocus: (focus: RunFocus) => void;
  /** Mark the pending run focus as applied. */
  clearRequestedRunFocus: () => void;
  botJobs: {
    list: () => Promise<{ id: string; name?: string; paused?: boolean }[]>;
    /** Resolves to the created job's id so a caller can keep the phone-side notice in step. */
    create: (
      input: { name: string; prompt: string; schedule: string },
      scope?: string | RoutineScope,
    ) => Promise<{ id: string; name?: string }>;
    run: (jobId: string, backendId?: string | RoutineScope) => Promise<void>;
    pause: (jobId: string, paused: boolean, backendId?: string | RoutineScope) => Promise<void>;
    remove: (jobId: string, backendId?: string | RoutineScope) => Promise<void>;
    canUpdate: (scope: RoutineScope) => boolean;
    update: (jobId: string, input: { name: string; schedule: string; prompt: string }, scope: RoutineScope) => Promise<void>;
  };
  /**
   * Cron transparency, read-only. `available` is false on a gateway whose
   * client cannot join jobs to their runs — the Activity section then does not
   * render at all, rather than showing an empty list that reads as "no
   * scheduled work" on a host that has plenty.
   */
  cron: {
    available: boolean;
    list: (scope?: RoutineScope) => Promise<import('@/lib/gateway/cron').CronJob[]>;
    runs: (jobId: string, backendId?: string | RoutineScope) => Promise<import('@/lib/gateway/cron').CronRun[]>;
    transcript: (runId: string, limit?: number, scope?: RoutineScope) => Promise<import('@/lib/gateway/cron').CronTurn[]>;
  };
  pcAlerts?: import('@/lib/alerts/alerts').AlertClient;
  /**
   * Activity's universal read, per gateway. Separate from `cron` because it spans
   * every backend and carries per-backend coverage instead of one job list.
   */
  activityFeed: {
    readActivity: (options: { since: string; backendId?: string }) => Promise<ActivityFeed>;
    readRoutines: (options?: { backendId?: string }) => Promise<RoutineFeed>;
    /** The Gate's journal of chat turns; null when this gateway keeps none. */
    readTurns: () => Promise<TurnMeta[] | null>;
    /** Plan limits. A host with no route rejects 404, and the page says so. */
    readUsage: (options?: { fresh?: boolean }) => Promise<import('@/lib/usage/types').UsageReading>;
    readUsageAlerts: () => Promise<import('@/lib/usage/alerts').UsageAlerts>;
    saveUsageAlerts: (alerts: import('@/lib/usage/alerts').UsageAlerts) => Promise<import('@/lib/usage/alerts').UsageAlerts>;
  };
  botGroups: {
    list: () => Promise<BotGroupRoom[]>;
    create: (input: { name: string; memberIds: string[] }) => Promise<BotGroupRoom>;
    send: (
      groupId: string,
      input: { text: string; mentionedIds?: string[] },
    ) => Promise<{ replies: GroupReply[]; errors?: GroupTurnError[] }>;
    history: (groupId: string) => Promise<GroupTranscriptEntry[]>;
    rename: (groupId: string, name: string) => Promise<BotGroupRoom>;
    leave: (groupId: string, memberId: string) => Promise<BotGroupRoom>;
    deleteGroup: (groupId: string) => Promise<{ ok: boolean }>;
    addMembers: (groupId: string, memberIds: string[]) => Promise<BotGroupRoom>;
  };
  runAgentCommand: (command: string, options?: { onDelta?: (delta: string) => void }) => Promise<string>;
  /** Stored workflows for the active gateway (P2's `/workflow` palette). */
  relatedWorkflows: Workflow[];
  workflowTools?: ReturnType<typeof useWorkflowOwner>;
  dynamicCommands: GatewayCapabilityCommand[];
  deleteGateway: (id: string) => Promise<void>;
  renameGateway: (id: string, name: string) => Promise<void>;
  connectGateway: (gateway: GatewayProfile) => Promise<void>;
  disconnectGateway: () => void;
  sendChatInput: (
    text: string,
    options?: {
      fromQueue?: boolean;
      messageId?: string;
      skills?: Skill[];
      /** The Bot Chat a reply was typed for, so a queued reply keeps its destination. */
      botId?: string;
      /** Written for Direct chat, so it still goes there if queued. */
      direct?: boolean;
      sessionId?: string;
      /**
       * Which surface handed the text over. Omitted means the composer and
       * keeps today's behavior exactly; `handsfree-call` is the call's
       * auto-send, governed by `chat-input-source`.
       */
      source?: ChatInputSource;
      onVoiceApproval?: (approval: import('@/lib/voice/voice-stream-protocol').VoiceApprovalFrame) => void;
      signal?: AbortSignal;
      /** Image attachments for this turn (P1); connected sends only. */
      attachments?: ChatAttachment[];
      /**
       * The turn this line is sent as, when the caller minted one. The offline
       * outbox parks the id with the row and hands it back on every resend, so
       * the Gate journals the line once however many times it is retried.
       */
      turnId?: string;
    },
  ) => Promise<SendChatInputOutcome>;
  stopStreaming: () => Promise<void>;
  /** Whether this gateway keeps a reply running, and keeps it, once the phone is gone. */
  gateHoldsTurns: () => boolean;
  /** The message lined up behind a reply in the chat in front. */
  waitingMessage?: { id: string; text: string; sends?: boolean };
  /**
   * Line words up behind the running reply, adding to what already waits. False
   * when they were not taken, so the caller keeps them.
   */
  lineUpMessage: (text: string) => boolean;
  /** Send the waiting message now, stopping the reply first if one is running. */
  sendWaitingNow: (id: string) => Promise<void>;
  /** Take the waiting message back; returns its words. */
  removeWaitingMessage: (id: string) => string | undefined;
  reloadHistory: () => Promise<void>;
  setupFromPcAddress: (pcAddress: string, token?: string) => Promise<PcAddressSetupResult>;
  pendingGatewayAddressUpdate?: { gatewayName: string; address: string } | null;
  acceptGatewayAddressUpdate?: () => Promise<void>;
  retryAutoConnect: () => Promise<void>;
  /** A pending automatic cool-down retry, or null when none is scheduled. */
  autoRetry: AutoRetryPulse | null;
  setAutoConnect: (enabled: boolean) => Promise<void>;
  recentCommands: string[];
  /** Slash-command executions held for this gateway + session (display-only). */
  commandTranscripts: CommandTranscriptEntry[];
  retryCommand: (entry: Partial<CommandTranscriptEntry> & { input: string }) => void;
  cancelCommand: (id: string) => void;
  capabilitySnapshot: GatewayCapabilitySnapshot;
  /**
   * Re-read what the gateway can do, resolving whether the reads landed.
   *
   * `false` means at least one gateway-side read was refused — `/health`, the
   * capability catalog, the manifest or a child-profile sync — so a caller with
   * its own refresh surface can say the data on screen was not re-read. Never
   * rejects: an individual refusal is swallowed, as it always was, and only
   * recorded. `undefined` is the demo gateway's answer (it reads nothing) and
   * is not a refusal — only `false` is.
   */
  refreshCapabilities: () => Promise<boolean> | undefined;
  pendingConfirmation: GatewayActionPreview | null;
  confirmPendingAction: () => void;
  cancelPendingConfirmation: () => void;
  pendingRunApproval: ({ runId: string; prompt: string; detail?: ApprovalDetail } & ApprovalAsk) | null;
  /** `leave` closes a refused request without sending anything more. */
  resolveRunApproval: (approved: boolean, feedback?: string, leave?: boolean) => void;
  /** D1: the Gate's pending CLI-environment approvals, with their class. */
  pendingApprovals: ApprovalRow[];
  /** Read phase; unavailable means no live Gate answered, not that the inbox is empty. */
  pendingApprovalsState: 'loading' | 'ready' | 'failed' | 'unavailable';
  /** Why the last pending read failed; null unless `pendingApprovalsState` is `failed`. */
  pendingApprovalsError: string | null;
  /**
   * `silent` re-reads without flipping `pendingApprovalsState` to `loading`, so
   * the rows stay on screen instead of being replaced by the inbox's skeleton
   * for the duration of the read.
   */
  refreshPendingApprovals: (options?: { silent?: boolean }) => Promise<void>;
  /** Open agent questions from the Gate, on the same poll as approvals. */
  pendingQuestions: AgentQuestion[];
  /** Re-read `questions.pending`; a no-op on a Gate that does not list it. */
  refreshPendingQuestions: () => Promise<void>;
  /** Send one answer to the Gate, then re-read the list. */
  answerQuestion: (questionId: string, answer: QuestionAnswer) => Promise<void>;
  /** Decline a question, then re-read the list. */
  declineQuestion: (questionId: string) => Promise<void>;
  /**
   * `refresh: false` skips the re-read that follows a decision, for callers
   * that decide several rows and re-read once at the end.
   */
  decideApproval: (
    approvalId: string,
    decision: 'approve' | 'deny',
    options?: { refresh?: boolean },
  ) => Promise<void>;
  approvalBusy: string | null;
  tlsFingerprintChange: {
    previousFingerprint: string;
    observedFingerprint: string;
    gatewayName: string;
    gatewayId: string;
    /** Plain reason the last approval attempt did not persist. */
    error?: string;
    /** True while this prompt's approval write is in flight. */
    pending?: boolean;
  } | null;
  approveTlsFingerprintChange: () => Promise<void>;
  rejectTlsFingerprintChange: () => void;
  runTask: (
    prompt: string,
    onEvent?: (event: { type: string; data?: Record<string, unknown>; timestamp?: number }) => void,
  ) => Promise<import('@/lib/gateway/runs').RunOutcome>;
  /** Runs initiated from this app (newest first), for the Activity surface. */
  activityRuns: ActivityRun[];
  /** Runs for the active gateway only — other gateways' runs are preserved in storage but not shown. */
  activityRunsForActiveGateway: ActivityRun[];
  /** Stop a running run: aborts the local driver and asks the gateway to stop it. */
  stopActivityRun: (runId: string) => void;
  /**
   * Drain a run's event stream from the gateway and resolve with the newest
   * window plus how many older frames were dropped. Used by the agentic-run
   * transcript sheet; aborting the signal stops the collection and lets the
   * SSE reader release the response. Arrays are accepted so a showcase client
   * can still answer with `[]`.
   */
  loadRunEvents: (runId: string, signal: AbortSignal) => Promise<RunEvent[] | RunTranscriptPage>;
  modelPicker: {
    visible: boolean;
    mode: 'default' | 'fallbacks' | 'agent';
    agentId?: string;
  };
  openModelPicker: (mode: 'default' | 'fallbacks' | 'agent', agentId?: string) => void;
  closeModelPicker: () => void;
  selectModel: (modelId: string, providerId?: string) => void;
  /** Drop this device's recorded turn-failure lock for a model. */
  clearModelLock: (modelId: string) => void;
  modelCatalog: any[];
  /** The model and effort of the chat on screen, beyond the picker's own tap. */
  chatModel: {
    /** The effort kept for this chat, if one was chosen. */
    effort: string | undefined;
    /** This chat's model rows, read once per chat when the picker has none. */
    rows: () => Promise<import('@/lib/usage/carry').CarryRow[]>;
    /** Keep a plan's model and effort without releasing the chat. False when it could not be saved. */
    keep: (choice: { modelId: string; providerId?: string; effort?: string }) => Promise<boolean>;
    keepEffort: (effort: string | undefined) => void;
  };
  /** Set when the last model-catalog read failed. A cached catalog stays usable. */
  modelCatalogError?: string;
  /** True once a catalog read has settled. Empty before it is not "no models". */
  modelCatalogLoaded: boolean;
  sessionSelector: { visible: boolean };
  openSessionSelector: () => void;
  closeSessionSelector: () => void;
  /**
   * Open a thread. An explicit scope is the row's proven owner (Activity's feed
   * carries it): the tap validates and switches to exactly that backend and
   * Bot, and a missing botId means no Bot. Calls without a scope keep using
   * the conversation's current selection.
   */
  /** Resolves false when the conversation could not be opened. */
  selectSession: (sessionId: string, scope?: { backendId: string; botId?: string }) => void | Promise<boolean | undefined>;
  sessionList: any[];
  /** Set when the last session-list read failed. Empty is not the same fact. */
  sessionListError?: string;
  /** True once a session read has landed. Empty before it is not "no sessions". */
  sessionListLoaded: boolean;
  currentSessionId?: string;
  /** True while session history is being (re)loaded — drives chat skeletons. */
  historyLoading: boolean;
  /**
   * The chat session a hands-free call from this thread should speak into.
   *
   * A thread with no session yet is not refused: a session the app is still
   * reading is waited on briefly, a session its own first turn opened while the
   * operator was elsewhere is picked up, and one is opened if neither exists.
   * `undefined` means the Gate must open it, which the call start does (VS-124).
   */
  prepareCallSession: () => Promise<string | undefined>;
  /**
   * Adopt a session the Gate opened for this chat's call, so the call's
   * transcript lands here and the next typed message continues it.
   */
  adoptThreadSession: (sessionId: string) => void;
  /**
   * Adopt the session this chat's own first turn opened while it was off
   * screen. True when one was found, so a caller can tell "nothing to resume".
   */
  resumeThreadSession: () => boolean;
  /** Create a fresh session on the gateway and make it current. */
  createNewSession: (title?: string) => Promise<void>;
  /** Delete a session on the gateway (when the adapter supports it). */
  /**
   * With `scope`, deletes that chat where it lives, which need not be the Bot
   * or backend on screen; `gatewayId` refuses a chat listed under another PC.
   */
  deleteSessionById: (
    sessionId: string,
    scope?: { backendId: string; botId?: string; gatewayId: string },
  ) => Promise<{ ok: boolean; reason?: string }>;
  /** One Bot's or backend's newest chats; the app's scope does not move. */
  readScopedSessions: (gatewayId: string, scope: { backendId: string; botId?: string; folderId?: string }, limit?: number) => Promise<HermesSession[]>;
  /** `/v1/work`, or null when the Gate is too old to have it. */
  readWork: (gatewayId: string) => Promise<Work | null>;
  /** A copy of a chat open at the desk, so neither side writes over the other. */
  copyChat: (chat: AllChat) => Promise<AllChat>;
  /** Turn "Chats can work here" on or off for one folder. */
  setFolderChats: (id: string, on: boolean) => Promise<void>;
  /** The chat whose last message was refused because the desk has it open. */
  heldSend: HeldSend | null;
  clearHeldSend: () => void;
  /** "Continue anyway", for a chat the PC only thinks may be open. */
  continueAnyway: (sessionId: string) => void;
  /** The page this device remembers for that scope. */
  rememberedSessions: (
    gatewayId: string,
    scope: { backendId: string; botId?: string },
  ) => Promise<HermesSession[] | undefined>;
  /** Remove a message from the local view (not propagated to the gateway). */
  deleteLocalMessage: (id: string) => void;
  /** Whether an earlier page of this session's history is likely available. */
  hasMoreHistory: boolean;
  /** True while a "load earlier" page fetch is in flight. */
  loadingEarlierHistory: boolean;
  /** Fetch and prepend the next page of older messages, deduped against what is shown. */
  loadEarlierMessages: () => Promise<void>;
  /** True when the last selector read filled its window — older threads may exist. */
  sessionListHasOlder: boolean;
  /** True while a "show older" widened read is in flight. */
  loadingOlderSessions: boolean;
  /** Re-read the selector window one page wider so older threads appear. */
  loadOlderSessions: () => Promise<void>;
};

/** Turns fetched per `reloadHistoryFor` call and per `loadEarlierMessages` page. */
const HISTORY_PAGE_SIZE = 80;

/**
 * Newest turns kept as a thread's last-known-good copy. Enough to open a thread
 * on and read, small enough that one thread cannot crowd the roster and
 * session lists out of the store.
 */
const HISTORY_CACHE_TURNS = 40;

/**
 * Which cached list belongs to the scope on screen: the gateway, plus the Bot
 * or CLI environment and backend the reads are scoped to. Reads that are not
 * scoped (a chat on the default Bot) use `cfg` and no backend, so the key they
 * write is the key they read.
 */
function scopeCacheId(
  gateway: GatewayProfile | null,
  botId: string | undefined,
  backendId: string | undefined,
): string | undefined {
  if (!gateway) return undefined;
  return `${gateway.id}:${botId ?? 'cfg'}:${backendId ?? ''}`;
}

/**
 * How long a delete waits on the Gate's "forget this device" call before
 * giving up on it. Long enough for a tailnet round trip, short enough that a
 * Gate that is already gone cannot hold the teardown — and the screen it is
 * drawn on — for the whole request timeout.
 */
const DEREGISTER_TIMEOUT_MS = 3000;

/**
 * Windows at which a turn interrupted by a dropped connection is looked for on
 * the Gate. The first is a radio that has only just dropped; the last is a Gate
 * that was restarted under the phone. Every window re-checks first, so the
 * ladder stops the moment the reply is home.
 */
const INTERRUPTED_RECOVERY_DELAYS_MS = [2_000, 8_000, 20_000];

/** How long an "unreachable" card stands before the PC is asked whether it is still true. */
const UNREACHABLE_CARD_CHECK_MS = 12_000;

/**
 * How long a re-attach waits for the thread's own history load to land before
 * looking again. A history read replaces the message list wholesale, so a
 * bubble raised while one is in flight would be thrown away with it.
 */
const TURN_RESUME_AFTER_HISTORY_MS = 150;

/**
 * When each connected-time read runs, counted from the `connected` the client
 * announced. The chat history is read immediately and everything else waits
 * its turn behind it: against a single-threaded Gate or Hermes the whole set at
 * once was contending with the transcript the operator is waiting for, in an
 * order that put the cheapest, most-wanted reads last.
 */
const CONNECTED_APPROVALS_DELAY_MS = 600;
/**
 * How often a live connection re-reads the approval inbox after the connect
 * read. A run the phone did not start (a Bot's own run, a cron) raises its
 * approval at the Gate, and the Gate's policy denies it unanswered after
 * 120 s; nothing on this connection announces the request, so the inbox has to
 * look again. One eighth of that window keeps the read cheap on a
 * single-threaded Gate and still lands the row long before the deny.
 */
const CONNECTED_APPROVALS_REFRESH_MS = 15_000;
const CONNECTED_ROUTINE_LIST_DELAY_MS = 900;
const CONNECTED_WIDGET_BOTS_DELAY_MS = 1_200;
const CONNECTED_ROUTINE_REARM_DELAY_MS = 1_500;
const CONNECTED_WORKFLOWS_DELAY_MS = 1_800;
/** The default-model pin read is not what the operator is waiting for either. */
const CONNECT_DEFAULT_MODEL_DELAY_MS = 1_000;
/**
 * The catalogue read, for the same reason: the composer's attach control is
 * offered only when the catalogue DECLARES image input for the send model, so
 * the read is what makes the paperclip exist at all.
 */
const CONNECTED_MODELS_DELAY_MS = 700;

/**
 * How recently this gateway's fan-out ran before a `connected` the monitor
 * earned back on its own counts as one already done.
 */
const CONNECTED_FAN_OUT_REPEAT_MS = 60_000;

/**
 * Transcript and send state, split out of the shared gateway value so a
 * streamed frame re-renders only the chat surface that reads them instead
 * of the whole mounted tab tree.
 */
type ChatSurfaceContextValue = {
  messages: ChatMessage[];
  isSending: boolean;
  isCommandRunning: boolean;
};

const ChatSurfaceContext = createContext<ChatSurfaceContextValue | null>(null);
const GatewayContext = createContext<GatewayContextValue | null>(null);

let sharedDiscoveryScanner: GatewayDiscoveryScanner | null = null;

function getDiscoveryScanner() {
  if (!sharedDiscoveryScanner) sharedDiscoveryScanner = new GatewayDiscoveryScanner();
  return sharedDiscoveryScanner;
}

function readCommandLabel(input: string): string {
  const [command, subcommand] = input.trim().split(/\s+/, 2);
  return [command, subcommand && !subcommand.startsWith('{') ? subcommand : undefined].filter(Boolean).join(' ');
}

/**
 * A cancelled command's failure, re-thrown as the abort it was.
 *
 * The transports do not name an operator's stop: a stopped chat stream is
 * rejected as `Chat stream stopped`, an ordinary `Error`. `isUserAbort` can only
 * see that through the signal that fired, and by the time the rejection reaches
 * `sendChatInput` the controller is back in its place — so the cancel is named
 * here, at the one place that still holds the signal, rather than guessed from
 * whatever happens to be in the shared ref at the catch.
 */
function asCommandAbort(error: unknown): Error {
  const aborted = new Error(error instanceof Error ? error.message : 'Command cancelled');
  aborted.name = 'AbortError';
  return aborted;
}

function gatewayHostForDisplay(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function tryParseJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function lookupPath(root: Record<string, unknown> | null | undefined, path: string): unknown {
  if (!root) return undefined;
  let node: unknown = root;
  for (const part of path.split('.')) {
    if (node && typeof node === 'object') {
      node = (node as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return node;
}

function safeStringify(value: unknown): string {
  if (value === undefined) return '(unset)';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/**
 * The "before" cell for a `/config patch` key whose current value could not be
 * read. `safeStringify(undefined)` already says "(unset)" for a key the config
 * genuinely does not hold; a refused `config.get` is a different fact — the
 * value is unknown — and a sheet that shows "(unset)" for every key asks the
 * operator to confirm the write on a false basis.
 */
export const CONFIG_BEFORE_UNREADABLE = '(current value could not be read)';

export async function buildActionPreview(
  input: string,
  command: { label: string; danger?: string } | null,
  label: string,
  gatewayRequest: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>,
): Promise<GatewayActionPreview> {
  const risk: 'medium' | 'high' = command?.danger === 'destructive' ? 'high' : 'medium';
  const base: GatewayActionPreview = {
    title: command?.label ?? label,
    risk,
    applyCommand: input,
    summary: `This will perform a ${command?.danger ?? 'write'} action on the gateway.`,
  };
  const tokens = input.trim().toLowerCase().split(/\s+/);

  if (tokens[0] === '/config' && tokens[1] === 'patch') {
    const patchText = input.trim().slice('/config patch'.length).trim();
    const patch = tryParseJsonObject(patchText);
    if (patch) {
      const keys = Object.keys(patch);
      let current: Record<string, unknown> | null = null;
      let currentKnown = true;
      try {
        current = await gatewayRequest<Record<string, unknown>>('config.get', {});
      } catch {
        current = null;
        // The read was refused, so nothing is known about the current values.
        currentKnown = false;
      }
      const diff = keys.map((key) => ({
        label: key,
        before: currentKnown ? safeStringify(lookupPath(current, key)) : CONFIG_BEFORE_UNREADABLE,
        after: safeStringify(patch[key]),
      }));
      const count = `${keys.length} config ${keys.length === 1 ? 'key' : 'keys'}`;
      return {
        ...base,
        // The sheet says the before column is unknown rather than claiming it.
        summary: currentKnown
          ? `This will write ${count} to the gateway.`
          : `This will write ${count} to the gateway. The current values could not be read, so the before column is unknown.`,
        diff,
      };
    }
  }

  if (tokens[0] === '/channel' && (tokens[1] === 'stop' || tokens[1] === 'logout')) {
    const target = input.trim().split(/\s+/).slice(2).join(' ') || 'channel';
    return {
      ...base,
      title: `${command?.label ?? 'Channel action'}${target !== 'channel' ? ` · ${target}` : ''}`,
      summary:
        tokens[1] === 'logout'
          ? `This will log out the ${target} account on the gateway. Ongoing sessions will be signed out.`
          : `This will stop the ${target} on the gateway. Ongoing channel sessions will be interrupted.`,
      affectedTarget: target,
    };
  }

  return {
    ...base,
    summary: `This will perform a ${command?.danger ?? 'write'} action on the gateway.`,
  };
}



/**
 * IPv4 fallbacks for a manifest fetch that is not yet backed by a live
 * client: what this profile last knew and what the config declares. When a
 * manifest is in hand, its advertised tailnet IPv4s are folded in too —
 * exactly the set ordinary Gate requests retry over.
 */
function manifestAlternateIpv4(
  gateway: GatewayProfile,
  manifest: GatewayManifest | null,
): string[] {
  return advertisedIpv4({
    advertised: manifest?.transport?.ipv4,
    configuredHosts: [...(gateway.alternateIpv4 ?? []), ...configuredGatewayHosts()],
  });
}

function configuredGatewayHosts(): string[] {
  const hosts = new Set<string>();
  const push = (value: unknown) => {
    if (typeof value !== 'string') return;
    for (const host of value.split(',')) {
      const trimmed = host.trim();
      if (trimmed) hosts.add(trimmed);
    }
  };

  push(process.env.EXPO_PUBLIC_HERMES_GATEWAY_HOSTS);
  push(process.env.EXPO_PUBLIC_OPENCLAW_GATEWAY_HOSTS);
  push(process.env.EXPO_PUBLIC_OPENCLAW_GATEWAY_HOST);

  const extra = Constants.expoConfig?.extra as Record<string, unknown> | undefined;
  // `openClawGatewayHosts` remains a read-only migration fallback for old
  // builds/configs; new config uses the gateway-neutral name.
  const extraHosts = extra?.gatewayHosts ?? extra?.openClawGatewayHosts;
  if (Array.isArray(extraHosts)) {
    for (const host of extraHosts) push(host);
  } else {
    push(extraHosts);
  }

  return [...hosts];
}

async function discoverForProbe(timeoutMs = 4200): Promise<import('@/lib/discovery/types').DiscoveredGateway[]> {
  if (!isNativeDiscoveryAvailable()) return [];
  const scanner = getDiscoveryScanner();
  return new Promise((resolve) => {
    let latest: import('@/lib/discovery/types').DiscoveredGateway[] = [];
    const unsubscribe = scanner.subscribe((state) => {
      latest = state.gateways;
    });
    scanner.start();
    setTimeout(() => {
      unsubscribe();
      resolve(latest);
    }, timeoutMs);
  });
}

/**
 * Probe a saved gateway by its own address and, when nothing answers there, by
 * the IPv4s already known to be its own (a name that stopped resolving). An
 * HTTP refusal is an answer, so it ends the search.
 */
async function probeSavedGateway(gateway: GatewayProfile) {
  const result = await probeGatewayUrl(gateway.url, GATEWAY_PROBE_TIMEOUT_MS);
  if (result.ok || result.code === 'http-error') return result;
  const cached = await cachedManifestIpv4ByProfileId([gateway]);
  const addresses = advertisedIpv4({ advertised: cached[gateway.id], configuredHosts: gateway.alternateIpv4 });
  for (const ip of addresses) {
    const url = rewriteHttpBaseHost(gateway.url, ip);
    if (!url) continue;
    const retried = await probeGatewayUrl(url, GATEWAY_PROBE_TIMEOUT_MS);
    if (retried.ok) return retried;
  }
  return result;
}

/**
 * What an attach stops on when a Gate profile has no token yet. Nothing was
 * refused — no request carrying a key ever went out — so it must not borrow the
 * refusal's wording. It carries the Gate's own "token required" marker, which is
 * what the existing Home empty state and error humanizer already read to offer
 * the setup action (errors.ts `isGatewayTokenRequiredMessage`).
 */
const GATEWAY_TOKEN_REQUIRED = 'Setup token required for this gateway. Add it in gateway settings.';

function isGatewayAuthFailure(error: unknown): boolean {
  // Both shapes of the same refusal: a gateway that answered 401/403 (which
  // carries the status, not a wording), and the Hermes client's own wording,
  // which is the only signal a message test can see on what it throws.
  if (isAuthRejection(error)) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /(?:invalid api key|unauthorized|authentication required|rejected the api key)/i.test(message);
}

/**
 * Whether two `approvals.pending` reads describe the same inbox. The inbox is
 * re-read on a timer while a connection is live, and `pendingApprovals` is part
 * of the gateway context value: a fresh array on every unchanged read would
 * re-render every screen that reads this provider once a tick. A read that
 * learned nothing new keeps the list it had, identity and all.
 */
function sameApprovalRows(previous: ApprovalRow[], next: ApprovalRow[]): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  return previous.every((row, at) => {
    const other = next[at];
    return (
      row.approvalId === other.approvalId
      && row.cls === other.cls
      && row.runId === other.runId
      && row.environmentId === other.environmentId
      && row.botId === other.botId
      && row.operation === other.operation
      && row.summary === other.summary
      && row.createdAt === other.createdAt
    );
  });
}

/** Whether two `questions.pending` reads describe the same open questions. */
function sameQuestions(previous: AgentQuestion[], next: AgentQuestion[]): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  return previous.every((question, at) => {
    const other = next[at];
    return (
      question.questionId === other.questionId
      && question.backendId === other.backendId
      && question.environmentId === other.environmentId
      && question.botId === other.botId
      && question.sessionId === other.sessionId
      && question.title === other.title
      && question.createdAt === other.createdAt
      && question.deadlineAt === other.deadlineAt
      && JSON.stringify(question.prompts) === JSON.stringify(other.prompts)
    );
  });
}

function isUnknownQuestionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (code === 'unknown_question') return true;
  const message = error instanceof Error ? error.message : (error as { message?: unknown }).message;
  return typeof message === 'string' && message.includes('unknown_question');
}

/**
 * Retire the device stores keyed by a gateway id. A child profile retired by a
 * manifest sync (`syncChildProfiles` at both of its call sites) is a real,
 * connectable gateway — its transcript, session labels, last-known-good cache
 * and donated launcher recents are keyed by that id and would outlive the
 * profile forever, exactly as a deleted profile's would. These are the same
 * stores the delete path clears (`deleteGateway`): the transcripts, the labels,
 * the cache a screen paints from before the network answers, the recent-Bot
 * shortcuts on the launcher, and the default and pinned Bots. A sync that
 * retired nothing is not a store call at all.
 */
async function clearRetiredGatewayStores(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  // Best-effort, store by store: `syncChildProfiles` has already deleted these
  // profiles from SecureStore by the time this runs, so a refused AsyncStorage
  // read leaves orphan stores — while a throw out of here would abort the retire
  // that is waiting on it and leave the app connected to a profile the roster no
  // longer holds, which is the state this teardown exists to prevent. The stores
  // are named again by the next sync that retires the same id.
  await Promise.allSettled(ids.map((id) => clearTranscriptsForGateway(id)));
  await Promise.allSettled(ids.map((id) => clearSessionLabelsForGateway(id)));
  await Promise.allSettled(ids.map((id) => clearCachedForGateway(id)));
  await Promise.allSettled(ids.map((id) => clearRecentBotShortcutsForGateway(id)));
  await Promise.allSettled(ids.map((id) => clearBotHomeForGateway(id)));
  await Promise.allSettled(ids.map((id) => clearToolButtonsForGateway(id)));
}

/**
 * The changed fingerprint awaiting the operator's decision. `gateway` is the
 * saved profile the beacon disagreed with: approving rewrites its fingerprint
 * and trust, so it is kept here rather than read back from a roster that may
 * have moved on while the operator was looking at the hashes.
 */
type TlsFingerprintChange = {
  gateway: GatewayProfile;
  previousFingerprint: string;
  observedFingerprint: string;
  /** Plain reason the last approval attempt did not persist, shown on the sheet. */
  error?: string;
  /** True while this prompt's approval write is in flight. */
  pending?: boolean;
};

/** The trust write never landed; the prompt keeps both answers on screen. */
const TLS_FINGERPRINT_SAVE_FAILED =
  'Could not save the new fingerprint. The gateway is still disconnected. Try again, or stay disconnected.';

/** Persistence landed but the connection that follows was not proven. */
const TLS_FINGERPRINT_SAVED_NOT_CONNECTED =
  'The new fingerprint was saved, but the gateway did not connect. Check the gateway, then retry the connection.';

/**
 * A completion that no longer owns its prompt: the operator rejected it,
 * started another attempt, or raised a newer change. Nothing about it may
 * touch the prompt now on screen — not its error, not a clear, not a haptic.
 */
const TLS_FINGERPRINT_APPROVAL_SUPERSEDED =
  'A newer fingerprint decision replaced this one.';

/**
 * Coalesce streamed command output into at most one transcript write per
 * short interval.
 *
 * A command's agent transport can emit dozens of deltas a second. Calling
 * `updateLocalMessage` on every one re-rendered the provider and rewrote the
 * transcript row each time — the same jank the chat stream already coalesces
 * per frame. The buffer holds the latest FULL text (never a diff), schedules
 * one write, and lets the caller flush the tail before a final write or drop
 * it when that final write supersedes it.
 */
export type CommandDeltaBuffer = {
  /** Buffer the latest full text; the next scheduled write carries it. */
  queue(text: string): void;
  /** Write buffered text now and cancel the scheduled write. */
  flush(): void;
  /** Drop buffered text without writing it. */
  cancel(): void;
  /** For tests: the text waiting for the next write, or null. */
  readonly pending: string | null;
};

export function createCommandDeltaBuffer(options: {
  write: (text: string) => void;
  /** Injectable scheduler for deterministic tests. */
  schedule?: (cb: () => void) => number;
  cancel?: (id: number) => void;
}): CommandDeltaBuffer {
  const scheduleFn =
    options.schedule ??
    ((cb: () => void): number => setTimeout(cb, STREAM_BATCH_MS) as unknown as number);
  const cancelFn = options.cancel ?? ((id: number): void => clearTimeout(id as unknown as number));
  let timer: number | null = null;
  let pending: string | null = null;

  const doWrite = (): void => {
    timer = null;
    if (pending === null) return;
    const text = pending;
    pending = null;
    options.write(text);
  };

  return {
    queue(text: string): void {
      pending = text;
      if (timer !== null) return;
      timer = scheduleFn(doWrite);
    },
    flush(): void {
      if (timer !== null) {
        cancelFn(timer);
        timer = null;
      }
      doWrite();
    },
    cancel(): void {
      if (timer !== null) {
        cancelFn(timer);
        timer = null;
      }
      pending = null;
    },
    get pending(): string | null {
      return pending;
    },
  };
}

export function GatewayProvider({ children }: { children: React.ReactNode }) {
  const [gateways, setGateways] = useState<GatewayProfile[]>([]);
  const [activeGateway, setActiveGateway] = useState<GatewayProfile | null>(null);
  const activeGatewayRef = useRef<GatewayProfile | null>(null);
  useEffect(() => {
    activeGatewayRef.current = activeGateway;
  }, [activeGateway]);
  const [activeHello, setActiveHello] = useState<GatewayHelloOk | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const recentBotShortcutRecorder = useMemo(
    () =>
      createBotShortcutRecorder({
        storage: keyValueStorage,
        updateShortcuts: applyRecentBotShortcutsNative,
      }),
    [],
  );
  // Request helpers consult this ref rather than rendered state. `status` is a
  // render value, so a request issued in the same tick as a connection change
  // reads whatever was captured at the last render — which throws "Gateway not
  // connected" on a live client, or lets a request through on a dead one.
  const statusRef = useRef<ConnectionStatus>('disconnected');
  /**
   * Counts status changes, so the outbox can tell one connection from the next:
   * a reconnect arrives as the same status again, and it is the one thing that
   * releases rows a refused flush put back on the queue.
   */
  const connectionSequenceRef = useRef(0);
  /**
   * The gateway and connection a flush last gave up on, or null when no flush has
   * been refused since the last one that went out.
   *
   * Rows the Gate never accepted go back on the queue (the flush's `finally`), so
   * without this the very render that ended that flush would send them again —
   * `isSending` drops in the same tick, and the outbox flush reads it.
   */
  const flushGaveUpOnRef = useRef<string | null>(null);
  /**
   * The last flush left rows only because the desk had their chat open. The
   * desk letting go (or "Continue anyway") is a new reason to try them, on the
   * same connection.
   */
  const flushHeldRef = useRef(false);
  const applyStatus = useCallback((next: ConnectionStatus) => {
    // A status that is not a change is not a new connection, so the token above
    // means what it meant when the flush set it.
    if (next !== statusRef.current) connectionSequenceRef.current += 1;
    statusRef.current = next;
    setStatus(next);
  }, []);
  const [statusDetail, setStatusDetail] = useState('');
  const [connectionPhase, setConnectionPhase] = useState<ConnectionPhase>('booting');
  // Kept in step synchronously (not via a useEffect, which lands a render
  // late) so decideConnectionPhase always sees the true current phase even
  // when two status events land in the same tick.
  const connectionPhaseRef = useRef<ConnectionPhase>('booting');
  const applyConnectionPhase = useCallback((next: ConnectionPhase) => {
    connectionPhaseRef.current = next;
    setConnectionPhase(next);
  }, []);
  const [probeMessage, setProbeMessage] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const messagesRef = useRef<ChatMessage[]>([]);
  const createNewSessionRef = useRef<(title?: string) => Promise<void>>(async () => undefined);
  const selectSessionRef = useRef<(sessionId: string) => void>(() => undefined);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const [isSending, setIsSending] = useState(false);
  /** Mirrors `isSending` for callbacks that must read it without a re-render. */
  const isSendingRef = useRef(false);
  /**
   * The turn holding the busy flag, or null when no turn holds it.
   *
   * One flag for every kind of busy turn, and overlapping turns are allowed
   * here: the first of them to unwind hands the flag on, so the operator can
   * type again while another turn is still streaming. What must not happen is
   * the reverse — a send whose flag was taken AWAY giving it back. A gateway
   * switch, a disconnect and Stop drop it deliberately (the operator has to be
   * able to send on the gateway they moved to, or after they stopped), and the
   * send still waiting on the discarded client used to take it back on its way
   * out, standing the replacement turn down as it streamed. Same contract
   * `liveControllersRef` records for the controller slot: liveness is tracked
   * by the owner, not inferred from the slot.
   */
  const [isCommandRunning, setIsCommandRunning] = useState(false);
  // Tracks the running command's label so a second slash command can be told
  // which command it must wait for. Kept as state (not a ref) because the
  // setter is already threaded through the command paths.
  const [runningCommandLabel, setRunningCommandLabel] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const clearLastError = useCallback(() => setLastError(null), []);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  // Distinguish the first in-flight identity read from a refusal: a null
  // deviceId alone can no longer mean both "still loading" and "secure
  // storage said no" — the This-device card names the refusal and retries.
  const [deviceIdState, setDeviceIdState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [deviceIdError, setDeviceIdError] = useState<string | null>(null);
  const applyDeviceIdentityRead = useCallback(
    (result: { ok: true; deviceId: string } | { ok: false; error: string }) => {
      if (result.ok) {
        deviceIdRef.current = result.deviceId;
        setDeviceId(result.deviceId);
        setDeviceIdState('ready');
        setDeviceIdError(null);
      } else {
        setDeviceIdState('failed');
        setDeviceIdError(result.error);
      }
    },
    [],
  );
  const readDeviceIdentity = useCallback(async (): Promise<
    { ok: true; deviceId: string } | { ok: false; error: string }
  > => {
    try {
      const identity = await loadOrCreateDeviceIdentity();
      return { ok: true, deviceId: identity.deviceId };
    } catch (caught) {
      // Keystore/SecureStore refusal: the caller names it instead of leaving
      // the card on "Loading device identity…" for the rest of the session.
      return { ok: false, error: caught instanceof Error ? caught.message : String(caught) };
    }
  }, []);
  const reloadDeviceId = useCallback(() => {
    setDeviceIdState('loading');
    setDeviceIdError(null);
    void readDeviceIdentity().then(applyDeviceIdentityRead);
  }, [readDeviceIdentity, applyDeviceIdentityRead]);
  const [selectedBackendId, setSelectedBackendId] = useState<string | undefined>(undefined);
  const [selectedBotId, setSelectedBotId] = useState<string | undefined>(undefined);
  // Mirrored so long-lived callbacks (reloadHistoryFor and friends) can read
  // the current scope without taking it as a dependency — the same reason
  // activeGatewayRef exists. Rebuilding those callbacks on every backend or
  // Bot switch would re-run the effects that depend on their identity.
  const selectedBackendIdRef = useRef<string | undefined>(undefined);
  const selectedBotIdRef = useRef<string | undefined>(undefined);
  const botOpenRequestRef = useRef(0);
  // D5's pre-run budget guard reads the per-Bot sessions capability and read
  // through refs: both are defined below `runTask`, and a dependency array
  // would evaluate them before initialization.
  const canReadBotSessionsRef = useRef(false);
  const readBotSessionsRef = useRef<
    ((botId: string, limit: number, signal?: AbortSignal) => Promise<unknown>) | null
  >(null);
  // Id already probed for this activation. Cleared when backends disappear
  // so a reconnect re-probes the same backend once, not on every render.
  const lastProbedBackendRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    selectedBackendIdRef.current = selectedBackendId;
  }, [selectedBackendId]);
  useEffect(() => {
    selectedBotIdRef.current = selectedBotId;
  }, [selectedBotId]);
  /**
   * Which Gate the remembered environment and Bot belong to.
   *
   * The scope survives a client rebuild — that is the point of it — so without
   * this a re-attach for the same Gate would drop it, and once the drop is
   * fixed, attaching a DIFFERENT Gate would inherit this one's `hermes-local`
   * and Bot. Written wherever the scope is set, and read by every install.
   */
  const scopeGatewayKeyRef = useRef<string | undefined>(undefined);
  /** Note the Gate a scope belongs to. An unknown gateway changes nothing. */
  const rememberScopeGateway = useCallback((gateway?: GatewayProfile | null) => {
    const key = gatewayScopeKey(gateway);
    if (key) scopeGatewayKeyRef.current = key;
  }, []);
  /**
   * Hand the thread's scope to a client that is about to go live.
   *
   * Runs before the client is installed and before it connects, so a turn can
   * never be sent through a rebuilt client that has no idea which environment
   * or Bot it is talking to. A scope belonging to another Gate is dropped from
   * state as well as from the client, which is what lets the new Gate's own
   * adoption effect resolve its default.
   */
  const applyClientScope = useCallback((client: PortalClient, gateway: GatewayProfile) => {
    const scope = scopeForAttach({
      attachingGatewayKey: gatewayScopeKey(gateway),
      scopeGatewayKey: scopeGatewayKeyRef.current,
      selectedBackendId: selectedBackendIdRef.current,
      selectedBotId: selectedBotIdRef.current,
    });
    if (scope.reset) {
      selectedBackendIdRef.current = undefined;
      selectedBotIdRef.current = undefined;
      setSelectedBackendId(undefined);
      setSelectedBotId(undefined);
    }
    rememberScopeGateway(gateway);
    client.setBackendId?.(scope.backendId);
    client.setBotId?.(scope.botId);
    // Which folder each of this PC's chats is in travels with every request.
    (client as { folders?: FolderLookup }).folders = folderMemory.lookup(gateway.id);
  }, [rememberScopeGateway]);
  useEffect(() => { void folderMemory.ready(); }, []);
  /** A chat the PC refused a message for, because the desk has it open. */
  const [heldSend, setHeldSend] = useState<HeldSend | null>(null);
  const continueAnyway = useCallback((sessionId: string) => {
    const gatewayId = activeGatewayRef.current?.id;
    if (gatewayId) folderMemory.allowAnyway(gatewayId, sessionId);
    setHeldSend(null);
  }, []);
  const clearHeldSend = useCallback(() => setHeldSend(null), []);
  /**
   * The chat of the send the desk refused, so it is handed back and never
   * parked, and the outbox can hold back the rest of that chat's lines.
   */
  const deskRefusedRef = useRef<string | false>(false);
  // Client-derived honesty verdicts, decided when a client is installed and
  // cleared when it goes away: does this client speak bots / group rooms at
  // all? The pure decisions live in lib/gateway so the UI hides creation
  // affordances instead of refusing after the operator fills the sheet.
  const [hasBotManagement, setHasBotManagement] = useState(false);
  const [hasGroupRooms, setHasGroupRooms] = useState(false);
  /**
   * Whether this gateway can be asked for one Bot's own session catalogue —
   * P5's per-Bot spend section gates on it, so the phone never pays for a read
   * that could only be refused.
   */
  const [canReadBotSessions, setCanReadBotSessions] = useState(false);
  useEffect(() => {
    canReadBotSessionsRef.current = canReadBotSessions;
  }, [canReadBotSessions]);
  const [pairingDetails, setPairingDetails] = useState<PairingDetails | null>(null);
  const [pairingRecovery, setPairingRecovery] = useState<{
    gateway: GatewayProfile;
    /** Null for a restored pairing: resolved on the first read that needs it. */
    identity: GatewayIdentity | null;
  } | null>(null);
  const [pendingGatewayAddressUpdate, setPendingGatewayAddressUpdate] = useState<{
    gateway: GatewayProfile;
    address: string;
  } | null>(null);
  const [liveCapabilities, setLiveCapabilities] = useState<GatewayCapabilities | null>(null);
  const [activeManifest, setActiveManifest] = useState<GatewayManifest | null>(null);
  const [settings, setSettings] = useState<AppSettings>({ autoConnect: true, onboardingComplete: false, voiceEngine: 'auto' });
  const settingsRef = useRef<AppSettings>({ autoConnect: true, onboardingComplete: false, voiceEngine: 'auto' });
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  const [isBootstrapped, setIsBootstrapped] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  // Command transcripts are recorded here and rendered read-only by the
  // chat overflow sheet's command-history section.
  const [commandTranscripts, setTranscripts] = useState<CommandTranscriptEntry[]>([]);
  const [capabilityCheckedAt, setCapabilityCheckedAt] = useState(() => Date.now());
  const capabilityInstances = useMemo(
    () => (activeManifest ? manifestCapabilityInstances(activeManifest) : []),
    [activeManifest],
  );
  const dynamicCommands = useMemo(
    () => (activeManifest ? manifestDynamicCommands(activeManifest) : []),
    [activeManifest],
  );
  const capabilitySnapshot = useMemo<GatewayCapabilitySnapshot>(
    () =>
      buildCapabilitySnapshot(
        status,
        activeHello,
        GATEWAY_COMMANDS,
        capabilityCheckedAt,
        liveCapabilities,
        capabilityInstances,
        {
          backends: activeManifest?.backends ?? [],
          selectedBackendId,
          providers: activeManifest?.providers,
        },
      ),
    [status, activeHello, liveCapabilities, capabilityCheckedAt, capabilityInstances, activeManifest, selectedBackendId],
  );
  /**
   * The run API's judged state, derived exactly as the Activity screen reads it
   * (`runs.tsx`: the `agent` group's status). Passed to `/run` so a backend the
   * snapshot already judged run-less is refused before a start request creates
   * a failed Activity row. A disconnected gateway reports `unavailable`, which
   * stays `unknown` here — the reconnect path owns that message.
   */
  const agentRunsStatus = useMemo<'ready' | 'unsupported' | 'unknown'>(() => {
    const group = capabilitySnapshot.groups.find((entry) => entry.id === 'agent');
    if (group?.status === 'ready') return 'ready';
    if (group?.status === 'unsupported') return 'unsupported';
    return 'unknown';
  }, [capabilitySnapshot]);
  const [pendingConfirmation, setPendingConfirmation] = useState<GatewayActionPreview | null>(null);
  const pendingConfirmationMessageIdRef = useRef<string | null>(null);
  const [modelPicker, setModelPicker] = useState<{
    visible: boolean;
    mode: 'default' | 'fallbacks' | 'agent';
    agentId?: string;
  }>({ visible: false, mode: 'default' });
  const [modelCatalog, setModelCatalog] = useState<any[]>([]);
  const [modelCatalogError, setModelCatalogError] = useState<string | undefined>(undefined);
  const [modelCatalogLoaded, setModelCatalogLoaded] = useState(false);
  /**
   * The scope the catalogue on screen was read for. Nothing else clears it — the
   * read's failure arm keeps the last good list beside the error, and
   * `resetSessionSelector` bumps the read sequence without touching model state
   * — so without this the picker listed one environment's models under another's
   * name for the whole read, and forever after a failed one. A same-scope
   * re-attach (the common reconnect) leaves the key alone and paints from cache
   * as it always did.
   */
  const modelCatalogScopeRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    // Read inside the effect, not during render: these are the live mirrors the
    // reads themselves use, and the state values below are what says the scope
    // moved. Their effects are declared above this one, so they are current.
    const scope = scopeCacheId(
      activeGatewayRef.current,
      selectedBotIdRef.current,
      selectedBackendIdRef.current,
    );
    if (modelCatalogScopeRef.current === scope) return;
    modelCatalogScopeRef.current = scope;
    // The same array back when there is nothing to take off screen, so a scope
    // that never held a catalogue costs no render.
    setModelCatalog((current) => (current.length === 0 ? current : []));
  }, [activeGateway?.id, selectedBackendId, selectedBotId]);
  const [sessionListState, setSessionListState] = useState<SessionListState<HermesSession>>(
    emptySessionList<HermesSession>(),
  );
  // Mirrors the session list for the send path without adding a dependency to
  // its callback: the Gate still lists a chat under its first model, which is
  // what lets the first send after a reconnect report a model change.
  const sessionModelsRef = useRef(new Map<string, string | null>());
  useEffect(() => {
    sessionModelsRef.current = new Map(sessionListState.sessions.map((s) => [s.id, s.model]));
  }, [sessionListState.sessions]);
  const [sessionSelector, setSessionSelector] = useState<{ visible: boolean }>({ visible: false });
  // No offset/cursor on the session endpoints — "show older" re-reads with a
  // wider limit, the same pattern history uses for "load earlier".
  /** Newest open wins: a superseded read must not overwrite a fresher one. */
  const sessionReadSeqRef = useRef(0);
  const modelReadSeqRef = useRef(0);
  const sessionListLimitRef = useRef(SESSION_LIST_PAGE_SIZE);
  const [sessionListHasOlder, setSessionListHasOlder] = useState(false);
  const [loadingOlderSessions, setLoadingOlderSessions] = useState(false);
  const loadingOlderSessionsRef = useRef(false);
  const [currentSessionId, setCurrentSessionId] = useState<string | undefined>(undefined);
  /**
   * The live thread's session, mirrored for callbacks that must read it without a
   * re-render — a send addresses this id, and `resetSessionSelector` releases it
   * with the list it belongs to.
   */
  const sessionIdRef = useRef<string | undefined>(undefined);
  /**
   * The thread scope goes: the sessions this client may list, the one the thread
   * on screen belongs to, and the transcripts recorded under it.
   *
   * The current session is released with the list because it belongs to it —
   * leaving it named leaves the composer draft, the thread spend keys and the
   * selector's current marker keyed by a session of the gateway that was just
   * retired or switched away from, under the gateway that replaced it. Both
   * writers go through this, so every path that leaves a thread leaves its
   * session behind with it.
   */
  const resetSessionSelector = useCallback(() => {
    ++sessionReadSeqRef.current;
    ++modelReadSeqRef.current;
    loadingOlderSessionsRef.current = false;
    sessionListLimitRef.current = SESSION_LIST_PAGE_SIZE;
    // An already-open sheet used to keep `{loaded:false, failed:false}` after
    // this reset, which reads as "The gateway is answering" with nothing in
    // flight. A refused first read is the copy the sheet already has, and the
    // next open drops the failure (`beginSessionListRead`).
    setSessionListState(applySessionListRead(emptySessionList<HermesSession>(), { ok: false }));
    setSessionListHasOlder(false);
    setLoadingOlderSessions(false);
    sessionIdRef.current = undefined;
    setCurrentSessionId(undefined);
    setTranscripts([]);
    // The catalog is scoped to the same client and environment as the list: a
    // picker opened against the next gateway must not show the previous one's
    // rows, whether the next read answers, refuses, or never runs. Settling
    // the error skips the same eternal spinner: empty + unloaded + no error
    // is "Reading models… / The gateway is answering."
    setModelCatalog([]);
    setModelCatalogError('Model catalog could not be read.');
    setModelCatalogLoaded(false);
  }, []);
  const [historyLoading, setHistoryLoading] = useState(false);
  /**
   * Mirrors `historyLoading` for callbacks that must read it without a
   * re-render. A re-attach raises a bubble into the message list, and
   * `reloadHistoryFor` replaces that list wholesale — so a bubble rebuilt while
   * a history read is in flight is thrown away with it, and every delta that
   * follows finds no bubble to write into.
   */
  const historyLoadingRef = useRef(false);
  /**
   * Chats whose first turn opened a session while the operator was looking at a
   * different chat (`thread-session-pins`). Held in a ref, not render state: it
   * is read by a callback at Call/start time, and a pin that re-rendered every
   * surface would be a repaint nobody asked for.
   */
  const threadSessionPinsRef = useRef<ThreadSessionPins>({});
  /**
   * The chat each Bot reopens (`bot-chat-pins`), keyed by (gateway, Bot). A CLI
   * backend retitles a session from its first prompt, so the Bot Chat title is
   * not an identity that outlives the conversation; the id is (VS-129). A ref
   * for the same reason as the pins above: it is read at open time.
   */
  const botChatPinsRef = useRef<BotChatPins>({});
  /** The one storage read of those chats, so a first open can wait for it. */
  const botChatPinsReadyRef = useRef<Promise<void> | null>(null);
  /** The call-session resolution in flight, so two taps open one chat, not two. */
  const callSessionRef = useRef<Promise<string | undefined> | null>(null);
  const [loadingEarlierHistory, setLoadingEarlierHistory] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  // No offset/cursor on the history endpoint — "load earlier" re-fetches with
  // a bigger limit and diffs against what is already shown.
  const historyLimitRef = useRef(HISTORY_PAGE_SIZE);
  /** Oldest message id currently held, used as the `before` cursor. */
  const historyCursorRef = useRef<string | null>(null);
  const loadingEarlierRef = useRef(false);
  const confirmationBypassRef = useRef(false);
  // The resend of an already-shown command: the user line for it is on screen
  // from the time the sheet was raised, so it must not be written twice.
  const confirmationResendRef = useRef(false);
  const [recentCommands, setRecentCommands] = useState<string[]>([]);
  const [pendingRunApproval, setPendingRunApproval] = useState<GatewayContextValue['pendingRunApproval']>(null);
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRow[]>([]);
  const [pendingApprovalsState, setPendingApprovalsState] = useState<'loading' | 'ready' | 'failed' | 'unavailable'>('loading');
  const [pendingApprovalsError, setPendingApprovalsError] = useState<string | null>(null);
  const [pendingQuestions, setPendingQuestions] = useState<AgentQuestion[]>([]);
  const questionsGatewayRef = useRef<string | null>(null);
  const notifiedQuestionIdsRef = useRef<Set<string>>(new Set());
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [tlsFingerprintChange, setTlsFingerprintChange] = useState<TlsFingerprintChange | null>(null);
  const tlsFingerprintChangeRef = useRef<TlsFingerprintChange | null>(null);
  /**
   * The approval write this provider currently owns, keyed by the gateway and
   * the fingerprint the operator approved. Kept out of render state so a second
   * tap joins the write already in flight instead of writing it again, and so a
   * completion can tell whether it still owns the prompt it started from.
   */
  const tlsApprovalAttemptRef = useRef<{
    gatewayId: string;
    observedFingerprint: string;
    promise: Promise<void>;
  } | null>(null);
  const updateTlsFingerprintChange = useCallback((next: TlsFingerprintChange | null) => {
    const current = tlsFingerprintChangeRef.current;
    // A prompt for a different gateway or fingerprint replaces the previous
    // decision: the in-flight write for the old one must not clear, revive or
    // report on the new prompt when it lands.
    if (
      next &&
      (!current ||
        current.gateway.id !== next.gateway.id ||
        current.observedFingerprint !== next.observedFingerprint)
    ) {
      tlsApprovalAttemptRef.current = null;
    }
    tlsFingerprintChangeRef.current = next;
    setTlsFingerprintChange(next);
  }, []);
  const [activityRuns, setActivityRuns] = useState<ActivityRun[]>([]);
  /**
   * The store actually answered a roster read. A swallowed getItem refusal
   * restores `[]` in memory so bootstrap can settle; persisting that empty
   * list would delete the on-disk roster the refusal hid. The durable writer
   * stays quiet until a real read (including a genuine empty roster) lands.
   */
  const activityRunsReadRef = useRef(false);
  const activityRunsRef = useRef<ActivityRun[]>([]);
  /**
   * Whether the offline queue store was actually read. A refused getItem
   * restores an empty in-memory queue so bootstrap can settle; persisting that
   * empty list would delete the on-disk outbox. Stays false until a real read
   * lands; persist/flush triggers retry the read and merge before writing.
   */
  const offlineQueueReadRef = useRef(false);
  const [offlineQueueReadVersion, setOfflineQueueReadVersion] = useState(0);
  useEffect(() => {
    activityRunsRef.current = activityRuns;
  }, [activityRuns]);

  /** Runs for the active gateway only — other gateways' runs are preserved in storage but not shown. */
  const activityRunsForActiveGateway = useMemo(
    () => runsForGateway(activityRuns, activeGateway?.id),
    [activityRuns, activeGateway?.id],
  );
  /** The runs this process is holding a progress notice for. */
  const runProgressNoticeIdsRef = useRef<Set<string>>(new Set());
  /**
   * Whether this app is up, raised by the lifecycle listener further down and
   * read by §7's write point below. `present` refuses to draw anything for a
   * foregrounded app (`src/lib/notifications/local.ts:70`), so without this the
   * notice a run leaves in the tray is the last one a backgrounded stretch
   * wrote — the live reading would be at its least current exactly when the
   * operator has put the phone away. Seeded from the platform, not defaulted:
   * an app that is already up is not a pocketed one.
   */
  const [appInForeground, setAppInForeground] = useState(() => AppState.currentState === 'active');
  /**
   * §7's write point for a run's ongoing notice: one notice per run in flight,
   * folded from the row this device already holds and kept in step by
   * re-posting that run's own identifier. The dependency list IS the driver — a
   * start, an approval wait, a decision, an event, a stop and the disconnect
   * settle each move `activityRuns` — and nothing here ticks on its own.
   * `appInForeground` is the edge `activityRuns` cannot see: the background
   * return re-folds and re-posts what the tray owes, because nothing was drawn
   * for the foregrounded stretch it just left. The ending is not this effect's
   * to say: that stays `notifyRunComplete`'s.
   *
   * §7's iOS half rides the same pass and the same folds: the Lock Screen
   * activity is handed the identical notices, and — unlike the tray — is asked
   * for whether or not the app is up, because a Live Activity is drawn on a
   * pocketed phone whatever this process is doing. Neither surface is asked for
   * by a poller, and neither is asked for twice.
   */
  useEffect(() => {
    const held = runProgressNoticeIdsRef.current;
    const notices = activityRuns.map((run) => runProgressNotice(run));
    void syncRunActivities(notices);
    const next = new Set<string>();
    for (const notice of notices) {
      if (notice.verb === 'update') {
        next.add(notice.identifier);
        // Nothing is drawn while the app is up, so the notice is not asked for
        // either — the identifier is still held, and the return to the
        // background re-posts it. A retire is not skipped this way: a notice
        // posted earlier has to go whether or not the operator is watching.
        if (!appInForeground) void notifyRunProgress(notice);
      } else if (held.has(notice.identifier)) {
        void dismissRunProgress(notice.identifier);
      }
    }
    // A run this process holds a notice for and no longer lists is retired too,
    // so nothing is left in the tray for a run nobody is following.
    for (const identifier of held) {
      if (!next.has(identifier)) void dismissRunProgress(identifier);
    }
    runProgressNoticeIdsRef.current = next;
  }, [activityRuns, appInForeground]);
  // Unmounting takes the coalescing windows with it: a window the last render
  // opened would otherwise fire its held post after teardown, for a run nothing
  // is following any more. A per-render cleanup could not do this — the windows
  // are meant to survive re-renders — so it hangs off mount/unmount alone.
  useEffect(() => clearRunProgressThrottles, []);
  const runApprovalResolverRef = useRef<((approved: boolean, feedback?: string, leave?: boolean) => void) | null>(null);
  /**
   * The run whose approval is on screen, by id. The state is the five screens'
   * copy; this is the driver's, and it is what tells a driver that has unwound
   * that the card on screen belongs to IT: nothing can answer an approval once
   * the run that asked has gone, so the resolver is nil by then and Approve on
   * the card would only make it vanish.
   */
  const pendingRunApprovalIdRef = useRef<string | null>(null);
  const setRunApproval = useCallback((next: GatewayContextValue['pendingRunApproval']) => {
    pendingRunApprovalIdRef.current = next?.runId ?? null;
    setPendingRunApproval(next);
  }, []);
  const runAbortControllerRef = useRef<AbortController | null>(null);
  /**
   * The run the one driver slot is driving, by the id its Activity row carries
   * — the provisional `local-…` id until the gateway names the run, the real
   * one after. It is what makes "stop the run this row names" nameable: the
   * controller slot holds one run, so a Stop on any OTHER live row would
   * otherwise abort that run's driver while asking the Gate to stop the row's.
   */
  const activeRunTaskIdRef = useRef<string | null>(null);
  const gatewayDownNotifiedRef = useRef<ReadonlySet<string>>(new Set());
  const authFailureRef = useRef(false);
  /**
   * The token the gateway refused, so a later attach can tell "the operator
   * edited the profile" from "the ladder is retrying the same dead key". The
   * flag alone cannot: it is raised on the status event, before the rejection
   * reaches connect()'s caller, and reset at the start of every attach.
   */
  const authRejectedTokenRef = useRef<string | undefined>(undefined);
  /**
   * The flag as something a screen can draw, tied to the gateway that was
   * refused so it never reads as another one's. The ref stays for the callbacks.
   */
  const [refusedGatewayId, setRefusedGatewayId] = useState<string | null>(null);
  const authRefused = refusedGatewayId !== null && refusedGatewayId === activeGateway?.id;
  const markAuthRefused = useCallback((refused: boolean, gatewayId?: string) => {
    authFailureRef.current = refused;
    setRefusedGatewayId(refused ? gatewayId ?? activeGatewayRef.current?.id ?? null : null);
  }, []);

  const clientRef = useRef<PortalClient | null>(null);
  /** Which gateway `clientRef` talks to; `activeGateway` moves first on a switch. */
  const clientGatewayIdRef = useRef<string | undefined>(undefined);
  // The stored-pin repair, shared by the connect path and a landed Bot Chat
  // open. Bot pins live per Bot, so checking only at connect (when usually no
  // Bot is selected yet) never looked at them: a Bot pinned to a provider its
  // Hermes catalogue does not have kept failing every turn (2026-09-16).
  // A connect that could not read its Gate's manifest re-attaches once the
  // manifest answers (attach-manifest.ts). attachClient reaches itself
  // through this ref, the way the other late callbacks here do.
  const upgradeClientRef = useRef<(gateway: GatewayProfile) => Promise<void>>(async () => undefined);
  /**
   * `connectGateway`, for the attach that has to hand its profile over: a Gate
   * whose token is missing while the paired copy sits in the roster connects that
   * copy instead, and that IS a connect — the paired profile becomes the active
   * gateway and the saved active id follows it, so the roster stops naming the
   * copy that cannot authenticate. Held in a ref because the choice needs
   * `connectGateway`, declared below the attach that makes it — the same
   * hand-off `scheduleAutoRetryRef` uses.
   */
  const connectGatewayRef = useRef<(gateway: GatewayProfile) => Promise<void>>(async () => undefined);
  const repairStalePinRef = useRef<
    ((client: PortalClient, isCurrent: () => boolean, fallbackGateway: GatewayProfile | undefined) => Promise<void>) | null
  >(null);
  /**
   * Bumped on every attach/teardown. Callbacks from a superseded client carry a
   * stale generation and are ignored, so a torn-down client cannot push status,
   * schedule a competing retry, or overwrite state for the client that replaced it.
   */
  const clientGenerationRef = useRef(0);
  /**
   * Aborted whenever the client generation is superseded, so a refresh's reads
   * stop against a client the provider has already left instead of walking the
   * whole serial chain — health, catalog, then the manifest over every
   * candidate IPv4 — out to each request's own timeout.
   */
  const clientGenerationAbortRef = useRef<AbortController>(new AbortController());
  const historyLoadedForRef = useRef<string | null>(null);
  const historyRequestRef = useRef(0);
  const activeRunIdRef = useRef<string | null>(null);
  /**
   * The chat turn that owns `isSending`, by run id.
   *
   * Its own slot, because `activeRunIdRef` is shared with an agent command: a
   * command that displaces a turn would otherwise keep that turn's `finally` from
   * clearing the composer lock, and the composer would stay locked for as long
   * as the command ran. Identity-guarded for the other direction — a turn that
   * unwinds late must not unlock the composer under the turn that replaced it,
   * which is what an unconditional clear did.
   */
  const sendingRunIdRef = useRef<string | null>(null);
  const lastSubstitutionRef = useRef<import('@/lib/gateway/run-failures').ModelReport | null>(null);
  const bootstrapStartedRef = useRef(false);
  const autoConnectInFlightRef = useRef(false);
  const connectionIntentRef = useRef(0);
  /** The gateway the newest connect is for. */
  const connectTargetIdRef = useRef<string | null>(null);
  /** Which auto-connect cycle may still act; moved on when the choice it was
   * working from is taken away. */
  const autoConnectRunRef = useRef(0);
  /** The PC the person pressed Connect for, which stands in for the setting being on. */
  const connectAskedRef = useRef<string | null>(null);
  const pendingActiveGatewayPinRef = useRef<{
    connectionIntent: number;
    gatewayId: string;
    previousId: string | null;
    previousGateway: GatewayProfile | null;
  } | null>(null);
  const explicitSetupAttemptRef = useRef(0);
  const explicitSetupInFlightRef = useRef(false);
  const explicitSetupPendingRef = useRef(false);
  const autoRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Mirrors any PENDING automatic retry so the UI can show what is waiting. */
  const [autoRetry, setAutoRetry] = useState<AutoRetryPulse | null>(null);
  /** Consecutive failed auto-retries without an intervening success — drives the cool-down ladder. */
  const autoRetryFailureStreakRef = useRef(0);
  const scheduleAutoRetryRef = useRef<(delayMs?: number) => void>(() => undefined);
  /**
   * What the app does once the active profile is gone — look for another
   * gateway while auto-connect is on and profiles remain, or settle on idle.
   * It is the choice `deleteGateway` makes over the roster it is left with, and
   * the shared retire teardown makes it too. Held in a ref because the choice
   * needs `runAutoConnect`, which is declared below that teardown — the same
   * hand-off `scheduleAutoRetryRef` uses. The roster it is handed is the one
   * the caller is about to install, so a retired profile is never searched for.
   */
  const resumeAfterRetiredTeardownRef = useRef<(remaining: readonly GatewayProfile[]) => void>(
    () => undefined,
  );
  const commandStartTimeRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  /**
   * The controllers whose owner has not unwound yet.
   *
   * `abortControllerRef` is one slot shared by a chat send and an agent
   * command, so whoever displaces the incumbent has to say in its `finally`
   * what the slot goes back to. Restoring the controller it found there is
   * only honest while that turn is still in flight: a send that had already
   * unwound is dead, and a dead controller left in the slot reads as "busy"
   * to every guard that asks the slot instead of the owner — the recovery
   * ladder above, which then stands down for the rest of the session and never
   * reconciles the interrupted bubble. So liveness is tracked here, by the
   * owner, rather than inferred from the slot.
   */
  const liveControllersRef = useRef<WeakSet<AbortController>>(new WeakSet());
  /**
   * Chat controllers a provider-initiated teardown aborted — a gateway switch,
   * a Disconnect, a deleted profile or a re-attach.
   *
   * A send unwinds the same way whether the operator pressed Stop or the
   * provider threw its client away, so the signal alone cannot tell the two
   * apart. They are not the same fact for the outbox: Stop means the operator
   * ended the turn and its queued row is no longer owed, while a teardown
   * happened because the phone left before the Gate had the words. The row must
   * stay owed — turn id and all — so the next connection retries it.
   */
  const providerAbortedControllersRef = useRef<WeakSet<AbortController>>(new WeakSet());
  /**
   * The turn id the Gate minted for the send in flight. A detachable turn
   * outlives the phone's connection, so Stop has to name it to the Gate
   * (`cancelTurn`) — the abort below only stops what this phone is listening
   * to. Null whenever no turn of ours is in flight.
   */
  const turnIdRef = useRef<string | null>(null);
  /**
   * Pending interrupted-turn recovery windows (see
   * `scheduleInterruptedRecovery`). Held so a gateway switch, a new send or an
   * unmount can cancel the ladder instead of reconciling a thread that is gone.
   */
  const interruptedRecoveryRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  /**
   * The turn journal of the gateway on screen, followed by turn id.
   *
   * A turn belongs to the Gate, so it outlives this process's connection to it:
   * `turnSeqRef` remembers how much of each turn's journal this process has
   * already rendered — that is where a dropped stream re-attaches from, so a
   * replay is never shown twice — and `turnControllersRef` holds the streams so
   * Stop, a thread switch or a teardown reach the ones in flight. `turnTimersRef`
   * is the re-attach backoff, one per turn, with no last window: the Gate may
   * keep a detached turn running for hours.
   */
  const turnSeqRef = useRef(new Map<string, number>());
  const turnControllersRef = useRef(new Map<string, AbortController>());
  const turnTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // In-flight journal reads must stand down with the follow, even on the same client.
  const turnFollowEpochRef = useRef(0);
  /**
   * How many re-attach attempts each turn has already spent — the ladder's
   * counter, kept here rather than in the timer entry because that entry is
   * deleted the moment its timer fires: a counter read from it is always zero,
   * and a ladder whose counter is always zero is a 1 Hz poll for the whole life
   * of a turn, which is exactly as long as the Gate is allowed to run one.
   *
   * An attach that delivered a frame gives the ladder back to its first window:
   * a stream that is making progress has not failed, and a turn whose frames
   * keep arriving should not be waited on at 30-second spacing.
   */
  const turnAttemptsRef = useRef(new Map<string, number>());
  /** True while this process is following a turn, so a history reconcile stands down. */
  const turnFollowActiveRef = useRef(false);
  /** Gate ids that answered 404 for `/v1/turns` in this session; never asked again. */
  const turnsUnsupportedRef = useRef(new Set<string>());
  /**
   * The two hops of the re-attach ladder, reached through refs because the
   * ladder is a cycle: a dropped stream schedules its re-attachment, which reads
   * the journal, which attaches again. Declared here so the callbacks below can
   * name each other without a forward reference.
   */
  const scheduleTurnReattachRef = useRef<(turnId: string) => void>(() => undefined);
  const turnRetryRef = useRef<(turnId: string) => void>(() => undefined);
  /** Settling a bubble whose turn the journal no longer holds. */
  const settleLostTurnRef = useRef<(turnId: string) => void>(() => undefined);
  /**
   * `resumeRunningTurns`, for the edges declared before it (connect, lifecycle).
   * `owedTurnId` is the turn a send just lost, which the mirrored message list
   * cannot name yet: `messagesRef` catches up on the next commit and the resume
   * runs in the same tick, and that id is the only reason the bubble can be
   * settled by identity at all.
   *
   * `edgeGateway` is the profile the edge already holds. It is not a
   * convenience: on a cold connect the client's `connected` callback can arrive
   * before the state that syncs `activeGatewayRef` has rendered, and the
   * headline case — the app killed and reopened — asks the journal from exactly
   * there.
   */
  const resumeRunningTurnsRef = useRef<
    (reason: string, owedTurnId?: string, edgeGateway?: GatewayProfile) => void
  >(() => undefined);
  /**
   * A re-attach edge that parked itself for the thread's history load: the load
   * replaces the message list wholesale (so a bubble raised now would be thrown
   * away with it) and names the session the journal read has to be scoped to.
   * `reloadHistoryFor` re-arms the edge when that load settles; `null` when no
   * edge is waiting.
   *
   * It is stamped with the client generation it belongs to, not with a gateway:
   * the teardown that bumps the generation is what makes it meaningless, while
   * the `activeGateway` effect that stands the ladder down runs on a connect
   * that is exactly when an edge is parked.
   */
  const turnResumeAfterHistoryRef = useRef<{
    generation: number;
    gateway: GatewayProfile;
    reason: string;
    owedTurnId?: string;
  } | null>(null);
  const offlineQueueRef = useRef<OfflineQueueItem[]>([]);
  const flushingOfflineRef = useRef(false);
  /**
   * The rows the in-flight flush has taken off the queue and still owes a send.
   * The queue's ref does not hold them while the flush runs, so this is what
   * keeps them in the durable copy: `persistOfflineQueue` writes the queue plus
   * these, and a row leaves the set exactly where the flush stops owing it —
   * when its send returns, or when the Bot-open path puts it back on the queue.
   * Null when no flush is in flight.
   *
   * The flush registers its own `unsent` set here rather than a copy of it, so
   * "what the rescue must put back" and "what the copy on disk must hold" cannot
   * drift apart.
   */
  const flushingOwedRef = useRef<Set<OfflineQueueItem> | null>(null);

  /**
   * The outbox's durable copy, named when it cannot be written.
   *
   * These rows are the operator's own unsent words — the one write in this range
   * whose lost value cannot be retyped — and a refused AsyncStorage write (an
   * Android SQLite fault, a full disk) is fire-and-forget, so without a handler
   * the refusal left the process as an unhandled rejection and the queue silently
   * unsaved until the next write happened to land.
   */
  /** The lined-up rows still waiting, mirrored for the screen. */
  const [linedRows, setLinedRows] = useState<OfflineQueueItem[]>([]);
  const publishLined = useCallback(() => {
    const next = offlineQueueRef.current.filter((item) => item.lined && !item.lined.tried);
    setLinedRows((current) =>
      current.length === next.length && current.every((item, at) => item === next[at]) ? current : next,
    );
  }, []);
  const persistOfflineQueue = useCallback(() => {
    publishLined();
    const attempt = async () => {
      // A refused read leaves an empty in-memory queue: persisting it would
      // delete the on-disk outbox, so the durable copy waits for a real read.
      // Subsequent triggers retry the read, and on success the disk rows are
      // merged with the rows already held in memory — nothing already loaded
      // or newly queued is discarded.
      if (!offlineQueueReadRef.current) {
        try {
          const load = await loadOfflineQueueFromStore();
          if (load.read) {
            offlineQueueReadRef.current = true;
            offlineQueueRef.current = mergeOfflineQueueItems(load.items, offlineQueueRef.current);
            setOfflineQueueReadVersion((version) => version + 1);
          } else {
            return;
          }
        } catch (error) {
          setLastError(error instanceof Error ? error.message : String(error));
          return;
        }
      }
      try {
        await saveOfflineQueue(durableQueueRows(offlineQueueRef.current, flushingOwedRef.current ?? []));
      } catch (error) {
        setLastError(`Queued messages could not be saved: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    void attempt();
  }, [offlineQueueReadVersion, publishLined]);
  /**
   * The reply a lined-up message waited on has ended. Well: it may go. Any
   * other way: it stays until you send it.
   */
  const settleLined = useCallback(
    (turnId: string, well: boolean, sessionId: string | undefined) => {
      let changed = false;
      offlineQueueRef.current = offlineQueueRef.current.map((item) => {
        if (item.lined?.after !== turnId) return item;
        changed = true;
        return { ...item, sessionId: item.sessionId ?? sessionId, lined: { release: well } };
      });
      if (changed) persistOfflineQueue();
    },
    [persistOfflineQueue],
  );
  const settleLinedRef = useRef(settleLined);
  useEffect(() => {
    settleLinedRef.current = settleLined;
  }, [settleLined]);

  /**
   * The roster's one durable writer, deliberately outside every updater: React
   * may invoke an updater more than once or discard its result, so a write issued
   * from one is not tied to a state that ever committed. Keyed on
   * `activityRuns`, this sees only what committed, gated on the bootstrap
   * having restored the roster so the first empty render cannot erase it, and
   * on a successful read so a swallowed store refusal cannot turn `[]` into
   * `removeItem`. A refused write is named rather than lost to an unhandled
   * rejection.
   */
  useEffect(() => {
    if (!isBootstrapped || !activityRunsReadRef.current) return;
    void saveActivityRuns(activityRuns).catch((error) => {
      setLastError(`Activity could not be saved: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, [activityRuns, isBootstrapped]);

  /**
   * A launcher shortcut is a bare `versutus://chat?bot=…`, so it has no gateway
   * of its own. Keep the published set on the active gateway's partition: after
   * bootstrap and on every gateway move, republish that gateway's recents (or
   * the empty set when there is none) so a Bot from another Gate is never
   * donated as if it belonged to this one. The recorder's queue orders this
   * behind any register or retirement clear already in flight.
   */
  useEffect(() => {
    if (!isBootstrapped) return;
    void recentBotShortcutRecorder
      .refresh(activeGateway?.id ?? null)
      .catch(() => undefined);
  }, [activeGateway?.id, isBootstrapped, recentBotShortcutRecorder]);

  const patchActivityRuns = useCallback((updater: (prev: ActivityRun[]) => ActivityRun[]) => {
    setActivityRuns(updater);
  }, []);

  /**
   * Write a profile to storage and adopt the roster it answers with.
   *
   * Every profile write outside the connect path is fire-and-forget, so a
   * rejected write left an unhandled rejection and a change that was never
   * saved — the picker showed a pin the next launch had forgotten, with
   * nothing on screen saying so. The failure is named instead of swallowed.
   */
  /** The last model rows read, tagged with the chat they were read for. */
  const effortCatalogRef = useRef<{ scope: string | undefined; models: Record<string, unknown>[] } | null>(null);
  useEffect(() => {
    if (modelCatalog.length > 0) {
      effortCatalogRef.current = { scope: modelCatalogScopeRef.current, models: modelCatalog };
    }
  }, [modelCatalog]);
  const readModelRows = useCallback(async () => {
    const gateway = activeGatewayRef.current;
    const client = clientRef.current;
    const scope = scopeCacheId(gateway, selectedBotIdRef.current, selectedBackendIdRef.current);
    let known = effortCatalogRef.current?.scope === scope ? effortCatalogRef.current : null;
    if (!known) {
      if (!client) return [];
      known = { scope, models: (await client.getModels()) as unknown as Record<string, unknown>[] };
      effortCatalogRef.current = known;
    }
    return catalogueRows(known.models as Parameters<typeof catalogueRows>[0], undefined, gateway?.modelLocks);
  }, []);
  /**
   * The effort a turn goes out with: the kept one, and only when the row of the
   * model being sent lists it. Anything that cannot be checked sends none.
   */
  const effortForTurn = useCallback(
    async (gateway: GatewayProfile, backendId: string | undefined, botId: string | undefined) => {
      const kept = keptEffort(gateway, backendId, botId);
      if (!kept) return {};
      try {
        let model = resolveSendModel(gateway, backendId, botId).model;
        if (!model && botId) {
          const roster = await clientRef.current?.listBots?.();
          model = roster?.find((bot) => bot.id === botId)?.model?.default ?? undefined;
        }
        const effort = effortForSend(await readModelRows(), model, backendId, kept);
        return effort ? { effort } : {};
      } catch {
        return {};
      }
    },
    [readModelRows],
  );

  const persistGateway = useCallback((next: GatewayProfile) => {
    void upsertGateway(next)
      .then(setGateways)
      .catch((error) => {
        setLastError(`Could not save gateway settings: ${error instanceof Error ? error.message : String(error)}`);
      });
  }, []);

  /**
   * The chat the operator is in, as far as a session pin is concerned: the
   * gateway plus the Bot (or the one configurable chat). Read from refs so a
   * long-lived send can ask it after the operator has moved.
   */
  const currentThread = useCallback((): TurnThread | undefined => {
    const gatewayId = activeGatewayRef.current?.id;
    if (!gatewayId) return undefined;
    return { gatewayId, botId: selectedBotIdRef.current ?? undefined };
  }, []);

  const openingSessionRef = useRef(new Map<string, Promise<{ sessionId: string | undefined }>>());
  /** A send and a call that both need a chat for this thread share one. */
  const openSessionOnce = useCallback((open: () => Promise<{ sessionId: string | undefined }>) => {
    const key = `${clientGenerationRef.current}:${selectedBackendIdRef.current}:${selectedBotIdRef.current}`;
    const running = openingSessionRef.current.get(key);
    if (running) return running;
    const opening = open().finally(() => openingSessionRef.current.delete(key));
    openingSessionRef.current.set(key, opening);
    return opening;
  }, []);

  /**
   * Where the next message was promised a new chat: the open one could not take
   * the picked model. Kept until a chat is open there, so neither a send nor a
   * reload goes back to the one that was left.
   */
  const freshChatScopeRef = useRef<ReplyScope | undefined>(undefined);
  useEffect(() => {
    if (currentSessionId) freshChatScopeRef.current = undefined;
  }, [currentSessionId]);

  // Replies being written, each with the conversation it was asked in.
  const liveRepliesRef = useRef<LiveReplies>(new Map());
  const replyScope = useCallback(
    (): ReplyScope => ({
      // The client's own Gate: it is named before the profile is on a first connect.
      gatewayId: clientGatewayIdRef.current ?? activeGatewayRef.current?.id,
      botId: selectedBotIdRef.current,
      backendId: selectedBackendIdRef.current,
    }),
    [],
  );
  const startsFresh = useCallback(
    () => freshChatScopeRef.current !== undefined && sameReplyScope(freshChatScopeRef.current, replyScope()),
    [replyScope],
  );
  /** A writer for one reply: its own copy always, the screen only in its own conversation. */
  const replyWriter = useCallback(
    (reply: LiveReply) =>
      (update: React.SetStateAction<ChatMessage[]>, settled?: (bubbles: ChatMessage[]) => void) => {
        reply.bubbles = typeof update === 'function' ? update(reply.bubbles) : update;
        settled?.(reply.bubbles);
        if (sameReplyScope(reply.scope, replyScope())) setMessages(update);
      },
    [replyScope],
  );
  /** A reply finished on screen has nothing left to come back for. */
  const closeReply = useCallback(
    (turnId: string) => {
      const reply = liveRepliesRef.current.get(turnId);
      if (!reply) return;
      reply.done = true;
      if (sameReplyScope(reply.scope, replyScope())) liveRepliesRef.current.delete(turnId);
    },
    [replyScope],
  );

  /**
   * Keep a session for the chat a turn was sent from, because that chat is not
   * the one on screen. Adopting it as the live session would put one
   * conversation's messages in another thread.
   */
  const rememberThreadSession = useCallback((thread: TurnThread, sessionId: string) => {
    const next = writeThreadSessionPin(threadSessionPinsRef.current, thread, sessionId);
    if (next === threadSessionPinsRef.current) return;
    threadSessionPinsRef.current = next;
    void saveThreadSessionPins(next);
  }, []);

  /** Drop a chat's pin: deliberately new thread, or one that has been adopted. */
  const forgetThreadSession = useCallback((thread: TurnThread) => {
    const next = clearThreadSessionPin(threadSessionPinsRef.current, thread);
    if (next === threadSessionPinsRef.current) return;
    threadSessionPinsRef.current = next;
    void saveThreadSessionPins(next);
  }, []);

  /**
   * Remember which chat a Bot reopens. A Bot surface has one chat, so the
   * (gateway, Bot) key names it; the id is written whenever an open settles on
   * a chat and whenever one is adopted into the Bot's surface, and a
   * deliberate New session replaces it. Not spent on read, unlike the pins
   * above: a reopened Bot must find the same conversation again.
   */
  const rememberBotChat = useCallback((thread: TurnThread, sessionId: string) => {
    if (!thread.botId) return;
    const next = writeBotChatPin(botChatPinsRef.current, thread, sessionId);
    if (next === botChatPinsRef.current) return;
    botChatPinsRef.current = next;
    void saveBotChatPins(next);
  }, []);

  /**
   * Adopt a session as the live thread. Same write as `createNewSession`, minus
   * the cleared transcript: a call adopted mid-conversation must not wipe the
   * messages already on screen.
   */
  const adoptThreadSession = useCallback((sessionId: string) => {
    const wanted = sessionId.trim();
    if (!wanted || sessionIdRef.current === wanted) return;
    // Pinning the client is not enough: connect copies stored onto live before
    // disconnect can rewrite it. Same persist as createNewSession.
    const pinned = pinLiveSession({
      client: clientRef.current ?? { setSessionId: () => undefined },
      sessionId: wanted,
      profile: activeGatewayRef.current ?? undefined,
    });
    sessionIdRef.current = wanted;
    setCurrentSessionId(wanted);
    // A session adopted into a Bot's surface is that Bot's chat from now on:
    // reopening the Bot must land in the conversation it is currently showing,
    // not the one it showed before (VS-129).
    const thread = currentThread();
    if (thread?.botId) rememberBotChat(thread, wanted);
    if (pinned && pinned !== activeGatewayRef.current) {
      activeGatewayRef.current = pinned;
      setActiveGateway(pinned);
      persistGateway(pinned);
    }
  }, [currentThread, persistGateway, rememberBotChat]);

  /** A pin is spent once it is read: a second read would resurrect a thread left behind. */
  const takeThreadSessionPin = useCallback((thread: TurnThread): string | undefined => {
    const pinned = readThreadSessionPin(threadSessionPinsRef.current, thread);
    if (pinned) forgetThreadSession(thread);
    return pinned;
  }, [forgetThreadSession]);

  /**
   * The session a call from the chat on screen should speak into, or undefined
   * when the Gate must open it.
   *
   * A chat with nothing typed in it has no session yet, and that is not a
   * refusal: `resolveCallThreadSession` waits out a read that is still running,
   * picks up a conversation this chat's own first turn opened while it was off
   * screen, and otherwise opens one here — the same create a first typed turn
   * would make, pinned to the model the thread names. A create that fails is
   * not the end of the call: the Gate opens it (VS-124).
   */
  const prepareCallSession = useCallback(async (): Promise<string | undefined> => {
    if (sessionIdRef.current) return sessionIdRef.current;
    if (callSessionRef.current) return callSessionRef.current;
    const thread = currentThread();
    const scope = replyScope();
    const run = (async () => {
      const found = await resolveCallThreadSession({
        current: () => sessionIdRef.current,
        resolving: () => historyLoadingRef.current,
        pinned: () => (thread ? takeThreadSessionPin(thread) : undefined),
        open: async () => {
          const client = clientRef.current;
          const gateway = activeGatewayRef.current;
          if (!client?.createSession || client.canManageSessions === false || !gateway) {
            return undefined;
          }
          // Left while this waited: no chat is opened under whoever is in front now.
          if (!sameReplyScope(scope, replyScope())) return undefined;
          // Held, so the create and any delete stay addressed to this chat's Bot.
          const held = holdScope(client);
          try {
            let created: HermesSession | undefined;
            const { sessionId: id } = await openSessionOnce(async () => {
              // Called on the client: its methods read `this`.
              created = await held.createSession!(
                undefined,
                effectiveModel(gateway, selectedBackendIdRef.current, selectedBotIdRef.current),
              );
              return { sessionId: created?.id };
            });
            // A read that was still in flight landed while this one opened:
            // keep the session that landed and drop the extra thread rather
            // than leaving an orphan row in the list.
            if (sessionIdRef.current) {
              if (created?.id && created.id !== sessionIdRef.current) {
                // From the client that made it.
                void held.deleteSession?.(created.id).catch(() => undefined);
              }
              return sessionIdRef.current;
            }
            return id;
          } catch {
            return undefined;
          }
        },
      });
      // Set up for a chat that has since been left: nothing here takes it.
      if (!sameReplyScope(scope, replyScope())) return undefined;
      if (found) adoptThreadSession(found);
      return found;
    })();
    callSessionRef.current = run;
    try {
      return await run;
    } finally {
      if (callSessionRef.current === run) callSessionRef.current = null;
    }
  }, [adoptThreadSession, currentThread, takeThreadSessionPin]);

  /** Adopt the conversation this chat's own first turn opened while it was off screen. */
  const resumeThreadSession = useCallback((): boolean => {
    if (sessionIdRef.current) return false;
    const thread = currentThread();
    if (!thread) return false;
    const pinned = takeThreadSessionPin(thread);
    if (!pinned) return false;
    adoptThreadSession(pinned);
    return true;
  }, [adoptThreadSession, currentThread, takeThreadSessionPin]);

  useEffect(() => {
    let cancelled = false;
    void loadThreadSessionPins().then((stored) => {
      if (cancelled) return;
      // A pin written while the read was in flight is newer than the store.
      threadSessionPinsRef.current = { ...stored, ...threadSessionPinsRef.current };
    });
    // The remembered Bot chats come back the same way: a pin written while the
    // read was in flight is newer than what storage answered.
    botChatPinsReadyRef.current = loadBotChatPins().then((stored) => {
      if (cancelled) return;
      botChatPinsRef.current = { ...stored, ...botChatPinsRef.current };
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Where an automatic connect nobody awaited threw. Every automatic entry
   * point is fire-and-forget, so without this the failure leaves the process as
   * an unhandled rejection and the screen keeps whatever the cycle last
   * painted — which is how a refused key was retried for the rest of the
   * session while the banner naming it had been erased.
   */
  const reportAutoConnectFailure = useCallback((error: unknown) => {
    setLastError(error instanceof Error ? error.message : String(error));
    if (!isGatewayAuthFailure(error)) return;
    markAuthRefused(true);
    authRejectedTokenRef.current = activeGatewayRef.current?.token;
    setProbeMessage('Gateway rejected the API key. Change it under Gateways.');
  }, [markAuthRefused]);

  /** Why the newest thread read failed, or null once one succeeds. */
  const historyFailureRef = useRef<string | null>(null);
  /** `quiet` leaves a failure unsaid: it was said the first time, and may have been dismissed. */
  const reloadHistoryFor = useCallback(async (gateway: GatewayProfile, options?: { quiet?: boolean }): Promise<boolean> => {
    const client = clientRef.current;
    // No client means no read and nothing to fail; a caller must not roll back
    // a switch it never attempted.
    if (!client) return true;

    const requestId = ++historyRequestRef.current;
    historyLoadedForRef.current = gateway.id;
    setHistoryLoading(true);
    historyLoadingRef.current = true;
    /**
     * Set synchronously by the fresh read below, the moment it claims the live
     * thread. `messagesRef` cannot stand in for it: it is only synced in an
     * effect, so between `setMessages` and the next commit a slow cache read
     * still sees an empty list, passes an emptiness guard, and paints the
     * remembered turns over the ones the network just delivered. A boolean owned
     * by THIS reload has no such window — the cache read is a promise of a
     * request, and this flag says whether that request has already landed.
     */
    let liveHistoryPainted = false;
    // A fresh load starts a new page sequence for "load earlier".
    historyLimitRef.current = HISTORY_PAGE_SIZE;
    historyCursorRef.current = null;
    setHasMoreHistory(false);

    /**
     * Everything that puts a thread's turns on screen, in one place, so the
     * cached paint below and the fresh read that follows it cannot drift.
     * `historyLoading` stays true through the cached paint: the thread is not
     * loaded yet, it is only no longer blank.
     */
    const paintThread = (gatewayHistory: SessionMessage[], localTrans: CommandTranscriptEntry[]) => {
      let merged = [...historyToChatMessages(gatewayHistory)];
      for (const cm of localTrans.map((t) => ({
        id: t.id,
        role: 'assistant' as const,
        text: t.summary,
        timestamp: t.createdAt,
        command: {
          input: t.input,
          title: t.title,
          raw: t.raw,
          // A cancelled command is the operator's own stop, not a refusal. The
          // bubble vocabulary has no 'cancelled', and dressing one as a failure
          // showed a red Failed badge and a Retry on something that worked as
          // asked; leaving it 'running' would wedge a spinner and a Cancel
          // button nobody can use. No badge is the honest reading — the
          // transcript keeps the real status.
          status: t.status === 'cancelled' ? undefined : t.status,
          ephemeral: t.ephemeral,
          durationMs: t.durationMs,
        },
      }))) {
        if (!merged.some((m) => m.id === cm.id)) {
          merged.push(cm);
        }
      }

      // Re-surface durable offline outbox items after history reload. Only the
      // rows that belong on the thread just painted: a row that names a Bot
      // Chat was typed for that Bot Chat, not for whichever one is on screen.
      const pending = resurfaceOfflineQueue(offlineQueueRef.current, {
        gatewayId: gateway.id,
        botId: selectedBotIdRef.current,
      });
      for (const item of pending) {
        if (!merged.some((m) => m.id === item.id)) {
          merged.push({
            id: item.id,
            role: 'user',
            text: item.text,
            timestamp: item.createdAt,
            queued: true,
          });
        }
      }

      /**
       * The bubbles of the turns this process is FOLLOWING belong to this thread
       * whatever the Gate's history says: the read replaces the list wholesale,
       * so a bubble rebuilt while it was in flight is thrown away with it, and
       * every delta after that finds no bubble to write into — leaving the
       * thread busy with nothing streaming. Carried across the reload the way an
       * interrupted bubble is, and dropped only once history shows the same words.
       *
       * The list to carry is read through the state queue rather than
       * `messagesRef`: an attach that raised the bubble in this same flush has
       * not reached the ref yet.
       */
      let previous: ChatMessage[] = [];
      setMessages((current) => {
        previous = current;
        return current;
      });
      for (const turnId of turnControllersRef.current.keys()) {
        merged = preserveTurnBubbleAfterReload(merged, previous, turnId);
      }
      // A live chat send's bubble is keyed by its run id and registered only in
      // `liveControllersRef`, not `turnControllersRef`, so the loop above
      // leaves it out — and the reload drops the reply still streaming into it,
      // discarding every later delta. Carry it too.
      const liveRunId = activeRunIdRef.current;
      if (liveRunId) merged = preserveTurnBubbleAfterReload(merged, previous, liveRunId);
      // And none of another conversation's, whichever of the above carried it.
      merged = placeLiveReplies(liveRepliesRef.current, merged, previous, {
        scope: replyScope(),
        sessionId: sessionIdRef.current,
        settled: liveHistoryPainted,
      });

      // Lines where this chat changed model live on the phone, keyed by PC and
      // chat, and are placed on every paint. The ones already read go in with
      // the messages; the read that follows only adds what those missed.
      const painted = { gatewayId: gateway.id, sessionId: sessionIdRef.current ?? '' };
      merged = withModelChanges(merged, knownModelChanges(painted));
      void loadModelChanges(painted).then((changes) => {
        if (requestId === historyRequestRef.current && sessionIdRef.current === painted.sessionId) {
          setMessages((prev) => withModelChanges(prev, changes));
        }
      });
      setMessages(boundWindow(merged));
    };

    try {
      // A deliberate session switch updates the ref; a deliberate release
      // (CLI environment switch) clears it. Stored is a reconnect pin, not
      // a live thread — using it as a fallback resurrected the previous
      // environment's session after selectBackend had just let it go.
      let sessionId = liveSessionId({
        live: sessionIdRef.current,
      });

      // Resume this app's own most recent session. Never open one here: the
      // first message or call does that, so a connect leaves no empty chats.
      // The session selector still lists every session for deliberate switching.
      // A gate that cannot manage sessions (no `/v1/sessions` endpoint in its
      // manifest) degrades to stateless chat instead of failing the whole
      // reload — an operator connecting to such a gate still gets the
      // dashboard and every environment run.
      if (!sessionId) {
        // Resumed whatever model it began on: the next message carries the
        // operator's current pick into it.
        const outcome = await resolveResumeSession(
          client,
          effectiveModel(gateway, selectedBackendIdRef.current, selectedBotIdRef.current),
          { create: false, fresh: startsFresh() },
        );
        if (requestId === historyRequestRef.current) {
          setSessionListState((previous) => ({ ...previous, sessions: outcome.sessions }));
        }
        // A send or a call may have opened one while the list was read.
        sessionId = sessionIdRef.current ?? (startsFresh() ? undefined : outcome.sessionId);
      }

      // Only the newest reload may claim the live thread. Cold start races
      // the connect health-check reload against the adopt-backend reload;
      // the older one can finish last after resolving against a scope a
      // newer reload already replaced. Pinning it would point the next
      // send at a session the UI is not showing — an unscoped list
      // resolves to whichever environment the Gate picks, claude-local
      // here.
      if (requestId === historyRequestRef.current) {
        sessionIdRef.current = sessionId;
        setCurrentSessionId(sessionId);
      }

      // Last-known-good first, keyed by BOTH gateway and session: a thread must
      // never open showing another thread's turns. Only an empty thread is
      // filled from disk — anything already on screen came from a live read and
      // is newer than any copy on the device.
      const historyCacheId = sessionId ? `${gateway.id}:${sessionId}` : undefined;
      if (historyCacheId) {
        void readCached<SessionMessage[]>('history', historyCacheId, 'last40')
          .then((cached) => {
            if (!cached || requestId !== historyRequestRef.current) return;
            // The read that owns this thread has already painted it. This is
            // checked with a flag rather than by looking at the list, because
            // the flag is set in the same tick the read painted and the list is
            // only observed a render later.
            if (liveHistoryPainted) return;
            // Anything else already on screen (a live stream's turns) is newer
            // than a copy on the device; only a blank thread is filled.
            if (messagesRef.current.length > 0) return;
            paintThread(cached.value, []);
          })
          .catch(() => undefined);
      }

      const sessionKey = gateway.sessionKey ?? sessionId ?? 'default';
      // A chat in one of My folders is only found with its folder id, and that
      // id is on disk until the first read of it settles: a restart used to
      // reopen such a chat in the usual folder, where it is not.
      if (sessionId) await folderMemory.ready();
      const [historyRead, localTrans] = await Promise.all([
        sessionId
          ? readHistory(() => client.getSessionMessages(sessionId, historyLimitRef.current), [])
          : Promise.resolve({ ok: true as const, value: [] }),
        loadTranscripts(gateway.id, sessionKey),
      ]);
      // Superseded: a newer reload owns the thread and reports on it.
      if (requestId !== historyRequestRef.current) return true;
      if (!historyRead.ok) {
        historyFailureRef.current = historyRead.error;
        if (!options?.quiet) setLastError(`Session history could not be read: ${historyRead.error}`);
        // The caller may have pinned a new thread ahead of this read. Reporting
        // the refusal is not enough: the caller must be able to put the
        // identity back so the header never names a thread it could not load.
        return false;
      }
      const gatewayHistory = historyRead.value;
      setHasMoreHistory(hasEarlierHistory(gatewayHistory.length, historyLimitRef.current));
      // Seed the paging cursor from the oldest turn this page returned. A
      // gateway with no message ids leaves it null, which sends
      // loadEarlierMessages down the limit-growing fallback.
      historyCursorRef.current = gatewayHistory[0]?.id ?? null;
      setTranscripts(localTrans);
      liveHistoryPainted = true;
      paintThread(gatewayHistory, localTrans);
      if (historyCacheId) {
        void writeCached(
          'history',
          historyCacheId,
          'last40',
          gatewayHistory.slice(-HISTORY_CACHE_TURNS),
        ).catch(() => undefined);
      }
      historyFailureRef.current = null;
      setLastError(null);
      return true;
    } catch (error) {
      if (requestId !== historyRequestRef.current) return true;
      historyFailureRef.current = error instanceof Error ? error.message : String(error);
      if (!options?.quiet) setLastError(historyFailureRef.current);
      return false;
    } finally {
      if (requestId === historyRequestRef.current) {
        setHistoryLoading(false);
        historyLoadingRef.current = false;
        // A re-attach edge that arrived before this load existed gets its turn
        // now: the session id and the message list are both settled, which is
        // what that edge was waiting for. A load that was already in flight when
        // it parked re-armed itself on a timer and is not waiting here.
        const parked = turnResumeAfterHistoryRef.current;
        if (parked) {
          turnResumeAfterHistoryRef.current = null;
          // A load for a client that has since been replaced re-arms nothing.
          if (parked.generation === clientGenerationRef.current) {
            resumeRunningTurnsRef.current(parked.reason, parked.owedTurnId, parked.gateway);
          }
        }
      }
    }
  }, [replyScope, startsFresh]);

  /**
   * Freeze whatever was streaming, re-read history, and settle every
   * interrupted bubble from what the gateway now says about it.
   *
   * Shared by the two paths that discover a finished-but-unseen reply: the
   * reconnect health check, and the interrupted-turn recovery ladder the send
   * path arms when the connection drops mid-reply (the Gate keeps such a turn
   * running, so the answer lands on the Gate while the phone has already given
   * up on the stream).
   */
  const reconcileInterrupted = useCallback(
    async (gateway: GatewayProfile, options?: { quiet?: boolean }) => {
      // A turn in flight owns the message list: `reloadHistoryFor` replaces it
      // wholesale, so reconciling on top of a live stream destroys the
      // placeholder the deltas are still being written into, and every one of
      // those deltas is dropped afterwards (they find no id to match). Standing
      // down here is the same call the recovery ladder makes, kept in the
      // helper so no caller has to remember it.
      if (isSendingRef.current || abortControllerRef.current) return;
      // A bubble still marked streaming belongs to a stream whose connection is
      // gone; freeze it before the reload so it is not thrown away with the
      // list it was in.
      //
      // Both halves come out of ONE read through the state queue: `messagesRef`
      // is only synced on commit, so it names the list from before the freeze,
      // and the freeze queued here as its own update is discarded by the reload's
      // direct write — which left `preserveInterruptedAfterReload` restoring from
      // a list carrying no marks, so the freeze never reached the thread. Queued
      // with the reload in this order, the marked list is what the reload keeps
      // and what the restore is handed (the same contract `settleTurn` uses).
      const activeRunId = activeRunIdRef.current;
      let previousMessages: ChatMessage[] = [];
      setMessages((current) => {
        previousMessages = activeRunId
          ? markInterrupted(current, activeRunId, 'Connection lost')
          : current;
        return previousMessages;
      });
      await reloadHistoryFor(gateway, options);
      setMessages((history) => preserveInterruptedAfterReload(history, previousMessages));

      // Settle interrupted bubbles from their own run, not just from
      // history: a run that finished *after* the disconnect is often
      // absent from the history page just reloaded, which left the
      // bubble stuck as interrupted until a manual reload.
      //
      // Only bubbles that carry a gateway run handle reach the Gate. A chat
      // turn's bubble is keyed by a client-local id, which no run backend can
      // resolve — asking anyway cost a backend resolve and a round trip per
      // bubble per window, and could only ever return an error this path
      // discards.
      const streamClient = clientRef.current;
      if (streamClient?.getRunStatus) {
        const pending = interruptedRunIds(messagesRef.current);
        if (pending.length > 0) {
          const resolutions = await Promise.all(
            pending.map(async (runId) => {
              const result = await streamClient.getRunStatus!(runId).catch(() => null);
              if (!result || !isTerminalRunStatus(result.status)) return null;
              return {
                runId,
                text: result.result ?? result.error,
                failed: runStatusToActivityStatus(result.status) === 'failed',
              };
            }),
          );
          const settled = resolutions.filter(
            (item): item is NonNullable<typeof item> => item !== null,
          );
          if (settled.length > 0) {
            setMessages((prev) => settleInterruptedFromRuns(prev, settled));
          }
        }
      }

      // Settle any runs left unresolved by the disconnect.
      const client = clientRef.current;
      if (client?.getRunStatus) {
        const currentRuns = activityRunsRef.current;
        const unresolved = currentRuns.filter((run) => run.status === 'unresolved');
        if (unresolved.length > 0) {
          const { runs: settled, changed } = await settleUnresolvedRuns(
            client as unknown as RunCapableClient,
            currentRuns,
          );
          if (changed.length > 0) {
            patchActivityRuns(() => settled);
            for (const run of changed) {
              void notifyRunComplete(
                run.status === 'complete' ? 'Run complete' : 'Run finished',
                run.summary ?? run.status,
                run.id,
              );
            }
            // A notice this process never posted — posted by one Android later
            // killed — is retired by asking the tray, because the in-process set
            // the effect above works from starts empty in a new process.
            void dismissStaleRunProgress(inFlightRunIds(settled));
          }
        }
      }
    },
    [reloadHistoryFor, patchActivityRuns],
  );

  const threadRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * The thread read every connect makes. A Gate that has only just started
   * answers its health check before it can answer this, so a read that timed
   * out is tried again; it used to be asked once, and its error card stood over
   * a working connection until the operator closed it.
   */
  const readThreadOnConnect = useCallback(
    async (gateway: GatewayProfile, read: typeof reconcileInterrupted | typeof reloadHistoryFor) => {
      if (threadRetryTimerRef.current) clearTimeout(threadRetryTimerRef.current);
      threadRetryTimerRef.current = null;
      const generation = clientGenerationRef.current;
      historyFailureRef.current = null;
      await read(gateway);
      const retry = (attempt: number) => {
        const failure = historyFailureRef.current;
        if (attempt >= INTERRUPTED_RECOVERY_DELAYS_MS.length || !failure || !isConnectionError(failure)) return;
        const request = historyRequestRef.current;
        if (threadRetryTimerRef.current) clearTimeout(threadRetryTimerRef.current);
        threadRetryTimerRef.current = setTimeout(() => {
          threadRetryTimerRef.current = null;
          // Another client, another read or a live turn owns the thread now; a
          // connection that dropped again makes this read when it is back.
          if (generation !== clientGenerationRef.current || request !== historyRequestRef.current) return;
          if (statusRef.current !== 'connected' || isSendingRef.current || abortControllerRef.current) return;
          void reconcileInterrupted(gateway, { quiet: true }).then(() => retry(attempt + 1));
        }, INTERRUPTED_RECOVERY_DELAYS_MS[attempt]);
      };
      retry(0);
    },
    [reconcileInterrupted],
  );
  useEffect(
    () => () => {
      if (threadRetryTimerRef.current) clearTimeout(threadRetryTimerRef.current);
    },
    [],
  );

  // "Your PC did not answer" is only true until it does. A request from before a
  // reconnect can give up long after it, so the card is checked, not believed.
  useEffect(() => {
    if (status !== 'connected' || !lastError || !saysPcUnreachable(lastError)) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;
    const check = async () => {
      const health = await clientRef.current?.healthCheck(6_000).catch(() => null);
      if (cancelled) return;
      if (health) setLastError((shown) => (shown === lastError ? null : shown));
      else timer = setTimeout(() => void check(), UNREACHABLE_CARD_CHECK_MS);
    };
    timer = setTimeout(() => void check(), UNREACHABLE_CARD_CHECK_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [status, lastError]);

  const loadEarlierMessages = useCallback(async () => {
    const client = clientRef.current;
    const sessionId = sessionIdRef.current;
    // Re-entrant taps and a request already superseded by a fresh reload both
    // no-op rather than racing a second page fetch against the first.
    if (!client || !sessionId || loadingEarlierRef.current) return;
    const requestId = historyRequestRef.current;
    loadingEarlierRef.current = true;
    setLoadingEarlierHistory(true);
    try {
      // Preferred path: ask for the page *before* the oldest turn we hold. Only
      // the new turns cross the wire, and paging is expressible past whatever
      // ceiling the gateway enforces on `limit`.
      const cursor = historyCursorRef.current;
      if (client.getSessionMessagePage && cursor) {
        const pageRead = await readHistory(
          () => client.getSessionMessagePage!(sessionId, HISTORY_PAGE_SIZE, cursor),
          { messages: [] },
        );
        if (requestId !== historyRequestRef.current) return;
        if (!pageRead.ok) {
          setLastError(`Session history could not be read: ${pageRead.error}`);
          return;
        }
        const page = pageRead.value;

        // A gateway that reports paging settles it; one that does not falls
        // through to the short-page heuristic below.
        if (page && page.hasMore !== undefined) {
          historyCursorRef.current = page.nextBefore ?? null;
          setHasMoreHistory(page.hasMore && !!page.nextBefore);
          const changes = knownModelChanges({ gatewayId: activeGatewayRef.current?.id ?? '', sessionId });
          setMessages((prev) =>
            withModelChanges(prependEarlier(prev, historyToChatMessages(page.messages)), changes),
          );
          return;
        }
      }

      // Fallback for gateways with no cursor support: re-fetch a bigger window
      // and prepend only what it newly reveals.
      const nextLimit = historyLimitRef.current + HISTORY_PAGE_SIZE;
      const olderRead = await readHistory(() => client.getSessionMessages(sessionId, nextLimit), []);
      if (requestId !== historyRequestRef.current) return;
      if (!olderRead.ok) {
        setLastError(`Session history could not be read: ${olderRead.error}`);
        return;
      }
      const older = olderRead.value;
      historyLimitRef.current = nextLimit;
      setHasMoreHistory(hasEarlierHistory(older.length, nextLimit));
      const olderChat = historyToChatMessages(older);
      const changes = knownModelChanges({ gatewayId: activeGatewayRef.current?.id ?? '', sessionId });
      setMessages((prev) => withModelChanges(prependEarlier(prev, olderChat), changes));
    } finally {
      loadingEarlierRef.current = false;
      setLoadingEarlierHistory(false);
    }
  }, []);

  /**
   * The connected-time reads, staggered.
   *
   * Every transition to `connected` used to fire this whole set together —
   * approvals, routines, Bots, workflows — against a single-threaded Gate while
   * the chat history the operator is waiting for was still in flight. History
   * stays immediate; every other read takes a turn. Each timer is cancelled the
   * moment its read stops being wanted — a disconnect, a gateway switch, a
   * superseding attach, a retirement — so none of them lands against a connection
   * that has gone. Declared above the teardown that has to reach the canceller.
   */
  const connectedReadTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  /** A running auto-connect cycle may no longer connect anything. */
  const supersedeAutoConnect = useCallback(() => {
    autoConnectRunRef.current += 1;
    autoConnectInFlightRef.current = false;
  }, []);

  const cancelConnectedReads = useCallback(() => {
    for (const timer of connectedReadTimersRef.current) clearTimeout(timer);
    connectedReadTimersRef.current.clear();
  }, []);

  /**
   * A manifest sync retires provider child profiles on every read, and one of
   * them can be the profile the app is connected to. The delete path already
   * reconciles its active connection against what it dropped; a sync that
   * replaces the roster applies the same rule here, before the roster moves,
   * or the live session keeps running on a gateway the roster no longer holds
   * — and, the sync having cleared that profile's stores first, writes
   * transcript and label entries back under an id no profile owns.
   *
   * This is the delete path's own teardown, end to end: the session goes down,
   * and then the same choice a delete makes about the roster it is left with —
   * look for another gateway while auto-connect is on and profiles remain, or
   * settle on idle. That choice needs `runAutoConnect`, which is declared below
   * this callback, so it arrives through the ref the way `scheduleAutoRetryRef`
   * does; `remaining` is the roster the caller is about to install.
   */
  const teardownRetiredActiveGateway = useCallback(
    (removedIds: readonly string[], remaining: readonly GatewayProfile[]) => {
      if (!retirementTookActiveGateway(removedIds, activeGatewayRef.current)) return;
      clientGenerationRef.current += 1;
      clientGenerationAbortRef.current.abort();
      clientGenerationAbortRef.current = new AbortController();
      resetSessionSelector();
      if (autoRetryTimerRef.current) {
        clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
        setAutoRetry(null);
      }
      clientRef.current?.disconnect();
      clientRef.current = null;
      setHasBotManagement(false);
      setHasGroupRooms(false);
      setCanReadBotSessions(false);
      // No client is installed, so nothing claims the roster is unreadable:
      // back to "no evidence", where a disconnected roster waits.
      publishBotInventoryAvailable(true);
      setActiveGateway(null);
      setActiveHello(null);
      setActiveManifest(null);
      setLiveCapabilities(null);
      applyStatus('disconnected');
      setMessages([]);
      // A retirement is the fourth thing that stops a connected-time read being
      // wanted, and the only one whose own effect cleanups do not cover: the
      // default-model pin's disposer is thrown away (`attachClient` arms the
      // same read the same way), so `cancelConnectedReads` is its only cancel.
      cancelConnectedReads();
      // SecureStore refuses — the same way it refuses every other read here —
      // and this write is what stops the next cold start reading a retired
      // profile's id back and bootstrapping onto a gateway that is gone. Named
      // rather than left to reject into the process with a stale pin on disk.
      void saveActiveGatewayId(null).catch((error) => {
        setLastError(`Could not clear the active gateway: ${error instanceof Error ? error.message : String(error)}`);
      });
      resumeAfterRetiredTeardownRef.current(remaining);
    },
    [applyStatus, cancelConnectedReads, resetSessionSelector],
  );

  /** Run `read` `delayMs` after the connection came up; the returned disposer cancels it. */
  const scheduleConnectedRead = useCallback((delayMs: number, read: () => void): (() => void) => {
    const timer = setTimeout(() => {
      connectedReadTimersRef.current.delete(timer);
      read();
    }, delayMs);
    connectedReadTimersRef.current.add(timer);
    return () => {
      clearTimeout(timer);
      connectedReadTimersRef.current.delete(timer);
    };
  }, []);

  useEffect(() => cancelConnectedReads, [cancelConnectedReads]);

  /**
   * When the last fan-out RAN, for which gateway and on which client.
   *
   * The connection monitor recovers in place, so its `connected` arrives on the
   * SAME client — same generation — seconds after a real connection's, while a
   * real attach installs a new client and bumps the generation.
   */
  const connectedFanOutRef = useRef<{ gatewayId: string; generation: number; at: number } | null>(null);
  /**
   * Whether the `connected` the staggered reads are reacting to is a real one
   * or the monitor earning back one that just fanned out. Stamped on the
   * client's own announcement, read on the render that announcement produced.
   *
   * Holds the fan-out that announcement is owed and the client it is owed on,
   * because only a fan-out that actually ran may silence the next transition:
   * a connection that dropped again inside the stagger window ran none of it.
   */
  const connectedFanOutDueRef = useRef<{ gatewayId: string; generation: number } | null>(null);
  const noteConnectedFanOut = useCallback((gatewayId: string, generation: number) => {
    const last = connectedFanOutRef.current;
    const silentRecovery =
      last !== null &&
      last.gatewayId === gatewayId &&
      last.generation === generation &&
      Date.now() - last.at < CONNECTED_FAN_OUT_REPEAT_MS;
    connectedFanOutDueRef.current = silentRecovery ? null : { gatewayId, generation };
  }, []);


  /**
   * Stop following turns: drop the backoff timers and abort the streams.
   *
   * A stream aborted here unwinds through its own catch, which recognises the
   * abort and arms nothing — so a turn the operator stopped, a thread that was
   * switched away and a torn-down gateway all leave nothing re-attaching itself.
   *
   * What this process has already RENDERED is not dropped with the follow: a
   * turn's journal seq is what the next attach has to resume from, and an edge
   * that re-attaches a turn whose bubble is on screen would otherwise replay
   * the whole of it into that bubble and show the operator their own answer
   * twice. A seq with no bubble left belongs to nothing on screen, and
   * `renderedSeqs` is where that is decided.
   */
  const stopTurnFollow = useCallback(() => {
    turnFollowEpochRef.current += 1;
    for (const timer of turnTimersRef.current.values()) clearTimeout(timer);
    turnTimersRef.current.clear();
    // The ladder's counter belongs to the follow it was counting: standing that
    // down forgets the windows already spent, so a turn picked up again starts
    // at the first one.
    turnAttemptsRef.current.clear();
    for (const controller of turnControllersRef.current.values()) controller.abort();
    turnControllersRef.current.clear();
    turnFollowActiveRef.current = false;
    // A parked edge belongs to the client that asked for it. A gateway that was
    // torn down bumps the generation and that edge has nothing left to read.
    const parked = turnResumeAfterHistoryRef.current;
    if (parked && parked.generation !== clientGenerationRef.current) {
      turnResumeAfterHistoryRef.current = null;
    }
  }, []);

  /**
   * The last journal seq this process rendered per turn, and only for the turns
   * the thread still shows.
   *
   * A seq whose bubble a history read has replaced describes nothing the
   * operator can see, so attaching from it would rebuild an EMPTY bubble — the
   * whole replay is the better answer there.
   */
  const renderedSeqs = useCallback((): Record<string, number> => {
    const held = new Set<string>();
    for (const message of messagesRef.current) {
      const turnId = message.turnId ?? (
        message.id.startsWith('run-') ? message.id.slice('run-'.length) : undefined
      );
      if (turnId) held.add(turnId);
    }
    const seqs: Record<string, number> = {};
    for (const [turnId, seq] of turnSeqRef.current) {
      if (held.has(turnId)) seqs[turnId] = seq;
    }
    return seqs;
  }, []);

/**
   * Stand every recovery path down: the history ladder's windows, and any turn
   * this process is following.
   *
   * One entry point, because every caller means the same thing by it — a thread
   * switch, a new Bot Chat, a fresh session, the operator's next send and a
   * teardown all leave the recovery armed for a thread that is gone, and a
   * re-attached turn belongs to that thread as much as an interrupted bubble
   * does.
   */
  const clearInterruptedRecovery = useCallback(() => {
    for (const timer of interruptedRecoveryRef.current) clearTimeout(timer);
    interruptedRecoveryRef.current = [];
    stopTurnFollow();
  }, [stopTurnFollow]);

  /**
   * Look for a reply the Gate finished after this phone's connection dropped.
   *
   * Nothing else re-reads history in that window: the reconnect health check
   * only runs when the client itself reconnects, and a phone that was merely
   * backgrounded (locked, radio switched) never loses `connected`. Three
   * widening windows cover a Gate that is still coming back; each re-checks
   * and the ladder stops as soon as no interrupted bubble is left. It stands
   * down while a new send is in flight — that turn's own history reload is the
   * one that matters.
   */
  const scheduleInterruptedRecovery = useCallback(
    (gateway: GatewayProfile) => {
      clearInterruptedRecovery();
      for (const delayMs of INTERRUPTED_RECOVERY_DELAYS_MS) {
        const timer = setTimeout(() => {
          interruptedRecoveryRef.current = interruptedRecoveryRef.current.filter((id) => id !== timer);
          const client = clientRef.current;
          if (!client || client.connectionStatus !== 'connected') return;
          if (isSendingRef.current || abortControllerRef.current) return;
          if (!messagesRef.current.some((message) => message.interrupted)) return;
          void reconcileInterrupted(gateway);
        }, delayMs);
        interruptedRecoveryRef.current.push(timer);
      }
    },
    [clearInterruptedRecovery, reconcileInterrupted],
  );

  /** Whether any bubble is still waiting to be reconciled. */
  const hasInterruptedMessage = useCallback(
    () => messagesRef.current.some((message) => message.interrupted),
    [],
  );

  /**
   * Turn ids this process minted and still holds: the turns it is following, the
   * bubbles it left interrupted, and the outbox rows waiting to be sent.
   *
   * This is what a thread with no session id yet can be shown — nothing else can
   * say whose turn the journal is talking about, and a journal read with no
   * session filter answers for every thread the Gate is running.
   */
  const localTurnIds = useCallback((): string[] => {
    const ids = new Set<string>(turnControllersRef.current.keys());
    for (const turnId of interruptedTurnIds(messagesRef.current)) ids.add(turnId);
    for (const row of offlineQueueRef.current) {
      // A message still waiting has started no turn.
      if (row.turnId && !(row.lined && !row.lined.tried)) ids.add(row.turnId);
    }
    return [...ids];
  }, []);

  /**
   * Settle one bubble from the journal's verdict.
   *
   * A finished turn also re-reads the thread, the way a recovered turn always
   * has — but the reload replaces the message list wholesale, so the bubble the
   * verdict fills is carried across it first (the interrupted bubbles by
   * `preserveInterruptedAfterReload`, this turn's own bubble by
   * `preserveTurnBubbleAfterReload` when the reload dropped a streaming one) and
   * the verdict is applied after. Settling first would throw the bubble away.
   *
   * The list to carry is captured through the state queue, not from
   * `messagesRef`: a send whose stream just died marked its bubble interrupted
   * in this same tick, and the ref is only synced in an effect, so it does not
   * have it yet. Queueing the read puts the snapshot in the same flush as the
   * reload, in order.
   */
  const settleTurn = useCallback(
    async (turnId: string, settlement: TurnSettlementVerdict) => {
      closeReply(turnId);
      const gateway = activeGatewayRef.current;
      if (settlement.kind !== 'done' || !gateway) {
        setMessages((prev) => settleInterruptedFromTurns(prev, [{ turnId, settlement }]));
        return;
      }
      let previous: ChatMessage[] = [];
      setMessages((current) => {
        previous = current;
        return current;
      });
      await reloadHistoryFor(gateway);
      setMessages((history) =>
        settleInterruptedFromTurns(
          preserveTurnBubbleAfterReload(
            preserveInterruptedAfterReload(history, previous),
            previous,
            turnId,
          ),
          [{ turnId, settlement }],
        ),
      );
    },
    [closeReply, reloadHistoryFor],
  );

  /** Re-attach `turnId` one window further along the ladder than the last time. */
  const scheduleTurnReattach = useCallback((turnId: string) => {
    const pending = turnTimersRef.current.get(turnId);
    if (pending) clearTimeout(pending);
    const attempt = turnAttemptsRef.current.get(turnId) ?? 0;
    turnAttemptsRef.current.set(turnId, attempt + 1);
    const timer = setTimeout(() => {
      turnTimersRef.current.delete(turnId);
      turnRetryRef.current(turnId);
    }, turnResumeBackoffMs(attempt));
    turnTimersRef.current.set(turnId, timer);
  }, []);

  /**
   * Follow a turn this process is not streaming: rebuild its bubble from the
   * journal and keep reading it to `[DONE]`.
   *
   * `after` is where THIS PROCESS stopped, never the journal's own `lastSeq`:
   * a process that has seen nothing of the turn needs the whole replay to fill
   * an empty bubble, while a process that lost its stream mid-reply must not be
   * sent the part it already showed.
   */
  const attachTurn = useCallback(
    (turnId: string, after: number) => {
      const client = turnClientOf(clientRef.current);
      if (!client?.streamTurnEvents) return;
      const generation = clientGenerationRef.current;
      const controller = new AbortController();
      turnControllersRef.current.set(turnId, controller);
      turnSeqRef.current.set(turnId, after);
      turnFollowActiveRef.current = true;
      // Busy the way a live send is: the orb is back, the composer's stop button
      // is live, and Stop has a turn id to name on the Gate.
      setIsSending(true);
      isSendingRef.current = true;
      activeRunIdRef.current = turnId;
      turnIdRef.current = turnId;
      // From the journal's start the replay carries every frame, so any text,
      // reasoning or tool cards the bubble already streamed are replaced by it
      // rather than appended to (the live stream records no seq, so a dropped
      // send always re-attaches at 0).
      const reply: LiveReply = liveRepliesRef.current.get(turnId) ?? {
        scope: replyScope(),
        sessionId: sessionIdRef.current,
        bubbles: messagesRef.current.filter((message) => message.turnId === turnId || message.id === `run-${turnId}`),
        done: false,
      };
      reply.done = false;
      liveRepliesRef.current.set(turnId, reply);
      const writeReply = replyWriter(reply);
      writeReply((prev) => markTurnStreaming(prev, turnId, after === 0));
      const batcher = createStreamBatcher({ runId: turnId, setMessages: writeReply });
      void (async () => {
        try {
          const result: TurnStreamResult = await client.streamTurnEvents!(turnId, {
            after,
            signal: controller.signal,
            onDelta: (text) => batcher.queueDelta(text),
            onToolCall: (tool) => batcher.queueTool(tool),
            onReasoning: (text) => batcher.queueReasoning(text),
            onSeq: (seq) => {
              // A frame arrived, so this attach is making progress: the ladder
              // starts again at its first window rather than counting a stream
              // that is working towards 30-second spacing.
              turnAttemptsRef.current.delete(turnId);
              turnSeqRef.current.set(turnId, seq);
            },
          });
          batcher.flush();
          // A stream that ended on a frame — a Gate restart, a refusal — has not
          // rendered content, it has read the turn's VERDICT, and the verdict has
          // to be read again to act on it. Keeping the seq would make the next
          // attach resume past the frame and read the turn as one that closed
          // cleanly, which is exactly the cut-off-as-a-finished-reply this whole
          // path exists to refuse.
          if (result.error || !result.completed) turnSeqRef.current.set(turnId, after);
          if (result.error) throw streamFailure(result.error, result.errorCode);
          if (!result.completed) {
            throw new Error('The turn stream closed before the turn ended.');
          }
          const finalize = (prev: ChatMessage[]) => {
            const bubble = prev.find(
              (message) => message.turnId === turnId || message.id === `run-${turnId}`,
            );
            // Stop settled this bubble on its own terms; a `[DONE]` that lands
            // after it must not re-open the turn or promote its tools.
            if (!bubble || isStoppedTurn(bubble)) return prev;
            return finalizeStreamingMessage(prev, turnId);
          };
          settleLinedRef.current(turnId, !controller.signal.aborted, sessionIdRef.current);
          writeReply(finalize, (next) => {
            // The turn's own evidence is live only now: write its change record
            // before the next mount can only ask the store. A refused save is
            // caught inside, so this never fails the finished turn.
            void captureTurnChange({
              turnId,
              sessionId: sessionIdRef.current,
              backendId: selectedBackendIdRef.current,
              turnMessages: next,
              outcome: 'finished',
              store: getSharedTurnChangeStore(),
            });
          });
          turnSeqRef.current.delete(turnId);
          closeReply(turnId);
          turnAttemptsRef.current.delete(turnId);
        } catch (error) {
          batcher.flush();
          settleLinedRef.current(turnId, false, sessionIdRef.current);
          if (!isUserAbort(error, controller.signal)) {
            // A restart of the Gate under the turn is an interruption with a
            // reason, not a failure — and never a finished half answer.
            if (isGateRestartFailure(error)) {
              writeReply((prev) => markInterrupted(prev, turnId, interruptedTurnCopy('gate_restart')), (next) => {
                // An interrupted turn has no claim to "nothing changed": it
                // writes only when what streamed already names a change.
                void captureTurnChange({
                  turnId,
                  sessionId: sessionIdRef.current,
                  backendId: selectedBackendIdRef.current,
                  turnMessages: next,
                  outcome: 'interrupted',
                  store: getSharedTurnChangeStore(),
                });
              });
            }
            // A dropped stream keeps the orb and its text: the turn may well be
            // running, and the ladder below asks rather than assumes.
            scheduleTurnReattachRef.current(turnId);
          }
        } finally {
          turnControllersRef.current.delete(turnId);
          if (turnControllersRef.current.size === 0) turnFollowActiveRef.current = false;
          if (activeRunIdRef.current === turnId) {
            activeRunIdRef.current = null;
            if (turnIdRef.current === turnId) turnIdRef.current = null;
            setIsSending(false);
            isSendingRef.current = false;
          }
          if (clientGenerationRef.current !== generation) turnSeqRef.current.delete(turnId);
        }
      })();
    },
    [],
  );

  /**
   * Settle a bubble whose turn the journal no longer holds.
   *
   * The Gate prunes finished turns (retention), and a Gate restarted on a fresh
   * journal has none of them either — so the re-attach ladder's read can come
   * back empty for a turn this process is still showing. The old arm returned on
   * that answer and nothing was left to finish the bubble: the orb streamed
   * forever. An empty answer is the journal's verdict that there is nothing left
   * to read, so the follow stands down and the bubble says what happened.
   *
   * The history reload beside it is what can still recover the reply itself,
   * when the conversation holds it. The bubble is settled first so the reload
   * carries it across: the read replaces the message list wholesale.
   */
  const settleLostTurn = useCallback(
    async (turnId: string) => {
      const generation = clientGenerationRef.current;
      const followEpoch = turnFollowEpochRef.current;
      // A turn another subscriber is streaming right now is not lost: that
      // follow is the one that will settle it, and its ladder state is still in
      // use.
      if (turnControllersRef.current.has(turnId)) return;
      closeReply(turnId);
      // Nothing is left to re-attach, so this follow's seq and spent windows go
      // with the answer.
      turnSeqRef.current.delete(turnId);
      turnAttemptsRef.current.delete(turnId);
      const timer = turnTimersRef.current.get(turnId);
      if (timer) {
        clearTimeout(timer);
        turnTimersRef.current.delete(turnId);
      }
      // The same busy slot `attachTurn` releases on its way out. A read that
      // lost the race with a newer turn must not unlock the composer under it.
      if (activeRunIdRef.current === turnId) {
        activeRunIdRef.current = null;
        if (turnIdRef.current === turnId) turnIdRef.current = null;
        setIsSending(false);
        isSendingRef.current = false;
      }
      let previous: ChatMessage[] = [];
      setMessages((current) => {
        previous = settleInterruptedFromTurns(current, [
          {
            turnId,
            settlement: { kind: 'interrupted', reason: 'unknown', copy: 'The PC no longer has a record of this reply.' },
          },
        ]);
        return previous;
      });
      const gateway = activeGatewayRef.current;
      if (!gateway) return;
      await reloadHistoryFor(gateway);
      // A Stop, a thread switch or a gateway move made while the reload was in
      // flight owns the list now; this settle must not put its bubble back.
      if (
        turnFollowEpochRef.current !== followEpoch ||
        clientGenerationRef.current !== generation
      ) {
        return;
      }
      setMessages((history) => preserveInterruptedAfterReload(history, previous));
    },
    [reloadHistoryFor],
  );

  /**
   * Read one turn and do what it now says: follow it again, or settle it.
   *
   * The re-attach ladder's one step. It asks the journal rather than guessing,
   * which is what lets the app keep waiting indefinitely — a turn the Gate is
   * still running is simply attached again, from the last seq this process
   * rendered, and a turn that has ended is settled truthfully.
   */
  const reattachTurn = useCallback(
    async (turnId: string) => {
      const client = turnClientOf(clientRef.current);
      if (!client?.getTurn) return;
      const generation = clientGenerationRef.current;
      const followEpoch = turnFollowEpochRef.current;
      // A rejected read means the journal could not be asked — the state of the
      // turn is unknown, not "no turn". The ladder exists for a dropped
      // connection, and this is the read most likely to fail during one, so it
      // re-arms the next window instead of ending the follow. Only a resolved
      // answer (a turn, or a confirmed 404) may settle or stand down.
      const read = await client.getTurn(turnId).then(
        (value) => ({ ok: true as const, turn: value }),
        () => ({ ok: false as const, turn: null }),
      );
      // Stop and thread changes do not replace the client. They invalidate this
      // read separately so a late refusal cannot resurrect its retry ladder.
      if (turnFollowEpochRef.current !== followEpoch) return;
      if (!read.ok) {
        if (clientGenerationRef.current === generation) scheduleTurnReattach(turnId);
        return;
      }
      if (clientGenerationRef.current !== generation) return;
      const turn = read.turn;
      if (!turn) {
        // The journal answered, and its answer is that this turn is not there:
        // retention pruned it, or this Gate keeps no journal any more. There is
        // nothing left to follow, and returning here left the bubble streaming
        // with nothing able to finish it — settle it with a named reason and
        // let the history reload try for the reply itself.
        settleLostTurnRef.current(turnId);
        return;
      }
      const action = decideTurnResume({
        turn,
        streamingTurnIds: [...turnControllersRef.current.keys()],
        lastSeqByTurnId: renderedSeqs(),
        threadSessionId: sessionIdRef.current,
        // This turn is one this process started, whatever the thread's session
        // happens to be: the ladder only ever re-reads a turn it is following.
        threadSessionPending: !sessionIdRef.current,
        localTurnIds: [...localTurnIds(), turnId],
      });
      if (action.kind === 'attach') {
        attachTurn(action.turnId, action.after);
        return;
      }
      if (action.kind === 'settle') {
        // Settled: there is nothing left to re-attach, so the ladder's counter
        // for this turn goes with it.
        turnSeqRef.current.delete(turnId);
        turnAttemptsRef.current.delete(turnId);
        void settleTurn(action.turnId, action.settlement);
      }
    },
    [attachTurn, localTurnIds, renderedSeqs, scheduleTurnReattach, settleTurn],
  );
  useEffect(() => {
    scheduleTurnReattachRef.current = scheduleTurnReattach;
    settleLostTurnRef.current = (turnId) => {
      void settleLostTurn(turnId);
    };
    turnRetryRef.current = (turnId) => {
      void reattachTurn(turnId);
    };
  }, [reattachTurn, scheduleTurnReattach, settleLostTurn]);

  /**
   * Ask the Gate's journal what this thread is still running, and settle what
   * it has finished.
   *
   * A phone that was only locked, backgrounded or killed never runs the send
   * path's own recovery arm, which is why a reply that landed five minutes
   * later was never picked up: the thread said "Connection lost" until the
   * operator reloaded by hand. This is the read that closes that gap.
   */
  const followRunningTurns = useCallback(
    async (
      gateway: GatewayProfile,
      client: TurnJournal,
      reason: string,
      owedTurnId?: string,
    ) => {
      const generation = clientGenerationRef.current;
      const sessionId = sessionIdRef.current;
      let running: TurnMeta[] | null = null;
      try {
        running = await client.listTurns({ sessionId, status: 'running' });
      } catch {
        // The journal could not be read this once. Today's answer — the history
        // ladder — needs nothing of it, so a flaky link costs nothing.
        scheduleInterruptedRecovery(gateway);
        return;
      }
      // A superseded client is a gateway the provider has already discarded.
      if (clientGenerationRef.current !== generation) return;
      if (client.turnsUnsupported) {
        // One refusal is a fact about the gateway: remember it and never ask
        // this Gate for a journal again.
        turnsUnsupportedRef.current.add(gateway.id);
        scheduleInterruptedRecovery(gateway);
        return;
      }
      // The thread's history read can START while this journal read is in
      // flight — the connect fan-out's own read is exactly that ordering, a full
      // page behind a tiny one — and its paint replaces the message list
      // wholesale. Raise nothing into a list that is about to be replaced: park
      // the edge and let that load re-arm it when it settles, which is also what
      // it does for an edge that arrived before the load even started.
      if (historyLoadingRef.current) {
        turnResumeAfterHistoryRef.current = { generation: clientGenerationRef.current, gateway, reason, owedTurnId };
        return;
      }

      const candidates = new Map<string, TurnMeta>();
      for (const turn of running ?? []) candidates.set(turn.turnId, turn);
      // An interrupted bubble carries the turn it was the reply to, so the
      // journal can say what became of it — which no history read can.
      const owed = [
        ...new Set([
          ...interruptedTurnIds(messagesRef.current),
          ...(owedTurnId ? [owedTurnId] : []),
        ]),
      ].filter((id) => !candidates.has(id));
      if (owed.length > 0) {
        const settlements = await Promise.all(
          owed.map(async (turnId) => client.getTurn(turnId).catch(() => null)),
        );
        for (const turn of settlements) {
          if (turn) candidates.set(turn.turnId, turn);
        }
      }
      if (clientGenerationRef.current !== generation) return;

      const mine = localTurnIds();
      for (const turn of candidates.values()) {
        const action = decideTurnResume({
          turn,
          streamingTurnIds: [...turnControllersRef.current.keys()],
          lastSeqByTurnId: renderedSeqs(),
          threadSessionId: sessionIdRef.current,
          threadSessionPending: !sessionIdRef.current,
          localTurnIds: mine,
          stillCurrent: sessionIdRef.current === sessionId,
        });
        if (action.kind === 'attach') {
          attachTurn(action.turnId, action.after);
          continue;
        }
        if (action.kind === 'settle') {
          turnSeqRef.current.delete(action.turnId);
          turnAttemptsRef.current.delete(action.turnId);
          void settleTurn(action.turnId, action.settlement);
        }
      }

      // Whatever the journal could not name is still owed the look it has always
      // had: reloaded history, matched by the text it already streamed.
      if (hasInterruptedMessage() && !turnFollowActiveRef.current) {
        void reconcileInterrupted(gateway);
      }
    },
    [
      attachTurn,
      hasInterruptedMessage,
      localTurnIds,
      reconcileInterrupted,
      renderedSeqs,
      scheduleInterruptedRecovery,
      settleTurn,
    ],
  );

  /**
   * Re-attach to the turns the PC is still running — `reason` only names the
   * edge this was called from.
   *
   * The four edges that can mean "the phone is back": a client that just
   * connected, the app coming to the foreground, a thread being opened or
   * switched, and a send whose stream died. A gateway with no turn journal (a
   * direct Hermes, an older Gate) takes today's path instead: the same history
   * ladder, armed only when a bubble is actually waiting.
   */
  const resumeRunningTurns = useCallback(
    (reason: string, owedTurnId?: string, edgeGateway?: GatewayProfile) => {
      const client = clientRef.current;
      // The profile the edge already holds, because `activeGatewayRef` is synced
      // in an effect and a cold connect's `connected` callback lands before that
      // render: without this the app-killed-and-reopened case asked the journal
      // zero times. The ref is still the answer for every other edge.
      const gateway = edgeGateway ?? activeGatewayRef.current;
      if (!client || !gateway) return;
      // A turn in flight owns the message list, except for the send whose own
      // stream just died — and for a turn the Gate restarted under it, which is
      // the same tick's send deciding what the turn became. Both still hold the
      // slot until that send's `finally`, and both are exactly what has to be
      // looked for. Every other edge (connected, foreground, thread) must leave a
      // live turn alone.
      const sendUnwinding = reason === 'stream-error' || reason === 'interrupted';
      if (!sendUnwinding && (isSendingRef.current || abortControllerRef.current)) return;
      const journal = turnClientOf(client);
      if (!journal || turnsUnsupportedRef.current.has(gateway.id)) {
        if (client.turnsUnsupported) turnsUnsupportedRef.current.add(gateway.id);
        // A thread switch is not one of the reasons the ladder is for: every
        // thread-opening path stands it down first, because its windows reload
        // the thread that was just left.
        if (reason !== 'thread') scheduleInterruptedRecovery(gateway);
        return;
      }
      // The thread's own history load replaces the message list wholesale, so a
      // bubble rebuilt now would be thrown away with it. A load in flight looks
      // again on a short window; a load that has not started yet — the cold
      // connect, whose `connected` lands before the fan-out's history read — is
      // parked instead and re-armed by that read when it settles, which is also
      // the session id this read has to be scoped to.
      if (historyLoadingRef.current) {
        scheduleConnectedRead(TURN_RESUME_AFTER_HISTORY_MS, () => {
          resumeRunningTurnsRef.current(reason, owedTurnId);
        });
        return;
      }
      if (!historyLoadedForRef.current) {
        turnResumeAfterHistoryRef.current = { generation: clientGenerationRef.current, gateway, reason, owedTurnId };
        return;
      }
      stopTurnFollow();
      void followRunningTurns(gateway, journal, reason, owedTurnId);
    },
    [followRunningTurns, scheduleConnectedRead, scheduleInterruptedRecovery, stopTurnFollow],
  );

  useEffect(() => {
    resumeRunningTurnsRef.current = resumeRunningTurns;
  }, [resumeRunningTurns]);

  /**
   * The gateway the recovery below was armed for, or `undefined` when it was
   * armed for none. It is what tells the effect's own stand-down from the arrival
   * of a gateway: the render that names a connected profile lands a tick AFTER
   * the connect that produced it, so a stand-down that ran on that transition
   * aborted the re-attach the connect's own `connected` edge had just started.
   */
  const recoveryArmedForRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    recoveryArmedForRef.current = activeGateway?.id;
    return () => {
      const armedFor = recoveryArmedForRef.current;
      recoveryArmedForRef.current = undefined;
      // A gateway that was only arriving was never armed for, so nothing of its
      // needs standing down. One that was armed for is being left.
      if (armedFor === undefined) return;
      clearInterruptedRecovery();
    };
  }, [activeGateway?.id, clearInterruptedRecovery]);
  /**
   * Called by the last read of the set, as it runs. Stamping the announcement
   * instead let a connection that dropped inside the 1.8s window suppress the
   * reads its own recovery needed, because the timers that would have run them
   * were cancelled with it.
   */
  const markConnectedFanOutRan = useCallback(() => {
    const due = connectedFanOutDueRef.current;
    if (!due) return;
    connectedFanOutRef.current = { ...due, at: Date.now() };
  }, []);

  /**
   * Stop the work that is in flight because the client reading it is going away.
   *
   * The signals belong to this provider, not to the client, so nothing on the
   * client-teardown path can stop them: a gateway switch, a Disconnect, or a
   * reconnect ladder that discards and rebuilds a client, used to leave the old
   * turn reading — frames for a thread this phone has left, and a socket held
   * open on the Gate for the rest of the turn. An agentic run was worse: its
   * driver kept polling `getRunStatus` and `streamRunEvents` on the discarded
   * client, and its row stayed `running` in Activity after the operator had
   * explicitly left. The run id and the turn id go with the turn, so a later
   * reconcile does not try to freeze a bubble whose turn is gone, and Stop never
   * names a turn the new client knows nothing about.
   *
   * The approval card goes with the run: the abort resolves its promise as
   * denied and nils the resolver, so a card left up names a run nothing can ever
   * answer, and it used to survive the gateway switch itself.
   */
  const abandonLiveTurn = useCallback(() => {
    // Name the turn's ending BEFORE the abort fires: the send's catch reads this
    // membership on the microtask the rejection schedules, and only the provider
    // path is in here — Stop's own abort is not.
    const liveChat = abortControllerRef.current;
    if (liveChat) providerAbortedControllersRef.current.add(liveChat);
    abortAndClear(abortControllerRef);
    abortAndClear(runAbortControllerRef);
    setRunApproval(null);
    setIsSending(false);
    isSendingRef.current = false;
    activeRunIdRef.current = null;
    sendingRunIdRef.current = null;
    turnIdRef.current = null;
  }, [setRunApproval]);

  const attachClient = useCallback(
    async (gatewayInput: GatewayProfile, options: { upgrade?: boolean } = {}) => {
      let gateway = gatewayInput;
      // The kind storage holds for this profile. The manifest block below rewrites
      // it to 'custom' for anything that serves a document, and the token guard
      // further down must read what was saved, not that rewrite.
      const savedKind = gatewayInput.kind;
      // A refused key is remembered with the token that earned it. Only the
      // operator replacing that token re-opens the ladder — every later attach
      // carrying the same one is the same dead end, and forgetting the flag
      // here is what turned one rejection into an endless retry.
      if (gateway.token !== authRejectedTokenRef.current) {
        markAuthRefused(false);
        authRejectedTokenRef.current = undefined;
      }
      const existing = clientRef.current;
      const existingStatus = existing?.connectionStatus;
      if (
        // An upgrade replaces a live client on purpose: it is the wrong one.
        !options.upgrade &&
        existing &&
        activeGatewayRef.current?.id === gateway.id &&
        (existingStatus === 'connected' ||
          existingStatus === 'connecting' ||
          existingStatus === 'reconnecting')
      ) {
        return;
      }
      // Supersede the outgoing client so its teardown cannot drive provider state.
      const leaving = clientRef.current;
      const leavingKind = activeGatewayRef.current?.kind;
      // The reconnect pin lives in this slot: connect copies stored onto it
      // before calling us, and an upgrade already holds the session the first
      // attach resolved. resetSessionSelector releases the previous thread;
      // put this pin back so the first history load still resumes.
      const reconnectPin = sessionIdRef.current;
      clientGenerationRef.current += 1;
      clientGenerationAbortRef.current.abort();
      clientGenerationAbortRef.current = new AbortController();
      resetSessionSelector();
      sessionIdRef.current = reconnectPin;
      setActiveManifest(null);
      const generation = clientGenerationRef.current;
      const isCurrent = () => clientGenerationRef.current === generation;
      // This attach supersedes whatever was queued for the previous one: a
      // delayed read still waiting its turn must not fire against a client that
      // is about to be discarded.
      cancelConnectedReads();
      // Solution A4: a Gate this device leaves must forget this phone's push
      // token before its client is discarded, so a replaced Gate cannot keep
      // notifying. Best-effort and not awaited: an unreachable Gate would
      // otherwise hold the switch for the whole request timeout.
      if (leaving && leavingKind === 'custom') {
        void deregisterWithGate(leaving).catch(() => {
          // Ignore: the switch happens either way.
        });
      }
      if (!isCurrent()) return;
      // The outgoing client's turn is this provider's to stop: see abandonLiveTurn.
      abandonLiveTurn();
      clientRef.current?.disconnect();
      // The old client is gone and the new one is not built until its manifest
      // answers. Say so for that whole window: leaving `status` on the previous
      // client's 'connected' sent the next message to the gateway the operator
      // had just switched away from, under the new one's name.
      clientRef.current = null;
      applyStatus('connecting');
      applyConnectionPhase('connecting');
      setStatusDetail('Connecting…');
      /**
       * An attach that gives up after this point has to say the connection is
       * gone. Otherwise the 'connecting' written above stands forever, on a
       * client that was never installed.
       */
      const abandonAttach = () => {
        if (!isCurrent()) return;
        applyStatus('disconnected');
        applyConnectionPhase('failed');
      };

      /**
       * The background refresh behind a cached attach can land before this
       * attach has finished publishing the manifest it was built from, so the
       * fresher answer is held here rather than being overwritten by the staler
       * one it was waiting for.
       */
      let refreshedManifest: GatewayManifest | null = null;

      /**
       * What a manifest says about the roster: retire the legacy
       * `parentId::providerId` child profiles it replaces. This rides along with
       * whichever publish carries the document, because the publish is the only
       * thing that knows what this Gate serves — a `live` attach is never
       * fetched a second time, so nothing else would retire them.
       */
      const syncManifestRoster = (manifest: GatewayManifest) => {
        if (gateway.parentId) return;
        void syncChildProfiles(gateway, manifestProviders(manifest))
          .then(async (retirement) => {
            if (!retirement) return;
            // Cleared before the roster drops the profile: a retired child
            // profile is a real, connectable gateway, so its transcript and
            // session labels leave the device with it.
            await clearRetiredGatewayStores(retirement.removedIds);
            // A superseded chain must not touch a newer connection, so the
            // session teardown and the roster move share one generation check.
            if (!isCurrent()) return;
            teardownRetiredActiveGateway(retirement.removedIds, retirement.gateways);
            setGateways(retirement.gateways);
          })
          .catch(() => undefined);
      };

      /**
       * What a manifest that lands after this attach was built does: publish
       * it, keep it on disk, rebuild a client that connected without one, and
       * re-sync the child-profile roster. Both the background refresh
       * `manifestForAttach` runs for a cached attach and the fetch a
       * manifest-less attach still owes end up here, so a connect never reads
       * the same document twice.
       */
      // The client this attach builds. A manifest read after it was built has
      // to reach it: what the Gate offers is read off the client's copy.
      let attachedClient: PortalClient | null = null;
      const manifestReread = createManifestReread();
      const adoptLiveManifest = (manifest: GatewayManifest, source: AttachManifestSource) => {
        refreshedManifest = manifest;
        setActiveManifest(manifest);
        void saveCachedGateManifest(gateway.parentId ?? gateway.id, manifest).catch(() => undefined);
        if (lateManifestUpgradesClient(source, manifest)) {
          // Connected without the manifest means connected through the
          // Hermes adapter, where every Gate-only call fails. The Gate has
          // answered now: rebuild the client as the Gate's own.
          //
          // The one automatic entry point that fires an attach which rethrows:
          // the caller is a fetch nobody awaits, so without the reporter the
          // refusal left the process as an unhandled rejection with the screen
          // still on the adapter's status.
          void upgradeClientRef.current(gateway).catch(reportAutoConnectFailure);
          return;
        }
        void attachedClient?.adoptManifest?.(manifest);
        syncManifestRoster(manifest);
      };

      let identityForClient: GatewayIdentity | undefined;
      let parentUrl: string | undefined;
      // OpenClaw is WS-only. Everything else (including profiles saved without a
      // kind from onboarding) is identified from the well-known when present so
      // Gate is never forced through the Hermes adapter.
      let clientKind = gateway.kind ?? 'hermes';
      // The manifest this attach served, kept for the post-connect re-sync so
      // it can retry over the very IPv4s the Gate just advertised.
      let fetchedManifest: GatewayManifest | null = null;
      // Where that manifest came from: a connect that had none built the
      // Hermes adapter, and a late manifest must then rebuild the client.
      let attachSource: AttachManifestSource = 'none';
      if (gateway.kind !== 'openclaw') {
        // Child profiles are materialised under parent.url + basePath and do
        // not host their own well-known manifest — fetch the parent's.
        if (gateway.parentId) {
          const known = await loadGateways();
          parentUrl = known.find((item) => item.id === gateway.parentId)?.url;
        }
        const manifestUrl = manifestUrlForGateway(gateway, parentUrl);
        // A child profile serves its parent's manifest, so it shares the cache.
        const manifestCacheId = gateway.parentId ?? gateway.id;
        // The refresh behind a cached attach retries over the IPv4s that very
        // manifest advertised, exactly as the post-connect fetch it replaces
        // did. `loadCached` runs before that refresh, so the value is in hand
        // by the time it is asked for.
        let cachedManifest: GatewayManifest | null = null;
        const manifestRetryIps = () =>
          cachedManifest ? manifestAlternateIpv4(gateway, cachedManifest) : manifestAlternateIpv4(gateway, null);
        const attached = await manifestForAttach({
          // A Gate that misses one fetch is still a Gate: retry once, then
          // build from the last manifest it served, never the Hermes adapter.
          knownGate: gateway.kind === 'custom',
          fetchLive: () => fetchGatewayManifestWithLookupRetry(manifestUrl, manifestRetryIps()),
          loadCached: async () => {
            cachedManifest = await loadCachedGateManifest(manifestCacheId);
            return cachedManifest;
          },
          saveCached: (served) => saveCachedGateManifest(manifestCacheId, served),
          // The cached path refreshes in the background; the answer belongs to
          // this attach's own bookkeeping, so it is handed over rather than
          // fetched again after connect.
          onLive: (served) => {
            if (!isCurrent()) return;
            adoptLiveManifest(served, 'cached');
          },
        });
        const manifest = attached.manifest;
        attachSource = attached.source;
        // Another attachClient may have superseded us while we awaited.
        if (!isCurrent()) return;
        if (manifest) {
          fetchedManifest = manifest;
          setActiveManifest(refreshedManifest ?? manifest);
          clientKind = 'custom';
          const providers = manifestProviders(manifest);
          identityForClient = {
            kind: 'custom',
            kindLabel: manifestKindLabel(manifest),
            manifest,
            providers,
            auth: {
              schemes: manifestAuthSchemes(manifest),
              requiresToken: manifestRequiresToken(manifest),
              grantPath: manifest.auth?.grantPath,
            },
            source: 'manifest',
            identifiedAt: Date.now(),
          };
          // Only a provider-only Gate gets a provider model pinned as its default;
          // one fronting backends routes chat through them (connectDefaultModel).
          const firstModel = connectDefaultModel(gateway, manifest, providers);
          const needsKind = gateway.kind !== 'custom';
          const needsModel = firstModel !== undefined;
          if (needsKind || needsModel) {
            const corrected = {
              ...gateway,
              ...(needsKind ? { kind: 'custom' as const } : {}),
              ...(needsModel ? { model: firstModel } : {}),
            };
            gateway = corrected;
            setActiveGateway(corrected);
            persistGateway(corrected);
          }
          // The roster follows the document. A manifest served live for this
          // attach is not fetched again after connect, so this publish is the
          // only chance it has to retire the legacy child profiles it replaces
          // — a `cached` attach's roster arrives with the background refresh
          // through `adoptLiveManifest`.
          if (attachSource === 'live') syncManifestRoster(manifest);
        }
      }

      if (!isCurrent()) return;

      /**
       * Defence in depth (AUTH-1): a Gate profile whose token is still empty
       * must never reach a client. Every request such a client sends is
       * anonymous, and the Gate's 401 cannot be told apart from a refused key
       * from here — which raises the refused-key flag and stops auto-retry for a
       * key that was never sent. A Gate says so twice over: the profile was
       * saved as one (`kind: 'custom'`), and its manifest — live or the one this
       * device cached — declares a bearer scheme. Either is enough, because
       * either is what turns the fan-out into refusals. A gateway that needs no
       * key (a bare Hermes, a manifest that declares no bearer scheme) is
       * neither, so it connects exactly as before.
       */
      const wantsToken = savedKind === 'custom' || (identityForClient?.auth.requiresToken ?? false);
      if (wantsToken && !gateway.token) {
        // The roster can still hold the paired profile for this very Gate: the
        // token-less twin this bug created is a copy of a gateway this device can
        // authenticate to, and reconnecting that copy is what earns the refusal.
        // The startup repair heals the roster, but a twin saved after it, or one
        // it could not match, must not leave the operator on a dead end either.
        const savedRoster = await loadGateways();
        const paired = matchSavedGateway(gateway.url, savedRoster, {
          tailscaleHost: settingsRef.current.tailscaleHost,
          cachedIpv4ByProfileId: await cachedManifestIpv4ByProfileId(savedRoster),
          activeId: activeGatewayRef.current?.id ?? null,
        });
        if (paired?.token) {
          if (!isCurrent()) return;
          // A connect, not a rebuild: this profile is abandoned and the paired
          // one takes over as the gateway this device is on.
          await connectGatewayRef.current(paired);
          return;
        }
        if (!isCurrent()) return;
        abandonAttach();
        setStatusDetail('');
        setProbeMessage(GATEWAY_TOKEN_REQUIRED);
        setLastError(GATEWAY_TOKEN_REQUIRED);
        return;
      }

      const client = createClientForKind(
        clientKind,
        gateway,
        {
          onStatus: (nextStatus, detail, info) => {
            if (!isCurrent()) return;
            // A gateway refusing our credentials announces it on this channel,
            // BEFORE the rejection reaches connect()'s caller. So the flag has
            // to be raised here, ahead of the retry decision below: raising it
            // in the catch was one statement too late, and the ladder spent the
            // rest of the session re-trying a key only the operator can change.
            if (info?.authRejected) markAuthRefused(true, gateway.id);
            applyStatus(nextStatus);
            setStatusDetail(detail ?? '');
            if (manifestReread(nextStatus) && gateway.kind !== 'openclaw') {
              void fetchGatewayManifestWithLookupRetry(
                manifestUrlForGateway(gateway, parentUrl),
                manifestAlternateIpv4(gateway, refreshedManifest ?? fetchedManifest),
              )
                .then((manifest) => {
                  if (manifest && isCurrent()) adoptLiveManifest(manifest, attachSource);
                })
                .catch(() => undefined);
            }

            const decision = decideConnectionPhase(connectionPhaseRef.current, nextStatus);
            applyConnectionPhase(decision.phase);
            if (decision.clearAutoRetryTimer) {
              if (autoRetryTimerRef.current) {
                clearTimeout(autoRetryTimerRef.current);
                autoRetryTimerRef.current = null;
                setAutoRetry(null);
              }
              // Connected again: the failure streak that led here is forgiven.
              autoRetryFailureStreakRef.current = 0;
            }
            if (decision.clearGatewayDownNotified || decision.notifyGatewayDown) {
              // Keyed by gateway id: B connecting retires only B's notice and
              // only forgets B's outage, so a still-down A keeps both its state
              // and its one tray entry instead of a duplicate on the next drop.
              const gatewayDown = applyGatewayDownDecision(
                gatewayDownNotifiedRef.current,
                decision,
                gateway.id,
              );
              gatewayDownNotifiedRef.current = gatewayDown.notifiedGatewayIds;
              if (gatewayDown.notify) {
                void notifyGatewayDown(gateway.id, gatewayHostForDisplay(gateway.url));
              }
            }
            if (decision.clearGatewayDownNotified) {
              // Connected again: this gateway's posted down notice retires
              // itself instead of haunting the tray long after the gateway
              // answered — scoped to the gateway that actually answered, so a
              // still-down alternate gateway keeps its notice.
              void dismissGatewayDown(gateway.id);
            }
            if (decision.clearProbeMessage) setProbeMessage('');
            if (decision.clearLastError) setLastError(null);
            if (decision.scheduleAutoRetry && activeGatewayRef.current && !authFailureRef.current) {
              scheduleAutoRetryRef.current(AUTO_RETRY_BASE_DELAY_MS);
            }
            // A `connected` the monitor earned back on its own repeats no
            // fan-out: history is reloaded by onHealthCheck and the approvals
            // inbox still has to know, but every other read was served seconds
            // ago by this same client.
            if (nextStatus === 'connected') {
              noteConnectedFanOut(gateway.id, generation);
              // A turn belongs to the Gate, not to the connection that reached
              // it: a client that has just connected asks what this thread is
              // still running and rebuilds that bubble. This is the first of the
              // four edges that can mean "the phone is back", and it carries the
              // profile it is already holding — on a cold connect its own
              // `connected` arrives before `activeGatewayRef` has rendered, which
              // is the app-killed-and-reopened case this whole path exists for.
              resumeRunningTurnsRef.current('connected', undefined, gateway);
            }
            // Solution A4: this device's Expo push token belongs to the Gate
            // once per connection — initial and every reconnect — and the
            // registration never blocks or breaks the connection itself.
            //
            // It rides the same real-connect decision the staggered reads take
            // just above: a `connected` the monitor earned back on its own
            // repeats no fan-out, and a token the Gate already holds (its own
            // six-hour window, and this device's) is not worth a native read and
            // an authenticated RPC every 30–70 s of a flapping link.
            if (nextStatus === 'connected' && gateway.kind === 'custom') {
              if (connectedFanOutDueRef.current) void syncPushRegistration(client, gateway.id);
              // Restored unresolved runs must be reconciled on the first successful
              // Gateway connection, not only after a later disconnect. The
              // onHealthCheck path handles reconnects, but the initial connect
              // (where firstConnect is true) returns early there. Settle here so
              // the very first connection after bootstrap also reconciles.
              const currentRuns = activityRunsRef.current;
              const unresolved = currentRuns.filter((run) => run.status === 'unresolved');
              if (unresolved.length > 0 && client?.getRunStatus) {
                void (async () => {
                  const { runs: settled, changed } = await settleUnresolvedRuns(
                    client as unknown as RunCapableClient,
                    currentRuns,
                  );
                  if (changed.length > 0) {
                    patchActivityRuns(() => settled);
                    for (const run of changed) {
                      void notifyRunComplete(
                        run.status === 'complete' ? 'Run complete' : 'Run finished',
                        run.summary ?? run.status,
                        run.id,
                      );
                    }
                    // The tray is asked directly, not through this process's own
                    // set of posted identifiers: the notice that outlived the
                    // killed process is the one this set cannot name.
                    void dismissStaleRunProgress(inFlightRunIds(settled));
                  }
                })();
              }
            }
            if (!info?.authRejected) return;
            // What the retry decision above was not allowed to do: name the
            // refusal, cancel anything already pending, and remember the key
            // so the next attach can tell an edit from a repeat.
            authRejectedTokenRef.current = gateway.token;
            const canRepairGatePairing =
              gateway.kind === 'custom' &&
              identityForClient?.kind === 'custom' &&
              Boolean(identityForClient.manifest?.auth?.grantPath);
            setLastError(
              canRepairGatePairing
                ? "This phone's access was reset."
                : detail ?? null,
            );
            setProbeMessage(
              canRepairGatePairing
                ? "This phone's access was reset. Pair it again with this PC."
                : 'Gateway rejected the API key. Change it under Gateways.',
            );
            if (canRepairGatePairing && identityForClient) {
              // The Gate distinguishes a revoked device grant from a bad
              // provider key at its signed access endpoint. Keep the saved
              // profile (and all profile-keyed local data) while requesting a
              // fresh pairing for this same Gate.
              void requestGatewayAccess({
                baseUrl: gateway.url,
                identity: identityForClient,
              }).then(async (result) => {
                if (!isCurrent()) return;
                if (result.status === 'pending-approval') {
                  setPairingDetails({
                    reason: 'not-paired',
                    requestId: result.requestId,
                    remediationHint: 'Approve this phone on your PC. Run node gate/cli.mjs pair list on the Gate machine.',
                  });
                  setPairingRecovery({ gateway, identity: identityForClient });
                  applyConnectionPhase('pairing');
                } else if (result.status === 'granted' && result.token) {
                  const repaired = { ...gateway, token: result.token };
                  await carryDefinitions(gateway, repaired);
                  void persistGateway(repaired);
                  if (!isCurrent()) return;
                  setPairingDetails(null);
                  setPairingRecovery(null);
                  void connectGatewayRef.current(repaired);
                }
              }).catch(() => {
                // A failed access request is not evidence that the saved
                // profile or its local threads/settings should be removed.
              });
            }
            if (autoRetryTimerRef.current) {
              clearTimeout(autoRetryTimerRef.current);
              autoRetryTimerRef.current = null;
              setAutoRetry(null);
            }
          },
          onHello: (hello) => {
            if (isCurrent()) setActiveHello(hello as GatewayHelloOk);
          },
          onCapabilities: (capabilities) => {
            if (isCurrent()) setLiveCapabilities(capabilities as GatewayCapabilities);
          },
          onPairingRequired: (details) => {
            if (isCurrent()) setPairingDetails(details as PairingDetails);
          },
          onHealthCheck: (_healthy) => {
            if (!isCurrent()) return;
            const firstConnect = historyLoadedForRef.current !== gateway.id;
            if (firstConnect) {
              void readThreadOnConnect(gateway, reloadHistoryFor);
              return;
            }
            // Reconnect: freeze any still-streaming placeholder as interrupted,
            // reload history, and reconcile interrupted bubbles with authoritative
            // turns so a mid-stream disconnect does not leave a ghost message.
            void readThreadOnConnect(gateway, reconcileInterrupted);
          },
          onError: (message) => {
            if (isCurrent()) setLastError(message);
          },
        },
        identityForClient,
      );
      attachedClient = client;
      // It can also land before the client exists.
      if (refreshedManifest) void client.adoptManifest?.(refreshedManifest);
      // The stored fingerprint is a discovery record. Fetch cannot present the
      // certificate in use, so connect does not compare that record with itself,
      // does not grant trust, and does not prompt. A beacon that presented a
      // different fingerprint has already raised the approve/reject sheet; hold
      // this attach until the operator answers it.
      const pendingTls = tlsFingerprintChangeRef.current;
      if (pendingTls && pendingTls.gateway.id === gateway.id) {
        abandonAttach();
        return;
      }

      // The client above is new, so it holds no environment and no Bot — and
      // every re-attach comes through here: a reconnect, a Retry, an app resume,
      // a gateway switch, and the late-manifest upgrade. Hand it the thread's
      // scope on the way in, before the install and before connect(), so no
      // turn can leave through a client that does not know where it is.
      applyClientScope(client, gateway);
      clientRef.current = client;
      clientGatewayIdRef.current = gateway.id;
      historyLoadedForRef.current = null;
      // Capability verdicts ride the client install: manifest clients answer
      // from their declared endpoints, every other adapter from method
      // presence — both known before any call is made.
      setHasBotManagement(probeBotManagement(client));
      setHasGroupRooms(probeGroupRooms(client));
      setCanReadBotSessions(probeBotSessionScoping(client));
      // The roster surface needs the same verdict for one reason the others do
      // not: `listBots` answers `[]` for a client with no roster call, and an
      // empty list from a read that never happened must not read as "this Gate
      // has no Bots". Published, not returned, because that surface draws from
      // a module signal rather than from this context.
      publishBotInventoryAvailable(probeBotInventory(client));
      applyConnectionPhase('connecting');
      // connect() rejects only on auth rejection; unreachable gateways are left
      // in 'reconnecting' with backoff running.
      try {
        await client.connect();
      } catch (error) {
        if (isGatewayAuthFailure(error)) markAuthRefused(true, gateway.id);
        throw error;
      }

      // Pin a default model so chat is not sent with model: undefined (Gate
      // would 404 "No provider declares model undefined"). Prefer a model
      // whose provider is signed in — the first row can be a locked one — and
      // pin nothing when every row is locked: a pin this client already knows
      // cannot answer is the guaranteed refusal it is meant to avoid.
      if (!gateway.model && isCurrent()) {
        // Off the connect path: the catalog is a whole read the operator is not
        // waiting for, and awaiting it here stretched every caller of
        // connectGateway — including the history read they are watching — by a
        // full round trip for a default this connection can work without.
        scheduleConnectedRead(CONNECT_DEFAULT_MODEL_DELAY_MS, () => {
          void (async () => {
            try {
              const models = await client.getModels();
              if (!isCurrent()) return;
              const scoped = scopeModelsToBackend(models, selectedBackendIdRef.current ?? gateway.backendId);
              const first = firstAvailableModelId(scoped) ?? firstAvailableModelId(models);
              if (first && isCurrent()) {
                const withModel = { ...gateway, model: first };
                setActiveGateway(withModel);
                persistGateway(withModel);
              }
            } catch {
              // optional
            }
          })();
        });
      }

      // A pin written while its provider was signed in outlives the login:
      // the picker's lock only applies while the picker is open, so nothing
      // else stops a send to the now-dead model. Re-validate the stored pin
      // against the live catalog off the connect path — a slow or failed
      // catalog read must not hold up or fail the connect.
      void repairStalePinRef.current?.(client, isCurrent, gateway);

      // Only a connect that had no manifest at all still owes one. A `live`
      // attach was served this document milliseconds ago — its roster is already
      // synced above — and a `cached` one is already being refreshed in the
      // background, which hands its answer to `adoptLiveManifest` above — so
      // this is not a duplicate read, it is the upgrade path for the Hermes
      // adapter a manifest-less connect built.
      // Cheap and idempotent either way; only a manifest-serving gate returns
      // providers[] at all, so it is a no-op against Hermes/OpenClaw. Always
      // use the parent origin — a child /p/{id} URL does not host the
      // well-known document, and syncing children from a child is wrong.
      if (attachSource !== 'none') return;
      void fetchGatewayManifestWithLookupRetry(
          manifestUrlForGateway(gateway, parentUrl),
          manifestAlternateIpv4(gateway, fetchedManifest),
        )
        .then((manifest) => {
          if (!manifest || !isCurrent()) return undefined;
          adoptLiveManifest(manifest, attachSource);
          return undefined;
        })
        .catch(() => undefined);
    },
    // patchActivityRuns is a useCallback with [] deps, so its identity is stable
    // for the provider's lifetime; listing it satisfies exhaustive-deps without
    // changing when this callback is rebuilt.
    [reloadHistoryFor, abandonLiveTurn, applyStatus, applyConnectionPhase, patchActivityRuns, persistGateway, reconcileInterrupted, readThreadOnConnect, teardownRetiredActiveGateway, resetSessionSelector, cancelConnectedReads, scheduleConnectedRead, noteConnectedFanOut, applyClientScope, reportAutoConnectFailure, markAuthRefused],
  );

  useEffect(() => {
    upgradeClientRef.current = (gateway: GatewayProfile) => attachClient(gateway, { upgrade: true });
  }, [attachClient]);

  const connectGateway = useCallback(
    async (gateway: GatewayProfile) => {
      const connectionIntent = ++connectionIntentRef.current;
      connectTargetIdRef.current = gateway.id;
      const explicitSetupAttempt = explicitSetupAttemptRef.current;
      const ownsConnectionIntent = () =>
        connectionIntentRef.current === connectionIntent &&
        explicitSetupAttemptRef.current === explicitSetupAttempt;

      // A connect for the gateway that is already live is a re-entry — the
      // foreground heal, an auto-retry — and not the start of a new thread:
      // attachClient returns at once for a live client, so every reset below
      // would blank a chat that is still there, drop the hello, and swap the
      // live session id for the profile's stored pin, with no client event left
      // to put any of it back.
      const live = clientRef.current;
      if (
        live &&
        activeGatewayRef.current?.id === gateway.id &&
        (live.connectionStatus === 'connected' ||
          live.connectionStatus === 'connecting' ||
          live.connectionStatus === 'reconnecting')
      ) {
        if (activeGatewayRef.current !== gateway) setActiveGateway(gateway);
        // A refused pin write must not reject the connect: the client below is
        // already live for this gateway, and the stored id is memory of the
        // choice rather than part of making it.
        await saveActiveGatewayId(gateway.id).catch((error) => {
          setLastError(`Could not save the active gateway: ${error instanceof Error ? error.message : String(error)}`);
        });
        return;
      }

      // Read the pin before writing it, and do not begin the switch until this
      // connect still owns the choice. A typed address can arrive while an
      // automatic connect is waiting for storage; in that case the old attempt
      // must not install its client after the operator has made a new choice.
      const previouslyRenderedGateway = activeGatewayRef.current;
      const previousId = await loadActiveGatewayId().catch(() => previouslyRenderedGateway?.id ?? null);
      if (!ownsConnectionIntent()) return;
      const previousGateway =
        activeGatewayRef.current ??
        (previouslyRenderedGateway?.id === previousId
          ? previouslyRenderedGateway
          : previousId === gateway.id
            ? gateway
            : null);
      pendingActiveGatewayPinRef.current = {
        connectionIntent,
        gatewayId: gateway.id,
        previousId,
        previousGateway,
      };

      const restoreSupersededPin = async () => {
        if (pendingActiveGatewayPinRef.current?.connectionIntent === connectionIntent) {
          pendingActiveGatewayPinRef.current = null;
        }
        const savedId = await loadActiveGatewayId().catch(() => null);
        if (savedId !== gateway.id) return;

        const newerPin = pendingActiveGatewayPinRef.current;
        const restoreId =
          newerPin &&
          newerPin.connectionIntent > connectionIntent
            ? newerPin.gatewayId
            : statusRef.current === 'connected'
              ? activeGatewayRef.current?.id ?? previousId
              : previousId;
        await saveActiveGatewayId(restoreId).catch((error) => {
          setLastError(`Could not restore the active gateway: ${error instanceof Error ? error.message : String(error)}`);
        });
        if (activeGatewayRef.current?.id === gateway.id && statusRef.current !== 'connected') {
          setActiveGateway(previousGateway);
        }
      };

      await saveActiveGatewayId(gateway.id).catch((error) => {
        setLastError(`Could not save the active gateway: ${error instanceof Error ? error.message : String(error)}`);
      });
      if (!ownsConnectionIntent()) {
        await restoreSupersededPin();
        return;
      }

      setActiveGateway(gateway);
      setActiveHello(null);
      setMessages([]);
      setLastError(null);
      // The busy flag is handed ON here, not merely dropped: the operator has to
      // be able to send on the gateway they just moved to, so the send still
      // waiting on the discarded client must not take it back when it unwinds.
      // The mirror goes with it, so no guard is left reading a send that is over.
      setIsSending(false);
      isSendingRef.current = false;
      sendingRunIdRef.current = null;
      activeRunIdRef.current = null;
      // Stored is the reconnect pin. Copied onto live before attachClient,
      // which resets the selector then puts this pin back so the first
      // history load still resumes.
      sessionIdRef.current = gateway.sessionId;
      await attachClient(gateway);
      if (!ownsConnectionIntent()) {
        await restoreSupersededPin();
        return;
      }
      if (
        statusRef.current === 'connected' &&
        pendingActiveGatewayPinRef.current?.connectionIntent === connectionIntent
      ) {
        pendingActiveGatewayPinRef.current = null;
      }
    },
    [attachClient],
  );

  useEffect(() => {
    connectGatewayRef.current = connectGateway;
  }, [connectGateway]);

  const resolveGatewayForUrl = useCallback(
    async (
      url: string,
      appSettings: AppSettings,
      currentGateways: GatewayProfile[],
      discovered: import('@/lib/discovery/types').DiscoveredGateway[],
      token?: string,
      skipManifest?: boolean,
    ) => {
      // A profile saved under exactly this URL. When it carries a key there is
      // nothing to reconcile — but a token-less one does NOT settle the question:
      // that is the copy this bug created, and it is usually the active gateway.
      const existing = currentGateways.find((item) => item.url === url);
      if (existing?.token) {
        if (!token || existing.token === token) return existing;
        const nextProfile = { ...existing, token };
        const next = await upsertGateway(nextProfile);
        setGateways(next);
        return nextProfile;
      }

      // The same Gate reached under a second host form — the MagicDNS name
      // while its tailnet IP answers, or a LAN address for the same PC — is not
      // a new gateway. Reconnecting the saved profile is what keeps its token:
      // a fresh profile here is created without one, and its connect fan-out
      // then goes out with no Authorization at all, which the Gate answers 401
      // and the app reads as "the key was refused" (AUTH-1). Asked before the
      // exact-URL branch above can stop on that token-less copy, so the paired
      // profile wins over its own poisoned twin.
      const sameGate = matchSavedGateway(url, currentGateways, {
        tailscaleHost: appSettings.tailscaleHost,
        cachedIpv4ByProfileId: await cachedManifestIpv4ByProfileId(currentGateways),
        activeId: activeGatewayRef.current?.id ?? null,
      });
      if (sameGate && sameGate !== existing) {
        const paired = token && sameGate.token !== token ? { ...sameGate, token } : sameGate;
        // The address that answered joins the saved profile's alternate IPv4s —
        // what a request falls back to when the name misses, and what the
        // connect is reaching this Gate on. The URL the operator saved is NOT
        // rewritten: one wave's winning address is not a new address for their
        // gateway, and every later persist would carry it otherwise.
        const alternateIpv4 = reachableAlternateIpv4(url, paired);
        const nextProfile = alternateIpv4.length ? { ...paired, alternateIpv4 } : paired;
        if (nextProfile !== sameGate) {
          const next = await upsertGateway(nextProfile);
          setGateways(next);
        }
        return nextProfile;
      }
      // Saved under this exact URL, and nothing else in the roster can
      // authenticate for that Gate. When the caller supplies the key this
      // profile is missing, that key IS the answer: persist it on the saved
      // profile and connect the copy that carries it. Returning the token-less
      // copy would discard the key the operator just typed and stop the attach
      // on "token required" — the dead end this branch exists to close.
      if (existing) {
        if (!existing.token && token) {
          const nextProfile = { ...existing, token };
          const next = await upsertGateway(nextProfile);
          setGateways(next);
          return nextProfile;
        }
        return existing;
      }

      const discoveredMatch = discovered.find((item) => item.url === url);
      let kind: GatewayProfile['kind'] =
        discoveredMatch && (discoveredMatch.kind === 'openclaw' || discoveredMatch.txt.transport === 'ws')
          ? 'openclaw'
          : undefined;
      // Onboarding used to leave kind unset, which defaulted the client to Hermes
      // and broke Gate (manifest on :8760). Identify before saving. The
      // discovery beacon kind travels with the call, so a gateway that
      // advertised its kind answers from the beacon fast path with no network
      // instead of replaying the full manifest + fingerprint cascade.
      if (!kind) {
        // A probe-wave winner known to be manifest-less skips the manifest
        // fetch the wave already ran; every other winner re-runs it — the
        // wave never checked the serial tail or a single-url probe.
        const identity = await identifyGateway({ baseUrl: url, beaconKind: beaconKindForUrl(discovered, url), skipManifest, alternateIpv4: advertisedIpv4({ configuredHosts: configuredGatewayHosts() }) });
        if (identity.kind === 'custom' || identity.kind === 'hermes' || identity.kind === 'openclaw') {
          kind = identity.kind;
        }
      }
      // `pcName` names one address, so it only names a gateway made from that
      // one. Anything else takes its beacon's or its host's name; a bare IP
      // gets the generated name, which the PC's own replaces later.
      const host = normalizePcAddress(new URL(url).hostname);
      const fromSavedAddress = !!host && host === normalizePcAddress(appSettings.tailscaleHost ?? '');
      const created = createGatewayProfile({
        name:
          (fromSavedAddress ? appSettings.pcName : undefined) ??
          discoveredMatch?.name ??
          (/[a-z]/i.test(host) ? friendlyPcName(host) : 'Gateway'),
        url,
        token,
        kind,
        discoverySource:
          url.includes('.ts.net') || url.startsWith('https://')
            ? 'tailscale'
            : discoveredMatch
              ? 'local'
              : 'manual',
      });
      // A gateway already saved under this URL is updated, never duplicated (profile-dedupe.ts).
      const { profile, gateways: next } = await addGatewayProfile(created);
      setGateways(next);
      return profile;
    },
    [],
  );

  const runAutoConnect = useCallback(
    async (appSettings: AppSettings, currentGateways: GatewayProfile[], activeId: string | null) => {
      if (autoConnectInFlightRef.current) return;
      if (explicitSetupInFlightRef.current) return;
      if (explicitSetupPendingRef.current) return;
      const setupAttemptAtStart = explicitSetupAttemptRef.current;
      const run = ++autoConnectRunRef.current;
      const intentAtStart = connectionIntentRef.current;
      const ownsConnectionChoice = () =>
        !explicitSetupInFlightRef.current &&
        explicitSetupAttemptRef.current === setupAttemptAtStart &&
        autoConnectRunRef.current === run;
      if (autoRetryTimerRef.current) {
        clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
        setAutoRetry(null);
      }
      const currentPhase = connectionPhaseRef.current;
      if (currentPhase === 'connected') {
        autoConnectInFlightRef.current = false;
        return;
      }
      // Only the chosen gateway is reached by itself (reconnect-choice.ts).
      const choice = reconnectChoice({ gateways: currentGateways, activeId });
      if (choice.kind === 'choose') {
        applyConnectionPhase('idle');
        setProbeMessage('');
        return;
      }
      autoConnectInFlightRef.current = true;
      applyConnectionPhase('searching');
      // A refused key is not a gateway that moved. Repainting the screen as a
      // search in progress erased the one line naming the key to change, and
      // then the cycle went and failed again to earn the ladder another try.
      if (!authFailureRef.current) {
        setProbeMessage('Looking for your gateway…');
        setLastError(null);
      }

      try {
        if (choice.kind === 'saved') {
          const saved = choice.gateway;
          // A connect the person started since this cycle began wins, unless it
          // is for the gateway this cycle is after.
          const stillChosen = () =>
            ownsConnectionChoice() &&
            (connectionIntentRef.current === intentAtStart || connectTargetIdRef.current === saved.id);
          const reach = async (gateway: GatewayProfile) => {
            if (autoRetryTimerRef.current) {
              clearTimeout(autoRetryTimerRef.current);
              autoRetryTimerRef.current = null;
              setAutoRetry(null);
            }
            await saveAppSettings({ lastSuccessfulUrl: gateway.url });
            if (!stillChosen()) return;
            setSettings((prev) => ({ ...prev, lastSuccessfulUrl: gateway.url }));
            await connectGateway(gateway);
          };
          setProbeMessage(`Reconnecting to ${gatewayName(saved)}…`);
          // OpenClaw gateways do not answer HTTP /health — connect directly.
          if (saved.kind === 'openclaw') {
            await connectGateway(saved);
            return;
          }
          const savedProbe = await probeSavedGateway(saved);
          if (!stillChosen()) return;
          if (savedProbe.ok) {
            const alternateIpv4 = reachableAlternateIpv4(savedProbe.url, saved);
            if (alternateIpv4.length) {
              const next = await upsertGateway({ ...saved, alternateIpv4 });
              setGateways(next);
              if (!stillChosen()) return;
              await reach({ ...saved, alternateIpv4 });
              return;
            }
            await reach(saved);
            return;
          }
          // A refusal is this Gate's answer, not an address that moved.
          const refused =
            authFailureRef.current ||
            relayStateOf(saved.url) === 'refused' ||
            savedProbe.status === 401 ||
            savedProbe.status === 403;
          for (const other of refused ? [] : choice.sameGate) {
            const otherProbe = await probeSavedGateway(other);
            if (!stillChosen()) return;
            if (!otherProbe.ok) continue;
            // It may have been removed while it was being probed.
            const roster = await loadGateways();
            if (!stillChosen()) return;
            if (!roster.some((item) => item.id === other.id)) continue;
            await reach(other);
            return;
          }
          applyConnectionPhase('failed');
          // A refused key already has its line, and it names the fix.
          if (!authFailureRef.current) {
            setProbeMessage(
              savedProbe.code === 'http-error'
                ? categorizeProbeError(savedProbe)
                : `${gatewayName(saved)} isn’t answering.`,
            );
          }
          scheduleAutoRetryRef.current(20000);
          return;
        }

        // Nothing is saved, so discovery may look anywhere.
        // Discovery's fixed window runs while the synchronously-known
        // high-priority URLs are probed, instead of before them: the first
        // byte is probed immediately and the beacons merge when the window
        // lands. `discovered` still flows to every downstream use below.
        const discoveryPromise = discoverForProbe();
        const earlyUrls = buildEarlyProbeUrls({
          platform: Platform.OS,
          lastSuccessfulUrl: appSettings.lastSuccessfulUrl,
        });
        const earlyResult =
          earlyUrls.length > 0
            ? await probeHighPriorityCandidates(
                earlyUrls,
                setProbeMessage,
                GATEWAY_PROBE_PARALLEL_TIMEOUT_MS,
              )
            : null;
        const discovered = await discoveryPromise;
        if (!ownsConnectionChoice()) return;

        // Kind-flagged beacons (OpenClaw over WS) skip HTTP probing entirely.
        const wsBeacon = discovered.find(
          (gateway) => gateway.kind === 'openclaw' || gateway.txt.transport === 'ws',
        );
        if (wsBeacon) {
          if (!ownsConnectionChoice()) return;
          setProbeMessage(`Connecting to ${gatewayName(wsBeacon)}…`);
          const created = createGatewayProfile({
            name: wsBeacon.name,
            url: wsBeacon.url,
            kind: 'openclaw',
            discoverySource: 'local',
          });
          // A gateway already saved under this URL is updated, never duplicated (profile-dedupe.ts).
          const { profile, gateways: next } = await addGatewayProfile(created);
          setGateways(next);
          if (!ownsConnectionChoice()) return;
          await saveAppSettings({ lastSuccessfulUrl: profile.url });
          if (!ownsConnectionChoice()) return;
          setSettings((prev) => ({ ...prev, lastSuccessfulUrl: profile.url }));
          await connectGateway(profile);
          return;
        }

        const highPriorityUrls = mergeDiscoveredProbeUrls(earlyUrls, discovered);

        let probeResult: Awaited<ReturnType<typeof probeHighPriorityCandidates>> =
          earlyResult;

        if (!probeResult?.ok && highPriorityUrls.length > 0) {
          probeResult = await probeHighPriorityCandidates(
            highPriorityUrls,
            setProbeMessage,
            GATEWAY_PROBE_PARALLEL_TIMEOUT_MS,
          );
          if (!ownsConnectionChoice()) return;
        }

        if (!probeResult?.ok) {
          const candidates = dropAlreadyWavedCandidates(
            buildGatewayCandidates({
              tailscaleHost: appSettings.tailscaleHost,
              configuredHosts: configuredGatewayHosts(),
              savedUrls: currentGateways.map((item) => item.url),
              discovered,
              lastSuccessfulUrl: appSettings.lastSuccessfulUrl,
              platform: Platform.OS,
            }),
            earlyUrls,
            highPriorityUrls,
          );

          if (candidates.length === 0) {
            applyConnectionPhase('failed');
            setProbeMessage('Add your gateway address to connect.');
            scheduleAutoRetryRef.current(30000);
            return;
          }

          probeResult = await probeGatewayCandidates(candidates, setProbeMessage, GATEWAY_PROBE_TIMEOUT_MS);
          if (!ownsConnectionChoice()) return;
        }

        if (!ownsConnectionChoice()) return;
        if (!probeResult?.ok) {
          applyConnectionPhase('failed');
          const hint = categorizeProbeError(probeResult) || (probeResult?.error ? `${probeResult.error}. ` : '');
          setProbeMessage(hint || 'Check that your gateway is running and reachable.');
          scheduleAutoRetryRef.current(20000);
          return;
        }

        if (!ownsConnectionChoice()) return;
        const gateway = await resolveGatewayForUrl(
          probeResult.url,
          appSettings,
          currentGateways,
          discovered,
          undefined,
          probeResult.hasManifest === false,
        );
        if (!ownsConnectionChoice()) return;
        const nextSettings = await saveAppSettings({ lastSuccessfulUrl: probeResult.url });
        if (!ownsConnectionChoice()) return;
        setSettings(nextSettings);
        if (!ownsConnectionChoice()) return;
        await connectGateway(gateway);
      } finally {
        // A superseded cycle must not release the guard its successor holds.
        if (autoConnectRunRef.current === run) autoConnectInFlightRef.current = false;
      }
    },
    [connectGateway, resolveGatewayForUrl, applyConnectionPhase],
  );

  const refreshGateways = useCallback(async () => {
    const [loaded, activeId] = await Promise.all([loadGateways(), loadActiveGatewayId()]);
    setGateways(loaded);
    if (!activeId) return;
    const active = loaded.find((item) => item.id === activeId) ?? null;
    setActiveGateway(active);
  }, []);

  const markOnboardingComplete = useCallback(async () => {
    const completedSettings = await saveAppSettings({ onboardingComplete: true, manualSetupPending: false });
    settingsRef.current = completedSettings;
    setSettings(completedSettings);
    explicitSetupPendingRef.current = false;
    setNeedsOnboarding(false);
  }, []);

  /**
   * Put a pairing that a relaunch found still pending back on screen.
   *
   * The saved profile has no device token because the Gate has only queued
   * this phone, so there is nothing to connect. Auto-connect would attach
   * anonymously, fail, and land on Chat telling the operator to pair again —
   * when the one useful thing is the approve instructions and the wait.
   */
  const restorePendingPairing = useCallback(
    (gateway: GatewayProfile, record: PendingPairingRecord) => {
      applyConnectionPhase('pairing');
      setPairingDetails({
        reason: 'not-paired',
        ...(record.requestId ? { requestId: record.requestId } : {}),
        remediationHint: APPROVE_ON_PC_HINT,
      });
      setNeedsOnboarding(true);
      // The identity the signed access request needs is resolved by the poll
      // below, on the first read that needs it — so an offline launch still
      // shows the instructions instead of failing into an error card.
      setPairingRecovery({ gateway, identity: null });
    },
    [applyConnectionPhase],
  );

  const bootstrap = useCallback(async () => {
    try {
      const [loadedSettings, repairedGateways, restoredQueueLoad, restoredRunsLoad, restoredPendingPairing] = await Promise.all([
        loadAppSettings(),
        // Saved duplicates of one gateway collapse to the profile that can
        // authenticate before anything connects (profile-dedupe.ts).
        repairDuplicateGateways(),
        loadOfflineQueueFromStore(),
        loadActivityRunsFromStore(),
        loadPendingPairing(),
      ]);
      const loadedGateways = repairedGateways.gateways;
      const activeId = repairedGateways.activeId;

      /**
       * The roster the connect fan-out leaves behind (AUTH-1), healed before
       * anything connects: this Gate saved a SECOND time under the address one
       * wave reached it on, with no key — and that copy is usually the ACTIVE
       * one, because it is the copy the connect picked, so it goes on winning
       * every wave and connecting anonymously. The profile that can
       * authenticate survives with its own id, URL, token and pins, the twin
       * fills only its gaps, and the saved active id follows — writes only when
       * something actually changed.
       */
      const healedRoster = mergeTokenlessTwinGateways(loadedGateways, activeId, {
        tailscaleHost: loadedSettings.tailscaleHost,
        cachedIpv4ByProfileId: await cachedManifestIpv4ByProfileId(loadedGateways),
        activeId,
      });
      if (healedRoster.changed) {
        await saveGateways(healedRoster.gateways);
        if (healedRoster.activeId) await saveActiveGatewayId(healedRoster.activeId);
      }
      const roster = healedRoster.gateways;
      const rosterActiveId = healedRoster.activeId;

      explicitSetupPendingRef.current = loadedSettings.manualSetupPending === true;
      setSettings(loadedSettings);
      setGateways(roster);
      offlineQueueRef.current = restoredQueueLoad.items;
      offlineQueueReadRef.current = restoredQueueLoad.read;
      publishLined();
      activityRunsReadRef.current = restoredRunsLoad.read;
      setActivityRuns(restoredRunsLoad.runs);
      // One sweep at mount: a run-progress notice posted by a process that was
      // killed while it ran is in the tray, and nothing this process has posted
      // can name it — the restored rows say which runs are still in flight, and
      // every other notice for a run that is not is retired here.
      void dismissStaleRunProgress(inFlightRunIds(restoredRunsLoad.runs));

      // Device identity powers pairing/access requests — surface it once. A
      // refusal settles failed with its cause so the card can name it and retry.
      void readDeviceIdentity().then(applyDeviceIdentityRead);

      const active = rosterActiveId ? (roster.find((item) => item.id === rosterActiveId) ?? null) : null;
      setActiveGateway(active);

      // A phone that was waiting for the PC's approval when the app closed:
      // the profile was saved without a device token and the pending record
      // survived, so this launch restores the approve state instead of
      // starting a connect the Gate will refuse.
      const pendingPairingGateway = restoredPendingPairing
        ? roster.find((item) => item.id === restoredPendingPairing.gatewayId) ?? null
        : null;
      const pendingPairing =
        restoredPendingPairing &&
        pendingPairingGateway &&
        !(pendingPairingGateway.token ?? '').trim()
          ? { gateway: pendingPairingGateway, record: restoredPendingPairing }
          : null;
      // A token on that profile, or a profile that is gone, means the pairing
      // is settled; the marker is stale and must not reopen the wait.
      if (restoredPendingPairing && !pendingPairing) void forgetPendingPairing();

      const onboardingNeeded =
        needsGatewayOnboarding({
          settings: loadedSettings,
          savedGatewayCount: roster.length,
        }) || pendingPairing !== null;
      setIsBootstrapped(true);

      if (!loadedSettings.autoConnect) {
        setNeedsOnboarding(onboardingNeeded);
        if (pendingPairing) {
          restorePendingPairing(pendingPairing.gateway, pendingPairing.record);
        } else {
          applyConnectionPhase('idle');
        }
        return;
      }

      setNeedsOnboarding(onboardingNeeded);

      if (pendingPairing) {
        // Nothing to connect: the Gate holds this phone in its pending list
        // and the poll inside the pairing sheet is what finishes the job.
        restorePendingPairing(pendingPairing.gateway, pendingPairing.record);
        return;
      }

      const bootstrapSetupAttempt = explicitSetupAttemptRef.current;
      void runAutoConnect(loadedSettings, roster, rosterActiveId)
        .then(async () => {
          if (
            onboardingNeeded &&
            explicitSetupAttemptRef.current === bootstrapSetupAttempt &&
            !explicitSetupInFlightRef.current &&
            statusRef.current === 'connected'
          ) {
            await markOnboardingComplete();
          }
        })
        .catch((error) => {
          if (
            explicitSetupAttemptRef.current !== bootstrapSetupAttempt ||
            explicitSetupInFlightRef.current
          ) {
            return;
          }
          applyConnectionPhase('failed');
          setNeedsOnboarding(onboardingNeeded);
          setProbeMessage(
            isGatewayAuthFailure(error)
              ? 'Gateway rejected the API key. Change it under Gateways.'
              : 'Auto-connect failed. Tap retry or check your gateway address.',
          );
          setLastError(error instanceof Error ? error.message : String(error));
          if (!isGatewayAuthFailure(error)) scheduleAutoRetryRef.current(18000);
        });
    } catch (error) {
      setIsBootstrapped(true);
      applyConnectionPhase('failed');
      setProbeMessage('Could not load saved gateway settings.');
      setLastError(error instanceof Error ? error.message : String(error));
      scheduleAutoRetryRef.current(30000);
    }
  }, [runAutoConnect, applyConnectionPhase, readDeviceIdentity, applyDeviceIdentityRead, markOnboardingComplete, restorePendingPairing]);

  useEffect(() => {
    if (bootstrapStartedRef.current) return;
    bootstrapStartedRef.current = true;
    void bootstrap();
    return () => clientRef.current?.disconnect();
  }, [bootstrap]);

  const addGateway = useCallback(
    async (
      input: {
        name: string;
        url: string;
        kind?: GatewayProfile['kind'];
        token?: string;
        bootstrapToken?: string;
        tlsFingerprint?: string;
        sessionKey?: string;
        sessionId?: string;
        agentId?: string;
        discoverySource?: GatewayProfile['discoverySource'];
        hostName?: string;
        gateId?: string;
      },
      options: { awaitingPairingApproval?: boolean } = {},
    ) => {
      const observed = input.tlsFingerprint?.trim() || undefined;
      const saved = (await loadGateways()).find(
        (item) => !item.parentId && gatewayIdentityKey(item.url) === gatewayIdentityKey(input.url),
      );
      const beacon = beaconFingerprintDecision(saved, observed);
      const created: GatewayProfile = {
        ...createGatewayProfile(beacon.kind === 'changed' ? { ...input, tlsFingerprint: undefined } : input),
        ...(input.hostName ? { hostName: input.hostName } : {}),
        ...(input.gateId ? { gateId: input.gateId } : {}),
      };
      // A gateway already saved under this URL is updated, never duplicated (profile-dedupe.ts).
      const { profile, gateways: next } = await addGatewayProfile(created);
      setGateways(next);
      // A different beacon fingerprint waits for the operator. The saved record
      // is kept, including a token this add just filled, and is not trusted.
      if (beacon.kind === 'changed' && saved) {
        updateTlsFingerprintChange({
          gateway: profile,
          previousFingerprint: beacon.previousFingerprint,
          observedFingerprint: beacon.observedFingerprint,
        });
      }

      // Adding a gateway IS completing onboarding: without this, a first-run
      // manual or deep-link add saved a profile yet left needsOnboarding set,
      // and AppBootstrap bounced the user from chat back to onboarding. The
      // derived tailnet host feeds future auto-connect candidate probing.
      //
      // The exception is a Gate that has only queued this phone for approval:
      // its device token does not exist yet, so onboarding stays open (and a
      // relaunch restores the approve instructions) until the PC approves and
      // the token is saved.
      const awaitingPairingApproval = options.awaitingPairingApproval === true;
      const completionPatch = {
        ...onboardingCompletionForAddedGateway(input.url, settingsRef.current),
        ...(awaitingPairingApproval
          ? { onboardingComplete: false, manualSetupPending: true }
          : { manualSetupPending: false }),
      };
      const nextSettings = await saveAppSettings(completionPatch);
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      explicitSetupPendingRef.current = false;
      setNeedsOnboarding(awaitingPairingApproval);
      if (!awaitingPairingApproval) void forgetPendingPairing();

      return profile;
    },
    [updateTlsFingerprintChange],
  );

  const gatewayRequest = useCallback(
    async <T,>(method: string, params: Record<string, unknown> = {}) => {
      const client = clientRef.current;
      if (!client || statusRef.current !== 'connected') throw new Error('Gateway not connected');
      return client.rpcRequest<T>(method, params);
    },
    [],
  );

  /**
   * Authenticated fetch against the connected gateway, for routes that are not
   * RPC — today the CLI run submission and its SSE event stream. Undefined when
   * the adapter has no such transport, so callers can degrade instead of guess.
   */
  // A multi-request operation cannot continue against the next PC.
  const fetchGateId = activeGateway?.id;
  const fetchToken = activeGateway?.token;
  const gatewayFetch = useCallback(
    async (path: string, init?: RequestInit) => {
      const client = clientRef.current;
      if (!client || statusRef.current !== 'connected') throw new Error('Gateway not connected');
      if (!fetchGateId || fetchGateId !== activeGatewayRef.current?.id || fetchToken !== activeGatewayRef.current?.token) {
        throw new Error('The connected PC changed.');
      }
      if (!client.authorizedFetch) {
        throw new Error('This gateway does not expose direct routes.');
      }
      return client.authorizedFetch(path, init);
    },
    [fetchGateId, fetchToken],
  );

  const pcAlerts = useMemo(() => {
    function bound() {
      const client = clientRef.current;
      if (statusRef.current !== 'connected' || clientGatewayIdRef.current !== fetchGateId ||
        fetchGateId !== activeGatewayRef.current?.id || fetchToken !== activeGatewayRef.current?.token) {
        throw new Error('The connected PC changed.');
      }
      if (!client?.alertClient) throw new GatewayHttpError('Not Found', 404);
      return client.alertClient(deviceIdRef.current);
    }
    return {
      readPcNow: async () => bound().readPcNow(),
      readAlertSettings: async () => bound().readAlertSettings(),
      saveAlertSettings: async (next: import('@/lib/alerts/alerts').NoticeSwitches) => bound().saveAlertSettings(next),
      setAlertFinished: async (key: string, on: boolean) => bound().setAlertFinished(key, on),
      setAlertAutoStart: async (on: boolean) => bound().setAlertAutoStart(on),
      saveBrief: async (next: import('@/lib/alerts/alerts').BriefChoice) => bound().saveBrief(next),
      readBrief: async (timezone: string) => bound().readBrief(timezone),
      startHermes: async (id: string) => bound().startHermes(id),
    };
  }, [fetchGateId, fetchToken]);

  const backends = useMemo(() => activeManifest?.backends ?? [], [activeManifest]);

  /**
   * Switching backend switches the whole conversation context — sessions, models
   * and tools all belong to that environment — so the current session is
   * released and history reloads from the new one.
   */
  const selectBackend = useCallback(
    (backendId: string | undefined) => {
      ++botOpenRequestRef.current;
      resetSessionSelector();
      // The ladder reloads a thread; this switch has left that thread for
      // another one, so nothing it still holds belongs on screen.
      clearInterruptedRecovery();
      const client = clientRef.current as (PortalClient & { setBackendId?: (id: string | undefined) => void }) | null;
      client?.setBackendId?.(backendId);
      client?.setBotId?.(undefined);
      client?.setSessionId(undefined);
      selectedBackendIdRef.current = backendId;
      selectedBotIdRef.current = undefined;
      setSelectedBackendId(backendId);
      setSelectedBotId(undefined);
      // The scope now belongs to this gateway's world, whoever asked for it.
      rememberScopeGateway(activeGatewayRef.current ?? activeGateway);
      setMessages([]);
      if (activeGateway) {
        // Restore the model last used in this backend, so a send after the
        // switch does not carry the previous backend's model id — and remember
        // the backend itself, so the next launch opens here rather than making
        // the operator pick it again. Drop the previous session pin: stored
        // is a reconnect pin, and leaving it would restore the old
        // environment's thread on the next connect.
        const restored = effectiveModel(activeGateway, backendId);
        const updated = {
          ...activeGateway,
          backendId,
          sessionId: undefined,
          ...(restored && restored !== activeGateway.model ? { model: restored } : {}),
        };
        setActiveGateway(updated);
        persistGateway(updated);
        void reloadHistoryFor(updated);
      }
    },
    [activeGateway, clearInterruptedRecovery, persistGateway, reloadHistoryFor, resetSessionSelector, rememberScopeGateway],
  );

  /**
   * Land a fresh connection on a usable backend without making the operator
   * go and find one.
   *
   * Every launch used to begin the same way: open Gate setup, tap the Hermes
   * chip, press Start on the CLI card, then go back to chat. None of it was a
   * decision — `selectedBackendId` simply began as undefined, and the setup
   * screen's `?? backends[0]` made claude-local LOOK selected while the
   * provider had nothing. This adopts the remembered backend (or the most
   * capable one) as soon as the manifest lands.
   *
   * Deliberately lighter than selectBackend: there is no thread to tear down
   * on first adoption, and clearing messages here would fight the history
   * reload the connect path is already running.
   *
   * The environment probe is not part of adoption. It fires whenever a
   * backend becomes the active one — first adoption (once selectedBackendId
   * lands), reconnect after the manifest re-lands, or an explicit switch —
   * so the setup card reads "ready" rather than staying "stopped" after
   * the first connect. Chat never needed it, so the probe is deferred and
   * its failure is named without blocking the connection.
   */
  useEffect(() => {
    if (!selectedBackendId && backends.length > 0) {
      const resolved = resolveDefaultBackend(backends, activeGatewayRef.current?.backendId);
      if (!resolved) return undefined;

      // Deferred a tick like every other loader here: writing state straight
      // from an effect body trips react-hooks/set-state-in-effect.
      const timer = setTimeout(() => {
        const client = clientRef.current as (PortalClient & { setBackendId?: (id?: string) => void }) | null;
        resetSessionSelector();
        client?.setBackendId?.(resolved);
        // The mirror is written here too, not only on the next commit: an
        // attach that installs a client mid-tick reads this ref to hand over the
        // scope, and adoption is how a first connect acquires one.
        selectedBackendIdRef.current = resolved;
        setSelectedBackendId(resolved);
        rememberScopeGateway(activeGatewayRef.current);

        const gateway = activeGatewayRef.current;
        if (gateway && gateway.backendId !== resolved) {
          const updated = { ...gateway, backendId: resolved };
          setActiveGateway(updated);
          persistGateway(updated);
        }

        // The connect path already loaded history, but it did so before this
        // backend existed — an unscoped /v1/sessions resolves to whichever
        // environment the Gate picks by capability (claude-local here), so the
        // thread would show one backend's sessions while sends went to another.
        // The session that load pinned was released by `resetSessionSelector`
        // above: it was resolved without this scope and may belong to another
        // environment. Reload so the thread re-resolves under the adopted
        // backend.
        if (gateway) void reloadHistoryFor(gateway);
      }, 0);
      return () => clearTimeout(timer);
    }

    const decision = decideEnvironmentProbe({
      backendId: selectedBackendId,
      lastProbedId: lastProbedBackendRef.current,
      backendsAvailable: backends.length > 0,
      connected: status === 'connected',
    });
    if (!decision.probeId) {
      lastProbedBackendRef.current = decision.lastProbedId;
      return undefined;
    }

    const probeId = decision.probeId;
    const timer = setTimeout(() => {
      lastProbedBackendRef.current = decision.lastProbedId;
      void probeEnvironmentLifecycle(gatewayRequest, probeId).then((result) => {
        if (!result.ok) setLastError(environmentProbeFailureText(probeId, result.error));
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [backends, gatewayRequest, persistGateway, reloadHistoryFor, selectedBackendId, status, resetSessionSelector, rememberScopeGateway]);


  const runAgentCommand = useCallback(
    async (command: string, options?: { onDelta?: (delta: string) => void }) => {
      const gateway = activeGateway;
      const client = clientRef.current;
      const trimmed = command.trim();
      // Pre-flight guard: a stale read only declines a retryable action.
      // Converting to statusRef or the connection reducer needs live-device
      // verification because it changes when this effect/callback re-runs.
      if (!trimmed || !gateway || !client || status !== 'connected') {
        throw new Error('Connect to a gateway first');
      }

      // Use the streaming chat endpoint; surface deltas when asked.
      const runId = createMessageId('cmd');
      activeRunIdRef.current = runId;

      // Cancelling a command has to reach the work: `cancelCommand` aborts
      // this ref, and a stream started without a signal could not be stopped
      // by it — the transcript said "cancelled" while the gateway kept working.
      const abortController = new AbortController();
      const previousController = abortControllerRef.current;
      abortControllerRef.current = abortController;
      liveControllersRef.current.add(abortController);

      try {
        let fullText = '';
        const messages = [{ role: 'user', content: trimmed }];
        // Only a kept effort is checked: a turn without one goes straight out.
        const effortOption = keptEffort(gateway, selectedBackendId, selectedBotId)
          ? await effortForTurn(gateway, selectedBackendId, selectedBotId)
          : {};
        await client.streamChat(
          messages,
          (delta) => {
            fullText += delta;
            options?.onDelta?.(delta);
          },
          {
            sessionId: sessionIdRef.current,
            ...resolveSendModel(gateway, selectedBackendId, selectedBotId),
            ...effortOption,
            providerId: selectedBotId ? undefined : gateway.providerId,
            signal: abortController.signal,
          },
        );
        return fullText;
      } catch (error) {
        // Cancelling is not a failure: re-throw it named, so the caller can
        // present the operator's stop as one (see `asCommandAbort`).
        if (isUserAbort(error, abortController.signal)) throw asCommandAbort(error);
        throw error;
      } finally {
        // Whatever still held the ref before this command owns it again — but
        // only while it is still ours, and only while that owner is still in
        // flight: a chat send that started meanwhile put its own controller
        // there (restoring over it would leave that turn unstoppable), and one
        // that had already unwound is dead, so the slot goes back to empty
        // rather than to a controller nothing can cancel. The run id is dropped
        // on the same terms.
        liveControllersRef.current.delete(abortController);
        if (abortControllerRef.current === abortController) {
          abortControllerRef.current =
            previousController && liveControllersRef.current.has(previousController)
              ? previousController
              : null;
        }
        if (activeRunIdRef.current === runId) activeRunIdRef.current = null;
      }
    },
    [activeGateway, status, selectedBackendId, selectedBotId],
  );

  const appendLocalMessage = useCallback(
    (
      role: ChatMessage['role'],
      text: string,
      command?: ChatMessage['command'],
      queued = false,
    ) => {
    const id = createMessageId(role === 'user' ? 'user' : 'cmd');
    const ts = Date.now();

    const msg: ChatMessage = { id, role, text, timestamp: ts, command, queued };
    setMessages((prev) => appendBounded(prev, msg));

    if (command?.input && activeGateway) {
      const sessionKey = activeGateway.sessionKey ?? sessionIdRef.current ?? 'default';
      const entry: CommandTranscriptEntry = {
        id,
        gatewayId: activeGateway.id,
        sessionKey,
        sessionId: sessionIdRef.current,
        input: command.input,
        title: command.title ?? readCommandLabel(command.input),
        status: (command.status as any) ?? 'running',
        summary: text,
        raw: command.raw,
        createdAt: ts,
        ephemeral: command.ephemeral ?? true,
      };
      void appendTranscript(activeGateway.id, sessionKey, entry).then((updated) => {
        setTranscripts(updated);
      }).catch(reportTranscriptWriteFailure);
    }

      return id;
    },
    [activeGateway],
  );

  /**
   * Park a line in the durable outbox. A reply typed on a bot-message notice
   * names the Bot Chat it was for, and that destination is stored with the
   * text: without it the flush would hand the operator's words to whichever
   * conversation the client holds when the connection returns. A composer line
   * names none, and a row with no destination flushes exactly as it always did.
   *
   * D8: a line that begins a run parks RUN-shaped, so the flush re-sends it
   * through the run dispatch and the result arrives through the notification
   * path a live run already settles — "the gateway is asleep" stops being an
   * error and becomes a deferred start. The shape never comes from the TEXT
   * at flush time (a chat line that begins `/run` is still chat); it is
   * decided here, once, at the moment the row is written.
   */
  const queueOfflineInput = useCallback(
    (text: string, destination?: OfflineQueueDestination) => {
      const gatewayId = activeGatewayRef.current?.id ?? '';
      const id = appendLocalMessage('user', text, undefined, true);
      const item: OfflineQueueItem = {
        id,
        text,
        gatewayId,
        createdAt: Date.now(),
        // The environment these words were typed under, recorded here rather
        // than read from the live selection at flush time: nothing about a
        // parked row carries a scope, so a `/run` (or `/model`, `/workflow`,
        // `/session`) went to whichever backend is selected by the time the
        // link returns. A destination that names its own backend wins over the
        // live selection — that is the scope those words belong to.
        backendId: destination?.backendId ?? selectedBackendIdRef.current,
        ...destination,
      };
      // No Bot anywhere means it was typed in Direct chat.
      if (!item.botId && !selectedBotIdRef.current) item.direct = true;
      // D8: the run shape rides the row ONLY when the parked words were a
      // run line — the Bot scope the composer held, so the flush re-runs it
      // exactly as it would have started live. A plain line (including a
      // reply that merely begins with `/run` as chat) carries no shape, and
      // the flag is ABSENT rather than false so no reader can mistake it.
      if (isRunSlashLine(text)) {
        item.run = { bot: selectedBotIdRef.current ?? undefined };
      } else {
        // A chat line owns its turn id from the moment it is parked. The Gate
        // keys a turn's journal by it, so a flush that was killed mid-send and
        // re-flushes this row gets the SAME turn back — a replay of the work
        // already running on the PC, not a second turn doing it again.
        item.turnId = createTurnId();
      }
      offlineQueueRef.current.push(item);
      persistOfflineQueue();
      setLastError(null);
    },
    [appendLocalMessage, persistOfflineQueue],
  );

  const updateLocalMessage = useCallback((id: string, patch: Partial<ChatMessage>) => {
    setMessages((prev) =>
      prev.map((message) =>
        message.id === id
          ? {
              ...message,
              ...patch,
              command: patch.command ? { ...message.command, ...patch.command } : message.command,
            }
          : message,
      ),
    );

    if (activeGateway) {
      const statusPatch: Partial<CommandTranscriptEntry> = {};
      if (patch.command?.status) statusPatch.status = patch.command.status as any;
      if (patch.text) statusPatch.summary = patch.text;
      if (patch.command?.raw) statusPatch.raw = patch.command.raw;
      if (Object.keys(statusPatch).length > 0) {
        if (commandStartTimeRef.current) {
          statusPatch.durationMs = Date.now() - commandStartTimeRef.current;
        }
        const sessionKey = activeGateway.sessionKey ?? sessionIdRef.current ?? 'default';
        void updateTranscript(activeGateway.id, sessionKey, id, statusPatch).then((updated) => {
          setTranscripts(updated);
        }).catch(reportTranscriptWriteFailure);
      }
    }
  }, [activeGateway]);

  // A PC already saved by relay, paired again: the same entry takes the new
  // room, key and token, so its chats and buttons stay with it.
  const replaceGatewayRoute = useCallback(
    async (id: string, route: Pick<GatewayProfile, 'url' | 'token' | 'kind' | 'hostName' | 'gateId'>) => {
      const current = (await loadGateways()).find((item) => item.id === id);
      if (!current) throw new Error('That PC is no longer saved.');
      const updated: GatewayProfile = {
        ...current,
        url: route.url,
        token: route.token,
        kind: route.kind ?? current.kind,
        hostName: route.hostName ?? current.hostName,
        gateId: route.gateId ?? current.gateId,
        discoverySource: 'relay',
      };
      const next = await upsertGateway(updated);
      setGateways(next);
      // The live client still dials the old room, and a connect for the chosen
      // PC would keep it: let it go first.
      if (activeGatewayRef.current?.id === id) {
        clientGenerationRef.current += 1;
        clientGenerationAbortRef.current.abort();
        clientGenerationAbortRef.current = new AbortController();
        cancelConnectedReads();
        clientRef.current?.disconnect();
        clientRef.current = null;
        activeGatewayRef.current = updated;
        setActiveGateway(updated);
        applyStatus('disconnected');
      }
      const oldKey = relayHostKey(current.url);
      if (oldKey && !next.some((item) => relayHostKey(item.url) === oldKey)) {
        await forgetRelayGate(current.url).catch(() => undefined);
      }
      const nextSettings = await saveAppSettings({ onboardingComplete: true, manualSetupPending: false });
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      explicitSetupPendingRef.current = false;
      setNeedsOnboarding(false);
      return updated;
    },
    [applyStatus, cancelConnectedReads],
  );

  // The PC's name and Gate id, asked once for each client that connects. A
  // Gate too old to answer is not asked again until the next connection.
  const gateWhoAskedRef = useRef(-1);
  const whoGatewayId = activeGateway?.id;
  useEffect(() => {
    if (status !== 'connected') return;
    const client = clientRef.current;
    const gateway = activeGatewayRef.current;
    const generation = clientGenerationRef.current;
    if (!client?.authorizedFetch || !gateway || clientGatewayIdRef.current !== gateway.id) return;
    if (gateWhoAskedRef.current === generation) return;
    gateWhoAskedRef.current = generation;
    void readGateWho(gateway.url, (path) => client.authorizedFetch!(path))
      .then(async (who) => {
        const current = activeGatewayRef.current;
        if (!who || clientGenerationRef.current !== generation || current?.id !== gateway.id) return;
        const updated = { ...current, ...who };
        if (updated.hostName === current.hostName && updated.gateId === current.gateId) return;
        activeGatewayRef.current = updated;
        setActiveGateway(updated);
        setGateways(await saveGateWho(gateway.id, who));
      })
      .catch(() => undefined);
    // A late manifest swaps in the client that can ask.
  }, [status, whoGatewayId, activeManifest]);

  const renameGateway = useCallback(async (id: string, name: string) => {
    const next = await renameStoredGateway(id, name);
    setGateways(next);
    const renamed = next.find((item) => item.id === id);
    const active = activeGatewayRef.current;
    if (!renamed || active?.id !== id) return;
    const updated = { ...active, name: renamed.name };
    activeGatewayRef.current = updated;
    setActiveGateway(updated);
  }, []);

  const deleteGateway = useCallback(async (id: string) => {
    const before = gateways;
    // A reconnect still out must not add the PC being removed back.
    if (activeGateway?.id === id || activeGateway?.parentId === id) supersedeAutoConnect();
    const next = await removeGateway(id);
    setGateways(next);

    // Transcripts are keyed by gateway id and outlive the profile otherwise.
    // The cascade can take child profiles with it, so clear everything that
    // disappeared rather than only the id we were handed. A session's labels
    // are keyed by the same gateway id and outlive it the same way, and so are
    // the last-known-good roster/session/model/history cache and the recent-Bot
    // shortcuts a deleted gateway donated to the launcher.
    const removedIds = new Set<string>([id]);
    for (const gateway of before) {
      if (!next.some((remaining) => remaining.id === gateway.id)) removedIds.add(gateway.id);
    }
    // Every store clear here is best-effort tidying, and one refusing store must
    // not skip the other four — or, worse, every teardown statement below,
    // which left the profile the operator had just deleted still wired up as
    // the active gateway (client pinned, session live) while the dashboard
    // reported the delete as failed. One batch, not five sequential round trips
    // through the same store, and a refusal settles rather than throws.
    await Promise.allSettled([
      Promise.all([...removedIds].map((removedId) => clearTranscriptsForGateway(removedId))),
      Promise.all([...removedIds].map((removedId) => clearSessionLabelsForGateway(removedId))),
      Promise.all([...removedIds].map((removedId) => clearCachedForGateway(removedId))),
      Promise.all([...removedIds].map((removedId) => clearRecentBotShortcutsForGateway(removedId))),
      Promise.all([...removedIds].map((removedId) => clearBotHomeForGateway(removedId))),
      Promise.all([...removedIds].map((removedId) => clearToolButtonsForGateway(removedId))),
      Promise.all([...removedIds].map((removedId) => clearLastSeen(removedId))),
      (async () => {
        const load = await loadOfflineQueueFromStore();
        if (!load.read) return;
        const owed = flushingOwedRef.current ?? [];
        offlineQueueRef.current = removeOfflineQueueItemsForGateways(
          mergeOfflineQueueItems(load.items, offlineQueueRef.current),
          removedIds,
        );
        if (flushingOwedRef.current) {
          for (const item of owed) {
            if (removedIds.has(item.gatewayId)) flushingOwedRef.current.delete(item);
          }
        }
        publishLined();
        await saveOfflineQueue(durableQueueRows(offlineQueueRef.current, flushingOwedRef.current ?? []));
      })(),
    ]);

    // The last used address goes with its PC, or the next search brings it back.
    const gone = before.find((item) => item.id === id);
    const lastUsed = settings.lastSuccessfulUrl;
    if (
      gone &&
      lastUsed &&
      gatewayIdentityKey(gone.url) === gatewayIdentityKey(lastUsed) &&
      !next.some((item) => gatewayIdentityKey(item.url) === gatewayIdentityKey(lastUsed))
    ) {
      setSettings((prev) => ({ ...prev, lastSuccessfulUrl: undefined }));
      await saveAppSettings({ lastSuccessfulUrl: undefined }).catch(() => undefined);
    }

    // This phone's key and socket for a relay Gate go with its last profile.
    const forgetRelayPairing = async () => {
      const removed = before.find((item) => item.id === id);
      const key = removed && !removed.parentId ? relayHostKey(removed.url) : null;
      if (!removed || !key) return;
      if (next.some((item) => !item.parentId && relayHostKey(item.url) === key)) return;
      // The profile is already gone; a store that refuses cannot bring it back.
      await forgetRelayGate(removed.url).catch(() => undefined);
    };

    // Cascade removes child profiles too — tear down if the active gateway
    // was the deleted parent or one of its children.
    const activeWasRemoved =
      activeGateway?.id === id || activeGateway?.parentId === id;
    if (!activeWasRemoved) {
      await forgetRelayPairing();
      // With nothing chosen, removing down to one PC leaves only that one.
      if (
        !activeGateway &&
        settings.autoConnect &&
        reconnectChoice({ gateways: before, activeId: null }).kind === 'choose' &&
        reconnectChoice({ gateways: next, activeId: null }).kind === 'saved'
      ) {
        void runAutoConnect(settings, next, null).catch(reportAutoConnectFailure);
      }
    } else {
      supersedeAutoConnect();
      // A refusal and a retry pace belonged to the gateway that is gone.
      markAuthRefused(false);
      authRejectedTokenRef.current = undefined;
      autoRetryFailureStreakRef.current = 0;
      setLastError(null);
      setProbeMessage('');
      clientGenerationRef.current += 1;
      clientGenerationAbortRef.current.abort();
      clientGenerationAbortRef.current = new AbortController();
      resetSessionSelector();
      if (autoRetryTimerRef.current) {
        clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
        setAutoRetry(null);
      }
      // Solution A4: the Gate forgets this device's token before the session
      // goes down — a removed profile must not keep receiving its pushes.
      // Started and raced against a short clock instead of awaited: an
      // unreachable Gate held the whole teardown for the request timeout while
      // the gateway the operator had just deleted still read as active.
      const leaving = clientRef.current;
      let deregistered: Promise<unknown> = Promise.resolve();
      // Work in flight is reading through the client this profile's going away
      // from: see abandonLiveTurn. It is the same teardown `disconnectGateway`
      // makes, and without it a run kept polling a client nothing would ever
      // answer and its approval card outlived the profile it belonged to.
      abandonLiveTurn();
      if (leaving && activeGateway?.kind === 'custom') {
        deregistered = Promise.race([
          deregisterWithGate(leaving),
          new Promise<void>((resolve) => setTimeout(resolve, DEREGISTER_TIMEOUT_MS)),
        ]).catch(() => {
          // Ignore: the profile is gone either way.
        });
      }
      leaving?.disconnect();
      clientRef.current = null;
      setHasBotManagement(false);
      setHasGroupRooms(false);
      setCanReadBotSessions(false);
      // No client is installed, so nothing claims the roster is unreadable:
      // back to "no evidence", where a disconnected roster waits.
      publishBotInventoryAvailable(true);
      setActiveGateway(null);
      setActiveHello(null);
      setActiveManifest(null);
      setLiveCapabilities(null);
      applyStatus('disconnected');
      setMessages([]);
      // The profile is already gone, so a refused pin write must not reject the
      // delete or skip the resume below: report it and carry on to the next
      // gateway exactly as `disconnectGateway` does for the same write.
      await saveActiveGatewayId(null).catch((error) => {
        setLastError(
          `Could not clear the active gateway: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
      applyConnectionPhase('idle');
      if (settings.autoConnect && next.length > 0) {
        void runAutoConnect(settings, next, null).catch(reportAutoConnectFailure);
      }
      // Over the relay the deregister needs the key and socket this forgets,
      // so it gets its chance first. Without it the PC keeps sending notices.
      if (isRelayUrl(activeGateway?.url ?? '')) await deregistered;
      await forgetRelayPairing();
    }
  }, [activeGateway, abandonLiveTurn, gateways, settings, runAutoConnect, applyStatus, applyConnectionPhase, resetSessionSelector, reportAutoConnectFailure, supersedeAutoConnect, markAuthRefused]);

  const disconnectGateway = useCallback(() => {
    // Supersede first: the client emits 'disconnected' synchronously, and the
    // stale handler would otherwise queue an auto-retry the user did not ask for.
    const leaving = clientRef.current;
    connectAskedRef.current = null;
    clientGenerationRef.current += 1;
    clientGenerationAbortRef.current.abort();
    clientGenerationAbortRef.current = new AbortController();
    resetSessionSelector();
    supersedeAutoConnect();
    if (autoRetryTimerRef.current) {
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
      setAutoRetry(null);
    }
    // Solution A4: a Gate this phone leaves must forget this device's push
    // token before its client is discarded, so a disconnected Gate cannot
    // keep notifying. Best-effort, like the delete path: the disconnect
    // happens either way, and an unreachable Gate is still disconnected.
    // The RPC goes out the HTTP transport, which disconnect does not cancel.
    if (leaving && activeGatewayRef.current?.kind === 'custom') {
      void deregisterWithGate(leaving).catch(() => undefined);
    }
    // A turn still streaming is reading through the client this call is throwing
    // away; the signal is the provider's, so it is stopped here.
    abandonLiveTurn();
    clientRef.current?.disconnect();
    clientRef.current = null;
    historyLoadedForRef.current = null;
    setActiveGateway(null);
    setActiveHello(null);
    setActiveManifest(null);
    applyStatus('disconnected');
    setHasBotManagement(false);
    setHasGroupRooms(false);
    setCanReadBotSessions(false);
    // See the retire teardown above: no client, so no "cannot inventory" claim.
    publishBotInventoryAvailable(true);
    setMessages([]);
    // The same hand-over `connectGateway` makes: the flag is given up here, and
    // the send still waiting on the client just discarded must not take it back.
    setIsSending(false);
    isSendingRef.current = false;
    sendingRunIdRef.current = null;
    applyConnectionPhase('idle');
    // The same cancellation the retire teardown makes: the default-model pin's
    // disposer is thrown away, so this is its only cancel, and the client it
    // would read is the one just discarded.
    cancelConnectedReads();
    // The same write the retire teardown makes, and refused the same way: this
    // is the operator's own disconnect, so the next cold start must not read a
    // pin back for a gateway they just left.
    void saveActiveGatewayId(null).catch((error) => {
      setLastError(`Could not clear the active gateway: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, [abandonLiveTurn, applyStatus, applyConnectionPhase, cancelConnectedReads, resetSessionSelector, supersedeAutoConnect]);

  const sendMessage = useCallback(
    async (
      text: string,
      existingMessageId?: string,
      source?: ChatInputSource,
      attachments?: ChatAttachment[],
      options?: {
        turnId?: string;
        onVoiceApproval?: (approval: import('@/lib/voice/voice-stream-protocol').VoiceApprovalFrame) => void;
        signal?: AbortSignal;
      },
    ): Promise<SendChatInputOutcome> => {
      const trimmed = text.trim();
      const files = attachments ?? [];
      // Whose words these are is read NOW, at send time, not from the closure
      // this callback was built in. A composer send and a call rebuild this
      // callback every render, but the outbox flush runs one loop across a Bot
      // open and a whole turn per row: the operator can switch CLI environment
      // or Bot while the loop is between rows, and the row must land in the
      // conversation that is selected when it goes out. A row that carries a
      // scope of its own still wins — the flush opens that Bot first, and the
      // ref it leaves behind is what this send then reads.
      //
      // The names are unchanged on purpose: the send-time scope is what every
      // expression below already meant, and this file's other long-lived
      // senders (`runTask`, `sendRunQueued`) read the same mirrors.
      const gateway = activeGatewayRef.current ?? activeGateway;
      const selectedBackendId = selectedBackendIdRef.current;
      const selectedBotId = selectedBotIdRef.current;
      const client = clientRef.current;
      // For the requests made after a wait: they stay addressed to where these
      // words were written, whatever the client is pointed at by then.
      const held = client ? holdScope(client) : client;
      // The chat these words are sent from, captured NOW: the reply's session
      // header can arrive after the operator has moved to another chat, and it
      // belongs to this one whichever surface is open by then (VS-124).
      const sentThread = { gatewayId: gateway?.id ?? '', botId: selectedBotId ?? undefined };
      // An image-only turn is valid: the guard must not require text.
      if ((!trimmed && files.length === 0) || !gateway || !client || isSending) return 'busy';

      // Named here so the line where the model changed can find this message.
      const messageId = existingMessageId ?? createMessageId('user');
      if (isHandsfreeCallSource(source)) {
        // A call turn is appended with the id the caller supplied: the ordinary
        // `messageId` branch only clears `queued` on a message that is already
        // in state (the offline-flush path), so passing a fresh id there would
        // send text that never renders. `addUserMessage` already accepts an
        // explicit id, so the turn appears exactly once and reply correlation
        // has a real anchor.
        setMessages((prev) => addUserMessage(prev, trimmed, messageId));
      } else if (existingMessageId) {
        setMessages((prev) =>
          // A queued line whose thread was opened for it is not on screen yet.
          prev.some((message) => message.id === existingMessageId)
            ? prev.map((message) =>
                message.id === existingMessageId ? { ...message, queued: false } : message,
              )
            : addUserMessage(prev, trimmed, existingMessageId),
        );
      } else {
        setMessages((prev) => addUserMessage(prev, trimmed, messageId, files));
      }
      setIsSending(true);
      isSendingRef.current = true;
      setLastError(null);
      // This send's own history read is the one that matters now: an armed
      // recovery ladder would reload underneath it.
      clearInterruptedRecovery();

      // This line's turn id, minted ONCE. The Gate keys a turn's journal by it, so
      // a resend of these words — an offline queue flush that was killed
      // mid-send — has to name the same one, or the agent does the work twice.
      // A queued line brings its own (`options.turnId`); a live send mints one.
      const runId = options?.turnId ?? createTurnId();
      activeRunIdRef.current = runId;
      sendingRunIdRef.current = runId;
      turnIdRef.current = null;
      // The turn id this send is the owner of, so its `finally` can leave a
      // later send's id alone.
      let ownTurnId: string | null = runId;
      // The session this turn runs in, captured for its change record: the Gate
      // may create one mid-turn, and the operator may move chats while it runs.
      // The record still belongs to the conversation the turn actually ran in.
      let turnSessionId: string | undefined = sessionIdRef.current;
      /**
       * Whether the GATE has the turn: its stream started, or it replayed the
       * turn this id already named. It is not the same fact as "the call
       * returned", and the outbox may only release a queued line once it is true.
       */
      let accepted = false;

      // Add streaming placeholder
      setMessages((prev) => addStreamingPlaceholder(prev, runId, runId));
      const reply: LiveReply = {
        scope: replyScope(),
        sessionId: turnSessionId,
        bubbles: addStreamingPlaceholder([], runId, runId),
        done: false,
      };
      liveRepliesRef.current.set(runId, reply);
      const writeReply = replyWriter(reply);
      // A line about this turn belongs in its conversation and no other.
      const note = (text: string) => {
        if (sameReplyScope(reply.scope, replyScope())) setMessages((prev) => appendSystemNote(prev, text));
      };

      // Declared outside the try so the catch can ask the signal itself
      // whether this failure was the user cancelling.
      const abortController = new AbortController();
      const voiceSignal = options?.signal;
      const abortVoiceSend = () => abortController.abort();
      if (voiceSignal?.aborted) abortVoiceSend();
      else voiceSignal?.addEventListener('abort', abortVoiceSend, { once: true });
      abortControllerRef.current = abortController;
      liveControllersRef.current.add(abortController);

      // Coalesce per-chunk `setMessages` to at most one per frame.
      // Before: each SSE `data:` line triggered its own state write and FlatList pass.
      // After: deltas are buffered and flushed once per RAF (≈60fps), so 100
      // rapid chunks coalesce to ~1-2 renders with identical final text.
      const batcher = createStreamBatcher({ runId, setMessages: writeReply });

      try {
        // Build bounded conversation context: last 20 real turns, no command payloads.
        const conversationMessages = [
          // Latest-committed via the ref mirror at the state declaration,
          // so this callback's identity stays stable across streamed frames.
          ...messagesRef.current
            .filter(
              (m) =>
                (m.role === 'user' || m.role === 'assistant')
                && !m.command
                && !m.queued
                // A failed turn's error notice is the app's copy, not model
                // output: sending it back as an assistant turn put words in the
                // model's mouth.
                && m.synthetic !== 'error'
                // An image-only user turn has no text but must still travel.
                && (m.text.trim() || (m.attachments?.length ?? 0) > 0),
            )
            .slice(-20)
            .map((m) => ({
              role: m.role,
              content: m.attachments?.length ? buildChatContent(m.text, m.attachments) : m.text,
            })),
          { role: 'user', content: buildChatContent(trimmed, files) },
        ];

        // A connect that could not read the session catalogue (Hermes still
        // booting after a host restart) leaves the thread sessionless, and
        // nothing retried it: chat still answered, statelessly, while a call
        // refused to start with "no chat session". Resolve it here, the same
        // way connect would have, so the first turn heals the thread.
        let sessionId = sessionIdRef.current;
        if (!sessionIdRef.current) {
          const outcome = await openSessionOnce(() =>
            resolveResumeSession(held!, effectiveModel(gateway, selectedBackendId, selectedBotId), { fresh: startsFresh() }),
          );
          const here = sameReplyScope(reply.scope, replyScope());
          if (outcome.sessionId && !sessionIdRef.current) {
            // Only onto the chat these words were sent from.
            if (here) {
              sessionIdRef.current = outcome.sessionId;
              setCurrentSessionId(outcome.sessionId);
            }
          }
          // Moved on: the session in front now is somebody else's.
          sessionId = here ? sessionIdRef.current : outcome.sessionId;
        }
        turnSessionId = sessionId;
        reply.sessionId = turnSessionId;

        // The line where this chat changed model is decided on the model that
        // actually goes out, so a waiting message typed before a pick carries
        // it once, in the same chat. It is recorded when the message is taken:
        // one that was refused or never arrived changed nothing, and a later
        // resend is the moment the PC knows. Nothing here is waited for.
        const sentModel = effectiveModel(gateway, selectedBackendId, selectedBotId);
        let noted = false;
        const noteModelChange = async (forSession: string | undefined) => {
          if (!forSession || noted) return;
          noted = true;
          const chatKey = { gatewayId: gateway.id, sessionId: forSession };
          // A chat whose earlier turns came from the host has no local
          // record of its first model; the Gate still lists the chat under it.
          void seedModelChangeLast(chatKey, sessionModelsRef.current.get(forSession) ?? undefined);
          const change = await noteSend(chatKey, sentModel, Date.now());
          // Another chat is open by now: this one draws its line when it is painted.
          if (!change || sessionIdRef.current !== forSession || !sameReplyScope(reply.scope, replyScope())) return;
          setMessages((prev) => insertModelChangeBefore(prev, change, messageId));
        };

        // Only a kept effort is checked: a turn without one goes straight out.
        const effortOption = keptEffort(gateway, selectedBackendId, selectedBotId)
          ? await effortForTurn(gateway, selectedBackendId, selectedBotId)
          : {};
        await held!.streamChat(
          conversationMessages,
          (delta) => {
            batcher.queueDelta(delta);
          },
          {
            sessionId,
            ...resolveSendModel(gateway, selectedBackendId, selectedBotId),
            ...effortOption,
            providerId: selectedBotId ? undefined : gateway.providerId,
            signal: abortController.signal,
            ...(isHandsfreeCallSource(source) ? { source: 'voice' as const } : {}),
            ...(options?.onVoiceApproval ? { onVoiceApproval: options.onVoiceApproval } : {}),
            // The id minted above, so this line is the same turn on every resend.
            turnId: runId,
            // The Gate took the turn. A queued line may leave the outbox now —
            // the work is the Gate's, whatever happens to this stream next.
            onAccepted: () => {
              accepted = true;
              void noteModelChange(turnSessionId);
            },
            onToolCall: (toolCall) => {
              batcher.queueTool(toolCall);
            },
            onReasoning: (reasoning: string) => {
              batcher.queueReasoning(reasoning);
            },
            onTelemetryWarning: (warning: string) => {
              note(warning);
            },
            // A gateway may answer with a model the operator did not choose —
            // Hermes falls through `fallback_providers` and says so only in
            // its runtime block. Saying nothing left the thread looking like
            // the pick had been honoured, so a swap is now on the record.
            onModelReport: (report) => {
              if (!shouldShowModelSubstitution(report, lastSubstitutionRef.current)) return;
              const substitution = modelSubstitutionNote(report);
              if (substitution) {
                lastSubstitutionRef.current = report;
                note(substitution);
              }
            },
            // The turn's own id, so Stop can name it to the Gate: a detached
            // turn keeps running after this phone stops listening.
            onTurnId: (turnId) => {
              ownTurnId = turnId;
              turnIdRef.current = turnId;
            },
            onSession: (sessionId) => {
              // A first send that had no session when the words went out still
              // needs its line keyed by the chat the Gate just opened.
              void noteModelChange(sessionId);
              // The turn's own session, even when this thread has already
              // pinned another: the change record keys on what ran.
              turnSessionId = sessionId;
              reply.sessionId = sessionId;
              // A turn sent without a session makes the Gate create one. Not
              // adopting its id left the phone holding no thread: the next turn
              // created another, and this one was only reachable by history.
              if (sessionIdRef.current) return;
              // Whose conversation this is was decided when the turn was sent,
              // not by whatever surface is open now. An operator who left the
              // chat mid-reply would otherwise pin this conversation onto the
              // chat they moved to; the id is kept for the chat it came from,
              // and that chat adopts it when it reopens.
              const openThread = currentThread();
              if (!openThread || adoptTurnSession({ sent: sentThread, open: openThread, sessionId }) === 'pin') {
                rememberThreadSession(sentThread, sessionId);
                return;
              }
              sessionIdRef.current = sessionId;
              setCurrentSessionId(sessionId);
              // What waits behind this reply belongs to the chat it just got.
              offlineQueueRef.current = offlineQueueRef.current.map((item) =>
                item.lined?.after === runId && !item.sessionId ? { ...item, sessionId } : item,
              );
              publishLined();
              // Pinning the client is not enough: connect copies stored onto
              // live before disconnect can rewrite it. Same persist as
              // createNewSession.
              const pinned = pinLiveSession({
                client,
                sessionId,
                profile: activeGatewayRef.current ?? undefined,
              });
              if (pinned && pinned !== activeGatewayRef.current) {
                activeGatewayRef.current = pinned;
                setActiveGateway(pinned);
                persistGateway(pinned);
              }
            },
          },
        );

        batcher.flush();
        // Mark as complete
        // The turn's tool arguments are live only here; write the change
        // record the row will read on its next mount. A finished turn with no
        // write-like call still saves an empty record, so "nothing changed"
        // is an answer rather than a store miss.
        writeReply((prev) => finalizeStreamingMessage(prev, runId), (next) => {
          void captureTurnChange({
            turnId: ownTurnId ?? runId,
            sessionId: turnSessionId ?? sessionIdRef.current,
            backendId: selectedBackendId ?? selectedBackendIdRef.current ?? gateway?.backendId,
            turnMessages: next,
            outcome: 'finished',
            store: getSharedTurnChangeStore(),
          });
        });
        setLastError(null);
        // A turn that completed on the pinned model is the strongest proof it
        // runs: drop any lock a previous failed turn recorded (the operator
        // may have re-pinned after the host gained the provider), mirroring
        // the record-on-failure arm below. Only re-persists when a lock was
        // actually held, so ordinary turns change nothing.
        {
          const sentModel = resolveSendModel(gateway, selectedBackendId, selectedBotId).model;
          const held = sentModel
            ? modelLockFor(activeGatewayRef.current?.modelLocks, sentModel)
            : undefined;
          if (held) {
            // Built on the profile as it is NOW: a turn can run for minutes,
            // and a pin or session the operator changed meanwhile must not be
            // reverted by this write.
            const next = {
              ...(activeGatewayRef.current ?? gateway),
              modelLocks: clearModelLockFn(activeGatewayRef.current?.modelLocks, sentModel!),
            };
            activeGatewayRef.current = next;
            setActiveGateway(next);
            persistGateway(next);
          }
        }
        // The reply is final and on screen, so the composer belongs to the
        // operator again. A handoff is delivery of this turn, not part of it: a
        // roster read plus one call per mentioned Bot can take seconds, and
        // holding `isSending` through them stood the next message down and left
        // the composer reading as busy after the answer had already landed.
        // Released through the same identity guard as the `finally`, so a send
        // that starts while a handoff is out keeps its own lock (PROV-6) and
        // this send's unwind cannot unlock it.
        if (sendingRunIdRef.current === runId) {
          sendingRunIdRef.current = null;
          setIsSending(false);
          isSendingRef.current = false;
        }
        // What was lined up behind this reply may go, now that it ended well.
        settleLinedRef.current(runId, !abortController.signal.aborted, turnSessionId);
        // Bot-to-bot handoff after a successful reply: deliver @mentions of
        // other bots on the roster. Failures here used to be swallowed — the
        // user believed the other bot received the handoff when it did not.
        // Every failure now surfaces as a system note in the thread.
        // A call transcript cannot start a second, unmarked turn via @mention.
        if (!isHandsfreeCallSource(source) && selectedBotId && client.handoffMention && client.listBots) {
          let roster: PublicBot[] = [];
          let rosterLoaded = true;
          try {
            roster = await client.listBots();
          } catch (error) {
            rosterLoaded = false;
            const detail = error instanceof Error ? error.message : String(error);
            note(rosterUnavailableNote(detail));
          }
          if (rosterLoaded) {
            const mentions = extractMentions(trimmed, roster.map((bot) => bot.id)).filter(
              (id) => id !== selectedBotId,
            );
            for (const toId of mentions) {
              try {
                await client.handoffMention({ fromId: selectedBotId, toId, text: trimmed });
              } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                note(handoffFailedNote(toId, detail));
              }
            }
          }
        }
        return 'sent';
      } catch (error) {
        // The desk has this chat open: nothing was taken, so the words stay
        // with the composer (or in the outbox) and the screen shows why.
        const atDesk = accepted ? null : deskRefusal(error);
        if (atDesk && turnSessionId) {
          batcher.cancel();
          setHeldSend({ sessionId: turnSessionId, state: atDesk });
          deskRefusedRef.current = turnSessionId;
          writeReply((prev) => prev.filter((bubble) => bubble.id !== `run-${runId}`));
          if (!existingMessageId) setMessages((prev) => prev.filter((message) => message.id !== messageId));
          return 'busy';
        }
        const message = error instanceof Error ? error.message : String(error);
        settleLinedRef.current(runId, false, turnSessionId);
        // Rejected speech belongs to call recovery, not to the message history
        // that a later typed turn could send back as its own authorized context.
        if (isHandsfreeCallSource(source) && !accepted && existingMessageId) {
          setMessages((prev) => prev.filter((message) => message.id !== existingMessageId));
        }
        // A turn whose whole answer is the upstream model-ID refusal makes the
        // pinned model unusable through Hermes (2026-09-16: omen-alpha under
        // opencode-go in a Bot's catalogue). Record the verdict on this
        // device so the picker shows the row locked and the pin repair can
        // read it; a model that never fails keeps no lock. Best-effort: the
        // record must never lose the failure already standing.
        const sentModel = resolveSendModel(gateway, selectedBackendId, selectedBotId).model;
        if (sentModel && upstreamModelRefusal(message)) {
          const updated = recordModelTurnFailure(
            activeGatewayRef.current?.modelLocks,
            { raw: message },
            { model: sentModel, profileId: gateway.id },
          );
          if (updated !== activeGatewayRef.current?.modelLocks) {
            // The same live base as the arm above: the profile this turn
            // started with is older than the operator's own edits.
            const next = { ...(activeGatewayRef.current ?? gateway), modelLocks: updated };
            activeGatewayRef.current = next;
            setActiveGateway(next);
            persistGateway(next);
          }
        }
        const aborted = isUserAbort(error, abortController.signal);
        if (aborted) {
          batcher.cancel();
          writeReply((prev) =>
            // Stop already settled this bubble and kept the text it had. The
            // removal an aborted turn gets must not run over the top of it —
            // and the bubble itself is the record, so a send starting in the
            // meantime cannot change the answer.
            prev.some((bubble) => bubble.id === `run-${runId}` && isStoppedTurn(bubble))
              ? prev
              : convertStreamError(prev, runId, message, true),
          );
          // The operator's own stop: the turn is over either way, so a queued
          // line must not be offered back as owed. A provider-initiated stop —
          // a gateway switch, Disconnect, deleted profile or re-attach — is not
          // the operator ending the turn: the phone left before the Gate had the
          // words, so the queued row stays owed, turn id and all, and the next
          // connection retries it.
          return providerAbortedControllersRef.current.has(abortController) ? 'failed' : 'sent';
        }
        if (isGateRestartFailure(error)) {
          // The Gate restarted under the turn (§3.5). That is an interruption
          // with a reason — not the red failure card, and never a finished half
          // answer — so the reason is the copy on the bubble and the journal
          // decides what the turn actually became.
          batcher.flush();
          writeReply((prev) => markInterrupted(prev, runId, interruptedTurnCopy('gate_restart')), (next) => {
            // Interrupted: only what streamed can license a record.
            void captureTurnChange({
              turnId: ownTurnId ?? runId,
              sessionId: turnSessionId ?? sessionIdRef.current,
              backendId: selectedBackendId ?? selectedBackendIdRef.current ?? gateway?.backendId,
              turnMessages: next,
              outcome: 'interrupted',
              store: getSharedTurnChangeStore(),
            });
          });
          setLastError(null);
          resumeRunningTurnsRef.current('interrupted', runId);
          return 'sent';
        }
        if (isConnectionError(error)) {
          batcher.flush();
          writeReply((prev) => markInterrupted(prev, runId, message), (next) => {
            // The stream may have already named a write-like call; that is
            // evidence, so it is saved. Nothing else is guessed for a turn whose
            // outcome is unknown.
            void captureTurnChange({
              turnId: ownTurnId ?? runId,
              sessionId: turnSessionId ?? sessionIdRef.current,
              backendId: selectedBackendId ?? selectedBackendIdRef.current ?? gateway?.backendId,
              turnMessages: next,
              outcome: 'interrupted',
              store: getSharedTurnChangeStore(),
            });
          });
          setLastError(message);
          // The Gate keeps a turn running once this phone stops listening, so
          // the answer may well land there without the phone ever seeing it
          // stream. Look for it — by turn id, for as long as it runs.
          resumeRunningTurnsRef.current('stream-error', runId);
          // Not accepted and not delivered either: the words are still owed,
          // which is the one case the outbox must not treat as sent.
          return accepted ? 'sent' : 'failed';
        }
        {
          // Desktop-parity failure state: when the Gate names the host state
          // (multiplex off, refused key, dead environment, spent budget), the
          // bubble shows verdict + fix instead of a raw exception dump. The
          // banner still gets the raw message for anyone who wants details.
          //
          // Not `cancel()`: deltas from the last frame may still be in the
          // batch, and they are text this turn already streamed. Dropping them
          // made a failure that arrived just after a chunk look like a turn
          // that never produced anything (VS-162). Flush first, then let
          // `convertStreamError` keep the reply and note the failure.
          batcher.flush();
          const shown = formatRunFailure(message) ?? message;
          const quota = quotaOfError(error);
          const sentWith = resolveSendModel(gateway, selectedBackendId, selectedBotId).model;
          writeReply((prev) =>
            convertStreamError(
              prev,
              runId,
              shown,
              false,
              quota ? { turnId: runId, ...quota, ...(sentWith ? { model: sentWith } : {}) } : undefined,
            ),
          );
          // A spent plan is no fault: its line and the plan sheet say it all.
          if (!quota) setLastError(message);
          // The Gate answered and refused, so this is a real refusal rather than
          // a line that never left: re-sending it would fail the same way. That
          // is only true when the Gate ANSWERED, though, and `accepted` is the
          // only evidence of that: a 5xx from a proxy in front of the Gate, or a
          // transport throw nothing can classify, leaves the words on this phone
          // — so a queued row stays owed rather than being reported as sent.
          return accepted ? 'sent' : 'failed';
        }
      } finally {
        voiceSignal?.removeEventListener('abort', abortVoiceSend);
        // On this send's own terms, like the two slots cleared below it. A send
        // whose flag was taken AWAY — a gateway switch and a disconnect hand it
        // on deliberately, so the operator can send on the gateway they moved to
        // — must not give it back: that stood the replacement turn down while it
        // streamed, the `isSending` guard then admitted a second send beside it,
        // and no reconcile could name the live turn.
        if (sendingRunIdRef.current === runId) {
          sendingRunIdRef.current = null;
          setIsSending(false);
          isSendingRef.current = false;
        }
        if (activeRunIdRef.current === runId) activeRunIdRef.current = null;
        closeReply(runId);
        // Only this send's own controller: an agent command parks its controller
        // in the same slot, and clearing it here would leave that command's
        // Cancel doing nothing. Dropping out of the live set is what lets that
        // command put the slot back to empty instead of to this dead one.
        liveControllersRef.current.delete(abortController);
        providerAbortedControllersRef.current.delete(abortController);
        if (abortControllerRef.current === abortController) {
          abortControllerRef.current = null;
        }
        // The turn id on the same terms: a second send in the same tick has its
        // own id in the slot, and clearing it here would leave Stop unable to
        // cancel that turn on the Gate.
        if (ownTurnId && turnIdRef.current === ownTurnId) turnIdRef.current = null;
      }
    },
    [
      activeGateway,
      clearInterruptedRecovery,
      currentThread,
      isSending,
      persistGateway,
      publishLined,
      rememberThreadSession,
      startsFresh,
    ],
  );

  /**
   * Release a recorded turn-failure lock the operator has dismissed — the
   * same fold `recordModelTurnFailure`'s answered arm takes, when the
   * operator clears it from the picker before a turn ever runs.
   */
  const clearDeviceModelLock = useCallback(
    (modelId: string) => {
      const gateway = activeGateway;
      if (!gateway || !modelId.trim()) return;
      const updated = clearModelLockFn(activeGatewayRef.current?.modelLocks, modelId.trim());
      if (updated === activeGatewayRef.current?.modelLocks) return;
      const next = { ...(activeGatewayRef.current ?? gateway), modelLocks: updated };
      activeGatewayRef.current = next;
      setActiveGateway(next);
      persistGateway(next);
    },
    [activeGateway, persistGateway],
  );

  const resolveRunApproval = useCallback((approved: boolean, feedback?: string, leave?: boolean) => {
    runApprovalResolverRef.current?.(approved, feedback, leave);
    runApprovalResolverRef.current = null;
    setRunApproval(null);
  }, [setRunApproval]);

  /**
   * D1: the Gate's inbox. The read settles three phases so the card can
   * tell them apart: `loading` while in flight, `ready` when a completed
   * read lands (rows or a genuinely empty list), `failed` with the caught
   * message when the Gate refuses — never a silent empty list that claims
   * nothing is waiting. `silent` keeps the current list on screen through the
   * read (the post-decision re-reads below and a batch's single closing read):
   * a `loading` flip there replaces rows the operator is still working through
   * with a skeleton, N times for N decisions.
   */
  const refreshPendingApprovals = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setPendingApprovalsState('loading');
    setPendingApprovalsError(null);
    try {
      const payload = await gatewayRequest<unknown>('approvals.pending', {});
      const rows = approvalRowsFromUnknown(payload);
      // A repeat read that learned nothing new keeps the same list: the timer
      // would otherwise hand every consumer of this provider a new array for
      // an unchanged inbox.
      setPendingApprovals((current) => (sameApprovalRows(current, rows) ? current : rows));
      setPendingApprovalsState('ready');
    } catch (caught) {
      // A refused read says nothing about what the Gate is still holding: the
      // single-threaded Gate busy with a run, a blip on the relayed link and a
      // read that raced a disconnect all land here. Emptying the inbox threw
      // away the approval the operator was halfway through deciding, and only
      // the next `connected` transition brought it back — which a link that
      // stays nominally connected never fires. Same rule as the roster read and
      // `applySessionListRead`: keep the rows and name the failure beside them.
      setPendingApprovalsError(caught instanceof Error ? caught.message : String(caught));
      setPendingApprovalsState('failed');
    }
  }, [gatewayRequest]);

  const supportsQuestions = capabilitySnapshot.rpcMethods?.includes('questions.pending') === true;

  const refreshPendingQuestions = useCallback(async () => {
    if (!supportsQuestions) return;
    const generation = clientGenerationRef.current;
    const gatewayId = activeGatewayRef.current?.id ?? null;
    try {
      const payload = await gatewayRequest<unknown>('questions.pending', {});
      // A read that lands after a disconnect or a switch belongs to the Gate we
      // already left; it must never put the previous Gateway's questions on screen.
      if (clientGenerationRef.current !== generation) return;
      if ((activeGatewayRef.current?.id ?? null) !== gatewayId) return;
      if (statusRef.current !== 'connected') return;
      const rows = parseQuestions(payload);
      setPendingQuestions((current) => (sameQuestions(current, rows) ? current : rows));
    } catch {
      // Keep the list already on screen; the next poll re-reads it.
    }
  }, [gatewayRequest, supportsQuestions]);

  const answerQuestion = useCallback(
    async (questionId: string, answer: QuestionAnswer) => {
      if (!supportsQuestions) throw new Error('This gateway does not offer agent questions.');
      try {
        await gatewayRequest('question.answer', { questionId, answer });
      } catch (caught) {
        if (isUnknownQuestionError(caught)) await refreshPendingQuestions();
        throw caught;
      }
      await refreshPendingQuestions();
    },
    [gatewayRequest, refreshPendingQuestions, supportsQuestions],
  );

  const declineQuestion = useCallback(
    async (questionId: string) => {
      if (!supportsQuestions) throw new Error('This gateway does not offer agent questions.');
      try {
        await gatewayRequest('question.decline', { questionId });
      } catch (caught) {
        if (isUnknownQuestionError(caught)) await refreshPendingQuestions();
        throw caught;
      }
      await refreshPendingQuestions();
    },
    [gatewayRequest, refreshPendingQuestions, supportsQuestions],
  );

  const decideApproval = useCallback(
    async (approvalId: string, decision: 'approve' | 'deny', options?: { refresh?: boolean }) => {
      setApprovalBusy(approvalId);
      try {
        await gatewayRequest(decision === 'approve' ? 'approval.approve' : 'approval.deny', { approvalId });
        // The history line names what was decided: the context rides along
        // from the row the operator actually saw in the inbox.
        const row = pendingApprovals.find((entry) => entry.approvalId === approvalId);
        await recordApprovalDecision({
          approvalId,
          botId: row?.botId,
          cls: row?.cls ?? 'unknown',
          decision,
          source: 'operator',
          at: Date.now(),
          operation: row?.operation,
          summary: row?.summary,
        });
        // Silent even for one row: the decision already moved this list, and a
        // skeleton flash between a tap and its result reads as the list failing.
        if (options?.refresh !== false) await refreshPendingApprovals({ silent: true });
      } finally {
        setApprovalBusy(null);
      }
    },
    [gatewayRequest, pendingApprovals, refreshPendingApprovals],
  );

  // A newly seen question posts one local notice while the app is backgrounded
  // (present refuses in the foreground). Once per questionId: repeated polls
  // re-list the same open question and must stay quiet.
  useEffect(() => {
    for (const question of pendingQuestions) {
      if (notifiedQuestionIdsRef.current.has(question.questionId)) continue;
      notifiedQuestionIdsRef.current.add(question.questionId);
      void notifyQuestionRequired(question);
    }
  }, [pendingQuestions]);

  // Questions belong to the active Gateway, so a switch clears them at once
  // rather than leaving the previous Gateway's card on screen while the new
  // connection settles.
  useEffect(() => {
    const gatewayId = activeGateway?.id ?? null;
    if (questionsGatewayRef.current === gatewayId) return;
    questionsGatewayRef.current = gatewayId;
    queueMicrotask(() => {
      setPendingQuestions((current) => (current.length === 0 ? current : []));
    });
  }, [activeGateway?.id]);

  // The Gate owns the list, so read it whenever a connection is live and drop
  // it the moment one is not: a stale pending row must never outread the Gate.
  //
  // The connect read alone is not enough. An approval the phone never asked
  // for — a Bot's own run, a cron — is raised at the Gate, and the Gate's
  // policy denies it unanswered after 120 s. No event on this connection names
  // it: the streams this client holds are per-turn, and a phone watching no
  // turn in particular carries nothing that would announce a new request. So
  // while the connection is live the inbox is read again at a bounded
  // interval, and the next read is armed only once the last one settled — a
  // Gate that is busy with a run is never asked twice over for the same list.
  // Questions are read on the same timer, and only when the Gate lists the
  // method in its capability table.
  useEffect(() => {
    // Deferred: the effect only schedules the read, so the setState inside it
    // never runs synchronously in the effect body (set-state-in-effect). A
    // disconnect empties the list; a live connection re-reads it.
    if (status !== 'connected') {
      queueMicrotask(() => {
        // There is no live Gate to confirm the inbox is empty. Keep this
        // distinct from a successful ready+empty read.
        setPendingApprovals([]);
        setPendingApprovalsError(null);
        setPendingApprovalsState('unavailable');
        setPendingQuestions((current) => (current.length === 0 ? current : []));
      });
      return undefined;
    }
    let live = true;
    let cancelRead: (() => void) | undefined;
    // The first read is what paints the inbox's loading state on connect.
    // Every later one is silent: the rows the operator is working through stay
    // on screen instead of being swapped for the skeleton every 15 s.
    let firstRead = true;
    const readInbox = () => {
      // Still off the transcript's back: this read answers on a turn the Gate
      // serves one request at a time. It is not part of the self-heal guard —
      // an approval the operator has not answered does not wait 60s to appear.
      void Promise.all([
        refreshPendingApprovals(firstRead ? undefined : { silent: true }),
        refreshPendingQuestions(),
      ]).finally(() => {
        firstRead = false;
        if (live) cancelRead = scheduleConnectedRead(CONNECTED_APPROVALS_REFRESH_MS, readInbox);
      });
    };
    cancelRead = scheduleConnectedRead(CONNECTED_APPROVALS_DELAY_MS, readInbox);
    return () => {
      live = false;
      cancelRead?.();
    };
  }, [status, refreshPendingApprovals, refreshPendingQuestions, scheduleConnectedRead]);

  // The poll above is the fallback, not the first word: the Gate already pushes
  // an approval notice to this phone the moment its card goes up, and while the
  // app is running that push is the live event which tells us a run we did not
  // open is now waiting. Reading the inbox on receipt is what makes the row and
  // its badge (the same `pendingApprovals` list, counted) appear immediately
  // instead of inside the 120 s auto-deny window or after a reconnect. A phone
  // whose push permission is off, or a Gate too old to relay approvals, still
  // has the timer above; a push for another Gateway is not this inbox's news.
  useEffect(() => {
    if (status !== 'connected') return undefined;
    const isCurrentGatewayPush = (gatewayKeyValue: unknown): boolean => {
      const gatewayKey = typeof gatewayKeyValue === 'string' ? gatewayKeyValue : undefined;
      const activeId = activeGatewayRef.current?.id;
      // A notice from another Gateway is not this inbox's news. Before the
      // profile ref has rendered on a cold connect, read anyway: the Gate in
      // front of us is the one the poll would ask.
      if (gatewayKey && activeId && gatewayKey !== activeId) return false;
      return statusRef.current === 'connected';
    };
    return subscribeToApprovalPushes(
      (push) => {
        if (!isCurrentGatewayPush(push.gatewayKey)) return;
        // Silent: the operator may already be reading the rows this push is
        // about, so the read must not replace them with the inbox's skeleton.
        void refreshPendingApprovals({ silent: true });
      },
      (push) => {
        if (!isCurrentGatewayPush(push.gatewayKey)) return;
        void refreshPendingQuestions();
      },
    );
  }, [status, refreshPendingApprovals, refreshPendingQuestions]);

  const runTask = useCallback(
    async (
      prompt: string,
      onEvent?: (event: { type: string; data?: Record<string, unknown>; timestamp?: number }) => void,
      onApprovalWaiting?: () => void,
    ) => {
      const client = clientRef.current;
      const gateway = activeGatewayRef.current;
      // Pre-flight guard: a stale read only declines a retryable action.
      // Converting to statusRef or the connection reducer needs live-device
      // verification because it changes when this effect/callback re-runs.
      if (
        !client ||
        !gateway ||
        status !== 'connected' ||
        !client.startRun ||
        !client.getRunStatus ||
        !client.streamRunEvents ||
        !client.resolveApproval
      ) {
        // A missing gateway/client or missing run methods is missing run
        // support; a trimmed method set while the endpoint exists — a
        // status flip — is a connection the operator can reconnect, never
        // a run API that stopped existing.
        if (client && gateway && status !== 'connected') {
          throw new Error('The gateway is not connected — reconnect, then run /run again.');
        }
        throw new Error('This gateway does not support agentic runs (the Hermes run API is required).');
      }
      const runCapable = client as unknown as RunCapableClient;

      // D5's pre-run decision: a known over-cap spend requires an explicit
      // one-run confirmation; unknown spend fails closed with a retry. A
      // refusal happens before the provisional Activity entry is written, so
      // a stopped run leaves no ghost.
      const budgetBotId = selectedBotIdRef.current;
      const readSessions = readBotSessionsRef.current;
      if (budgetBotId && canReadBotSessionsRef.current && readSessions) {
        const budgets = await loadBudgets();
        if (botBudget(budgets, gateway.id, budgetBotId) !== undefined) {
          const verdict = await checkBotBudget({
            budgets,
            gatewayId: gateway.id,
            botId: budgetBotId,
            readSpend: async () =>
              botSpendFromSessions(
                budgetBotId,
                await readSessions(budgetBotId, SESSION_SPEND_LIST_LIMIT),
              ),
          });
          if (!verdict.allowed) {
            const decision = await authorizeBudgetRun(verdict, async () => {
              const prompt = `${verdict.reason}\n\nRun this task once without changing the cap?`;
              if (Platform.OS === 'web') {
                return typeof window !== 'undefined' && window.confirm(prompt);
              }
              return await new Promise<boolean>((resolve) => {
                Alert.alert(
                  'Budget exceeded',
                  prompt,
                  [
                    { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                    { text: 'Run once', onPress: () => resolve(true) },
                  ],
                  { cancelable: true, onDismiss: () => resolve(false) },
                );
              });
            });
            if (!decision.allowed) throw new Error(verdict.reason);
          }
        }
      }

      const abortController = new AbortController();
      runAbortControllerRef.current?.abort();
      runAbortControllerRef.current = abortController;

      // Activity tracking: a provisional entry keyed by a local id until the
      // gateway returns the real run id (onStarted re-keys it). The entry also
      // remembers the Bot it was started for — the app's selected Bot scope at
      // creation, which is absent for configurable chat. Scorecards fold on it
      // (D3); no later mutation writes it, because a run cannot change Bot.
      // The gatewayId stamps the owning gateway so stop/replay can refuse
      // stale-owner actions when the operator has switched gateways.
      const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const startedAt = Date.now();
      const gatewayId = gateway.id;
      const patchRun = (runId: string, patch: Partial<ActivityRun>) => {
        patchActivityRuns((prev) => prev.map((run) => (run.id === runId ? { ...run, ...patch } : run)));
      };
      patchActivityRuns((prev) => [
        { id: localId, prompt, status: 'running', startedAt, events: [], botId: selectedBotIdRef.current, gatewayId },
        ...prev,
      ]);
      const trackedId = { current: localId };
      // The highest event sequence already folded into this row's preview. A
      // stream that re-opens mid-run makes the Gate replay from sequence 0, so
      // without this the Activity preview showed every replayed frame twice.
      // The mark carries its run id, so `onStarted` re-keying the row starts a
      // fresh counter without any extra bookkeeping.
      let previewSequence: RunEventSequenceMark | null = null;
      // The driver owns this row from the moment it exists, provisional id and
      // all: `onStarted` re-keys it, and until then the row the operator can
      // stop is the only name this driver has.
      activeRunTaskIdRef.current = localId;

      try {
        const outcome = await executeRun(runCapable, prompt, {
          sessionId: sessionIdRef.current,
          ...resolveSendModel(gateway, selectedBackendIdRef.current, selectedBotIdRef.current),
          signal: abortController.signal,
          onStarted: (runId) => {
            // The id this row carries RIGHT NOW, captured before the fold runs.
            // `patchActivityRuns` defers its fold to React's render pass, by
            // which time the line below has already pointed the ref at the new
            // run — so a fold that read `trackedId.current` matched nothing and
            // the row kept its provisional id for good. That id is the one the
            // Gate refuses to stop (`isLocalProvisionalRunId`), so "Stop run"
            // asked for nothing at all, and a finished run restored as
            // cancelled because the load only trusts `local-` to have ended.
            const from = trackedId.current;
            patchActivityRuns((prev) =>
              prev.map((run) => (run.id === from ? { ...run, id: runId } : run)),
            );
            trackedId.current = runId;
            activeRunTaskIdRef.current = runId;
          },
          onEvent: (event) => {
            const admitted = advanceRunEventSequence(
              previewSequence,
              trackedId.current,
              event.sequence,
            );
            previewSequence = admitted.mark;
            if (admitted.append) {
              const preview = runEventPreview(event);
              patchActivityRuns((prev) =>
                prev.map((run) =>
                  run.id === trackedId.current
                    ? { ...run, events: [...run.events, { type: event.type, preview, timestamp: event.timestamp }].slice(-ACTIVITY_EVENT_CAP) }
                    : run,
                ),
              );
            }
            onEvent?.({
              type: event.type,
              data: event.data,
              timestamp: event.timestamp,
            });
          },
          onApprovalRequired: async (runId, _prompt, approvalClass, detail, ask) => {
            // D1 policy: the class comes from the Gate, never the run prompt.
            // Only a read-only class for an opted-in Bot is auto-approved;
            // anything else — including an absent/unknown class — asks.
            const cls = normalizeApprovalClass(approvalClass);
            const policyBotId = selectedBotIdRef.current ?? undefined;
            const gatewayId = activeGatewayRef.current?.id ?? '';
            const policies = await loadApprovalPolicies();
            // A refused answer goes back to the person: the policy would only
            // send the same words again.
            if (!ask?.refusal && approvalPolicyDecision({ policies, gatewayId, botId: policyBotId, cls }).decision === 'approve') {
              void recordApprovalDecision({
                approvalId: runId,
                runId,
                botId: policyBotId,
                cls,
                decision: 'approve',
                source: 'policy',
                at: Date.now(),
                // The policy line names what it approved on the run's behalf.
                operation: prompt.slice(0, 160),
              });
              return { approved: true };
            }
            patchRun(trackedId.current, { status: 'waiting-approval' });
            setRunApproval({ runId, prompt, detail, ...ask });
            if (!ask?.refusal) {
              void notifyApprovalRequired(prompt, runId, activeGatewayRef.current?.id ?? '', ask?.requestKey);
              onApprovalWaiting?.();
            }
            return new Promise<{ approved: boolean; feedback?: string; leave?: boolean }>((resolve) => {
              const onAbort = () => {
                runApprovalResolverRef.current = null;
                // The run is being stopped, so the card must stop claiming it is
                // waiting. Leaving it up showed "Waiting for you" for a run that
                // was already gone, and its Approve/Deny silently dropped.
                setPendingRunApproval(null);
                resolve({ approved: false });
              };
              runApprovalResolverRef.current = (approved: boolean, feedback?: string, leave?: boolean) => {
                patchRun(trackedId.current, leave ? {} : { status: 'running', approved });
                abortController.signal.removeEventListener('abort', onAbort);
                resolve({ approved, feedback, ...(leave ? { leave } : {}) });
              };
              abortController.signal.addEventListener('abort', onAbort, { once: true });
            });
          },
        });

        patchRun(trackedId.current, {
          status: outcomeToActivityStatus(outcome),
          summary: (outcome.error ?? outcome.result ?? outcome.status ?? '').slice(0, 160) || undefined,
          finishedAt: Date.now(),
        });

        if (!outcome.cancelled) {
          const summary = (outcome.error ?? outcome.result ?? outcome.status ?? '').slice(0, 120);
          const status = outcomeToActivityStatus(outcome);
          void notifyRunComplete(
            status === 'complete'
              ? 'Run complete'
              : status === 'unresolved'
                ? 'Run unconfirmed'
                : 'Run finished',
            summary || outcome.status,
            trackedId.current,
          );
        }
        return outcome;
      } catch (error) {
        // A refused start (client.startRun threw before onStarted re-keyed
        // the provisional entry) must not strand a forever-Running ghost in
        // the In-flight filter: settle the tracked id through the same
        // patchRun a finished run uses, then rethrow so the sendChatInput
        // catch still names the refusal in chat. This also covers a throw
        // later in the drive (trackedId is the real id by then), which
        // stranded the same ghost for the same reason.
        const message = error instanceof Error ? error.message : String(error);
        const aborted = isUserAbort(error, abortController.signal);
        patchRun(trackedId.current, {
          // A run the operator stopped is cancelled, not failed — same
          // distinction the transcript and the chat bubble make.
          status: aborted ? 'cancelled' : 'failed',
          summary: message.slice(0, 160) || undefined,
          finishedAt: Date.now(),
        });
        if (aborted) throw asCommandAbort(error);
        throw error;
      } finally {
        // An approval belongs to the run that asked for it, and a driver that has
        // unwound can never be answered — the abort already resolved the promise
        // as denied and nil'd the resolver. The card outlived every exit from
        // here (Stop, Stop run, Cancel, a refused start, a disconnect) and named
        // a run whose row beside it read `cancelled`, with Approve on it doing
        // nothing at all. Cleared by run, so an overlapping run's own approval is
        // left up.
        if (pendingRunApprovalIdRef.current === trackedId.current) setRunApproval(null);
        // Only this driver's own slots. A run that displaced another one leaves
        // the displaced driver unwinding, and an unconditional clear here took
        // the newer driver's controller with it — so a Stop on the run actually
        // on screen then aborted nothing at all.
        if (runAbortControllerRef.current === abortController) {
          runAbortControllerRef.current = null;
        }
        if (activeRunTaskIdRef.current === trackedId.current) {
          activeRunTaskIdRef.current = null;
        }
      }
    },
    [patchActivityRuns, setRunApproval, status],
  );

  const stopActivityRun = useCallback(
    (runId: string) => {
      // Find the run to check its owning gateway.
      const runs = activityRunsRef.current;
      const run = runs.find((r) => r.id === runId);
      const activeGatewayId = activeGatewayRef.current?.id;

      // If the run has a gatewayId and it doesn't match the active gateway,
      // refuse honestly — we don't have the old gateway's client anymore.
      if (run?.gatewayId && run.gatewayId !== activeGatewayId) {
        const message = `This run belongs to another gateway (${run.gatewayId}). Reconnect to that gateway to stop it.`;
        patchActivityRuns((prev) =>
          prev.map((r) =>
            r.id === runId && (r.status === 'running' || r.status === 'waiting-approval')
              ? { ...r, status: 'failed', finishedAt: Date.now(), summary: message.slice(0, 160) }
              : r,
          ),
        );
        return;
      }

      // Abort the local driver (denies any pending approval, stops the stream) —
      // but only when it is the driver OF THIS RUN. The controller slot holds one
      // run, so stopping a row this phone is not driving aborted that other run's
      // driver while the Gate was asked to stop this row's: both stopped, and the
      // one the operator was watching read as cancelled because they tapped the
      // other card. A row with no driver of ours is stopped at the Gate alone.
      if (activeRunTaskIdRef.current === runId) abortAndClear(runAbortControllerRef);
      // Ask the gateway to stop the run server-side (best effort).
      void serverSideCancelForCommand(clientRef.current, runId);
      patchActivityRuns((prev) =>
        prev.map((run) =>
          run.id === runId && (run.status === 'running' || run.status === 'waiting-approval')
            ? { ...run, status: 'cancelled', finishedAt: Date.now() }
            : run,
        ),
      );
    },
    [patchActivityRuns],
  );

  /**
   * Drain a run's event stream from the connected gateway. Subscribes via
   * `client.streamRunEvents` and keeps the newest RUN_TRANSCRIPT_EVENT_CAP
   * frames so an 8 MiB Gate replay cannot sit in JS memory. Resolves with
   * those frames plus how many older ones were dropped. The `signal` lets
   * the caller cut a replay mid-stream when the sheet closes.
   *
   * Refuses to replay if the run's owning gateway is not the active one, since
   * we only hold a client for the current gateway.
   */
  const loadRunEvents = useCallback(
    async (runId: string, signal: AbortSignal): Promise<RunTranscriptPage> => {
      const run = activityRunsRef.current.find((r) => r.id === runId);
      const activeGatewayId = activeGatewayRef.current?.id;

      // If the run has a gatewayId and it doesn't match the active gateway,
      // refuse honestly — we don't have the old gateway's client.
      if (run?.gatewayId && run.gatewayId !== activeGatewayId) {
        throw new Error(`This run belongs to another gateway (${run.gatewayId}). Reconnect to that gateway to replay it.`);
      }

      const client = clientRef.current;
      if (!client || !client.streamRunEvents) {
        throw new Error('This gateway does not expose run events.');
      }
      const page: RunTranscriptPage = { events: [], omitted: 0 };
      await client.streamRunEvents(
        runId,
        (event) => {
          if (signal.aborted) return;
          pushRunTranscriptEvent(page, event);
        },
        signal,
      );
      return finishRunTranscript(page);
    },
    [],
  );

  const listBots = useCallback(async (): Promise<PublicBot[]> => {
    const client = clientRef.current;
    if (!client?.listBots) return [];
    // The client's own gateway, taken before the await: a switch names the new
    // gateway before the old client is gone, and can land mid-read.
    const gatewayId = clientGatewayIdRef.current;
    const read = client.readBots ? await client.readBots() : { bots: await client.listBots(), gaps: [] };
    let bots = read.bots;
    if (read.gaps.length > 0 && gatewayId) {
      const known =
        lastBotsRef.current.get(gatewayId) ??
        (await readCached<PublicBot[]>('roster', gatewayId, 'bots').catch(() => null))?.value ??
        [];
      bots = keepUnanswered(bots, known, read.gaps);
      markPartialRoster(bots);
    }
    if (gatewayId) lastBotsRef.current.set(gatewayId, withoutLastSeen(bots));
    // Every surface that draws a crest reads the fleet from here, so the
    // tones are assigned once across the whole team (no two Bots alike).
    registerCrestFleet(bots.map((bot) => bot.id));
    return bots;
  }, []);

  const workflowScope = useMemo(() => fetchGateId ? deviceScope({ id: fetchGateId, token: fetchToken }) : undefined,
    [fetchGateId, fetchToken]);
  const workflowTools = useWorkflowOwner({
    scope: workflowScope, gatewayId: fetchGateId, fetch: gatewayFetch, listBots,
  }, status === 'connected' && canAskBots(activeManifest), !!activeManifest?.capabilities?.freshSessions);
  const relatedWorkflows = workflowTools.workflows;
  const workflowAbort = useRef<AbortController | null>(null);

  // Keep the end-of-fan-out marker at the original deadline. Workflow
  // storage is local and now also serves Tools while disconnected.
  useEffect(() => {
    if (!activeGateway?.id || status !== 'connected') return undefined;
    return scheduleConnectedRead(CONNECTED_WORKFLOWS_DELAY_MS, () => {
      if (connectedFanOutDueRef.current) markConnectedFanOutRan();
    });
  }, [activeGateway?.id, status, scheduleConnectedRead, markConnectedFanOutRan]);

  const sendChatInput = useCallback(
    async (
      text: string,
      options?: {
        fromQueue?: boolean;
        messageId?: string;
        skills?: Skill[];
        botId?: string;
        direct?: boolean;
      sessionId?: string;
        source?: ChatInputSource;
        onVoiceApproval?: (approval: import('@/lib/voice/voice-stream-protocol').VoiceApprovalFrame) => void;
        signal?: AbortSignal;
        attachments?: ChatAttachment[];
        /**
         * The turn this line is sent as. A queued line brings the id it was
         * minted when it was parked, so every resend of those words is the same
         * turn on the Gate rather than a second one.
         */
        turnId?: string;
      },
    ) => {
      const trimmed = text.trim();
      if (!trimmed && (options?.attachments?.length ?? 0) === 0) return 'empty';
      const fromQueue = options?.fromQueue === true;
      const source = options?.source;
      const client = clientRef.current;
      // Retry on a line that is still waiting to be sent. The row owns the
      // words and their turn id: this send is that row's, never a second one.
      const waiting = !fromQueue && options?.messageId
        ? [...offlineQueueRef.current, ...(flushingOwedRef.current ?? [])].find(
            (item) => item.id === options.messageId && !isRunQueuedRow(item),
          )
        : undefined;

      if (isHandsfreeCallSource(source)) {
        // A call send is connected-only and never queued: the recovery layer
        // owns unsent speech, and a call that cannot reach its gateway answers
        // `offline` rather than parking words for later automatic delivery.
        const connected =
          status === 'connected' &&
          Boolean(activeGateway) &&
          Boolean(client) &&
          (options?.sessionId === undefined ||
            options.sessionId === (sessionIdRef.current ?? ''));
        const decision = decideCallSend({
          source,
          connected,
          busy: isSending || isCommandRunning,
        });
        if (decision === 'offline') return 'offline';
        if (decision === 'busy') return 'busy';
        // A call transcript is plain model text even if recognition produced a
        // leading slash; auto-sent speech must never dispatch a command. A call
        // is never a queued line, so it brings no turn id of its own — but what
        // the send reports still says whether the turn ever left this phone.
        return sendMessage(trimmed, options?.messageId, source, undefined, {
          onVoiceApproval: options?.onVoiceApproval,
          signal: options?.signal,
        });
      }

      // Pre-flight guard: a stale read only declines a retryable action.
      // Converting to statusRef or the connection reducer needs live-device
      // verification because it changes when this effect/callback re-runs.
      if (!fromQueue && (!activeGateway || !client || status !== 'connected')) {
        // A turn with photos cannot be parked. An outbox row carries the words
        // and nothing else, so queueing this one would deliver the sentence and
        // drop the images with nothing anywhere saying so — and the screen has
        // already handed its staged list over. Refusing leaves the send's
        // outcome honest, which is what lets the composer keep the pictures and
        // say they did not travel.
        if ((options?.attachments?.length ?? 0) > 0) return 'offline';
        if (/^\/workflow(?:\s|$)/i.test(trimmed)) return 'offline';
        if (!waiting) queueOfflineInput(trimmed, { botId: options?.botId, sessionId: options?.sessionId });
        // Written for Direct chat while a Bot was still selected here.
        const row = offlineQueueRef.current[offlineQueueRef.current.length - 1];
        if (options?.direct && row) {
          row.direct = true;
          persistOfflineQueue();
        }
        return 'queued';
      }

      if (!isSlashCommandInput(trimmed) || shouldPassthroughSkillSlash(trimmed, options?.skills ?? [])) {
        // What the send reports is what actually happened to the turn: the Gate
        // either took it (a replay of the same id counts) or it never left.
        // `sendChatInput` used to resolve 'sent' whatever happened, which is how
        // the outbox dropped a line whose send had not reached the Gate at all.
        deskRefusedRef.current = false;
        const outcome = await sendMessage(trimmed, options?.messageId, undefined, options?.attachments, {
          turnId: options?.turnId ?? waiting?.turnId,
        });
        if (waiting) {
          if (outcome === 'busy') return 'queued';
          if (queuedRowIsSent(outcome)) {
            offlineQueueRef.current = offlineQueueRef.current.filter((item) => item.id !== waiting.id);
            persistOfflineQueue();
          } else {
            setMessages((prev) =>
              prev.map((message) => (message.id === waiting.id ? { ...message, queued: true } : message)),
            );
          }
        }
        const scopedGatewayId = (activeGateway?.id ?? '').trim();
        const scopedBotId = (options?.botId ?? selectedBotIdRef.current ?? '').trim();
        if (scopedGatewayId && scopedBotId) {
          // The drawer’s glass is this Bot’s plan from here on.
          noteBotWritten(scopedGatewayId, scopedBotId);
          void recentBotShortcutRecorder
            .register(scopedGatewayId, scopedBotId)
            .catch(() => undefined);
        }
        // Refused because the desk has the chat: parking it would send it again
        // into the same refusal. The composer keeps the words.
        if (deskRefusedRef.current) return outcome;
        // A live turn holds the composer lock, so these words never left this
        // phone — and the caller (a notification quick reply, a resume, a
        // retry) reads nothing else off the answer. Parked instead: the durable
        // outbox exists for exactly this case, and a `busy` that stayed a
        // `busy` was a line the operator had typed, watched vanish, and never
        // saw again. A row the flush is sending keeps its own bookkeeping — it
        // ends the batch and goes back on the queue itself. A turn with photos
        // is not parked, for the same reason the offline branch above refuses
        // one: the row would carry the words and drop the images.
        if (outcome === 'busy' && !fromQueue && (options?.attachments?.length ?? 0) === 0) {
          queueOfflineInput(trimmed, { botId: options?.botId, sessionId: options?.sessionId });
          return 'queued';
        }
        return outcome;
      }

      const busySlash = decideBusySlash(trimmed, isCommandRunning, runningCommandLabel);
      if (busySlash.kind === 'busy') {
        // The guard still returns here: the note is feedback, never a second
        // concurrent command.
        appendLocalMessage('assistant', busySlash.note);
        return 'busy';
      }

      const commandLabel = readCommandLabel(trimmed);
      const matchingCmd = findConfirmableSlash(trimmed, dynamicCommands);
      const hasConfirmFlag = trimmed.includes('--confirm');

      const needsConfirmation =
        matchingCmd &&
        (matchingCmd.danger === 'write' || matchingCmd.danger === 'destructive') &&
        !hasConfirmFlag &&
        !confirmationBypassRef.current;

      if (needsConfirmation) {
        if (options?.messageId) {
          setMessages((prev) =>
            prev.map((message) =>
              message.id === options.messageId ? { ...message, queued: false } : message,
            ),
          );
          pendingConfirmationMessageIdRef.current = options.messageId;
        } else {
          pendingConfirmationMessageIdRef.current = appendLocalMessage('user', trimmed);
        }
        const preview = await buildActionPreview(trimmed, matchingCmd ?? null, commandLabel, gatewayRequest);
        setPendingConfirmation(preview);
        return 'confirmation';
      }

      // The sheet owns the line for the command it raises, so a plain command
      // shows it here and a resend leaves the one already on screen alone.
      if (!confirmationResendRef.current) {
        if (options?.messageId) {
          setMessages((prev) =>
            prev.map((message) =>
              message.id === options.messageId ? { ...message, queued: false } : message,
            ),
          );
        } else {
          appendLocalMessage('user', trimmed);
        }
      }

      commandStartTimeRef.current = Date.now();
      if (activeGateway) {
        void pushRecentCommand(activeGateway.id, trimmed).then(setRecentCommands);
      }
      const commandMessageId = appendLocalMessage('assistant', `Running ${commandLabel}...`, {
        input: trimmed,
        title: commandLabel,
        status: 'running',
        ephemeral: true,
      });
      setIsCommandRunning(true);
      setRunningCommandLabel(commandLabel);
      setLastError(null);
      // The client this command runs through, so a command cancelled by a
      // gateway switch (or disconnect, or a deleted profile) does not write its
      // "cancelled" transcript into the thread that replaced it.
      const commandGeneration = clientGenerationRef.current;
      // Declared before the `try`: the abort branch and the `finally` below read
      // both, and a `let`/`const` inside the `try` block is out of scope there
      // (a ReferenceError the first time any command settled).
      let streamedText = '';
      // One write per short interval, not one per delta: the buffer owns the
      // scheduled transcript/state write and the `write` below only ever
      // paints the latest full text. The completion and cancel paths settle
      // the tail explicitly, so the last delta is never lost and never
      // overwrites a final result that superseded it.
      const commandDelta = createCommandDeltaBuffer({
        write: (text) => {
          updateLocalMessage(commandMessageId, {
            text,
            command: { input: trimmed, title: commandLabel, status: 'running', ephemeral: true },
          });
        },
      });

      try {
        const client = clientRef.current;
        if (!client || statusRef.current !== 'connected') throw new Error('Gateway not connected');

        // Execute gateway slash command — stream agent-transport output live.
        const workflowCommand = /^\/workflow(?:\s|$)/i.test(trimmed);
        if (workflowCommand) await workflowTools.load();
        const stored = workflowTools.snapshot();
        const hiddenWorkflowIds = workflowCommand && activeGateway?.id
          ? new Set(await readMovedIds(workflowStorage, activeGateway.id))
          : undefined;
        const response = await executeGatewaySlashCommand(trimmed, {
          hello: activeHello,
          workflows: stored.workflows,
          hiddenWorkflowIds,
          runWorkflow: async (workflow, input) => {
            const controller = new AbortController();
            workflowAbort.current = controller;
            try {
              const onPhone = workflowRunTarget({
                automations: Boolean(activeManifest?.endpoints?.automations),
                phoneRunInProgress: phoneRunInProgress(stored.runs, workflow.id),
              }) === 'phone';
              if (onPhone) return await workflowTools.chat(workflow, input, controller.signal);
              const gatewayId = activeGateway?.id;
              if (!gatewayId) throw new Error('Gateway not connected');
              const routines = createAutomationClient(transportFromFetch(gatewayFetch));
              const done = await runWorkflowOnGate({
                workflow,
                text: input,
                client: routines,
                store: workflowStorage,
                gatewayId,
                signal: controller.signal,
                follow: true,
              });
              return done.reply ?? 'The routine did not finish.';
            } finally {
              if (workflowAbort.current === controller) workflowAbort.current = null;
            }
          },
          onWorkflowsChanged: stored.ready ? next => workflowTools.replace(stored.workflows, next) : undefined,
          workflowsUnavailable: stored.error,
          currentModel: activeGateway?.model,
          gatewayRequest,
          runAgentCommand,
          methods: capabilitySnapshot.methods,
          agentRunsStatus,
          dynamicCommands,
          messages: messagesRef.current,
          resetConversation: () => createNewSessionRef.current(),
          restoreSession: (sessionId) => selectSessionRef.current(sessionId),
          createNewSession: (title) => createNewSessionRef.current(title),
          // The live Session id, so `/session current` answers from the
          // Session the app actually has open instead of asking the Gateway
          // for a `sessions.current` method no Gateway dispatches. The ref
          // is live; the state mirror may be stale inside this closure.
          currentSessionId: sessionIdRef.current,
          // Already fetched by the chat screen and handed to sendChatInput; /help
          // renders it. Passing it beats re-fetching, which put a network
          // round-trip in front of every mistyped command.
          skills: options?.skills ?? [],
          runTask: (prompt, onEvent) =>
            runTask(prompt, onEvent, () => {
              streamedText = `${streamedText}\n⏳ Waiting for your approval…`.trim();
              // A note the operator must see now: queue + flush paints it in
              // the same tick instead of waiting for the next batch interval.
              commandDelta.queue(streamedText);
              commandDelta.flush();
            }),
          onAgentDelta: (delta) => {
            streamedText += delta;
            commandDelta.queue(streamedText);
          },
          // Hermes/Gate: /model set updates the profile the same way the picker does.
          // OpenClaw keeps config.patch via the slash path when setModelOverride is omitted
          // only if we always pass this — so only wire for non-openclaw kinds.
          setModelOverride:
            activeGateway?.kind === 'openclaw'
              ? undefined
              : async (modelId, providerId) => {
                  const gateway = activeGatewayRef.current;
                  if (!gateway) return;
                  const applied = applyModelOverride({
                    gateway,
                    modelId,
                    providerId,
                    selectedBackendId: selectedBackendIdRef.current,
                    selectedBotId: selectedBotIdRef.current,
                    hasSession: Boolean(sessionIdRef.current),
                  });
                  // Release the live session only where the chat cannot take
                  // the pick. Do not wipe the thread here — the slash
                  // confirmation still has to land on commandMessageId.
                  // Pinning the client is not enough: connect copies stored
                  // onto live before disconnect can rewrite it. Same persist
                  // as createNewSession.
                  let next = applied.gateway;
                  if (applied.releaseSession) {
                    sessionIdRef.current = undefined;
                    setCurrentSessionId(undefined);
                    freshChatScopeRef.current = replyScope();
                    const client = clientRef.current ?? { setSessionId: () => undefined };
                    const pinned = pinLiveSession({
                      client,
                      sessionId: undefined,
                      profile: applied.gateway,
                    });
                    if (pinned) next = pinned;
                  }
                  setActiveGateway(next);
                  if (next !== gateway) {
                    activeGatewayRef.current = next;
                  }
                  await upsertGateway(next).then(setGateways);
                  return { keptChat: !applied.releaseSession };
                },
        });
        if (clientGenerationRef.current !== commandGeneration) return 'cancelled';
        const duration = Date.now() - commandStartTimeRef.current;
        // The result supersedes any streamed preview still waiting: drop it so
        // a late scheduled write cannot paint old text over the final answer.
        commandDelta.cancel();
        updateLocalMessage(commandMessageId, {
          text: response.text,
          timestamp: Date.now(),
          command: {
            input: trimmed,
            title: response.title ?? commandLabel,
            raw: response.raw,
            status: 'complete',
            ephemeral: true,
          },
        });
        if (activeGateway) {
          const sessionKey = activeGateway.sessionKey ?? sessionIdRef.current ?? 'default';
          void updateTranscript(activeGateway.id, sessionKey, commandMessageId, {
            summary: response.text,
            raw: response.raw,
            status: 'complete',
            durationMs: duration,
            runId: response.runId,
          }).then((t) => setTranscripts(t)).catch(reportTranscriptWriteFailure);
        }
        return 'complete';
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Cancelling is not a failure. The operator pressed Cancel, so there is
        // nothing to report: no banner, no red Failed badge, and — the part
        // that used to be lost — no transcript status, so the 'cancelled' one
        // `cancelCommand` recorded is the record that stands. A status is the
        // only thing here that reaches the transcript, which is why the bubble's
        // is cleared rather than patched to another value.
        if (isUserAbort(error)) {
          // Whatever the command streamed is the operator's to keep: settle the
          // buffered tail first, so the status-only patch below cannot race a
          // scheduled write still holding the last deltas. Only an untouched
          // placeholder would still read as work in flight. A command whose
          // client was superseded — a gateway switch, a disconnect, a deleted
          // profile — must not write its "cancelled" entry back into the thread
          // that replaced it.
          commandDelta.flush();
          if (clientGenerationRef.current === commandGeneration) {
            // `messagesRef` trails the state queue and the flush above only
            // queued this frame's text; the local accumulator is the exact
            // stream, so it decides whether there is output worth keeping.
            updateLocalMessage(commandMessageId, {
              ...(!streamedText.trim() ? { text: `Cancelled: ${commandLabel}` } : {}),
              command: { input: trimmed, title: commandLabel, status: undefined, ephemeral: true },
            });
          }
          return 'cancelled';
        }
        setLastError(message);
        updateLocalMessage(commandMessageId, {
          text: `Command failed: ${message}`,
          command: { input: trimmed, title: commandLabel, status: 'error', ephemeral: true },
        });
        return 'error';
      } finally {
        commandDelta.cancel();
        setIsCommandRunning(false);
        setRunningCommandLabel(null);
        commandStartTimeRef.current = 0;
      }
    },
    [
      activeGateway,
      activeHello,
      appendLocalMessage,
      capabilitySnapshot.methods,
      agentRunsStatus,
      dynamicCommands,
      gatewayRequest,
      isCommandRunning,
      isSending,
      runningCommandLabel,
      runAgentCommand,
      runTask,
      sendMessage,
      status,
      updateLocalMessage,
      queueOfflineInput,
      recentBotShortcutRecorder,
      workflowTools,
      activeManifest,
      gatewayFetch,
      replyScope,
    ],
  );

  /**
   * The catalogue is read on CONNECT, not only when the picker is opened.
   *
   * `openModelPicker` used to be the only writer of `modelCatalog`, and the
   * composer's attach control is gated on what the catalogue declares about the
   * send model — so on a fresh session `modelCatalog` was `[]`, the lookup found
   * nothing, `supportsImageInput(undefined)` failed closed and the paperclip was
   * never rendered: a vision model that takes photos could not be given any
   * until the operator had opened a sheet they had not come for. The gate stays
   * exactly as strict — it is a catalogue nobody has read, not a model that
   * cannot see.
   *
   * `modelCatalogLoaded` is deliberately NOT set: the picker has still not heard
   * from this gateway, so its own loading copy and its refusal line stay honest
   * until it reads for itself.
   */
  useEffect(() => {
    if (status !== 'connected') return undefined;
    return scheduleConnectedRead(CONNECTED_MODELS_DELAY_MS, () => {
      if (!connectedFanOutDueRef.current) return;
      const client = clientRef.current;
      if (!client) return;
      void client
        .getModels()
        .then((models) => {
          // The client this read asked is the live one: a gateway switch, a
          // reconnect or a teardown since means another scope's answer.
          if (clientRef.current !== client) return;
          setModelCatalog(models);
        })
        .catch(() => undefined);
    });
  }, [status, scheduleConnectedRead]);

  /**
   * Same shape as openSessionSelector: show first, read after. Awaiting
   * `getModels()` before setting `visible` meant a tap on the model chip did
   * nothing until the catalog answered, and a read landing after the operator
   * dismissed the sheet re-opened it.
   *
   * A cached catalog stays on screen while the re-read runs, so the common
   * case (already opened once this session) is populated immediately.
   */
  const openModelPicker = useCallback(async (mode: 'default' | 'fallbacks' | 'agent', agentId?: string) => {
    const seq = modelReadSeqRef.current + 1;
    modelReadSeqRef.current = seq;
    const generation = clientGenerationRef.current;
    const isCurrent = () => clientGenerationRef.current === generation;
    /**
     * Set synchronously the moment THIS open's read settles, either way. The
     * sequence and generation checks cannot see a read landing — neither moves
     * when it does — so a remembered catalog whose `getItem` the native side
     * services last used to paint over the models the gateway had just
     * returned, or cover a refusal with a catalogue that reads as delivered.
     * A boolean owned by THIS open has no commit window.
     */
    let readSettled = false;
    setModelPicker({ visible: true, mode, agentId });
    // A fresh attempt drops the past refusal — reporting it before the new
    // read answers would be reporting the past as the present. The cached
    // catalog stays on screen while the re-read runs.
    setModelCatalogError(undefined);
    const client = clientRef.current;
    const cacheId = scopeCacheId(activeGatewayRef.current, selectedBotIdRef.current, selectedBackendIdRef.current);
    if (cacheId) {
      // Last-known-good first, so a Gate that is slow or down still lists the
      // models this scope really offered. `modelCatalogLoaded` stays false:
      // the sheet has not heard from the gateway, it has only remembered it —
      // and a remembered catalog never claims to be a delivered one, however
      // late it arrives.
      void readCached<unknown[]>('models', cacheId, 'catalog')
        .then((cached) => {
          if (readSettled || seq !== modelReadSeqRef.current || !isCurrent()) return;
          if (!cached) {
            // A cache miss with no client means no read is coming: settle the
            // empty list so the sheet says "No models found" rather than
            // reading as in-flight forever. A remembered catalog is left
            // unmarked on purpose — the gateway never delivered it.
            if (!client) {
              readSettled = true;
              setModelCatalogLoaded(true);
            }
            return;
          }
          setModelCatalog(cached.value);
        })
        .catch(() => undefined);
    }
    if (!client) {
      // With a cache id the read above settles (either the remembered rows or
      // the empty result). Without one there is nothing to wait for.
      if (!cacheId) {
        readSettled = true;
        setModelCatalogLoaded(true);
      }
      return;
    }
    try {
      const models = await client.getModels();
      if (seq !== modelReadSeqRef.current || !isCurrent()) return;
      readSettled = true;
      setModelCatalog(models);
      setModelCatalogError(undefined);
      setModelCatalogLoaded(true);
      if (cacheId) void writeCached('models', cacheId, 'catalog', models).catch(() => undefined);
    } catch (error) {
      if (seq !== modelReadSeqRef.current || !isCurrent()) return;
      readSettled = true;
      // The sheet used to read a refused catalog as "never reported".
      const message = error instanceof Error ? error.message : String(error);
      setModelCatalogError(message || 'Model catalog could not be read.');
      setModelCatalogLoaded(true);
    }
  }, []);

  const closeModelPicker = useCallback(() => {
    setModelPicker({ visible: false, mode: 'default' });
  }, []);

  /**
   * Show the sheet FIRST, then read.
   *
   * This used to await the session read and only then set `visible`, so a tap
   * produced nothing at all until the network answered — up to the transport's
   * 30s ceiling. Reported from device use: 10-11s of blank, then a sheet that
   * opened already saying "Sessions could not be read". Worse, the tail set
   * `visible: true` unconditionally, so a read landing after the operator
   * dismissed the sheet re-opened it several seconds later.
   *
   * Opening first fixes both: the sheet is on screen in one frame, and nothing
   * after the await can re-show it. `sessionReadSeqRef` drops a superseded read
   * so a slow first open cannot overwrite a faster second one.
   */
  const openSessionSelector = useCallback(async () => {
    const seq = ++sessionReadSeqRef.current;
    loadingOlderSessionsRef.current = false;
    setLoadingOlderSessions(false);
    setSessionListState(beginSessionListRead);
    setSessionSelector({ visible: true });
    const client = clientRef.current;
    // With no client there is no read that can supersede the paint, so the
    // identity check has nothing to guard: `clientRef` is nulled while
    // attaching, on disconnect and on teardown, and an operator who opens the
    // selector in one of those windows deserves the list this device remembers.
    const isCurrent = () => seq === sessionReadSeqRef.current && (client === null || clientRef.current === client);
    // Each open replaces any widened window or in-flight older page.
    sessionListLimitRef.current = SESSION_LIST_PAGE_SIZE;
    /**
     * Set synchronously the moment this open's read settles, either way, for
     * the same reason as the model picker's: neither the sequence nor the client
     * identity moves when a read lands, so a remembered page that arrived after
     * a REFUSAL used to convert "could not be read" into a loaded, untroubled
     * list of threads whose freshness nothing claimed.
     */
    let readSettled = false;
    // With no client and no remembered page nothing is reading this list, so it
    // must not keep claiming "The gateway is answering": settle it as a refusal
    // so the sheet names the truth and offers a retry.
    const settleUnreadableList = () => {
      setSessionListState((previous) =>
        previous.loaded || previous.failed ? previous : { sessions: [], loaded: false, failed: true },
      );
    };
    const cacheId = scopeCacheId(activeGatewayRef.current, selectedBotIdRef.current, selectedBackendIdRef.current);
    // One read of the remembered page, shared by the cached paint and the
    // no-client settle below: two reads of the same page would each be gated on
    // `readSettled` and the loser would be the one the operator sees.
    const cachedPage = cacheId
      ? readCached<HermesSession[]>('sessions', cacheId, 'page1').catch(() => null)
      : null;
    if (cachedPage) {
      // Last-known-good first: the newest page this scope really listed, so a
      // Gateway that is slow or refused still shows the threads the operator
      // had. A read that has landed owns the list — and a failed one keeps
      // `loaded: false` on purpose (`applySessionListRead`), so `failed` has to
      // be refused the same way `loaded` is.
      void cachedPage
        .then((cached) => {
          if (readSettled || !isCurrent()) return;
          if (!cached) {
            // The remembered page missed. Only the no-client path has no read
            // of its own to wait for, so only it settles here.
            if (!client) settleUnreadableList();
            return;
          }
          setSessionListState((previous) =>
            previous.loaded || previous.failed
              ? previous
              : { sessions: cached.value, loaded: true, failed: false },
          );
        })
        .catch(() => {
          if (!client) settleUnreadableList();
        });
    }
    if (!client) {
      // A cache id defers this to the read above; without one there is nothing
      // to wait for at all.
      if (!cacheId) settleUnreadableList();
      return;
    }
    // The gateway's own verdict about this page, held beside the rows:
    // `readSessionList` reports rows and success, and a page the Gate marked
    // `partial` is short on purpose — judging completeness by the row count alone
    // is what dropped the "Load older" control on the slowest reads.
    let page: SessionPage | undefined;
    await readSessionList(
      () => readSessionPage(client, SESSION_LIST_PAGE_SIZE).then((read) => {
        page = read;
        return read.sessions;
      }),
      isCurrent,
      (result) => {
        readSettled = true;
        setSessionListState((previous) => isCurrent() ? applySessionListRead(previous, result) : previous);
        if (result.ok) {
          setSessionListHasOlder(
            sessionListMayHaveOlder(result.sessions.length, SESSION_LIST_PAGE_SIZE, page?.partial),
          );
          if (cacheId) void writeCached('sessions', cacheId, 'page1', result.sessions).catch(() => undefined);
        }
      },
    );
  }, []);

  const loadOlderSessions = useCallback(async () => {
    const client = clientRef.current;
    if (!client || loadingOlderSessionsRef.current) return;
    const nextLimit = nextSessionListLimit(sessionListLimitRef.current);
    if (nextLimit <= sessionListLimitRef.current) {
      setSessionListHasOlder(false);
      return;
    }
    const seq = ++sessionReadSeqRef.current;
    const isCurrent = () => seq === sessionReadSeqRef.current && clientRef.current === client;
    loadingOlderSessionsRef.current = true;
    setLoadingOlderSessions(true);
    // As in the first page: the rows and the gateway's verdict travel together.
    let page: SessionPage | undefined;
    try {
      await readSessionList(
        () => readSessionPage(client, nextLimit).then((read) => {
          page = read;
          return read.sessions;
        }),
        isCurrent,
        (result) => {
          setSessionListState((previous) => isCurrent() ? applySessionListRead(previous, result) : previous);
          if (result.ok) {
            sessionListLimitRef.current = nextLimit;
            setSessionListHasOlder(
              sessionListMayHaveOlder(result.sessions.length, nextLimit, page?.partial),
            );
          }
        },
      );
    } finally {
      // Release the busy state when no newer read owns it. `isCurrent()` also
      // demands the client that started this read is still current, but a
      // reconnect replaces the client without anyone else clearing the guard —
      // the button then stayed "Loading older…" for the rest of the sheet's
      // life. The sequence alone is the ownership test: a newer open or paging
      // read has bumped it and will release the state itself.
      if (seq === sessionReadSeqRef.current) {
        loadingOlderSessionsRef.current = false;
        setLoadingOlderSessions(false);
      }
    }
  }, []);

  const closeSessionSelector = useCallback(() => {
    setSessionSelector({ visible: false });
  }, []);

  /** The Gate's answer to the last Stop, for a caller that must know it landed. */
  /** The last turn Stop named to the PC, and whether the PC heard it. */
  const lastStopRef = useRef<{ turnId: string; heard: Promise<boolean> } | undefined>(undefined);
  const askToStop = useCallback((turnId: string) => {
    const answer = Promise.resolve(clientRef.current?.cancelTurn?.(turnId));
    // A client with no cancel of its own answers nothing: there is no one to tell.
    lastStopRef.current = { turnId, heard: answer.then((told) => told !== false, () => false) };
    return lastStopRef.current;
  }, []);
  const stopStreaming = useCallback(async () => {
    setIsSending(false);
    isSendingRef.current = false;
    // Same hand-over a switch and a disconnect make: the next send has to
    // claim the owner. Leaving it held by the stopped turn left isSending
    // true after that send finished, and sendMessage answered busy.
    sendingRunIdRef.current = null;
    // Nothing of ours is in flight on the Gate any more, so a later reconcile
    // must not freeze a bubble Stop is about to settle.
    activeRunIdRef.current = null;

    // A detachable turn keeps running on the Gate once the phone stops
    // listening, so aborting the local fetch no longer stops the work: the
    // turn is cancelled server-side first. Fire-and-forget — an older Gate has
    // no cancel route and must not turn Stop into an error.
    const turnId = turnIdRef.current;
    if (turnId) askToStop(turnId);
    else lastStopRef.current = undefined;

    // A re-attached turn reads its journal on its own controller, so Stop has to
    // reach those as well — and the ladder must not re-attach what was just
    // stopped, or the turn this operator ended would come straight back.
    stopTurnFollow();

    // Abort the fetch controller — this stops the local stream; the adapter
    // (OpenClaw) additionally issues session.abort via the signal listener.
    abortAndClear(abortControllerRef);
    // Abort an in-flight agentic run (denies any pending approval).
    abortAndClear(runAbortControllerRef);

    // Keep the reply that was already on screen, finalized and marked stopped;
    // only a turn that streamed nothing at all leaves nothing behind. EVERY
    // placeholder is settled, the way the old filter removed every streaming
    // message — naming one run left any other orb wedged forever.
    setMessages((prev) => {
      const next = stopStreamedTurns(prev);
      for (const message of prev) {
        if (!message.streaming || !message.text.trim()) continue;
        const turnId = message.turnId
          ?? (message.id.startsWith('run-') ? message.id.slice('run-'.length) : undefined);
        const settled = next.find((candidate) => candidate.id === message.id);
        if (!turnId || !settled) continue;
        // A stop is not a finished turn: it saves only when the stream already
        // named a write-like call. An empty record would claim "nothing
        // changed" for work the operator cancelled mid-flight.
        void captureTurnChange({
          turnId,
          sessionId: sessionIdRef.current,
          backendId: selectedBackendIdRef.current,
          // A bubble keyed `run-${turnId}` may carry the id only in its key;
          // the collector reads the turn off the message, so name it there.
          turnMessages: [settled.turnId ? settled : { ...settled, turnId }],
          outcome: 'interrupted',
          store: getSharedTurnChangeStore(),
        });
      }
      return next;
    });
  }, [askToStop, stopTurnFollow]);

  const lineUpMessage = useCallback(
    (text: string) => {
      const words = text.trim();
      const gatewayId = activeGatewayRef.current?.id;
      // A command runs as it is typed or not at all; it is not parked as chat.
      if (!words || !gatewayId || words.startsWith('/')) return false;
      const after = isSendingRef.current ? (activeRunIdRef.current ?? undefined) : undefined;
      const botId = selectedBotIdRef.current ?? undefined;
      const sessionId = sessionIdRef.current;
      const backendId = selectedBackendIdRef.current;
      const waiting = offlineQueueRef.current.find(
        (item) =>
          item.lined &&
          !item.lined.tried &&
          item.gatewayId === gatewayId &&
          item.botId === botId &&
          item.sessionId === sessionId &&
          item.backendId === backendId,
      );
      // New words make it a new turn: the old id must not replay without them.
      const turnId = createTurnId();
      const lined = after ? { release: false, after } : { release: !isSendingRef.current };
      if (waiting) {
        offlineQueueRef.current = offlineQueueRef.current.map((item) =>
          item === waiting ? { ...item, text: `${item.text}\n${words}`, turnId, lined } : item,
        );
      } else {
        offlineQueueRef.current.push({
          id: `lined-${turnId}`,
          text: words,
          gatewayId,
          createdAt: Date.now(),
          turnId,
          lined,
          ...(botId ? { botId } : { direct: true }),
          ...(sessionId ? { sessionId } : {}),
          ...(backendId ? { backendId } : {}),
        });
      }
      persistOfflineQueue();
      return true;
    },
    [persistOfflineQueue],
  );

  const releaseWaiting = useCallback(
    (id: string, release: boolean) => {
      offlineQueueRef.current = offlineQueueRef.current.map((item) =>
        item.id === id && item.lined ? { ...item, lined: { release } } : item,
      );
      persistOfflineQueue();
    },
    [persistOfflineQueue],
  );

  const sendWaitingNow = useCallback(
    async (id: string) => {
      let stop = lastStopRef.current;
      if (isSendingRef.current) {
        // Stopped is not "ended well": it goes on the PC's word that it stopped.
        releaseWaiting(id, false);
        await stopStreaming();
        stop = lastStopRef.current;
      } else if (stop && !(await stop.heard)) {
        stop = askToStop(stop.turnId);
      }
      if (stop && !(await stop.heard)) {
        setLastError('The reply may still be running on your PC. Your message is waiting.');
        return;
      }
      releaseWaiting(id, true);
    },
    [askToStop, releaseWaiting, stopStreaming],
  );

  const removeWaitingMessage = useCallback(
    (id: string) => {
      const row = offlineQueueRef.current.find((item) => item.id === id && item.lined);
      if (!row) return undefined;
      offlineQueueRef.current = offlineQueueRef.current.filter((item) => item !== row);
      persistOfflineQueue();
      return row.text;
    },
    [persistOfflineQueue],
  );

  // Kept from the last client seen: it is asked for when there is none.
  const holdsTurnsRef = useRef(false);
  const gateHoldsTurns = useCallback(() => {
    const client = clientRef.current;
    if (client) holdsTurnsRef.current = Boolean(client.listTurns) && !client.turnsUnsupported;
    return holdsTurnsRef.current;
  }, []);

  const activeGatewayId = activeGateway?.id;
  const waitingMessage = useMemo(() => {
    const row = linedRows.find(
      (item) =>
        item.gatewayId === activeGatewayId &&
        item.botId === (selectedBotId ?? undefined) &&
        item.sessionId === currentSessionId &&
        item.backendId === selectedBackendId,
    );
    return row ? { id: row.id, text: row.text, sends: row.lined?.release } : undefined;
  }, [activeGatewayId, currentSessionId, linedRows, selectedBackendId, selectedBotId]);

  const reloadHistory = useCallback(async () => {
    if (!activeGateway) return;
    await reloadHistoryFor(activeGateway);
  }, [activeGateway, reloadHistoryFor]);

  const setupFromPcAddress = useCallback(
    async (pcAddress: string, token?: string): Promise<PcAddressSetupResult> => {
      const host = normalizePcAddress(pcAddress);
      if (!host) throw new Error('Enter your gateway address');

      const setupAttempt = ++explicitSetupAttemptRef.current;
      setPendingGatewayAddressUpdate(null);
      connectionIntentRef.current += 1;
      explicitSetupInFlightRef.current = true;
      explicitSetupPendingRef.current = true;

      // An explicit address supersedes a cold automatic attach that has not
      // connected yet. Reuse attachClient's generation teardown so its late
      // callbacks and reads cannot become the active client. A connected saved
      // setup stays live while the manual address is checked.
      const client = clientRef.current;
      const hasLiveConnection = statusRef.current === 'connected' || client?.connectionStatus === 'connected';
      if (!hasLiveConnection && (client || pendingActiveGatewayPinRef.current)) {
        const pendingPin = pendingActiveGatewayPinRef.current;
        clientGenerationRef.current += 1;
        clientGenerationAbortRef.current.abort();
        clientGenerationAbortRef.current = new AbortController();
        cancelConnectedReads();
        client?.disconnect();
        if (clientRef.current === client) clientRef.current = null;
        if (pendingPin && activeGatewayRef.current?.id === pendingPin.gatewayId) {
          setActiveGateway(pendingPin.previousGateway);
        }
        applyStatus('disconnected');
      }
      if (autoRetryTimerRef.current) {
        clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
        setAutoRetry(null);
      }

      return (async (): Promise<PcAddressSetupResult> => {

      // This explicit attempt must report its own TLS decision, not a change
      // left over from a previous connection attempt — including a write that
      // is still in flight for the old one.
      tlsApprovalAttemptRef.current = null;
      updateTlsFingerprintChange(null);
      setProbeMessage('');

      const pcName = friendlyPcName(host);
      const nextSettings = await saveAppSettings({
        tailscaleHost: host,
        pcName,
        autoConnect: true,
        manualSetupPending: true,
      });
      settingsRef.current = nextSettings;
      setSettings(nextSettings);

      // Manual setup must stay on the address the operator entered. Discovery,
      // saved profiles, and configured hosts are not fallback destinations for
      // a key the operator supplied for this one host.
      const explicitCandidates = buildExplicitHostCandidates(host);

      applyConnectionPhase('searching');

      let probeResult = await probeHighPriorityCandidates(
        explicitCandidates,
        setProbeMessage,
        GATEWAY_PROBE_PARALLEL_TIMEOUT_MS,
      );

      if (!probeResult?.ok) {
        // The first wave tried every current explicit-host candidate; retain
        // a serial tail for future candidate lists without retrying that wave.
        probeResult = await probeGatewayCandidates(
          explicitCandidates.slice(HIGH_PRIORITY_WAVE_SIZE),
          setProbeMessage,
          GATEWAY_PROBE_TIMEOUT_MS,
        );
      }
      if (!probeResult?.ok) {
        applyConnectionPhase('failed');
        const diagnostic = explicitCandidates.length > 0
          ? await probeGatewayUrl(explicitCandidates[0], 1800)
          : null;
        const refused =
          diagnostic && !diagnostic.ok &&
          /econnrefused|connection refused|actively refused/i.test(diagnostic.error);
        if (refused) {
          const message = `Versutus isn't running on ${pcName}. Start the Gate on your PC, then retry.`;
          setProbeMessage(message);
          return { kind: 'unreachable', message };
        }
        // A browser cannot tell an origin denial from an unreachable host, so
        // the web copy names this page's origin; the probe classifier's
        // network line is native-only.
        const web = Platform.OS === 'web';
        const hint = web
          ? ''
          : categorizeProbeError(probeResult) || (probeResult?.error ? `${probeResult.error}. ` : '');
        setProbeMessage(savedAddressUnreachableCopy({ web, origin: currentWebOrigin(), address: host, hint }));
        return { kind: 'unreachable' };
      }

      // Reuse only a profile at the exact URL that answered the explicit
      // probe. A hostname alias or cached-IP match must not redirect the
      // entered key to a different saved URL.
      const exactUrlGateways = gateways.filter((item) => item.url === probeResult.url);
      const addressMatch = matchSavedGateway(probeResult.url, gateways, {
        tailscaleHost: nextSettings.tailscaleHost,
        cachedIpv4ByProfileId: await cachedManifestIpv4ByProfileId(gateways),
        activeId: activeGatewayRef.current?.id ?? null,
      });
      if (
        addressMatch &&
        addressMatch.url !== probeResult.url &&
        /\.ts\.net(?:[:/]|$)/i.test(addressMatch.url)
      ) {
        // A saved MagicDNS profile is an explicit same-PC anchor. Offer the
        // reachable address without rewriting its URL until the operator taps.
        setPendingGatewayAddressUpdate({ gateway: addressMatch, address: probeResult.url });
        return {
          kind: 'new-address',
          gatewayName: gatewayName(addressMatch),
          address: probeResult.url,
        };
      }
      /** The key came from the Gate's pairing, not from the keyboard. */
      let paired = false;
      // Pairing is only for a phone with no key: a typed key goes straight to
      // the connect, and no anonymous identity read may run ahead of it.
      const wantsPairing = !(token ?? '').trim();
      const discoveredIdentity = wantsPairing
        ? await identifyGateway({
            baseUrl: probeResult.url,
            timeoutMs: 10_000,
          })
        : null;
      if (
        discoveredIdentity &&
        discoveredIdentity.kind === 'custom' &&
        discoveredIdentity.manifest?.auth?.grantPath &&
        !(token ?? '').trim()
      ) {
        const access = await requestGatewayAccess({
          baseUrl: probeResult.url,
          identity: discoveredIdentity,
        });
        if (access.status === 'pending-approval') {
          const pendingGateway = await addGateway(
            {
              name: pcName,
              url: probeResult.url,
              kind: 'custom',
              discoverySource: host.toLowerCase().endsWith('.ts.net') ? 'tailscale' : 'manual',
            },
            // The Gate has queued this phone: no device token exists yet, so
            // this add must not close onboarding.
            { awaitingPairingApproval: true },
          );
          await rememberPendingPairing({
            gatewayId: pendingGateway.id,
            url: pendingGateway.url,
            ...(access.requestId ? { requestId: access.requestId } : {}),
          });
          setPairingDetails({
            reason: 'not-paired',
            requestId: access.requestId,
            remediationHint: APPROVE_ON_PC_HINT,
          });
          setPairingRecovery({ gateway: pendingGateway, identity: discoveredIdentity });
          applyConnectionPhase('pairing');
          return { kind: 'pending-approval' };
        }
        if (access.status === 'granted') {
          token = access.token;
          paired = true;
        }
      }
      const gateway = await resolveGatewayForUrl(
        probeResult.url,
        nextSettings,
        exactUrlGateways,
        [],
        token,
        probeResult.hasManifest === false,
      );
      const saved = await saveAppSettings({ lastSuccessfulUrl: probeResult.url });
      setSettings(saved);
      if (autoRetryTimerRef.current) {
        clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
        setAutoRetry(null);
      }
      if (paired) await carryDefinitions(gateways.find((item) => item.id === gateway.id), gateway);
      await connectGateway(gateway);
      const tlsChange = tlsFingerprintChangeRef.current;
      if (tlsChange) return { kind: 'tls-fingerprint-change', gatewayName: gatewayName(tlsChange.gateway) };
      if (statusRef.current === 'connected') {
        await markOnboardingComplete();
        return { kind: 'connected' };
      }

      setProbeMessage('The gateway responded, but the connection did not complete. Check its API key and try again.');
      return { kind: 'not-connected' };
      })().finally(() => {
        if (explicitSetupAttemptRef.current === setupAttempt) explicitSetupInFlightRef.current = false;
      });
    },
    [addGateway, connectGateway, gateways, resolveGatewayForUrl, applyStatus, applyConnectionPhase, cancelConnectedReads, updateTlsFingerprintChange, markOnboardingComplete],
  );

  const acceptGatewayAddressUpdate = useCallback(async () => {
    const pending = pendingGatewayAddressUpdate;
    if (!pending) return;
    const updated = { ...pending.gateway, url: pending.address };
    const next = await upsertGateway(updated);
    setGateways(next);
    setPendingGatewayAddressUpdate(null);
    await persistGateway(updated);
    const nextSettings = await saveAppSettings({ lastSuccessfulUrl: pending.address });
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    await connectGateway(updated);
  }, [connectGateway, pendingGatewayAddressUpdate, persistGateway]);

  // A signed access request is also the Gate's pairing-status read: while the
  // device is pending it returns 202; once approved it returns the newly issued
  // device token. Re-signing on each read is required (a signed body is
  // intentionally single-use), and means approval finishes without asking the
  // operator to save again or restart the app.
  useEffect(() => {
    if (!pairingRecovery) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The identity the signed access request needs. A restored pairing starts
    // with none and resolves it on the first read that needs it, so an offline
    // launch still shows the instructions and recovers once the PC is back.
    let identity = pairingRecovery.identity;
    const poll = async () => {
      try {
        const pairingStatus = deviceId
          ? await fetch(
              `${pairingRecovery.gateway.url.replace(/\/+$/, '')}/.well-known/gateway/access/status?deviceId=${encodeURIComponent(deviceId)}`,
            ).then(async (response) => {
              if (!response.ok) return null;
              return await response.json() as { status?: unknown; requestId?: unknown };
            })
          : null;
        if (cancelled) return;
        if (pairingStatus?.status === 'pending') {
          if (typeof pairingStatus.requestId === 'string') {
            setPairingDetails((current) => current
              ? { ...current, requestId: pairingStatus.requestId as string }
              : current);
          }
          timer = setTimeout(() => void poll(), 3000);
          return;
        }
        // A restored pairing has only the profile and its URL: read the
        // identity once and keep it for this pairing's polls.
        if (!identity) {
          const discovered = await identifyGateway({
            baseUrl: pairingRecovery.gateway.url,
            timeoutMs: 10_000,
          });
          if (cancelled) return;
          if (discovered.kind !== 'custom' || !discovered.manifest?.auth?.grantPath) {
            timer = setTimeout(() => void poll(), 3000);
            return;
          }
          identity = discovered;
        }
        const accessIdentity = identity;
        if (!accessIdentity) {
          // Unreachable after the read above; keeps the call typed without a
          // non-null assertion over a value a later edit could drop.
          timer = setTimeout(() => void poll(), 3000);
          return;
        }
        const result = await requestGatewayAccess({
          baseUrl: pairingRecovery.gateway.url,
          identity: accessIdentity,
        });
        if (cancelled) return;
        if (result.status === 'granted' && result.token) {
          const repaired = { ...pairingRecovery.gateway, token: result.token };
          await carryDefinitions(pairingRecovery.gateway, repaired);
          await persistGateway(repaired);
          if (cancelled) return;
          void forgetPendingPairing();
          setPairingDetails(null);
          setPairingRecovery(null);
          applyConnectionPhase('connecting');
          await connectGatewayRef.current(repaired);
          // Onboarding completes only here: the PC approved this phone and
          // the device token it issued now sits on the saved profile. Not
          // gated on this effect still owning the poll — clearing the pairing
          // state above is what retires it, and that must not cancel the
          // completion the approval earned.
          if (statusRef.current === 'connected') {
            await markOnboardingComplete();
          }
          return;
        }
        if (result.status === 'denied') {
          // A refusal is the Gate's verdict, not a race: re-signing the same
          // request every 3 s cannot change the answer, and it re-asks the PC
          // owner on every tick. Keep the hint that names what was refused and
          // stop here — filing another request is the operator's explicit
          // act (Save & connect again), never this timer's.
          setPairingDetails({
            reason: 'not-paired',
            remediationHint: `node gate/cli.mjs pair list — ${result.reason}`,
          });
          return;
        }
        if (result.status === 'code-rejected') {
          setPairingDetails({
            reason: 'not-paired',
            remediationHint: 'Wrong or expired code — run node gate/cli.mjs pair open again.',
          });
          return;
        }
        if (result.status !== 'pending-approval') {
          if (result.status === 'token-required') {
            void forgetPendingPairing();
          }
          setPairingDetails({
            reason: 'not-paired',
            remediationHint: 'Approve this phone on your PC. Run node gate/cli.mjs pair list on the Gate machine. The Gate reconnects automatically after approval.',
          });
        }
      } catch {
        // A transient offline interval leaves the pending pairing in place.
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 3000);
    };
    timer = setTimeout(() => void poll(), 3000);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [pairingRecovery, persistGateway, applyConnectionPhase, deviceId, markOnboardingComplete]);

  // The connect cycle the auto-retry timer and the foreground heal both ride.
  // Deliberately does NOT forgive the failure streak — only a connected phase
  // or a human-initiated retry does that, or the ladder could never climb.
  const runAutoConnectCycle = useCallback(async () => {
    // A key the gateway refused is not a moving target. Only the operator
    // replacing it — a saved profile with a new token, or the retry button —
    // re-opens this, so an automatic cycle here is pure waste.
    if (authFailureRef.current) return;
    if (autoRetryTimerRef.current) {
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
      setAutoRetry(null);
    }
    const [freshSettings, freshGateways, activeId] = await Promise.all([
      loadAppSettings(),
      loadGateways(),
      loadActiveGatewayId(),
    ]);
    const idToUse = activeId ?? (activeGateway?.id ?? null);
    await runAutoConnect(freshSettings, freshGateways, idToUse);
  }, [activeGateway?.id, runAutoConnect]);

  const retryAutoConnect = useCallback(async () => {
    connectAskedRef.current = activeGatewayRef.current?.id ?? null;
    // Human-initiated: whatever streak of failures piled up is forgiven,
    // pacing starts over at the base interval, and a key the operator may
    // have corrected by hand gets the one attempt the ladder withheld.
    autoRetryFailureStreakRef.current = 0;
    markAuthRefused(false);
    authRejectedTokenRef.current = undefined;
    const active = activeGatewayRef.current;
    if (active && isRelayUrl(active.url)) {
      await retryRelay(active.url).catch(reportAutoConnectFailure);
      // A client that is still installed only lost its channel: it is verified
      // again when the relay is ready, not rebuilt or looked for elsewhere.
      if (clientRef.current?.connectionStatus === 'connected') return;
    }
    // `runAutoConnect` ends in `finally` with no `catch`, so a connect that
    // ends in a refusal (or any throw) leaves the cycle rejecting. Every
    // automatic entry point already ends in `reportAutoConnectFailure`; this
    // exported one is what a Retry BUTTON calls, and the buttons drop the
    // promise — without this the rejection left the process as an unhandled
    // one and the screen kept the message from before the tap.
    await runAutoConnectCycle().catch(reportAutoConnectFailure);
  }, [runAutoConnectCycle, reportAutoConnectFailure, markAuthRefused]);

  const scheduleAutoRetry = useCallback((floorMs = AUTO_RETRY_BASE_DELAY_MS) => {
    if (!settingsRef.current.autoConnect) return;
    if (explicitSetupInFlightRef.current || explicitSetupPendingRef.current) return;
    // A ladder rung on a refused key promises retries that cannot succeed.
    if (authFailureRef.current) return;
    // Escalate per consecutive failure — 12s doubling up to a 5-minute cap —
    // instead of re-probing a down gateway on the same flat interval forever.
    const delayMs = autoRetryDelayMs(autoRetryFailureStreakRef.current, floorMs);
    // Mirror the pending schedule into state so the UI can show what is
    // waiting — including when the ladder has stopped accelerating.
    setAutoRetry(autoRetryPulse(autoRetryFailureStreakRef.current, floorMs));
    autoRetryFailureStreakRef.current += 1;
    if (autoRetryTimerRef.current) clearTimeout(autoRetryTimerRef.current);
    autoRetryTimerRef.current = setTimeout(() => {
      autoRetryTimerRef.current = null;
      setAutoRetry(null);
      const currentPhase = connectionPhaseRef.current;
      if (currentPhase === 'failed' || currentPhase === 'idle') {
        void runAutoConnectCycle().catch(reportAutoConnectFailure);
      }
    }, delayMs);
  }, [runAutoConnectCycle, reportAutoConnectFailure]);

  useEffect(() => {
    scheduleAutoRetryRef.current = scheduleAutoRetry;
  }, [scheduleAutoRetry]);

  /**
   * The choice a teardown makes about the roster it leaves behind, assigned
   * where `runAutoConnect` finally exists. A delete makes it over the list
   * `removeGateway` handed back; the shared retire teardown makes it over the
   * roster the sync is about to install.
   */
  const resumeAfterRetiredTeardown = useCallback(
    (remaining: readonly GatewayProfile[]) => {
      const appSettings = settingsRef.current;
      supersedeAutoConnect();
      applyConnectionPhase('idle');
      if (appSettings.autoConnect && remaining.length > 0) {
        void runAutoConnect(appSettings, [...remaining], null).catch(reportAutoConnectFailure);
      }
    },
    [runAutoConnect, applyConnectionPhase, reportAutoConnectFailure, supersedeAutoConnect],
  );

  useEffect(() => {
    resumeAfterRetiredTeardownRef.current = resumeAfterRetiredTeardown;
  }, [resumeAfterRetiredTeardown]);

  useEffect(() => {
    const gatewayId = activeGateway?.id;
    if (!gatewayId) return;
    let cancelled = false;
    void loadRecentCommands(gatewayId).then((commands) => {
      if (!cancelled) setRecentCommands(commands);
    });
    return () => {
      cancelled = true;
    };
  }, [activeGateway?.id]);

  // Fast-path recovery to the last-known gateway — skips the discovery/probe
  // ceremony when we already know the endpoint. Falls back to the full
  // auto-connect loop only when the fast path cannot reach it.
  const reconnectLastKnownGateway = useCallback(async () => {
    const active = activeGatewayRef.current;
    if (!active) {
      void runAutoConnectCycle().catch(reportAutoConnectFailure);
      return;
    }
    if (active.kind === 'openclaw') {
      await connectGateway(active);
      return;
    }
    const probe = await probeGatewayUrl(active.url, GATEWAY_PROBE_TIMEOUT_MS);
    // The person may have moved on while this was out.
    if (activeGatewayRef.current?.id !== active.id) return;
    if (probe.ok) {
      await connectGateway(active);
      return;
    }
    void runAutoConnectCycle().catch(reportAutoConnectFailure);
  }, [connectGateway, runAutoConnectCycle, reportAutoConnectFailure]);

  // The widget write's clock, declared with the lifecycle listener that moves it:
  // the floor needs a `now` that changed, and the foreground return is one of the
  // two edges that changes it (the other is the floor's own timer, further down).
  const [widgetTick, setWidgetTick] = useState(0);

  // Foreground/background lifecycle: pause reconnection while backgrounded
  // (timers are throttled anyway), heal fast on return to foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      // §7's write point re-folds on this edge, and this listener is the only
      // place it is heard. The state is already the NEW one here — AppState
      // assigns `currentState` in the listener it registers when the module is
      // built (AppState.js:87-90) before a `change` handler added afterwards
      // runs (`:125-127`) — so the re-fold's own `present` call reads the truth
      // rather than the state being left.
      setAppInForeground(state === 'active');
      // The widget's floor needs a `now` that moved, and JS timers are frozen
      // while the app is backgrounded — so the foreground return is the other
      // edge that owes the card a fresh stamp. Folded into the one listener the
      // process already has rather than subscribing a second time.
      if (state === 'active') setWidgetTick((tick) => tick + 1);
      if (state !== 'active') {
        // Transcript writes are write-behind, and the process can be killed the
        // moment the app leaves the foreground. Flush what is owed now; a store
        // that refuses is reported by the transcript store itself, never here.
        void flushTranscripts().catch(() => undefined);
        clientRef.current?.suspendReconnect();
        if (autoRetryTimerRef.current) {
          clearTimeout(autoRetryTimerRef.current);
          autoRetryTimerRef.current = null;
          setAutoRetry(null);
        }
        return;
      }

      // A relay socket may have died while the app slept: dial now rather than
      // waiting out a backoff. A channel that is up is left alone here.
      const activeUrl = activeGatewayRef.current?.url;
      if (activeUrl && isRelayUrl(activeUrl)) void retryRelay(activeUrl).catch(reportAutoConnectFailure);

      const client = clientRef.current;
      if (!client) {
        if (activeGatewayRef.current) void reconnectLastKnownGateway().catch(reportAutoConnectFailure);
        return;
      }

      if (client.connectionStatus !== 'connected') {
        client.resumeReconnect();
        return;
      }

      /**
       * A health sample that missed while the client still claims 'connected'.
       * The client owns that connection, so it re-verifies it in place:
       * rebuilding it went through connectGateway, whose resets blanked a chat
       * that was still there and replaced the live session with the stored pin
       * — while attachClient returned at once and nothing put them back.
       */
      const healLiveClient = () => {
        if (clientRef.current !== client) return;
        // A channel that reads ready and answers nothing is half open.
        if (activeUrl && relayStateOf(activeUrl) === 'ready') replaceRelaySocket(activeUrl);
        if (client.forceReconnect) client.forceReconnect();
        else client.resumeReconnect();
        // An adapter that could not even start a re-verify leaves the fast
        // path as the only way back.
        if (client.connectionStatus === 'disconnected') {
          void reconnectLastKnownGateway().catch(reportAutoConnectFailure);
        }
      };

      // We believe we are connected, but JS timers were frozen while
      // backgrounded — the last health sample may be arbitrarily old, and the
      // network may have changed underneath us. Verify before trusting it.
      void client
        .healthCheck(6000)
        .then((health) => {
          if (!health) {
            healLiveClient();
            return;
          }
          // suspendReconnect() paused this client's monitor on the way to the
          // background, and nothing on this healthy path resumes it. Re-arm it
          // for the client that was verified, without reconnecting a live one.
          if (clientRef.current === client) client.resumeMonitoring?.();
          // The locked-phone return. A turn the Gate is still running (or one
          // that finished while the app was away) belongs to the Gate, and a
          // client that never lost `connected` fires no health-check branch to
          // look for it — which is why a reply that landed after the first look
          // was never picked up and the thread said "Connection lost" until the
          // operator reloaded by hand. This is the edge that fixes that.
          const journal = turnClientOf(clientRef.current);
          const gateway = activeGatewayRef.current;
          if (!journal && gateway && hasInterruptedMessage()) {
            // A gateway with no journal settles a reply it finished itself the
            // way it always has: one reconcile now, and the ladder below for a
            // host still coming back. The ladder's guard, in the arm that needs
            // it too: a turn streaming right now would lose its placeholder to
            // the reload, and an interrupted bubble outlives the session (a Gate
            // that never persisted it is re-added on every reload), so without
            // this every foreground return would repaint the thread under a
            // live turn.
            if (!isSendingRef.current && !abortControllerRef.current) {
              void reconcileInterrupted(gateway);
            }
          }
          resumeRunningTurnsRef.current('foreground');
        })
        .catch(() => healLiveClient());
    });
    return () => subscription.remove();
  }, [reconnectLastKnownGateway, reportAutoConnectFailure, hasInterruptedMessage, reconcileInterrupted]);

  // Over the relay a lost PC is known at once, without waiting for two health
  // samples. The client is left as it is and re-verified when the PC returns.
  const relayRefusedRef = useRef<string | null>(null);
  const applyRelayStatus = useCallback((next: 'reconnecting' | 'disconnected') => {
    applyStatus(next);
    applyConnectionPhase(decideConnectionPhase(connectionPhaseRef.current, next).phase);
  }, [applyStatus, applyConnectionPhase]);
  useRelayWatch(activeGateway?.url, {
    onLost: () => {
      if (statusRef.current === 'connected' || statusRef.current === 'connecting') applyRelayStatus('reconnecting');
    },
    onRefused: () => {
      relayRefusedRef.current = activeGatewayRef.current?.id ?? null;
      markAuthRefused(true);
      authRejectedTokenRef.current = activeGatewayRef.current?.token;
      if (autoRetryTimerRef.current) {
        clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
        setAutoRetry(null);
      }
      clientRef.current?.suspendReconnect();
      setProbeMessage(CONNECTION_WORDS.refused);
      setLastError(CONNECTION_WORDS.refused);
      applyRelayStatus('disconnected');
    },
    onBack: () => {
      if (relayRefusedRef.current && relayRefusedRef.current === activeGatewayRef.current?.id) {
        relayRefusedRef.current = null;
        markAuthRefused(false);
        authRejectedTokenRef.current = undefined;
        setProbeMessage('');
        setLastError(null);
      }
      // A token the Gate itself refused is not mended by the relay coming back.
      if (authFailureRef.current) return;
      const client = clientRef.current;
      if (!client) {
        const asked = connectAskedRef.current !== null && connectAskedRef.current === activeGatewayRef.current?.id;
        if (settingsRef.current.autoConnect || asked) {
          void reconnectLastKnownGateway().catch(reportAutoConnectFailure);
        }
        return;
      }
      // Mid-switch the installed client can still be the previous gateway's.
      if (clientGatewayIdRef.current !== activeGatewayRef.current?.id) return;
      if (client.forceReconnect) client.forceReconnect();
      else client.resumeReconnect();
    },
  });

  const setAutoConnect = useCallback(async (enabled: boolean) => {
    if (enabled) {
      // Re-enabling is a human decision — pacing restarts from the base
      // interval instead of inheriting a stale failure streak.
      autoRetryFailureStreakRef.current = 0;
    } else {
      connectAskedRef.current = null;
    }
    if (!enabled && autoRetryTimerRef.current) {
      // Turning auto-connect OFF cancels anything already queued: a visible
      // cool-down must never promise a retry that will not happen.
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
      setAutoRetry(null);
    }
    const next = await saveAppSettings({ autoConnect: enabled });
    setSettings(next);
  }, []);

  const retryCommand = useCallback((entry: Partial<CommandTranscriptEntry> & { input: string }) => {
    if (!entry.input) return;
    void sendChatInput(entry.input);
  }, [sendChatInput]);

  const cancelCommand = useCallback((id: string) => {
    abortAndClear(workflowAbort);
    // Cancelling has to actually stop the work. Without this the transcript
    // reads "cancelled" while the gateway keeps running, and its completion
    // then re-updates the very message the user cancelled.
    abortAndClear(abortControllerRef);
    abortAndClear(runAbortControllerRef);

    // Best-effort server-side stop for agentic runs. Chat streams are stopped
    // by the abort signal above (adapters listen to it and call session.abort).
    void serverSideCancelForCommand(clientRef.current, activeRunTaskIdRef.current);

    if (activeGateway) {
      const sessionKey = activeGateway.sessionKey ?? sessionIdRef.current ?? 'default';
      void updateTranscript(activeGateway.id, sessionKey, id, {
        status: 'cancelled',
      }).then((t) => setTranscripts(t)).catch(reportTranscriptWriteFailure);
    }
    setIsCommandRunning(false);
    setRunningCommandLabel(null);
    void reloadHistory();
  }, [activeGateway, reloadHistory]);

  const approveTlsFingerprintChange = useCallback(async (): Promise<void> => {
    const prompt = tlsFingerprintChangeRef.current;
    if (!prompt) return;
    const { gateway, observedFingerprint } = prompt;

    const inFlight = tlsApprovalAttemptRef.current;
    if (
      inFlight &&
      inFlight.gatewayId === gateway.id &&
      inFlight.observedFingerprint === observedFingerprint
    ) {
      // The same decision, not a second write: a double tap joins the attempt
      // already persisting this fingerprint.
      return inFlight.promise;
    }

    /**
     * Whether this completion still speaks for the prompt it started from. The
     * operator can reject, a newer change can replace it, or an explicit setup
     * can dismiss it while the store write is outstanding; none of those may be
     * cleared, given an error, or told the approval succeeded by this attempt.
     */
    const ownsPrompt = () => tlsApprovalAttemptRef.current === attempt;

    const updated: GatewayProfile = {
      ...gateway,
      tlsFingerprint: observedFingerprint,
      tlsFingerprintTrusted: true,
      tlsFingerprintFirstSeenAt: Date.now(),
    };

    // The sheet stays open through the write and keeps both answers available;
    // `pending` is what stops a second tap reaching a second write.
    updateTlsFingerprintChange({ ...prompt, pending: true, error: undefined });

    const attempt: {
      gatewayId: string;
      observedFingerprint: string;
      promise: Promise<void>;
    } = {
      gatewayId: gateway.id,
      observedFingerprint,
      promise: Promise.resolve(),
    };
    tlsApprovalAttemptRef.current = attempt;

    const run = (async () => {
      let next: GatewayProfile[] = [];
      try {
        next = await upsertGateway(updated);
      } catch (error) {
        // The trust decision never landed. Keep the prompt — the only recovery
        // UI — and name the failure plainly instead of dismissing it.
        if (ownsPrompt()) {
          const current = tlsFingerprintChangeRef.current;
          if (current) {
            updateTlsFingerprintChange({
              ...current,
              pending: false,
              error: TLS_FINGERPRINT_SAVE_FAILED,
            });
          }
        }
        throw error;
      }

      if (!ownsPrompt()) throw new Error(TLS_FINGERPRINT_APPROVAL_SUPERSEDED);

      // Persistence and connectivity are separate facts. Only the write is
      // proven here; the connection is judged from the client's own status
      // below, because a fulfilled attach can leave the gateway unreachable.
      setGateways(next);
      setActiveGateway(updated);
      updateTlsFingerprintChange(null);

      if (!ownsPrompt()) throw new Error(TLS_FINGERPRINT_APPROVAL_SUPERSEDED);

      try {
        await attachClient(updated);
      } catch (error) {
        if (!ownsPrompt()) throw new Error(TLS_FINGERPRINT_APPROVAL_SUPERSEDED);
        const detail = error instanceof Error && error.message ? ` ${error.message}` : '';
        setLastError(`${TLS_FINGERPRINT_SAVED_NOT_CONNECTED}${detail}`);
        throw error;
      }

      if (!ownsPrompt()) throw new Error(TLS_FINGERPRINT_APPROVAL_SUPERSEDED);
      // `attachClient` may return early (a superseded attach, a live client,
      // a gateway left reconnecting). A fulfilled promise is not a connected
      // gateway, so the status it left behind is the only proof there is.
      if (statusRef.current !== 'connected') {
        setLastError(TLS_FINGERPRINT_SAVED_NOT_CONNECTED);
        throw new Error(TLS_FINGERPRINT_SAVED_NOT_CONNECTED);
      }
    })();

    attempt.promise = run;
    try {
      await run;
    } finally {
      if (tlsApprovalAttemptRef.current === attempt) tlsApprovalAttemptRef.current = null;
    }
  }, [attachClient, updateTlsFingerprintChange]);

  const rejectTlsFingerprintChange = useCallback(() => {
    // The operator answered the prompt. A write already in flight no longer
    // owns this decision, and its completion must not re-open or report on it.
    tlsApprovalAttemptRef.current = null;
    updateTlsFingerprintChange(null);
    disconnectGateway();
  }, [disconnectGateway, updateTlsFingerprintChange]);

  /**
   * Re-read what this gateway can do, and ANSWER whether the reads landed.
   *
   * The body still swallows every individual refusal — a gateway that cannot
   * answer one read must not throw through callers with no way to say anything
   * about it — but a refusal is now recorded, and `false` tells the caller's
   * own refresh surface that what is on screen was not re-read. Without it a
   * dead `/health`, a refused capability read and a failed manifest fetch all
   * reached a pull-to-refresh as a fulfilled promise, and the operator was told
   * the data was fresh when none of it had been read.
   *
   * `true` when nothing was refused — and `true` with no active gateway, where
   * there was nothing to refresh rather than a refresh that failed.
   */
  const refreshCapabilities = useCallback(async (): Promise<boolean> => {
    if (!activeGateway) return true;
    // The refresh answers for the client/Gateway it started against only. A
    // replacement — attachClient supersede, disconnect, delete, or a retirement
    // teardown — bumps the generation, so a slow catalog or manifest read for a
    // Gateway the operator already left must not populate the new Gateway's
    // surface with the old one's catalog or commands.
    const generation = clientGenerationRef.current;
    const isCurrent = () => clientGenerationRef.current === generation;
    // The controller the supersede seams abort on a client replacement. Its
    // signal stops each stage from running its own request out to the timeout
    // after the Gateway is gone.
    const abort = clientGenerationAbortRef.current;
    let landed = true;
    try {
      const client = clientRef.current;
      // Pre-flight guard: a stale read only skips a retryable refresh.
      // Converting to statusRef or the connection reducer needs live-device
      // verification because it changes when this effect/callback re-runs.
      if (client && status === 'connected') {
        // `raceAbort` stops this refresh waiting on a read the transport owns
        // but cannot cancel, so a superseded refresh stands down here rather
        // than running health and the catalog out to their timeouts.
        const health = await raceAbort(client.healthCheck(), abort.signal);
        if (!isCurrent()) return landed;
        // A dead `/health` is a failed refresh even when the catalog answers:
        // the AppState handler treats the same falsy answer as a check that did
        // not pass, and the stamp must not claim otherwise.
        if (!health) landed = false;
        // Awaited rather than left in flight: a refresh that reports on its own
        // reads cannot report on one it has not waited for, and a refused
        // catalog is exactly the case the answer exists for. The reads it
        // already landed keep their answers either way.
        await raceAbort(client.getCapabilities(), abort.signal)
          .then((capabilities) => {
            if (isCurrent()) setLiveCapabilities(capabilities);
          })
          .catch(() => {
            landed = false;
          });
      }
      const known = await loadGateways();
      if (!isCurrent()) return landed;
      const parent = activeGateway.parentId
        ? known.find((item) => item.id === activeGateway.parentId)
        : undefined;
      const manifest = await fetchGatewayManifestWithLookupRetry(
        manifestUrlForGateway(activeGateway, parent?.url),
        manifestAlternateIpv4(activeGateway, activeManifest),
        undefined,
        abort.signal,
      ).catch(() => null);
      if (!isCurrent()) return landed;
      if (manifest) {
        setActiveManifest(manifest);
        if (!activeGateway.parentId) {
          const retirement = await syncChildProfiles(activeGateway, manifestProviders(manifest));
          if (!isCurrent()) return landed;
          if (retirement) {
            // Same rule as the connect path: the profile and the stores keyed
            // by its id leave together, before the roster changes — and a
            // session still up on a retired profile comes down with it.
            await clearRetiredGatewayStores(retirement.removedIds);
            if (!isCurrent()) return landed;
            teardownRetiredActiveGateway(retirement.removedIds, retirement.gateways);
            setGateways(retirement.gateways);
          }
        }
      } else {
        // Nothing was served. That is a failed read rather than a gateway that
        // advertises no manifest — the last known one is kept above either way,
        // so a MagicDNS blip cannot blank the surface.
        landed = false;
      }
      if (!isCurrent()) return landed;
      // Only a refresh that read something may stamp "checked just now": a
      // refused capability read, a dead /health or a manifest that never came
      // back must not make the card claim fresh data.
      if (landed) setCapabilityCheckedAt(Date.now());
    } catch {
      // Recorded, not rethrown: the answers already landed stay landed, and
      // every existing caller ignores the value and keeps working.
      landed = false;
    }
    return landed;
  }, [activeGateway, status, teardownRetiredActiveGateway, activeManifest]);

  const confirmPendingAction = useCallback(() => {
    if (!pendingConfirmation || !activeGateway) {
      setPendingConfirmation(null);
      return;
    }
    const apply = pendingConfirmation.applyCommand;
    setPendingConfirmation(null);
    pendingConfirmationMessageIdRef.current = null;
    confirmationBypassRef.current = true;
    confirmationResendRef.current = true;
    void sendChatInput(apply + (apply.includes('--confirm') ? '' : ' --confirm')).finally(() => {
      confirmationBypassRef.current = false;
      confirmationResendRef.current = false;
    });
  }, [pendingConfirmation, activeGateway, sendChatInput]);

  const cancelPendingConfirmation = useCallback(() => {
    const messageId = pendingConfirmationMessageIdRef.current;
    if (messageId) {
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      pendingConfirmationMessageIdRef.current = null;
    }
    setPendingConfirmation(null);
  }, []);

  const selectModel = useCallback(
    (modelId: string, providerId?: string) => {
      closeModelPicker();
      // The kept effort follows the model: kept, that model's own, or none.
      const followModel = (profile: GatewayProfile) => {
        const next = effortAfterModelChange(
          keptEffort(profile, selectedBackendId, selectedBotId),
          modelRowFor(catalogueRows(modelCatalog, undefined, undefined), modelId, selectedBackendId),
        );
        return withEffort(profile, next, selectedBackendId, selectedBotId);
      };
      if (activeGateway?.kind === 'openclaw') {
        // OpenClaw: the model is gateway config, so the pick is applied with
        // `/model set` — a command, sent only while the phone is connected.
        // Routing it through `sendChatInput` while disconnected parked a
        // `/model set …` user bubble in the transcript and left the Gate
        // unchanged, so the pick was recorded on the profile here instead.
        const recorded = selectedBotId
          ? withSelectedModel(activeGateway, modelId, selectedBackendId, selectedBotId)
          : withSelectedModel(activeGateway, modelId, selectedBackendId);
        setActiveGateway(recorded);
        activeGatewayRef.current = recorded;
        persistGateway(recorded);
        if (clientRef.current && statusRef.current === 'connected') {
          void sendChatInput(`/model set ${modelId}`);
        }
        return;
      }
      // Hermes: per-request model override (API server honors model per request).
      if (!activeGateway) return;
      const updated = followModel(
        withPickedModel(activeGateway, { modelId, providerId }, selectedBackendId, selectedBotId),
      );

      // Measured (keep-chat-spike): the streamed route switches model inside
      // one chat, so on a gateway that keeps the chat the pick reaches the
      // wire with the next message and nothing is released. Only a chat that
      // cannot take the pick (a direct Hermes with no provider known) is
      // released, and the announcement below says so.
      // Pinning the client is not enough: connect copies stored onto live
      // before disconnect can rewrite it. Same persist as createNewSession.
      const previousModel = effectiveModel(activeGateway, selectedBackendId, selectedBotId);
      const released = shouldReleaseSessionForModel({
        previous: previousModel,
        next: modelId,
        hasSession: Boolean(sessionIdRef.current),
        keepsChat: keepsChat(updated),
      });
      let next = updated;
      if (released) {
        sessionIdRef.current = undefined;
        setCurrentSessionId(undefined);
        freshChatScopeRef.current = replyScope();
        setMessages((prev) => {
          const note = appendSystemNote(
            [],
            modelSwitchAnnouncement({ previous: previousModel, next: modelId }),
          );
          // A reply still streaming belongs to the thread that is being
          // released; carrying its bubble across the release keeps every later
          // delta finding it instead of being silently discarded.
          const liveRunId = activeRunIdRef.current;
          return liveRunId ? preserveTurnBubbleAfterReload(note, prev, liveRunId) : note;
        });
        const client = clientRef.current ?? { setSessionId: () => undefined };
        const pinned = pinLiveSession({
          client,
          sessionId: undefined,
          profile: updated,
        });
        if (pinned) next = pinned;
      }
      setActiveGateway(next);
      if (next !== activeGateway) {
        activeGatewayRef.current = next;
      }
      persistGateway(next);
    },
    [activeGateway, closeModelPicker, modelCatalog, persistGateway, replyScope, sendChatInput, selectedBackendId, selectedBotId],
  );

  const keepModel = useCallback(async (choice: { modelId: string; providerId?: string; effort?: string }) => {
    const gateway = activeGatewayRef.current;
    // OpenClaw keeps its model in its own config, which this cannot set.
    if (!gateway || gateway.kind === 'openclaw') return false;
    const botId = selectedBotIdRef.current;
    const backendId = selectedBackendIdRef.current;
    try {
      setGateways(await upsertGateway(withCarriedModel(gateway, choice, backendId, botId)));
    } catch {
      return false;
    }
    const current = activeGatewayRef.current;
    if (current?.id !== gateway.id) return false;
    // Unlike the picker's tap, the session is kept: this is the same chat and the same message.
    const next = withCarriedModel(current, choice, backendId, botId);
    activeGatewayRef.current = next;
    setActiveGateway(next);
    return true;
  }, []);
  const keepEffortForChat = useCallback(
    (effort: string | undefined) => {
      const gateway = activeGatewayRef.current;
      if (!gateway) return;
      const next = withEffort(gateway, effort, selectedBackendIdRef.current, selectedBotIdRef.current);
      activeGatewayRef.current = next;
      setActiveGateway(next);
      persistGateway(next);
    },
    [persistGateway],
  );
  const chatEffort = keptEffort(activeGateway, selectedBackendId, selectedBotId);
  const chatModel = useMemo(
    () => ({ effort: chatEffort, rows: readModelRows, keep: keepModel, keepEffort: keepEffortForChat }),
    [chatEffort, keepEffortForChat, keepModel, readModelRows],
  );

  /**
   * Make a feed row's proven scope the conversation's scope before its thread
   * opens. A missing Bot means no Bot: inheriting the one still selected for
   * another thread is what made a bare row open inside a Bot Chat.
   */
  const adoptThreadScope = useCallback((scope: { backendId?: string; botId?: string }) => {
    const previous = {
      backendId: selectedBackendIdRef.current,
      botId: selectedBotIdRef.current,
    };
    const client = clientRef.current;
    client?.setBackendId?.(scope.backendId);
    client?.setBotId?.(scope.botId);
    selectedBackendIdRef.current = scope.backendId;
    selectedBotIdRef.current = scope.botId;
    setSelectedBackendId(scope.backendId);
    setSelectedBotId(scope.botId);
    rememberScopeGateway(activeGatewayRef.current ?? activeGateway);
    // Returned so a refused history read can put the selection back with the
    // transcript still on screen.
    return previous;
  }, [activeGateway, rememberScopeGateway]);

  const selectSession = useCallback(async (sessionId: string, scope?: { backendId: string; botId?: string }) => {
    closeSessionSelector();
    // The ladder reloads the thread its interrupted turn belonged to; a switch
    // away from it leaves that thread behind, so nothing it still holds is
    // wanted here.
    clearInterruptedRecovery();
    const client = clientRef.current;
    // The validation read below is a network hop, and the transport's own bound
    // on one is 30s. This thread belongs to the client that was current when it
    // started, so that is what the read is stamped against: a gateway switch, a
    // Disconnect or another profile's attach lands inside the await, bumps the
    // generation and replaces `clientRef.current` — and this function would then
    // pin the old gateway's session id onto the new conversation and ask the new
    // client to reload history for it (SCOPE-1's shape). The tap is stale by then,
    // so it is refused instead; the sheet it came from went with the switch.
    const generation = clientGenerationRef.current;
    // The slash path reads `session.restore` and switches only after it
    // resolves. Validate ahead of the pin so only a DEFINITE miss blocks;
    // anything uncertain lets the history read report the real failure.
    // The read carries the row's own environment and Bot, never a guess.
    const validation = await validateThreadSwitch(
      client?.rpcRequest.bind(client),
      sessionId,
      scope ?? { backendId: selectedBackendIdRef.current, botId: selectedBotIdRef.current },
    );
    if (clientGenerationRef.current !== generation) return;
    if (!validation.ok) {
      setLastError(threadSwitchFailureText(sessionId, validation.error));
      if (validation.refreshList) {
        // The gateway just said this session is gone, so the row the operator
        // tapped is stale. Re-read the list once rather than leaving the sheet
        // ready to offer it again.
        void readSessionList(
          () => client?.getSessions(sessionListLimitRef.current) ?? Promise.resolve([]),
          () => clientRef.current === client,
          (result) => {
            if (result.ok) setSessionListState((previous) => applySessionListRead(previous, result));
          },
        );
      }
      return;
    }
    // The row's proven backend/Bot is adopted before the read, so history and
    // every later turn are asked in the environment that actually holds it.
    const previousScope = scope ? adoptThreadScope(scope) : undefined;
    // The thread the operator is leaving, kept so a history read that cannot
    // answer can put the identity back with the transcript already on screen.
    const previousSessionId = sessionIdRef.current;
    const previousGateway = activeGateway;
    // A row from another environment moves the stored scope with it, the way
    // selectBackend does: pinning B's session under a profile still naming
    // backend A would reconnect into A asking for a thread A does not hold.
    // The model goes with it too, restored the same way, so a send after the
    // tap does not carry the previous backend's model id.
    const scopedModel = scope?.backendId && activeGateway && activeGateway.backendId !== scope.backendId
      ? effectiveModel(activeGateway, scope.backendId)
      : undefined;
    const scopedGateway = scope?.backendId && activeGateway && activeGateway.backendId !== scope.backendId
      ? {
          ...activeGateway,
          backendId: scope.backendId,
          ...(scopedModel && scopedModel !== activeGateway.model ? { model: scopedModel } : {}),
        }
      : activeGateway;
    // Pinning the client is not enough: connect copies stored onto live
    // before disconnect can rewrite it. Same persist as createNewSession.
    const pinned = client
      ? pinLiveSession({
          client,
          sessionId,
          profile: scopedGateway ?? undefined,
        })
      : undefined;
    sessionIdRef.current = sessionId;
    setCurrentSessionId(sessionId);
    if (pinned && pinned !== activeGateway) {
      activeGatewayRef.current = pinned;
      setActiveGateway(pinned);
      persistGateway(pinned);
    }
    const gateway = pinned ?? scopedGateway;
    let opened = true;
    if (gateway) {
      const read = await reloadHistoryFor(gateway);
      if (!read) {
        opened = false;
        // The new thread's history could not be read: the transcript on screen
        // is still the old thread's, so the identity must go back with it
        // rather than the header naming a thread the operator has never seen.
        sessionIdRef.current = previousSessionId;
        setCurrentSessionId(previousSessionId);
        // The selection belongs with the conversation still on screen.
        if (previousScope) adoptThreadScope(previousScope);
        if (client) {
          const restored = pinLiveSession({
            client,
            sessionId: previousSessionId,
            profile: previousGateway ?? undefined,
          });
          if (restored && restored !== activeGatewayRef.current) {
            activeGatewayRef.current = restored;
            setActiveGateway(restored);
            persistGateway(restored);
          }
        }
      }
    }
    // The thread that was just opened may have a turn running on the Gate that
    // this phone never saw start — the same read the foreground edge makes.
    resumeRunningTurnsRef.current('thread');
    return opened;
  }, [adoptThreadScope, clearInterruptedRecovery, closeSessionSelector, activeGateway, persistGateway, reloadHistoryFor]);

  useEffect(() => {
    selectSessionRef.current = selectSession;
  }, [selectSession]);

  // Each gateway's last good Bot list, for a read one of its backends misses.
  const lastBotsRef = useRef(new Map<string, PublicBot[]>());

  /**
   * One Bot's catalogue for the per-Bot spend read. The caller gates on
   * `canReadBotSessions` first, so the throw below is the belt to that
   * braces — a call that slips past the gate fails as a named refusal
   * instead of silently reading the wrong scope.
   *
   * `signal` is forwarded, not consumed: the client's retry ladder is the only
   * thing that can stop a 200-row read from being attempted again, and a
   * cancellation that never reaches it stops nothing.
   */
  const readBotSessions = useCallback(
    async (botId: string, limit: number, signal?: AbortSignal): Promise<unknown> => {
      // `PortalClient` declares the two-argument shape every adapter answers;
      // the third argument belongs to the client that implements the scoped
      // read at all, which is the one this gate decides on.
      const client = clientRef.current as
        | (PortalClient & {
            listBotSessionCatalogue?: (
              botId: string,
              limit?: number,
              options?: { signal?: AbortSignal },
            ) => Promise<HermesSession[]>;
          })
        | null;
      if (!client?.listBotSessionCatalogue) {
        throw new Error('This gateway cannot scope a session read by Bot.');
      }
      return client.listBotSessionCatalogue(botId, limit, { signal });
    },
    [],
  );
  useEffect(() => {
    readBotSessionsRef.current = readBotSessions;
  }, [readBotSessions]);

  const botJobs = useMemo(() => ({
    list: async () => {
      const client = clientRef.current;
      if (!client?.listJobs) return [];
      return client.listJobs();
    },
    create: async (input: { name: string; prompt: string; schedule: string }, scope?: string | RoutineScope) => {
      const client = clientRef.current;
      if (!client?.createJob) throw new Error('This gateway does not manage jobs.');
      // The created record comes back so a caller (routine create on either
      // surface) can schedule the phone-side notice under the real job id.
      return scope === undefined ? client.createJob(input) : client.createJob(input, scope);
    },
    run: async (jobId: string, backendId?: string | RoutineScope) => {
      const client = clientRef.current;
      if (!client?.runJob) throw new Error('This gateway does not run jobs.');
      await client.runJob(jobId, backendId);
    },
    pause: async (jobId: string, paused: boolean, backendId?: string | RoutineScope) => {
      const client = clientRef.current;
      if (!client?.setJobPaused) throw new Error('This gateway does not pause jobs.');
      await client.setJobPaused(jobId, paused, backendId);
    },
    // Destructive counterpart to run/pause. The Gate dispatches the
    // `jobs.remove` RPC (gate/core/capabilities/gateway-methods.mjs) to the
    // resolved backend's `removeJob`; a backend without that method throws
    // and the caller surfaces the refusal through the same control-error
    // path the run/pause calls already use.
    remove: async (jobId: string, backendId?: string | RoutineScope) => {
      const client = clientRef.current;
      if (!client?.removeJob) throw new Error('This gateway does not remove jobs.');
      await client.removeJob(jobId, backendId);
    },
    canUpdate: (scope: RoutineScope) => {
      const client = clientRef.current;
      return client?.canUpdateJob?.(scope) ?? false;
    },
    update: async (jobId: string, input: { name: string; schedule: string; prompt: string }, scope: RoutineScope) => {
      const client = clientRef.current;
      if (!client?.updateJob) throw new Error('This gateway does not edit jobs.');
      await client.updateJob(jobId, input, scope);
    },
  }), []);

  /**
   * Mirrors `routineRead` so the re-arm — which runs on the connect path, above
   * the state itself — can reuse the list the cron read already produced.
   */
  const routineReadRef = useRef<FleetRoutineRead>({ jobs: [], status: 'unreported' });
  // The Bot/environment scope the landed cron read was REQUESTED under: a Bot
  // switch re-scopes the live client without a reconnect, so the scope at
  // re-arm time may not be the one the read answered for.
  const routineReadScopeRef = useRef<string | undefined>(undefined);

  // Re-arm routine notices on app open while connected. A routine whose cron
  // is not one of the two repeating shapes is scheduled as a one-shot DATE at
  // the next fire the GATEWAY reported (§1a); that trigger leaves nothing
  // behind once it lands, so without this the routine falls silent until the
  // operator edits it. Reading the routine list as the connection comes up and
  // re-syncing each unpaused job rebuilds that one-shot from a fresh
  // `nextRunAt` — the same read and the same parse the Routines pane uses, so
  // the two can never disagree about which jobs exist or when they fire next.
  const rearmRoutineNotices = useCallback(async () => {
    try {
      const gatewayId = activeGatewayRef.current?.id;
      if (!gatewayId) return;
      // The cron read has already listed this gateway's routines by the time
      // this runs, through a different route to the same facts — so a second
      // `listJobs` on the same connect is the duplicate this seam removes. Only
      // a gateway whose cron read never landed (no cron capability, or it
      // failed) still owes the read.
      const read = routineReadRef.current;
      const landedScope = routineReadScopeRef.current;
      const landed = read.status === 'ready' && read.gatewayId === gatewayId && landedScope !== undefined;
      const scope =
        landed && landedScope
          ? landedScope
          : routineReadScope(gatewayId, {
              botId: selectedBotIdRef.current,
              backendId: selectedBackendIdRef.current,
            });
      const rawJobs = landed ? read.jobs : await botJobs.list();
      const jobs = routineJobsFromList(rawJobs);
      await rearmRoutineNotifications(jobs, scope, Array.isArray(rawJobs) && jobs.length === rawJobs.length);
    } catch {
      // best-effort: a failed routine read re-arms nothing and breaks no
      // connection flow; the next connected transition tries again
    }
  }, [botJobs]);

  useEffect(() => {
    if (status !== 'connected') return undefined;
    // Fire-and-forget: the connection must never wait on a notification read —
    // and a notice nothing has asked for yet is the last thing this set owes.
    return scheduleConnectedRead(CONNECTED_ROUTINE_REARM_DELAY_MS, () => {
      if (!connectedFanOutDueRef.current) return;
      void rearmRoutineNotices();
    });
  }, [rearmRoutineNotices, status, scheduleConnectedRead]);

  const cron = useMemo(() => ({
    get available() {
      return typeof clientRef.current?.listCronJobs === 'function';
    },
    list: async (scope?: RoutineScope) => {
      const client = clientRef.current;
      if (!client?.listCronJobs) return [];
      return client.listCronJobs(scope);
    },
    runs: async (jobId: string, backendId?: string | RoutineScope) => {
      const client = clientRef.current;
      if (!client?.cronRuns) return [];
      return client.cronRuns(jobId, backendId);
    },
    transcript: async (runId: string, limit?: number, scope?: RoutineScope) => {
      const client = clientRef.current;
      if (!client?.cronTranscript) return [];
      return client.cronTranscript(runId, limit, scope);
    },
  }), []);

  const activityFeed = useMemo(() => ({
    readActivity: (options: { since: string; backendId?: string }) => {
      // The contract is on PortalClient now, so a real Gate's ManifestClient
      // answers it; only a client that genuinely lacks the read is refused.
      const client = clientRef.current;
      if (!client?.getActivityFeed) throw new Error('This gateway cannot report activity.');
      return client.getActivityFeed(options.since, options.backendId);
    },
    readRoutines: (options?: { backendId?: string }) => {
      const client = clientRef.current;
      if (!client?.getRoutineFeed) throw new Error('This gateway cannot report activity.');
      return client.getRoutineFeed(options?.backendId);
    },
    readTurns: async () => {
      const client = clientRef.current;
      if (!client?.listTurns || client.turnsUnsupported) return null;
      try {
        const turns = await client.listTurns({ limit: 300 });
        // The Gate client answers a missing route with [] and latches it.
        return client.turnsUnsupported ? null : turns;
      } catch (error) {
        const status = (error as { status?: unknown } | null)?.status;
        if (status === 404 || status === 405 || status === 501) return null;
        throw error;
      }
    },
    readUsage: (options?: { fresh?: boolean }) => {
      const client = clientRef.current;
      if (!client?.readUsage) return Promise.reject(new GatewayHttpError('Not Found', 404));
      return client.readUsage(options);
    },
    readUsageAlerts: () => {
      const client = clientRef.current;
      if (!client?.readUsageAlerts) return Promise.reject(new GatewayHttpError('Not Found', 404));
      return client.readUsageAlerts(deviceIdRef.current);
    },
    saveUsageAlerts: (alerts: import('@/lib/usage/alerts').UsageAlerts) => {
      const client = clientRef.current;
      if (!client?.saveUsageAlerts) return Promise.reject(new GatewayHttpError('Not Found', 404));
      return client.saveUsageAlerts(alerts, deviceIdRef.current);
    },
  }), []);

  /**
   * The widget's routine half. A snapshot is folded from facts this client
   * already holds, and the write below is no place to make a gateway call, so
   * the routine health the Activity tab reads is read here instead — once per
   * connected transition, through the same `cron` seam that tab uses. A read
   * that named nothing is not the same fact as a gateway with no routines, so
   * only a landed list replaces the last good one, and a disconnect keeps it:
   * an empty list would drop the widget's result line for a reason nobody
   * said. The snapshot's own `writtenAt` is what says how old the list is.
   */
  const [routineRead, setRoutineRead] = useState<FleetRoutineRead>({ jobs: [], status: 'unreported' });

  useEffect(() => {
    let live = true;
    let cancelRead: (() => void) | undefined;
    const gatewayId = activeGateway?.id;
    void Promise.resolve().then(async () => {
      if (!live) return;
      routineReadRef.current = beginFleetRoutineRead(routineReadRef.current);
      setRoutineRead(beginFleetRoutineRead);
      if (status !== 'connected' || !cron.available || !gatewayId) return;
      if (!connectedFanOutDueRef.current) return;
      // Behind the approvals inbox, and cancelled outright if the connection
      // leaves before its turn comes.
      cancelRead = scheduleConnectedRead(CONNECTED_ROUTINE_LIST_DELAY_MS, () => {
        void (async () => {
          try {
            const readScope = routineReadScope(gatewayId, {
              botId: selectedBotIdRef.current,
              backendId: selectedBackendIdRef.current,
            });
            const jobs = await cron.list();
            if (!live) return;
            routineReadScopeRef.current = readScope;
            routineReadRef.current = { gatewayId, jobs, status: 'ready' };
            setRoutineRead({ gatewayId, jobs, status: 'ready' });
          } catch {
            // The read began stale (or unreported); failure keeps those facts.
          }
        })();
      });
    });
    return () => {
      live = false;
      cancelRead?.();
    };
  }, [activeGateway?.id, cron, status, scheduleConnectedRead]);

  /**
   * The widget's Bot half. The roster is read once per connected transition,
   * like the routine list above, so the quick-launch rows name real Bots; a
   * failed read keeps the last list rather than emptying the rows. A late
   * result from an older Gateway is ignored so a connected-to-connected
   * replacement cannot leave the prior roster in the widget.
   *
   * The list is keyed by the Gateway that read it — the same way the routine read
   * is — because a switch is two renders deep: the id changes before the new
   * roster has landed, and an unkeyed list would spend that moment naming the
   * old Gateway's Bots on the card.
   */
  const [widgetBotRead, setWidgetBotRead] = useState<{
    gatewayId?: string;
    bots: import('@/lib/gateway/bots').PublicBot[];
  }>({ bots: [] });

  useEffect(() => {
    if (status !== 'connected') return undefined;
    let live = true;
    const gatewayId = activeGateway?.id;
    const cancelRead = scheduleConnectedRead(CONNECTED_WIDGET_BOTS_DELAY_MS, () => {
      if (!connectedFanOutDueRef.current) return;
      void listBots()
        .then((bots) => {
          if (live && gatewayId === activeGateway?.id) setWidgetBotRead({ gatewayId, bots });
        })
        .catch(() => undefined);
    });
    return () => {
      live = false;
      cancelRead();
    };
  }, [activeGateway?.id, listBots, status, scheduleConnectedRead]);

  /** Only the ACTIVE gateway's roster may name Bots; another's is not this card's. */
  // What is left on each plan, from the reading the Usage pages share; the
  // Plans widget draws it (FUTURE-ITEMS item 6).
  const widgetUsageOf = useCallback(() => usageSlot(activeGateway?.id).reading, [activeGateway?.id]);
  const widgetUsage = useSyncExternalStore(subscribeUsage, widgetUsageOf, widgetUsageOf);
  const widgetBots: import('@/lib/gateway/bots').PublicBot[] = useMemo(
    () =>
      activeGateway?.id && widgetBotRead.gatewayId === activeGateway?.id ? widgetBotRead.bots : [],
    [activeGateway?.id, widgetBotRead],
  );

  /**
   * The widget's privacy preference. Read on mount and again whenever the
   * Settings switch writes it, so a toggle reaches the widget without waiting
   * for another run to move.
   */
  const [widgetRedact, setWidgetRedact] = useState(false);

  useEffect(() => {
    let live = true;
    const refresh = () => {
      void loadWidgetResultHidden().then((hidden) => {
        if (live) setWidgetRedact(hidden);
      });
    };
    refresh();
    const unsubscribe = subscribeWidgetPrivacy(refresh);
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);

  /**
   * The widget write's own bookkeeping. The gate is a pure function of `now`,
   * and its `now` is the snapshot's own stamp, so without a clock of its own the
   * five-minute floor could never be reached by an app that sits still: the
   * card's stamp would age into the native stale threshold with the gate
   * declining to write. These refs are that clock, and `widgetTick` — declared
   * with the lifecycle listener that moves it — is the one state value it turns.
   */
  const widgetWriteRef = useRef<WidgetWriteGateState | null>(null);
  /** The newest effect run; an older write's answer may not commit over it. */
  const widgetWriteRunRef = useRef(0);
  const widgetRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const widgetRetryDelayRef = useRef(WIDGET_WRITE_RETRY_MS);
  const widgetFloorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set by the retry ladder so the gate is re-asked past its own refusal. */
  const widgetForcedRef = useRef(false);
  /** The card is cleared once per absence, not once per re-render without one. */
  const widgetClearedRef = useRef(false);

  const dropWidgetRetry = useCallback(() => {
    if (widgetRetryTimerRef.current) clearTimeout(widgetRetryTimerRef.current);
    widgetRetryTimerRef.current = null;
  }, []);

  const armWidgetFloor = useCallback((from: number) => {
    if (widgetFloorTimerRef.current) clearTimeout(widgetFloorTimerRef.current);
    const remaining = WIDGET_WRITE_FLOOR_MS - (Date.now() - from);
    widgetFloorTimerRef.current = setTimeout(
      () => {
        widgetFloorTimerRef.current = null;
        setWidgetTick((tick) => tick + 1);
      },
      Math.max(0, remaining),
    );
  }, [setWidgetTick]);

  const armWidgetRetry = useCallback(() => {
    if (widgetRetryTimerRef.current) clearTimeout(widgetRetryTimerRef.current);
    const delay = widgetRetryDelayRef.current;
    widgetRetryTimerRef.current = setTimeout(
      () => {
        widgetRetryTimerRef.current = null;
        // Doubled for a round that actually waited: a burst of refusals inside
        // one write window is one round, not four.
        widgetRetryDelayRef.current = Math.min(delay * 2, WIDGET_WRITE_RETRY_MAX_MS);
        // The gate still holds the last ACCEPTED write, so it would decline this
        // same snapshot again: the retry asks for it in spite of its answer.
        widgetForcedRef.current = true;
        setWidgetTick((tick) => tick + 1);
      },
      delay,
    );
  }, [setWidgetTick]);

  // Timers outlive neither the provider nor the gateway they describe.
  useEffect(
    () => () => {
      if (widgetRetryTimerRef.current) clearTimeout(widgetRetryTimerRef.current);
      if (widgetFloorTimerRef.current) clearTimeout(widgetFloorTimerRef.current);
      widgetRetryTimerRef.current = null;
      widgetFloorTimerRef.current = null;
    },
    [],
  );

  /**
   * Item 4a's fold, handed to item 4b's seam when the write gate accepts it.
   * The facts above trigger a decision on each change: a start, an
   * approval wait, a decision, a settle and the disconnect settle each move
   * `activityRuns`, `routineRead` or `status`, and each is the write's own
   * trigger. The approval count is not a fourth input because item 4a folds it
   * from the run rows, which this effect already watches. A device with no
   * widget target writes nothing at all.
   *
   * The accepted state is committed only once the seam says the card TOOK the
   * write: a payload the native module refused, or a build with no widget
   * module at all, is a card still holding the previous snapshot, and charging
   * that against the floor would freeze it for five minutes — or, if nothing
   * ever moved again, for the session. So a refusal commits nothing and is
   * re-offered on the retry ladder instead.
   */
  useEffect(() => {
    const gatewayId = activeGateway?.id ?? null;
    if (!gatewayId) {
      // The card's storage is app-private and outlives every session, so a
      // removed gateway's names and last result would stand on the home screen
      // with nothing left to write over them. One native function exists for
      // this and nothing called it; it is called once per absence here.
      widgetWriteRef.current = null;
      widgetForcedRef.current = false;
      dropWidgetRetry();
      if (widgetFloorTimerRef.current) clearTimeout(widgetFloorTimerRef.current);
      widgetFloorTimerRef.current = null;
      // Before the saved profiles are read there is no answer yet: a cold start
      // must not wipe the card the operator left from the last session.
      if (!isBootstrapped || widgetClearedRef.current) return undefined;
      widgetClearedRef.current = true;
      void clearWidgetSnapshot();
      return undefined;
    }
    widgetClearedRef.current = false;

    const forced = widgetForcedRef.current;
    widgetForcedRef.current = false;
    const run = (widgetWriteRunRef.current += 1);
    const snapshot = glanceableSnapshot({
      status,
      runs: activityRunsForActiveGateway,
      routines: fleetRoutineRead(routineRead, activeGateway?.id).jobs,
      bots: widgetBots,
      redact: widgetRedact,
      usage: widgetUsage,
    });
    const decision = widgetWriteGate(widgetWriteRef.current, snapshot, snapshot.writtenAt);
    if (!decision.write && !forced) {
      // A quiet card still owes the floor; a refused one is on the ladder, and
      // arming both would have the floor ask the same question twice.
      if (decision.last && !widgetRetryTimerRef.current) armWidgetFloor(decision.last.writtenAt);
      return undefined;
    }

    void writeWidgetSnapshot(snapshot).then((accepted) => {
      // Only the newest run may commit: an older write that answers late must
      // not move the gate back to a state the card has already left.
      if (run !== widgetWriteRunRef.current) return;
      if (!accepted) {
        armWidgetRetry();
        return;
      }
      dropWidgetRetry();
      widgetRetryDelayRef.current = WIDGET_WRITE_RETRY_MS;
      widgetWriteRef.current = decision.last;
      if (decision.last) armWidgetFloor(decision.last.writtenAt);
    });
    return undefined;
  }, [
    activityRunsForActiveGateway,
    routineRead,
    activeGateway?.id,
    status,
    widgetBots,
    widgetRedact,
    widgetUsage,
    widgetTick,
    isBootstrapped,
    armWidgetFloor,
    armWidgetRetry,
    dropWidgetRetry,
  ]);

  const botGroups = useMemo(() => ({
    list: async () => {
      const client = clientRef.current;
      if (!client?.listGroups) return [];
      return client.listGroups();
    },
    create: async (input: { name: string; memberIds: string[] }) => {
      const client = clientRef.current;
      if (!client?.createGroup) throw new Error('This gateway does not manage group rooms.');
      return client.createGroup(input);
    },
    send: async (groupId: string, input: { text: string; mentionedIds?: string[] }) => {
      const client = clientRef.current;
      if (!client?.sendGroupMessage) throw new Error('This gateway does not manage group rooms.');
      return client.sendGroupMessage(groupId, input);
    },
    history: async (groupId: string) => {
      const client = clientRef.current;
      // A gate without rooms (or an older client surface) simply has no
      // replayable transcript — degrade to empty like list does.
      if (!client?.groupHistory) return [];
      return client.groupHistory(groupId);
    },
    rename: async (groupId: string, name: string) => {
      const client = clientRef.current;
      if (!client?.renameGroup) throw new Error('This gateway does not manage group rooms.');
      return client.renameGroup(groupId, name);
    },
    leave: async (groupId: string, memberId: string) => {
      const client = clientRef.current;
      if (!client?.leaveGroup) throw new Error('This gateway does not manage group rooms.');
      return client.leaveGroup(groupId, memberId);
    },
    deleteGroup: async (groupId: string) => {
      const client = clientRef.current;
      if (!client?.deleteGroup) throw new Error('This gateway does not manage group rooms.');
      return client.deleteGroup(groupId);
    },
    addMembers: async (groupId: string, memberIds: string[]) => {
      const client = clientRef.current;
      if (!client?.addGroupMembers) throw new Error('This gateway does not manage group rooms.');
      return client.addGroupMembers(groupId, memberIds);
    },
  }), []);

  const createBot = useCallback(async (input: {
    name: string;
    soul?: string;
    inheritKeys?: boolean;
    description?: string;
    modelId?: string;
    providerId?: string;
    backendId?: string;
  }): Promise<PublicBot> => {
    const client = clientRef.current;
    if (!client?.createBot) {
      throw new Error('This gateway does not create bots.');
    }
    return client.createBot(input);
  }, []);

  const updateBot = useCallback(async (input: {
    id: string;
    soul?: string;
    description?: string | null;
    modelId?: string | null;
    providerId?: string | null;
  }): Promise<PublicBot> => {
    const client = clientRef.current;
    if (!client?.updateBot) {
      throw new Error('This gateway does not edit bots.');
    }
    return client.updateBot(input);
  }, []);

  const clearBot = useCallback(() => {
    const hadBot = selectedBotIdRef.current !== undefined;
    ++botOpenRequestRef.current;
    resetSessionSelector();
    selectedBotIdRef.current = undefined;
    clientRef.current?.setBotId?.(undefined);
    setSelectedBotId(undefined);
    // Leaving a Bot Chat is not leaving the gateway, so the scope still belongs
    // to this one — recorded here so a re-attach cannot read it as foreign.
    rememberScopeGateway(activeGatewayRef.current);
    // The Bot Chat is the Bot's thread. Left pinned, the Bot-less configurable
    // surface shows the Bot's transcript and the next send carries the Bot's
    // session with no Bot. Release it and open a fresh gateway-level thread,
    // the way selectBackend does; without a Bot to leave, the scope drop alone
    // is the whole action (OPEN-1).
    if (!hadBot) return;
    const client = clientRef.current;
    client?.setSessionId(undefined);
    sessionIdRef.current = undefined;
    setCurrentSessionId(undefined);
    setMessages([]);
    if (client?.createSession) void createNewSessionRef.current?.();
  }, [resetSessionSelector, rememberScopeGateway]);

  // A surface the chat screen must move to, asked for from outside it. The
  // screen owns which surface it shows — its header, its panes and its backends
  // picker all hang off that state — while the quick-reply path opens a Bot Chat
  // here in the provider. Held on the provider, not mirrored into the screen,
  // because a reply can land while the Chat tab is unmounted: it is applied
  // when that screen is there to consume it.
  const [requestedSurface, setRequestedSurface] = useState<ChatSurface | null>(null);
  const requestSurface = useCallback((surface: ChatSurface) => {
    setRequestedSurface((prev) => pendingSurface(prev, surface));
  }, []);
  const clearRequestedSurface = useCallback(() => setRequestedSurface(null), []);

  // A request to put the cursor in the composer of a Bot Chat that is being
  // opened from outside the screen — the Bot Chat link is the only producer.
  // Held beside the requested surface so a link that lands before the screen is
  // there still opens the thread with the composer focused (item 8), and cleared
  // by the screen as it applies it: a focus is a one-shot, not a surface.
  const [requestedComposerFocus, setRequestedComposerFocus] = useState<ComposerFocus | null>(null);
  const requestComposerFocus = useCallback((focus: ComposerFocus) => {
    setRequestedComposerFocus((prev) => pendingComposerFocus(prev, focus));
  }, []);
  const clearRequestedComposerFocus = useCallback(() => setRequestedComposerFocus(null), []);

  // Text a shared link wants written into a thread's composer (item 5). Held
  // beside the requested composer focus, and for the same reason: the link is
  // answered from outside the screen, so a share that lands while the Chat tab
  // is not showing the thread it names waits for the screen that can write it.
  // A request carries no send — a shared text is a draft the operator reviews.
  //
  // The workspace the request ARRIVED in is stamped on as it is held: a draft
  // is written and saved under the gateway on screen, so words shared into one
  // workspace must never land in another's thread. The workspace is read off
  // `activeGatewayRef` rather than the state so this callback keeps one
  // identity — a producer that re-subscribes on every gateway switch is a
  // share lost mid-flap.
  const [requestedComposeRequest, setRequestedComposeRequest] = useState<ComposeRequest | null>(null);
  const requestComposeRequest = useCallback((request: ComposeRequest) => {
    const arrival = composeRequestArrival(request, activeGatewayRef.current?.id);
    setRequestedComposeRequest((prev) => pendingComposeRequest(prev, arrival));
  }, []);
  const clearRequestedComposeRequest = useCallback(() => setRequestedComposeRequest(null), []);

  // A run notice's tap names the run it settled, and the Activity list can be
  // filtered to a different Bot at the moment the tap lands (the Scorecards tap
  // leaves the tab's own filter set). Held on the provider for the same reason
  // the requested surface is: the tap can arrive while the tab is unmounted, and
  // it is applied when that screen is there to consume it.
  const [requestedRunFocus, setRequestedRunFocus] = useState<RunFocus | null>(null);
  const requestRunFocus = useCallback((focus: RunFocus) => {
    setRequestedRunFocus((prev) => pendingRunFocus(prev, focus));
  }, []);
  const clearRequestedRunFocus = useCallback(() => setRequestedRunFocus(null), []);

  /**
   * Makes a session that was just created the open conversation: pinned to the
   * client and the profile, empty, and — for a Bot — the one it reopens.
   */
  const adoptNewSession = useCallback(
    (client: PortalClient, created: HermesSession) => {
      const gateway = activeGatewayRef.current ?? activeGateway ?? undefined;
      // Gate createSession does not assign currentSessionId. Without this
      // pin, disconnect still writes the previous session onto the profile
      // and connect copies it back onto live — the new thread is orphaned.
      const pinned = pinLiveSession({ client, sessionId: created.id, profile: gateway });
      sessionIdRef.current = created.id;
      setCurrentSessionId(created.id);
      // A deliberately new thread is not the chat a first reply's pin belongs
      // to: the old conversation must not be adopted back onto it.
      const threadScope = gateway?.id;
      const threadBot = selectedBotIdRef.current;
      if (threadScope) {
        forgetThreadSession({ gatewayId: threadScope, botId: threadBot ?? undefined });
        // ...and it REPLACES the chat a Bot reopens from now on: only a
        // deliberate New session moves a Bot off its conversation (VS-129).
        if (threadBot) rememberBotChat({ gatewayId: threadScope, botId: threadBot }, created.id);
      }
      // A reply still streaming moves to the new thread only under the Gate,
      // Bot and backend it belongs to. Any other starts empty, and the reply
      // waits in its own copy for its conversation to be opened again.
      const liveRunId = activeRunIdRef.current;
      const reply = liveRunId ? liveRepliesRef.current.get(liveRunId) : undefined;
      const theirs = reply !== undefined && !sameReplyScope(reply.scope, replyScope());
      if (reply && !theirs) reply.sessionId = created.id;
      const carried = (prev: ChatMessage[]) =>
        liveRunId && !theirs ? preserveTurnBubbleAfterReload([], prev, liveRunId) : [];
      // The mirror too, now: a send in this same tick reads the conversation
      // from it, and must not send the last one's words into this one.
      messagesRef.current = carried(messagesRef.current);
      setMessages(carried);
      setSessionListState((previous) => ({
        ...previous,
        sessions: [created, ...previous.sessions],
      }));
      if (pinned && pinned !== gateway) {
        activeGatewayRef.current = pinned;
        setActiveGateway(pinned);
        persistGateway(pinned);
      }
    },
    [activeGateway, forgetThreadSession, persistGateway, rememberBotChat],
  );

  const openBot = useCallback(async (botId: string, options?: { fresh?: boolean }): Promise<boolean> => {
    const requestId = ++botOpenRequestRef.current;
    // A Bot Chat is a different thread: the ladder's interrupted turn belongs
    // to the one being left, so its windows are dropped here.
    clearInterruptedRecovery();
    const client = clientRef.current;
    const isCurrent = () =>
      requestId === botOpenRequestRef.current && clientRef.current === client;
    // An offline client says nothing about whether this gateway supports Bots.
    // Keep the offline state as the only answer; the capability refusal below
    // is reserved for a live gateway that has no Bot session surface.
    if (!client || statusRef.current !== 'connected') return false;
    if (!client?.setBotId || !client.createSession) {
      setLastError('This gateway does not expose bots.');
      // Nothing opened, and nothing is going to: this client cannot scope a
      // session to a Bot at all. A caller that asks for a surface off this call
      // has to be able to tell that REFUSAL from a landed open, so it is
      // answered rather than thrown — an exception here would read as a gateway
      // that broke, which is a different thing to say to the operator.
      return false;
    }
    // A launch can open a Bot before the remembered chats have been read back.
    // Wait for that one read rather than falling back to a title the backend
    // may already have renamed (VS-129).
    await botChatPinsReadyRef.current;
    if (!isCurrent()) return false;
    resetSessionSelector();
    client.setBotId(botId);
    selectedBotIdRef.current = botId;
    setSelectedBotId(botId);
    // A Bot is a Hermes profile of this gateway's Gate, so the scope it opens
    // belongs to this gateway.
    const scopeGateway = activeGatewayRef.current ?? activeGateway;
    rememberScopeGateway(scopeGateway);
    // The chat this device last opened for THIS Bot. A CLI backend retitles a
    // session from its first prompt, so the title a Bot Chat was created with
    // is not an identity that survives a restart (VS-129); the remembered id
    // is, and it is keyed by the Bot so one Bot can never answer for another.
    const gatewayId = scopeGateway?.id;
    const remembered = gatewayId && !options?.fresh
      ? readBotChatPin(botChatPinsRef.current, { gatewayId, botId })
      : undefined;
    try {
      if (options?.fresh) {
        // The Bot's own model, so its chat does not open on the host's default.
        const created = await client.createSession(
          undefined,
          effectiveModel(scopeGateway, selectedBackendIdRef.current, botId),
        );
        if (!isCurrent()) return false;
        adoptNewSession(client, created);
        void repairStalePinRef.current?.(client, isCurrent, activeGatewayRef.current ?? undefined);
        return true;
      }
      const chat = await loadBotChat(
        () => client.getSessions(200),
        (title) => client.createSession!(title),
        isCurrent,
        {
          id: remembered,
          // The list is a window (200 rows), and a list that failed proves
          // nothing either: read the remembered id itself, scoped to this Bot,
          // before falling back to the title match and a fresh create.
          read: async (sessionId) => {
            try {
              const raw = await client.rpcRequest('session.get', { sessionId, bot: botId });
              return botChatReadSession<HermesSession>(raw, sessionId);
            } catch {
              // An unanswerable read is not evidence of absence; the fallbacks
              // below still get their chance.
              return undefined;
            }
          },
        },
      );
      if (!chat || !isCurrent()) return false;
      // Whatever its backend now calls it, this is the chat this Bot reopens.
      // A deliberate New session replaces the id from createNewSession.
      if (gatewayId) rememberBotChat({ gatewayId, botId }, chat.id);
      // Pinning the client is not enough: connect copies stored onto live
      // before disconnect can rewrite it. Same persist as selectSession.
      const pinned = pinLiveSession({
        client,
        sessionId: chat.id,
        profile: activeGateway ?? undefined,
      });
      sessionIdRef.current = chat.id;
      setCurrentSessionId(chat.id);
      setSessionListState((previous) =>
        previous.sessions.some((session) => session.id === chat.id)
          ? previous
          : { ...previous, sessions: [chat, ...previous.sessions] },
      );
      if (pinned && pinned !== activeGateway) {
        activeGatewayRef.current = pinned;
        setActiveGateway(pinned);
        persistGateway(pinned);
      }
      if (activeGateway) void reloadHistoryFor(activeGateway);
      // The Bot Chat just opened is a thread like any other: a turn of its own
      // may still be running on the Gate.
      resumeRunningTurnsRef.current('thread');
      // A Bot's pin is only checkable once the Bot is selected: its catalogue is
      // the Bot's Hermes catalogue, which lists every provider it has.
      void repairStalePinRef.current?.(
        client,
        isCurrent,
        activeGatewayRef.current ?? activeGateway ?? undefined,
      );
      // The Bot Chat is the session a send goes to now, so the open landed.
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      // A slow host keeps the Bot: dropping it here left the Bot Chat on screen
      // while the next message went out with no Bot at all (bot-open-failure.ts).
      if (!botOpenFailureKeepsScope(error)) {
        resetSessionSelector();
        client.setBotId(undefined);
        selectedBotIdRef.current = undefined;
        setSelectedBotId(undefined);
      }
      setLastError(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }, [activeGateway, adoptNewSession, clearInterruptedRecovery, persistGateway, reloadHistoryFor, rememberBotChat, resetSessionSelector, rememberScopeGateway]);

  const openDirectChat = useCallback(async (): Promise<boolean> => {
    const requestId = ++botOpenRequestRef.current;
    clearInterruptedRecovery();
    const client = clientRef.current;
    const isCurrent = () => requestId === botOpenRequestRef.current && clientRef.current === client;
    if (!client?.createSession || statusRef.current !== 'connected') return false;
    resetSessionSelector();
    selectedBotIdRef.current = undefined;
    client.setBotId?.(undefined);
    setSelectedBotId(undefined);
    rememberScopeGateway(activeGatewayRef.current);
    const created = await client.createSession(
      undefined,
      effectiveModel(activeGatewayRef.current ?? activeGateway, selectedBackendIdRef.current, undefined),
    );
    if (!isCurrent()) return false;
    adoptNewSession(client, created);
    return true;
  }, [activeGateway, adoptNewSession, clearInterruptedRecovery, rememberScopeGateway, resetSessionSelector]);

  useEffect(() => {
    repairStalePinRef.current = async (client, isCurrent, fallbackGateway) => {
      // A pin written while its provider was signed in outlives the login: the
      // picker's lock only applies while the picker is open, so nothing else
      // stops a send to the now-dead model. Re-validate the stored pin against
      // the live catalogue off the connect path — a slow or failed catalogue
      // read must not hold up or fail the connect.
      let catalog: Awaited<ReturnType<typeof client.getModels>>;
      try {
        catalog = await client.getModels();
      } catch {
        // An unreadable catalogue says nothing about the pin — keep it.
        return;
      }
      if (!isCurrent()) return;
      const backendId = selectedBackendIdRef.current;
      const botId = selectedBotIdRef.current;
      // Validate the live profile, not the connect-time one — the operator may
      // have re-picked while the catalogue read was in flight.
      const current = activeGatewayRef.current ?? fallbackGateway;
      if (!current) return;
      const fallbackPick = (modelId: string) => ({
        modelId,
        providerId: catalog.find((entry) => entry.id === modelId)?.providerId,
      });
      // This device's own turn-failure verdict for the pin outranks a
      // catalogue that still says available (2026-09-16: omen-alpha marked
      // available under a provider every turn refused). A lock forces the
      // stale path even when the catalogue lists the model.
      const sentModel = effectiveModel(current, backendId, botId);
      if (sentModel && modelLockFor(current.modelLocks, sentModel)) {
        const fallback = modelLockFallback(
          catalog.map((entry) => ({ ...entry, modelLocks: current.modelLocks })),
          sentModel,
        );
        const stale = {
          pinned: sentModel,
          ...(fallback ? { fallback } : {}),
          reason: 'unavailable' as const,
        };
        if (!stale.fallback) {
          setMessages((prev) => appendSystemNote(prev, stalePinNote(stale)));
          return;
        }
        // The fallback keeps the chat: the next message carries it into this
        // session, so nothing is released here.
        const next = withPickedModel(current, fallbackPick(stale.fallback), backendId, botId);
        activeGatewayRef.current = next;
        setActiveGateway(next);
        persistGateway(next);
        setMessages((prev) => appendSystemNote(prev, stalePinNote(stale)));
        return;
      }
      const stale = staleModelPin(catalog, effectiveModel(current, backendId, botId), {
        // A Bot's catalogue is its Hermes catalogue, which enumerates every
        // configured provider; elsewhere absence still proves nothing.
        providersAuthoritative: Boolean(botId),
      });
      if (!stale) return;
      if (!stale.fallback) {
        setMessages((prev) => appendSystemNote(prev, stalePinNote(stale)));
        return;
      }
      // The fallback keeps the chat, as a pick does: the next message carries
      // it into this session instead of opening a fresh one on it.
      const next = withPickedModel(current, fallbackPick(stale.fallback), backendId, botId);
      activeGatewayRef.current = next;
      setActiveGateway(next);
      persistGateway(next);
      setMessages((prev) => appendSystemNote(prev, stalePinNote(stale)));
    };
  });

  const runTaskRef = useRef(runTask);
  useEffect(() => {
    runTaskRef.current = runTask;
  }, [runTask]);

  /**
   * Re-send a run-shaped outbox row once the gateway is back (D8 slice 1).
   * The run rides `runTask` — the same drive `runTaskCommand` uses — so the
   * run row, the verdict fold, the Activity entry and `notifyRunComplete`'s
   * settle are the live path's own behavior, never a second pipeline. The
   * prompt is the row's text verbatim. The flush has already opened the Bot
   * the run was typed for (`run.bot`), and the running line names it so the
   * operator can see which Bot the queued run started under. A throw lands in
   * chat exactly as the live path's failures do, and the row has already left
   * the queue, so a lost send is a lost run — the same honesty a live `/run`
   * has always had.
   */
  const sendRunQueued = useCallback(
    async (text: string, messageId: string, run?: QueuedRunShape) => {
      const message = appendLocalMessage('assistant', run?.bot ? `Running /run for ${run.bot}…` : 'Running /run…', {
        input: text.trim(),
        title: '/run',
        status: 'running',
        ephemeral: true,
      });
      try {
        if (isSlashCommandInput(text.trim())) {
          await executeGatewaySlashCommand(text.trim(), {
            runTask: (prompt, onEvent) => runTaskRef.current(prompt, onEvent),
            runAgentCommand: (command, opts) => runAgentCommand(command, opts),
            hello: activeHello,
            currentModel: activeGatewayRef.current?.model,
            gatewayRequest,
          });
        } else {
          await runTaskRef.current(text.trim());
        }
        updateLocalMessage(message, {
          text: 'Queued run started.',
          command: { input: text.trim(), title: '/run', status: 'complete', ephemeral: true },
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        updateLocalMessage(message, {
          text: `Queued run failed: ${detail}`,
          command: { input: text.trim(), title: '/run', status: 'error', ephemeral: true },
        });
        throw error;
      }
    },
    [activeHello, appendLocalMessage, gatewayRequest, runAgentCommand, updateLocalMessage],
  );

  // A queued Direct chat line leaves whatever Bot is selected before it is sent.
  const returnToDirectChatRef = useRef<() => Promise<boolean>>(async () => true);
  useEffect(() => {
    returnToDirectChatRef.current = async () => {
      if (selectedBotIdRef.current === undefined) return true;
      if (!(await openDirectChat().catch(() => false))) return false;
      requestSurface({ kind: 'configurable' });
      return true;
    };
  }, [openDirectChat, requestSurface]);

  /**
   * Flush the durable outbox once the connection is back.
   *
   * A row that names a Bot Chat — a reply typed on a bot-message notice — is
   * opened into that Bot's canonical Bot Chat first, exactly as the live reply
   * path does, because a send lands in the session the client is scoped to.
   * That is why this effect sits below `openBot`: a callback listed in the
   * dependency array cannot be declared after the effect that lists it.
   */
  useEffect(() => {
    // Pre-flight guard: a stale read only pauses a retryable flush.
    // Converting to statusRef or the connection reducer needs live-device
    // verification because it changes when this effect re-runs.
    if (status !== 'connected' || isSending || isCommandRunning || flushingOfflineRef.current) {
      return;
    }

    // A refused read must not flush an empty stand-in. Retry the read first;
    // when it lands, the merged disk rows re-trigger this effect.
    if (!offlineQueueReadRef.current) {
      void (async () => {
        try {
          const load = await loadOfflineQueueFromStore();
          if (load.read) {
            offlineQueueReadRef.current = true;
            offlineQueueRef.current = mergeOfflineQueueItems(load.items, offlineQueueRef.current);
            setOfflineQueueReadVersion((version) => version + 1);
          }
        } catch (error) {
          setLastError(error instanceof Error ? error.message : String(error));
        }
      })();
      return;
    }

    if (offlineQueueRef.current.length === 0) return;

    const activeId = activeGatewayRef.current?.id;
    if (!activeId) return;

    // A batch that ended with rows still owed is not started again by the render
    // that ended it. `isSending` drops in that same tick and is a dep of this
    // effect, so a re-queued row would go straight back out — and keep going out
    // on a gateway that is refusing or gone. What releases them is a connection
    // that is not the one that gave up.
    // A lined-up row goes only once released, and only into its own chat.
    const inFront = (item: OfflineQueueItem) =>
      item.botId === (selectedBotIdRef.current ?? undefined) &&
      item.sessionId === sessionIdRef.current &&
      item.backendId === selectedBackendIdRef.current;
    const here = (item: OfflineQueueItem) => item.gatewayId === activeId || !item.gatewayId;
    const sendable = (item: OfflineQueueItem) => here(item) && (!item.lined || (item.lined.release && inFront(item)));

    if (
      flushGaveUpOnRef.current === `${activeId}|${connectionSequenceRef.current}` &&
      // Your Send on a waiting message is a new reason to try.
      !offlineQueueRef.current.some((item) => item.lined && !item.lined.tried && sendable(item)) &&
      // So is the desk letting go of the chat that held the rest back.
      !(flushHeldRef.current && !heldSend)
    ) {
      return;
    }
    flushHeldRef.current = false;

    // Only flush items destined for the active gateway.
    const forActive = offlineQueueRef.current.filter(sendable);
    const remainder = offlineQueueRef.current.filter((item) => !sendable(item));
    if (forActive.length === 0) return;

    flushingOfflineRef.current = true;
    // The rows of this batch that still owe a send. It is the flush's own record
    // of which of the operator's lines have not moved: a row leaves it when its
    // send comes back or when the Bot-open path puts it back on the queue, and
    // whatever is left when the loop escapes is handed to the queue again by the
    // rescue below. Registering it BEFORE the queue is trimmed and persisted is
    // what keeps the batch on disk: the flush owns these rows for the duration,
    // but they are still unsent, so they stay in the durable copy until each one
    // settles and a process killed mid-flight re-flushes exactly them.
    const unsent = new Set(forActive);
    flushingOwedRef.current = unsent;
    offlineQueueRef.current = remainder;
    persistOfflineQueue();
    /** The lined-up row whose send left something on the thread. */
    let attempted: OfflineQueueItem | undefined;
    /**
     * Chats the desk has open. A row for one of them waits, and so does every
     * later row for the same chat, in order; rows for other chats still go.
     */
    const heldChats = new Set<string>();
    /** A row stopped for another reason ends the batch as it always did. */
    let stoppedOtherwise = false;
    void (async () => {
      try {
        for (const item of forActive) {
          // The chat in front changed since the batch was taken: the row stays
          // owed, and the put-back below returns it to the queue.
          if (item.lined && !inFront(item)) continue;
          // The environment this line was typed in, restored before anything is
          // sent or started. A plain reconnect puts the same backend back on its
          // own, so this is a no-op there; the operator switching backends while
          // the row waited is not, and the words would have run in an
          // environment nobody typed them in. Before the Bot open below, because selecting a
          // backend clears the Bot scope.
          if (!item.lined && item.backendId !== undefined && item.backendId !== selectedBackendIdRef.current) {
            selectBackend(item.backendId);
          }
          // A reply row names its Bot Chat; a run row carries the Bot the
          // composer held when the run was typed. Both open that Bot first, so
          // nothing is sent or started under whichever Bot is selected now.
          // A lined-up row is already in its chat; opening would move off it.
          const botToOpen = item.botId ?? (isRunQueuedRow(item) ? item.run?.bot : undefined);
          if (item.lined) {
            // Already in its chat: opening its Bot would move off it.
          } else if (botToOpen) {
            let opened = false;
            try {
              opened = await openBot(botToOpen);
            } catch {
              // A throw is a failed open, and a gateway whose client cannot
              // scope Bots REFUSES one instead (it answers false) — both are
              // non-answers, and the put-back below takes both.
              opened = false;
            }
            if (!opened) {
              // The Bot did not open, so this row is NOT sent or started: a
              // reply would land in whichever conversation the client still
              // holds, and a run would start under whichever Bot is selected.
              // It stays queued for the next connection rather than being
              // guessed into a destination the operator did not choose.
              offlineQueueRef.current.push(item);
              persistOfflineQueue();
              // Settled by that put-back, so the rescue below cannot hand this
              // same row to the queue a second time — and the durable copy holds
              // it once, because it is already back on the queue.
              unsent.delete(item);
              continue;
            }
            // The shared transcript is that Bot Chat's now, so the screen is
            // asked to follow — the request the live reply path makes.
            requestSurface({ kind: 'bot', botId: botToOpen });
          } else if (item.direct && selectedBotIdRef.current && !(await returnToDirectChatRef.current())) {
            // Nothing opened: this row and the rest stay queued.
            stoppedOtherwise = true;
            break;
          }
          // A run-shaped row re-sends through the run dispatch, not chat
          // (D8): the parked line is a RUN, and its result arrives through
          // notifyRunComplete as a live run's does. Its Bot was opened above,
          // so the run starts under the Bot it was typed for.
          if (isRunQueuedRow(item)) {
            // A run that throws has still used up its row: sendRunQueued has
            // already put the failure in the thread. Letting the throw escape
            // would re-queue the row in the finally below, and the next flush
            // would start the same run again. The flush goes on to the next row.
            try {
              await sendRunQueued(item.text, item.id, item.run);
            } catch {
              // Reported in the thread by sendRunQueued; the row is not re-sent.
            }
          } else {
            // A chat the desk refused earlier in this batch: the row keeps its
            // place behind the one that was refused.
            const target = sessionIdRef.current;
            if (target && heldChats.has(target)) continue;
            deskRefusedRef.current = false;
            const outcome = await sendChatInput(item.text, {
              fromQueue: true,
              messageId: item.id,
              // The id this line was parked with: a send the Gate already took
              // comes back as a replay of it, so a retry is exactly-once.
              turnId: item.turnId,
            });
            if (item.lined && outcome === 'failed') attempted = item;
            const refusedIn = deskRefusedRef.current;
            if (!queuedRowIsSent(outcome) && refusedIn) {
              // Nothing was taken: the desk has this chat open. The row stays
              // owed, and rows for other chats are not held back by it.
              heldChats.add(refusedIn);
              continue;
            }
            if (!queuedRowIsSent(outcome)) {
              stoppedOtherwise = true;
              // Not the Gate having this turn: the row stays owed — with its turn
              // id — and it ends the batch. The request may never have arrived
              // (`failed`), a live turn may own the thread (`busy`), or the words
              // may not have left the phone at all (`queued`, `offline`). Sending
              // the next row on that footing is how a queued line used to be
              // dropped from the durable copy.
              break;
            }
          }
          // The words have left this phone: the row is off the queue and off
          // the copy on disk, and the write is what says so before the next send
          // begins.
          unsent.delete(item);
          persistOfflineQueue();
        }
      } catch {
        // Nothing is rescued here: the `finally` below owns every row this batch
        // did not send, whichever way the loop escaped.
      } finally {
        // A row the Gate never accepted is still the operator's words, and it
        // goes back on the queue ahead of anything typed since — so every LATER
        // write carries it too. Leaving it only in the owed set put it in the
        // last write of this flush and in no other: the next line typed while
        // offline wrote a durable copy without it.
        const stranded = forActive.filter((item) => unsent.has(item));
        // Its bubble is on the thread now, so it leaves the waiting line.
        const tried = attempted ? stranded.indexOf(attempted) : -1;
        if (tried >= 0) stranded[tried] = { ...stranded[tried], lined: { release: true, tried: true } };
        if (stranded.length > 0) {
          offlineQueueRef.current = [...stranded, ...offlineQueueRef.current];
          const owed = new Set(stranded.map((item) => item.id));
          // Its line is queued again, which is what the operator sees while the
          // words are still waiting to leave this phone.
          setMessages((prev) =>
            prev.map((message) => (owed.has(message.id) ? { ...message, queued: true } : message)),
          );
          persistOfflineQueue();
        }
        // Not by the render that ended this flush, though: `isSending` drops in
        // that same tick and is one of the deps above, so a re-queued row would
        // be sent again at once — and again, and again, on a gateway that is
        // refusing everything or is not there at all. The next connection, or
        // another gateway, is what releases them; a restart before that re-reads
        // them from the durable copy.
        flushGaveUpOnRef.current = stranded.length > 0 ? `${activeId}|${connectionSequenceRef.current}` : null;
        flushHeldRef.current = stranded.length > 0 && heldChats.size > 0 && !stoppedOtherwise;
        flushingOfflineRef.current = false;
        // The flush owes nothing now, so the queue is the whole truth again and
        // every later write is the queue alone.
        flushingOwedRef.current = null;
        // Released while this batch was out: nothing else would look again.
        if (stranded.length === 0) publishLined();
      }
    })();
  }, [
    currentSessionId,
    heldSend,
    isCommandRunning,
    isSending,
    linedRows,
    openBot,
    persistOfflineQueue,
    publishLined,
    requestSurface,
    selectBackend,
    selectedBackendId,
    selectedBotId,
    sendChatInput,
    sendRunQueued,
    status,
  ]);

  const createNewSession = useCallback(async (title?: string) => {
    const client = clientRef.current;
    if (!client?.createSession) {
      // The selector is reachable in a flap with no client. A bare return left
      // the sheet up with no new thread and no word said; close it and name
      // the connection instead (OPEN-2).
      closeSessionSelector();
      setLastError('Not connected — a new chat could not be opened.');
      return;
    }
    // The thread is being replaced under the ladder's feet; its windows reload
    // the thread that was just left.
    clearInterruptedRecovery();
    try {
      // Opened on the operator's model, so it is listed under that one and not
      // under the host's default.
      // The Bot ref, not the state: a fresh thread opened from clearBot in the
      // same tick must not be pinned to the Bot that was just left (OPEN-1).
      const created = await client.createSession(
        title,
        effectiveModel(activeGateway, selectedBackendId, selectedBotIdRef.current),
      );
      adoptNewSession(client, created);
    } catch (error) {
      setLastError(error instanceof Error ? error.message : String(error));
    }
    closeSessionSelector();
    // A thread that did open can already have a turn running on the Gate.
    resumeRunningTurnsRef.current('thread');
  }, [
    activeGateway,
    adoptNewSession,
    clearInterruptedRecovery,
    closeSessionSelector,
    selectedBackendId,
    selectedBotIdRef,
  ]);
  useEffect(() => {
    createNewSessionRef.current = createNewSession;
  }, [createNewSession]);

  const readScopedSessions = useCallback(
    async (gatewayId: string, scope: { backendId: string; botId?: string }, limit = SESSION_LIST_PAGE_SIZE) => {
      const client = clientRef.current;
      const gateway = activeGatewayRef.current;
      if (!client || gateway?.id !== gatewayId) throw new Error('Not connected');
      const sessions = client.listScopedSessions
        ? await client.listScopedSessions(scope, limit, ALL_CHATS_READ_TIMEOUT_MS)
        : await client.getSessions(limit);
      // A switch during the read: these rows belong to the PC left behind.
      if (clientRef.current !== client || activeGatewayRef.current?.id !== gatewayId) {
        throw new Error('The gateway changed');
      }
      const cacheId = scopeCacheId(gateway, scope.botId, scope.backendId);
      if (cacheId) void writeCached('sessions', cacheId, 'page1', sessions).catch(() => undefined);
      return sessions;
    },
    [],
  );

  const rememberedSessions = useCallback(
    async (gatewayId: string, scope: { backendId: string; botId?: string }) => {
      const gateway = activeGatewayRef.current;
      if (gateway?.id !== gatewayId) return undefined;
      const cacheId = scopeCacheId(gateway, scope.botId, scope.backendId);
      if (!cacheId) return undefined;
      return (await readCached<HermesSession[]>('sessions', cacheId, 'page1'))?.value;
    },
    [],
  );

  const readWork = useCallback(async (gatewayId: string): Promise<Work | null> => {
    const client = clientRef.current;
    const gateway = activeGatewayRef.current;
    if (!client || gateway?.id !== gatewayId || typeof client.readWork !== 'function') return null;
    try {
      const parsed = parseWork(await client.readWork());
      if (clientRef.current !== client || activeGatewayRef.current?.id !== gatewayId) return null;
      folderMemory.setFolders(gatewayId, parsed.folders);
      for (const chat of parsed.chats) {
        if (chat.folder.id) folderMemory.keepChat(gatewayId, chat.id, chat.folder.id);
      }
      return parsed;
    } catch (error) {
      // An old Gate answers 404: today's list stays exactly as it is.
      if (error instanceof GatewayHttpError && error.status === 404) return null;
      throw error;
    }
  }, []);

  const copyChat = useCallback(async (chat: AllChat): Promise<AllChat> => {
    const client = clientRef.current;
    if (!client?.copySession || !chat.scope.backendId) {
      throw new Error('That chat cannot be copied on this PC.');
    }
    const created = await client.copySession(chat.id, {
      backendId: chat.scope.backendId,
      ...(chat.scope.botId ? { botId: chat.scope.botId } : {}),
      ...(chat.scope.folderId ? { folderId: chat.scope.folderId } : {}),
      title: chat.title,
    });
    return {
      ...chat,
      id: created.id,
      title: created.title ?? `${chat.title} (copy)`,
      lastActive: typeof created.last_active === 'number'
        ? (created.last_active > 1_000_000_000_000 ? created.last_active : created.last_active * 1000)
        : Date.now(),
      pinned: false,
      desk: undefined,
    };
  }, []);

  const setFolderChats = useCallback(async (id: string, on: boolean) => {
    const client = clientRef.current;
    if (!client?.setFolderChats) throw new Error('This PC does not allow folder chats.');
    await client.setFolderChats(id, on);
  }, []);

  const deleteSessionById = useCallback(
    async (sessionId: string, scope?: { backendId: string; botId?: string; gatewayId: string }) => {
      const client = clientRef.current;
      if (scope && activeGatewayRef.current?.id !== scope.gatewayId) {
        return { ok: false, reason: 'That chat is on another PC.' };
      }
      if (!client?.deleteSession) {
        // Silent no-op before: the row stayed listed and nothing was said
        // (OPEN-2).
        const reason = 'Not connected — the chat could not be deleted.';
        setLastError(reason);
        return { ok: false, reason };
      }
      // The same id under another Bot or backend is another chat.
      const onScreen = !scope || (scope.botId
        ? scope.botId === selectedBotIdRef.current
        : !selectedBotIdRef.current
          && (!scope.backendId || !selectedBackendIdRef.current || scope.backendId === selectedBackendIdRef.current));
      try {
        if (scope) await client.deleteSession(sessionId, scope);
        else await client.deleteSession(sessionId);
        if (activeGatewayRef.current) {
          allChatsStore.drop(activeGatewayRef.current.id, sessionId, scope ?? {
            backendId: selectedBackendIdRef.current ?? '',
            botId: selectedBotIdRef.current,
          });
          // A chat deleted in the app takes its on-device model-change lines too.
          void forgetModelChanges({ gatewayId: activeGatewayRef.current.id, sessionId });
        }
        // The thread's device-local transcript would outlive its row and merge
        // back into a later paint. Best-effort: the delete already landed on
        // the Gate, so a storage refusal must not turn it into a failure.
        if (activeGateway) {
          const sessionKey = activeGateway.sessionKey ?? sessionId;
          await removeTranscriptsForSession(activeGateway.id, sessionKey, sessionId).catch(() => undefined);
        }
        if (!onScreen) return { ok: true };
        setSessionListState((previous) => ({
          ...previous,
          sessions: previous.sessions.filter((session) => session.id !== sessionId),
        }));
        if (sessionIdRef.current === sessionId) {
          sessionIdRef.current = undefined;
          setCurrentSessionId(undefined);
          setMessages((prev) => {
            // Mirror the new-session path: a live reply's bubble is carried
            // across the clear so its remaining deltas are not discarded.
            const liveRunId = activeRunIdRef.current;
            return liveRunId ? preserveTurnBubbleAfterReload([], prev, liveRunId) : [];
          });
          if (activeGateway) void reloadHistoryFor(activeGateway);
        }
        return { ok: true };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        setLastError(reason);
        return { ok: false, reason };
      }
    },
    [activeGateway, reloadHistoryFor],
  );

  const deleteLocalMessage = useCallback(
    (id: string) => {
      setMessages((prev) => prev.filter((message) => message.id !== id));
      const before = offlineQueueRef.current.length;
      offlineQueueRef.current = offlineQueueRef.current.filter((item) => item.id !== id);
      if (offlineQueueRef.current.length !== before) persistOfflineQueue();
      // A command bubble's durable copy lives in the transcript store, which
      // the next history reload merges back in. Drop it there too, or Delete
      // only lasts until the next reload (TAIL-1).
      const gateway = activeGatewayRef.current;
      if (gateway) {
        const sessionKey = gateway.sessionKey ?? sessionIdRef.current ?? 'default';
        void removeTranscript(gateway.id, sessionKey, id).then((updated) => setTranscripts(updated)).catch(reportTranscriptWriteFailure);
      }
    },
    [persistOfflineQueue],
  );

  const submitPairingCode = useCallback(async (code: string) => {
    const recovery = pairingRecovery;
    if (!recovery) return { status: 'unreachable', reason: 'Pairing is no longer active.' } as const;
    const identity = recovery.identity ?? await identifyGateway({ baseUrl: recovery.gateway.url, timeoutMs: 10_000 });
    if (identity.kind !== 'custom' || !identity.manifest?.auth?.grantPath) {
      return { status: 'unreachable', reason: 'Could not identify the Gate access endpoint.' } as const;
    }
    const result = await requestGatewayAccess({
      baseUrl: recovery.gateway.url,
      identity,
      code,
    });
    if (result.status === 'granted' && result.token) {
      const repaired = { ...recovery.gateway, token: result.token };
      await carryDefinitions(recovery.gateway, repaired);
      await persistGateway(repaired);
      void forgetPendingPairing();
      setPairingDetails(null);
      setPairingRecovery(null);
      applyConnectionPhase('connecting');
      await connectGatewayRef.current(repaired);
    }
    return result;
  }, [pairingRecovery, persistGateway, applyConnectionPhase]);

  const value = useMemo<GatewayContextValue>(
    () => ({
      gateways,
      activeGateway,
      activeHello,
      status,
      authRefused,
      statusDetail,
      connectionPhase,
      probeMessage,
      lastError,
      clearLastError,
      deviceId,
      deviceIdState,
      deviceIdError,
      reloadDeviceId,
      pairingDetails,
      submitPairingCode,
      settings,
      isBootstrapped,
      needsOnboarding,
      refreshGateways,
      addGateway,
      replaceGatewayRoute,
      deleteGateway,
      renameGateway,
      connectGateway,
      disconnectGateway,
      sendChatInput,
      stopStreaming,
      gateHoldsTurns,
      waitingMessage,
      lineUpMessage,
      sendWaitingNow,
      removeWaitingMessage,
      reloadHistory,
      gatewayRequest,
      gatewayFetch,
      backends,
      activeManifest,
      selectedBackendId,
      selectBackend,
      selectedBotId,
      listBots,
      canReadBotSessions,
      readBotSessions,
      createBot,
      updateBot,
      hasBotManagement,
      hasGroupRooms,
      openBot,
      openDirectChat,
      clearBot,
      requestedSurface,
      requestSurface,
      clearRequestedSurface,
      requestedComposerFocus,
      requestComposerFocus,
      clearRequestedComposerFocus,
      requestedComposeRequest,
      requestComposeRequest,
      clearRequestedComposeRequest,
      requestedRunFocus,
      requestRunFocus,
      clearRequestedRunFocus,
      botJobs,
      routineRead,
      botGroups,
      cron,
      activityFeed,
      pcAlerts,
      relatedWorkflows,
      workflowTools,
      runAgentCommand,
      dynamicCommands,
      setupFromPcAddress,
      pendingGatewayAddressUpdate: pendingGatewayAddressUpdate
        ? { gatewayName: gatewayName(pendingGatewayAddressUpdate.gateway), address: pendingGatewayAddressUpdate.address }
        : null,
      acceptGatewayAddressUpdate,
      retryAutoConnect,
      autoRetry,
      setAutoConnect,
      recentCommands,
      commandTranscripts,
      retryCommand,
      cancelCommand,
      capabilitySnapshot,
      refreshCapabilities,
      pendingConfirmation,
      confirmPendingAction,
      cancelPendingConfirmation,
      pendingRunApproval,
      resolveRunApproval,
      pendingApprovals,
      pendingApprovalsState,
      pendingApprovalsError,
      refreshPendingApprovals,
      pendingQuestions,
      refreshPendingQuestions,
      answerQuestion,
      declineQuestion,
      decideApproval,
      approvalBusy,
      tlsFingerprintChange: tlsFingerprintChange
        ? {
            previousFingerprint: tlsFingerprintChange.previousFingerprint,
            observedFingerprint: tlsFingerprintChange.observedFingerprint,
            gatewayName: gatewayName(tlsFingerprintChange.gateway),
            gatewayId: tlsFingerprintChange.gateway.id,
            ...(tlsFingerprintChange.error ? { error: tlsFingerprintChange.error } : null),
            ...(tlsFingerprintChange.pending ? { pending: true } : null),
          }
        : null,
      approveTlsFingerprintChange,
      rejectTlsFingerprintChange,
      runTask,
      activityRuns,
      activityRunsForActiveGateway,
      stopActivityRun,
      loadRunEvents,
      modelPicker,
      openModelPicker,
      closeModelPicker,
      selectModel,
      chatModel,
      clearModelLock: clearDeviceModelLock,
      modelCatalog,
      modelCatalogError,
      modelCatalogLoaded,
      sessionSelector,
      openSessionSelector,
      closeSessionSelector,
      selectSession,
      sessionList: sessionListState.sessions,
      sessionListError: sessionListCopy(sessionListState),
      sessionListLoaded: sessionListState.loaded,
      sessionListHasOlder,
      loadingOlderSessions,
      loadOlderSessions,
      currentSessionId,
      historyLoading,
      prepareCallSession,
      adoptThreadSession,
      resumeThreadSession,
      createNewSession,
      readScopedSessions,
      readWork,
      copyChat,
      setFolderChats,
      heldSend,
      clearHeldSend,
      continueAnyway,
      rememberedSessions,
      deleteSessionById,
      deleteLocalMessage,
      hasMoreHistory,
      loadingEarlierHistory,
      loadEarlierMessages,
    }),
    [
      gateways, activeGateway, activeHello, status, authRefused, statusDetail, connectionPhase, probeMessage,
      lastError, clearLastError, deviceId, deviceIdState, deviceIdError, reloadDeviceId,
      pairingDetails, submitPairingCode, pendingGatewayAddressUpdate,
      settings, isBootstrapped, needsOnboarding, refreshGateways, addGateway, replaceGatewayRoute, deleteGateway, renameGateway,
      connectGateway, disconnectGateway, sendChatInput, stopStreaming, reloadHistory,
      gateHoldsTurns, waitingMessage, lineUpMessage, sendWaitingNow, removeWaitingMessage,
      cron, activityFeed, pcAlerts, gatewayRequest, gatewayFetch, backends, activeManifest, selectedBackendId, selectBackend, selectedBotId, listBots, canReadBotSessions, readBotSessions, createBot, updateBot, hasBotManagement, hasGroupRooms, openBot, openDirectChat, clearBot, requestedSurface, requestSurface, clearRequestedSurface, requestedComposerFocus, requestComposerFocus, clearRequestedComposerFocus, requestedComposeRequest, requestComposeRequest, clearRequestedComposeRequest, requestedRunFocus, requestRunFocus, clearRequestedRunFocus, botJobs, routineRead, botGroups, runAgentCommand, setupFromPcAddress, acceptGatewayAddressUpdate, pendingGatewayAddressUpdate, retryAutoConnect, autoRetry,
      setAutoConnect, recentCommands, commandTranscripts, retryCommand, cancelCommand, capabilitySnapshot,
      refreshCapabilities, pendingConfirmation, confirmPendingAction, cancelPendingConfirmation,
      pendingRunApproval, resolveRunApproval,
      pendingApprovals, pendingApprovalsState, pendingApprovalsError, refreshPendingApprovals, pendingQuestions, refreshPendingQuestions, answerQuestion, declineQuestion, decideApproval, approvalBusy,
      approveTlsFingerprintChange,
      rejectTlsFingerprintChange,
      runTask, activityRuns, activityRunsForActiveGateway, stopActivityRun, loadRunEvents, modelPicker, openModelPicker, closeModelPicker,
      selectModel, chatModel, modelCatalog, modelCatalogError, modelCatalogLoaded, sessionSelector, clearDeviceModelLock,
      openSessionSelector, closeSessionSelector, selectSession, sessionListState, currentSessionId,
      sessionListHasOlder, loadingOlderSessions, loadOlderSessions,
      historyLoading, createNewSession, deleteSessionById, readScopedSessions, rememberedSessions, deleteLocalMessage,
      readWork, copyChat, setFolderChats, heldSend, clearHeldSend, continueAnyway,
      prepareCallSession, adoptThreadSession, resumeThreadSession,
      tlsFingerprintChange,
      dynamicCommands,
      relatedWorkflows,
      workflowTools,
      hasMoreHistory, loadingEarlierHistory, loadEarlierMessages,
    ],
  );

  // The three streaming-scoped states live in a nested context, so a
  // coalesced streamed frame (iter-015) rebuilds only this value and
  // re-renders the chat surface alone — the other mounted tabs keep the
  // outer value's identity.
  const chatSurfaceValue = useMemo<ChatSurfaceContextValue>(
    () => ({ messages, isSending, isCommandRunning }),
    [messages, isSending, isCommandRunning],
  );

  return (
    <GatewayContext.Provider value={value}>
      <ChatSurfaceContext.Provider value={chatSurfaceValue}>
        {children}
      </ChatSurfaceContext.Provider>
    </GatewayContext.Provider>
  );
}

export type { ChatSurfaceContextValue, GatewayContextValue };

/**
 * Mounts a prepared gateway value with no live Gate behind it. The showcase
 * provider (`demo-gateway-provider.tsx`, dev web only) is its one caller: it
 * lets the real screens render against a fixed fleet so a design pass can be
 * seen end to end without handing a browser the operator's token.
 */
export function GatewayValueProvider({
  value,
  chat,
  children,
}: {
  value: GatewayContextValue;
  chat: ChatSurfaceContextValue;
  children: React.ReactNode;
}) {
  return (
    <GatewayContext.Provider value={value}>
      <ChatSurfaceContext.Provider value={chat}>{children}</ChatSurfaceContext.Provider>
    </GatewayContext.Provider>
  );
}

export function useChatSurface() {
  const context = useContext(ChatSurfaceContext);
  if (!context) throw new Error('useChatSurface must be used within GatewayProvider');
  return context;
}

export function useGateway() {
  const context = useContext(GatewayContext);
  if (!context) throw new Error('useGateway must be used within GatewayProvider');
  return context;
}
