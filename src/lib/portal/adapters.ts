// ─── Gateway adapter registry ─────────────────────────────────────
// Maps an identified GatewayKind to a concrete client. The provider
// talks to a single PortalClient surface; each adapter speaks its own
// dialect underneath. See docs/portal-architecture.md §6.

import type { ApprovalIdentity } from '@/lib/gateway/runs';
import Constants from 'expo-constants';
import { advertisedIpv4, ipv4FromExpoExtra } from '@/lib/gateway/host-lookup';
import { HermesGatewayClient, type GatewayClientCallbacks } from '@/lib/gateway/client';
import type { PublicBot } from '@/lib/gateway/bots';
import type { BotGroupRoom, GroupReply, GroupTranscriptEntry, GroupTurnError } from '@/lib/gateway/groups';
import { ManifestClient } from '@/lib/gateway/manifest-client';
import { cleartextRefusalMessage } from '@/lib/gateway/security';
import type { RoutineScope } from '@/lib/gateway/activity-feed';
import { OpenClawAdapterClient } from '@/lib/portal/openclaw-adapter';
import type { GatewayIdentity } from '@/lib/portal/identify';
import type {
  ConnectionStatus,
  GatewayCapabilities,
  GatewayKind,
  GatewayProfile,
  HealthResponse,
  HermesSession,
  ModelInfo,
  SessionMessage,
  SessionMessagePage,
} from '@/lib/gateway/types';

/** The unified client surface the provider uses, regardless of kind. */
export interface PortalClient {
  alertClient?(deviceId?: string | null): import('@/lib/alerts/alerts').AlertClient;
  connect(): Promise<void> | void;
  disconnect(): void;
  readonly connectionStatus: ConnectionStatus;
  readonly statusDetail: string;
  /**
   * True while the last disconnect was the gateway refusing our credentials.
   * The status callback fires before the connect() rejection reaches the
   * provider, so this is how a "wrong key" tells itself apart from "gateway
   * down" and refuses to schedule a retry that can never succeed.
   */
  readonly authRejected?: boolean;
  updateProfile(profile: GatewayProfile): void;
  /**
   * Take on a manifest read after this client was built, and publish what it
   * now offers. Only a manifest-driven client has one.
   */
  adoptManifest?(manifest: import('@/lib/portal/manifest').GatewayManifest): Promise<void>;
  get sessionId(): string | undefined;
  setSessionId(id: string | undefined): void;
  healthCheck(timeoutMs?: number): Promise<HealthResponse | null>;
  rpcRequest<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  streamChat(
    messages: { role: string; content: string | import('@/lib/gateway/chat-parts').ChatContentPart[] }[],
    onDelta: (text: string) => void,
    options?: {
      model?: string;
      /** How long the model thinks; a gateway without the field ignores it. */
      effort?: string;
      /** Owning provider, when known — disambiguates a model id declared by more than one. */
      providerId?: string;
      /** Only an auto-sent hands-free transcript; typed messages omit this. */
      source?: 'voice';
      sessionId?: string;
      signal?: AbortSignal;
      /** OpenAI-style tool_calls deltas when the gateway emits them. */
      onToolCall?: (tool: import('@/lib/gateway/types').ChatToolCall) => void;
      /** Reasoning/thinking deltas streamed alongside content, when the model exposes them. */
      onReasoning?: (text: string) => void;
      onTelemetryWarning?: (message: string) => void;
      onVoiceApproval?: (approval: import('@/lib/voice/voice-stream-protocol').VoiceApprovalFrame) => void;
      /**
       * Which model actually served the turn, once the gateway says so.
       * Backends substitute — reporting only the request would keep repeating
       * the operator's own choice back at them.
       */
      onModelReport?: (report: import('@/lib/gateway/run-failures').ModelReport) => void;
      /** The turn id minted for this send, so a cancel can name it. */
      onTurnId?: (turnId: string) => void;
      /**
       * The turn id to send under, when the caller already minted one. A queued
       * line keeps its id across every resend, so a retry the Gate already took
       * comes back as a replay of the SAME turn instead of starting a second one
       * (design spec §4.1). Omitted, the client mints one exactly as before.
       */
      turnId?: string;
      /**
       * The gateway accepted the turn: its stream started (HTTP 200), or it
       * replayed the turn this id already named (`X-Versutus-Turn-Resumed`).
       * This is the difference between "the call returned" and "the Gate has the
       * work", and it is what the outbox needs before it drops a queued line.
       */
      onAccepted?: (turnId: string) => void;
      /** A session the gateway adopted for the turn, when it reports one. */
      onSession?: (sessionId: string) => void;
    },
  ): Promise<string>;
  /**
   * Stop a turn server-side. Optional: a gateway that hosts no cancel route
   * (a direct Hermes) omits it and the caller falls back to aborting locally.
   */
  cancelTurn?(turnId: string): Promise<boolean | void>;
  /**
   * The Gate's turn journal, so a reopened app can find the turn that is still
   * running and follow it (design spec §4.2). Optional: a gateway with no
   * journal — a direct Hermes, an older Gate — omits the whole group, and every
   * caller falls back to what it did before.
   */
  listTurns?(filter?: import('@/lib/gateway/turns').TurnListFilter): Promise<import('@/lib/gateway/turns').TurnMeta[]>;
  /** One turn's record, or null when this device's journal no longer holds it. */
  getTurn?(turnId: string): Promise<import('@/lib/gateway/turns').TurnMeta | null>;
  /** Replay a turn's journal and follow it to `[DONE]`. */
  streamTurnEvents?(
    turnId: string,
    options: import('@/lib/gateway/turns').TurnEventStreamOptions,
  ): Promise<import('@/lib/gateway/turns').TurnStreamResult>;
  /**
   * True once this gateway has answered 404 for `/v1/turns` in this session.
   * One refusal is a fact about the gateway, so the app stops asking instead of
   * re-reading a route that does not exist.
   */
  readonly turnsUnsupported?: boolean;
  getModels(): Promise<ModelInfo[]>;
  getCapabilities(): Promise<GatewayCapabilities>;
  /** Whether the manifest explicitly offers session management. */
  readonly canManageSessions?: boolean;
  getSessions(limit?: number): Promise<HermesSession[]>;
  /**
   * One Bot's own catalogue, with the Bot named in the query instead of taken
   * from the client's stored scope — the per-Bot spend read. Optional: an
   * adapter that cannot scope a session list by Bot omits it, and the per-Bot
   * section then degrades to the gateway total alone.
   */
  listBotSessionCatalogue?(botId: string, limit?: number): Promise<HermesSession[]>;
  /**
   * `model` is what the session opens on, and what it is listed under. Later
   * messages carry their own (ADR 0023); a caller that has a model passes it
   * here so the first one does not open on the host default.
   */
  createSession?(title?: string, model?: string): Promise<HermesSession>;
  /** Hermes profile selector on a Gate. Omitted on adapters that are not the Gate. */
  listBots?(): Promise<PublicBot[]>;
  /** `listBots` with the backends that did not answer named beside the rows. */
  readBots?(): Promise<{ bots: PublicBot[]; gaps: string[] }>;
  createBot?(input: {
    name: string;
    soul?: string;
    inheritKeys?: boolean;
    description?: string;
    modelId?: string;
    providerId?: string;
    backendId?: string;
  }): Promise<PublicBot>;
  /** Edit an existing Bot's soul, description or model pin; null clears a description or a pin. Gate adapters only. */
  updateBot?(input: {
    id: string;
    soul?: string;
    description?: string | null;
    modelId?: string | null;
    providerId?: string | null;
  }): Promise<PublicBot>;
  /**
   * Cron transparency, Gate adapters only. Omitted on adapters that cannot
   * join a job to the runs it wrote — the surface then does not render at all,
   * rather than showing an empty list that looks like "no scheduled work".
   */
  listCronJobs?(scope?: RoutineScope): Promise<import('@/lib/gateway/cron').CronJob[]>;
  cronRuns?(jobId: string, backendId?: string | RoutineScope): Promise<import('@/lib/gateway/cron').CronRun[]>;
  cronTranscript?(runId: string, limit?: number, scope?: RoutineScope): Promise<import('@/lib/gateway/cron').CronTurn[]>;
  /**
   * Activity's universal read. Optional: a direct host or an older Gate that
   * does not serve /v1/activity omits it, and the caller reports that honestly
   * rather than showing an empty feed as if the day held nothing.
   */
  getActivityFeed?(since: string, backendId?: string): Promise<import('@/lib/gateway/activity-feed').ActivityFeed>;
  getRoutineFeed?(backendId?: string): Promise<import('@/lib/gateway/activity-feed').RoutineFeed>;
  /** Plan limits. Omitted on a host that has no Usage route; the caller then says so. */
  readUsage?(options?: { fresh?: boolean }): Promise<import('@/lib/usage/types').UsageReading>;
  /** The four bells. Omitted on a host that has no alerts route. */
  readUsageAlerts?(deviceId?: string | null): Promise<import('@/lib/usage/alerts').UsageAlerts>;
  saveUsageAlerts?(alerts: import('@/lib/usage/alerts').UsageAlerts, deviceId?: string | null): Promise<import('@/lib/usage/alerts').UsageAlerts>;
  listJobs?(): Promise<{ id: string; name?: string; paused?: boolean }[]>;
  createJob?(
    input: { name: string; prompt: string; schedule: string },
    scope?: string | RoutineScope,
  ): Promise<{ id: string; name?: string }>;
  runJob?(jobId: string, backendId?: string | RoutineScope): Promise<void>;
  setJobPaused?(jobId: string, paused: boolean, backendId?: string | RoutineScope): Promise<void>;
  removeJob?(jobId: string, backendId?: string | RoutineScope): Promise<void>;
  canUpdateJob?(scope: RoutineScope): boolean;
  updateJob?(
    jobId: string,
    input: { name: string; schedule: string; prompt: string },
    scope: RoutineScope,
  ): Promise<void>;
  /** Gate-owned group rooms. Omitted when the manifest advertises no botGroups endpoint. */
  listGroups?(): Promise<BotGroupRoom[]>;
  createGroup?(input: { name: string; memberIds: string[] }): Promise<BotGroupRoom>;
  sendGroupMessage?(
    groupId: string,
    input: { text: string; mentionedIds?: string[] },
    /**
     * How long to wait for the whole round. A send runs every member's turn
     * server-side before it answers, so the transport's 30 s default is too
     * short; an adapter that omits this uses its own round bound.
     */
    timeoutMs?: number,
  ): Promise<{ replies: GroupReply[]; errors?: GroupTurnError[]; roomDisbanded?: boolean }>;
  /** Stored room transcript; omitted when the gate has no rooms endpoint. */
  groupHistory?(groupId: string): Promise<GroupTranscriptEntry[]>;
  renameGroup?(groupId: string, name: string): Promise<BotGroupRoom>;
  leaveGroup?(groupId: string, memberId: string): Promise<BotGroupRoom>;
  deleteGroup?(groupId: string): Promise<{ ok: boolean }>;
  addGroupMembers?(groupId: string, memberIds: string[]): Promise<BotGroupRoom>;
  handoffMention?(input: { fromId: string; toId: string; text: string }): Promise<unknown>;
  setBotId?(id: string | undefined): void;
  setBackendId?(id: string | undefined): void;
  readonly botId?: string;
  /** `scope` names the Bot or backend a chat lives in, on gateways that have them. */
  deleteSession?(sessionId: string, scope?: { backendId?: string; botId?: string; folderId?: string }): Promise<void>;
  /** One scope's newest chats, without moving the scope the app is on. */
  listScopedSessions?(
    scope: { backendId?: string; botId?: string; folderId?: string },
    limit: number,
    timeoutMs: number,
  ): Promise<HermesSession[]>;
  /** Chats across every allowed folder; 404 on an old Gate. */
  readWork?(): Promise<unknown>;
  /** Copy a chat so the phone never writes into the desk's chat. */
  copySession?(
    sessionId: string,
    body: { backendId: string; botId?: string; folderId?: string | null; title?: string },
  ): Promise<HermesSession>;
  /** Turn "Chats can work here" on or off for one folder. */
  setFolderChats?(id: string, on: boolean): Promise<unknown>;
  getSessionMessages(sessionId: string, limit?: number): Promise<SessionMessage[]>;
  /**
   * One page of history ending just before `before`. Optional: adapters for
   * gateways with no cursor support omit it, and callers fall back to
   * re-fetching with a larger limit.
   */
  getSessionMessagePage?(
    sessionId: string,
    limit?: number,
    before?: string,
  ): Promise<SessionMessagePage>;
  /** Read-only file diffs from backends that expose a real session diff API. */
  getSessionChanges?(sessionId: string): Promise<{
    supported: boolean;
    files: { path: string; status: string; additions: number; deletions: number; patch?: string }[];
  }>;
  stopRun(runId: string): Promise<void>;
  /**
   * Authenticated fetch against the gateway origin for routes that are not RPC
   * and not chat — CLI run submission and its SSE event stream. Keeps transport
   * details (base URL, bearer, session key) inside the adapter.
   */
  authorizedFetch?(path: string, init?: RequestInit): Promise<Response>;
  /** Pause automatic reconnect (e.g. app backgrounded). */
  suspendReconnect(): void;
  /** Resume automatic reconnect; attempts immediately if not connected. */
  resumeReconnect(): void;
  /**
   * Re-arm the liveness monitor after a foreground return that found a live
   * connection healthy, without reconnecting it. Optional: adapters without a
   * monitor omit it.
   */
  resumeMonitoring?(): void;
  /**
   * Probe liveness NOW on the caller's own evidence of trouble, instead of
   * waiting out the health interval. Optional: adapters without a health probe
   * omit it and the caller keeps the interval's answer.
   */
  nudge?(reason: string): void;
  /**
   * Re-verify a client that still claims 'connected', in place. Preferred over
   * rebuilding the client, which discards a live connection to re-earn the
   * same answer. Optional: adapters that cannot re-verify omit it.
   */
  forceReconnect?(): void;
  /** Agentic runs with approval gates — Hermes adapters only. */
  startRun?(
    prompt: string,
    options?: { sessionId?: string; model?: string },
  ): Promise<{ run_id: string; status: string; session_id?: string }>;
  getRunStatus?(runId: string): Promise<{ run_id: string; status: string; result?: string; error?: string }>;
  streamRunEvents?(
    runId: string,
    onEvent: (event: { type: string; data?: Record<string, unknown>; timestamp?: number }) => void,
    signal?: AbortSignal,
  ): Promise<void>;
  resolveApproval?(runId: string, approved: boolean, feedback?: string, request?: ApprovalIdentity): Promise<void>;
}

/** Callbacks accepted by every adapter (params kept loose on purpose). */
export type PortalClientCallbacks = {
  onStatus?: (
    status: ConnectionStatus,
    detail?: string,
    info?: { authRejected?: boolean },
  ) => void;
  onHello?: (hello: unknown) => void;
  onPairingRequired?: (details: unknown) => void;
  onChatEvent?: (payload: unknown) => void;
  onError?: (message: string) => void;
  onHealthCheck?: (healthy: boolean, info?: HealthResponse) => void;
  onCapabilities?: (capabilities: GatewayCapabilities) => void;
};

export type AdapterDefinition = {
  kind: GatewayKind;
  label: string;
  /** Whether this adapter speaks the Hermes HTTP dialect. */
  hermesSurface: boolean;
};

export const ADAPTERS: AdapterDefinition[] = [
  { kind: 'hermes', label: 'Hermes', hermesSurface: true },
  { kind: 'openclaw', label: 'OpenClaw', hermesSurface: false },
  { kind: 'custom', label: 'Custom (manifest)', hermesSurface: false },
  { kind: 'unknown', label: 'Generic HTTP', hermesSurface: true },
];

export function adapterForKind(kind: GatewayKind): AdapterDefinition {
  return ADAPTERS.find((adapter) => adapter.kind === kind) ?? ADAPTERS[3];
}

/**
 * Create the client for an identified gateway kind.
 * - hermes / unknown → HermesGatewayClient (HTTP + SSE)
 * - openclaw → OpenClawAdapterClient (WS v4 with a Hermes-shaped surface)
 * - custom → ManifestClient when an identity with usable manifest routes is
 *   supplied (requires endpoints.health so connect can probe); falls back to
 *   the Hermes-shaped HTTP adapter when the manifest has no usable routes.
 */
function profileWithAlternateIpv4(profile: GatewayProfile, identity?: GatewayIdentity): GatewayProfile {
  return {
    ...profile,
    alternateIpv4: advertisedIpv4({
      advertised: identity?.manifest?.transport?.ipv4,
      configuredHosts: [
        ...(profile.alternateIpv4 ?? []),
        ...ipv4FromExpoExtra(Constants.expoConfig?.extra),
      ],
    }),
  };
}

export function createClientForKind(
  kind: GatewayKind,
  profile: GatewayProfile,
  callbacks: PortalClientCallbacks = {},
  identity?: GatewayIdentity,
): PortalClient {
  const reachable = profileWithAlternateIpv4(profile, identity);
  // The request path's one gate: every client that attaches the Bearer token
  // to an outbound request is built here, so a profile whose transport the
  // save path would refuse is refused again before any transport exists —
  // there is no client, and therefore no header, for a host off the trusted
  // local network.
  const refusal = cleartextRefusalMessage(reachable.url);
  if (refusal) throw new Error(refusal);

  switch (kind) {
    case 'openclaw':
      return new OpenClawAdapterClient(reachable, callbacks);
    case 'custom':
      if (identity?.manifest?.endpoints?.health) {
        return new ManifestClient(reachable, identity, callbacks);
      }
      return new HermesGatewayClient(reachable, callbacks as GatewayClientCallbacks);
    case 'hermes':
    case 'unknown':
    default:
      return new HermesGatewayClient(reachable, callbacks as GatewayClientCallbacks);
  }
}
