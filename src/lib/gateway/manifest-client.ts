import { withHttpQuota } from '@/lib/usage/quota';
import {
  parseActivityFeed,
  parseRoutineFeed,
  type ActivityFeed,
  type RoutineFeed,
  type RoutineScope,
} from '@/lib/gateway/activity-feed';
import { createAlertClient } from '@/lib/alerts/alerts';
import { parseUsageAlerts, type UsageAlerts } from '@/lib/usage/alerts';
import { parseUsageReading, type UsageReading } from '@/lib/usage/types';
import type { PublicBot } from '@/lib/gateway/bots';
import { VOICE_POLICY_REQUIRED } from '@/lib/gateway/chat-input-source';
import type { ChatContentPart } from '@/lib/gateway/chat-parts';
import type { CronJob, CronRun, CronTurn } from '@/lib/gateway/cron';
import type { BotGroupRoom, GroupReply, GroupTranscriptEntry, GroupTurnError } from '@/lib/gateway/groups';
import { HEALTH_CHECK_TIMEOUT_MS, CANCEL_TURN_TIMEOUT_MS, createTurnId } from '@/lib/gateway/client';
import { GatewayHttpError, isAuthRejection } from '@/lib/gateway/errors';
import {
  classifyConnectionFailure,
  connectionDiagnosticText,
  probeResultFromError,
} from '@/lib/gateway/connection-diagnostics';
import { gatewayRootUrl } from '@/lib/gateway/gateway-origin';
import { withGetSessionsRetry } from '@/lib/gateway/get-sessions-retry';
import { errorCodeFromHttpBody, messageFromHttpErrorBody } from '@/lib/gateway/http-error-body';
import { advertisedIpv4 } from '@/lib/gateway/host-lookup';
import { HttpTransport, assertChatStreamComplete } from '@/lib/gateway/http-transport';
import { GatewayRpcError, rpcParamsWithScope } from '@/lib/gateway/rpc-scope';
import { rosterGaps } from '@/lib/gateway/roster-gaps';
import { approvalAnswerBody, readRunEventFrame, type ApprovalIdentity } from '@/lib/gateway/runs';
import { ConnectionMonitor, hasRecentContact } from '@/lib/gateway/connection-monitor';
import {
  readChatFrames,
  turnFromMeta,
  turnsFromListEnvelope,
  type TurnEventStreamOptions,
  type TurnListFilter,
  type TurnMeta,
  type TurnStreamResult,
} from '@/lib/gateway/turns';
import { streamingFetch } from '@/lib/net/streaming-fetch';
import { withHeaderDeadline } from '@/lib/net/chat-header-deadline';
import type { GatewayIdentity } from '@/lib/portal/identify';
import { manifestProviders, type GatewayBackend, type GatewayManifest } from '@/lib/portal/manifest';
import type { PortalClient, PortalClientCallbacks } from '@/lib/portal/adapters';
import type {
  ConnectionStatus,
  GatewayCapabilities,
  GatewayProfile,
  HealthResponse,
  HermesSession,
  ModelInfo,
  SessionMessage,
  RunEvent,
  RunResponse,
  RunStatus,
  SessionMessagePage,
  SessionMessagesResponse,
  SessionsResponse,
} from '@/lib/gateway/types';
import type { FolderLookup } from '@/lib/work/folder-memory';

export type SessionChangeFile = {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
  /** A binary file: listed, with no patch to show. */
  binary?: boolean;
  /** What the file was when listed. Present only where the Gate can discard it. */
  fingerprint?: string;
};

export type SessionChanges = {
  files: SessionChangeFile[];
  supported: boolean;
  /**
   * `workspace`: the agent's folder's uncommitted changes, read from git,
   * because the runtime keeps no per-session diff. They can include edits made
   * outside this chat, so the review says so.
   */
  scope?: 'workspace';
  /** More files changed than the Gate lists. */
  truncated?: boolean;
  /** Why there is no review, when the Gate can say (`not_a_git_repository`, `git_not_installed`). */
  reason?: string;
};

/** Keep only the optional fields the app knows from a changes answer. */
export function sessionChangesExtras(raw: Record<string, unknown>): Pick<SessionChanges, 'scope' | 'truncated' | 'reason'> {
  return {
    ...(raw.scope === 'workspace' ? { scope: 'workspace' as const } : {}),
    ...(raw.truncated === true ? { truncated: true } : {}),
    ...(typeof raw.reason === 'string' && raw.reason ? { reason: raw.reason } : {}),
  };
}

/**
 * Fill a manifest route template.
 *
 * Every value is one path segment, so it is URL-encoded here: an id carrying
 * `/`, `?` or `#` must not truncate the route to an unrelated one, and the
 * fallback branches already encode for the same reason. A placeholder the
 * caller did not supply is a broken template, not an empty segment — silently
 * producing `//` hides the mismatch until the Gate answers 404.
 */
function interpolatePath(path: string, vars: Record<string, string>): string {
  return path.replace(/\{(\w+)\}|:(\w+)/g, (_match, named?: string, colon?: string) => {
    const key = named ?? colon ?? '';
    if (!Object.hasOwn(vars, key)) {
      throw new Error(`The gateway's route template names "{${key}}", but the app has no value for it.`);
    }
    return encodeURIComponent(vars[key]);
  });
}

/**
 * Hand a response back whose body releases an abort listener when it settles.
 *
 * `authorizedFetch` keeps the caller's abort listener for the WHOLE life of the
 * response body — a cancel after headers must still stop the reader — so it
 * cannot be dropped at headers, and a session-long caller signal accumulated one
 * closure per finished turn. The passthrough releases on close/error/cancel,
 * and so do the whole-body readers, keeping the wiring without the growth. It
 * takes the body only when something reads it: taking it any sooner made
 * `json()` and `text()` refuse as already used. A runtime that will not let the
 * body be shimmed is left byte-for-byte as before, except for the cleanup.
 */
function releaseWhenBodySettles(response: Response, release: () => void): Response {
  const body = response.body;
  if (!body) {
    release();
    return response;
  }
  if (typeof ReadableStream !== 'function') return response;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let released = false;
  const finish = () => {
    if (released) return;
    released = true;
    release();
  };
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      reader ??= body.getReader();
      try {
        const { done, value } = await reader.read();
        if (done) {
          finish();
          controller.close();
          return;
        }
        if (value) controller.enqueue(value);
      } catch (error) {
        finish();
        controller.error(error);
      }
    },
    cancel(reason) {
      finish();
      return reader ? reader.cancel(reason) : undefined;
    },
    // Nothing is pulled until a read asks.
  }, { highWaterMark: 0 });
  try {
    for (const name of ['arrayBuffer', 'blob', 'json', 'text'] as const) {
      const whole = (response[name] as (() => Promise<unknown>) | undefined)?.bind(response);
      if (whole) Object.defineProperty(response, name, { value: () => whole().finally(finish), configurable: true });
    }
    Object.defineProperty(response, 'body', { value: stream, configurable: true });
  } catch {
    // The runtime owns the body; leave it usable and release what we can.
    release();
  }
  return response;
}

/** A row the roster can draw: it must at least name the Bot. */
function isBotRow(value: unknown): value is PublicBot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const id = (value as { id?: unknown }).id;
  return typeof id === 'string' && id.trim().length > 0;
}

/**
 * The rows of a `GET <bots>` answer, or a refusal.
 *
 * An HTML answer never gets here — the transport refuses it first, naming
 * the request, the status and what the page said (http-transport.ts,
 * `htmlAnswerError`). This guard is the second line: a body that is not a
 * list of Bots (a plain-text answer, a JSON envelope holding something
 * else) must not be read as `[]`. The roster painted "No bots" and the
 * remembered copy was overwritten with that emptiness, which is a claim the
 * Gate never made.
 *
 * Only a list of Bots (bare, or in the Gate's `{ object, data }` envelope) is
 * believed. An empty list still is: zero Bots is a real answer, an unreadable
 * body is not.
 */
function botRosterFromResponse(value: unknown): PublicBot[] {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as { data?: unknown }).data)
      ? (value as { data: unknown[] }).data
      : null;
  if (!rows || !rows.every(isBotRow)) {
    throw new GatewayHttpError(
      'The gateway answered the Bot list with data the app could not read, so the roster was left as it was.',
      200,
      'bot_roster_unreadable',
    );
  }
  return rows;
}

/** How long authorizedFetch waits for response headers before aborting. */
const AUTHORIZED_FETCH_HEADER_TIMEOUT_MS = 60_000;

/**
 * How long the phone waits for one group round. A send runs the whole planned
 * round-robin server-side and only answers with the slowest member (the Gate's
 * own per-speaker ceiling is 90 s), so the transport's 30 s default aborted a
 * perfectly healthy round the Gate was still running. The bound is deliberately
 * past any round the Gate can complete; Council's own 120 s screen bound still
 * settles the UI first.
 */
export const GROUP_SEND_TIMEOUT_MS = 600_000;

/**
 * Making a Bot copies a whole Hermes profile before the Gate answers: 40 s and
 * more on a busy PC. The 30 s default gave up on a Bot that was then made.
 */
export const CREATE_BOT_TIMEOUT_MS = 180_000;

/** How long the connect-time auth proof waits before it stops asking. */
const AUTH_PROBE_TIMEOUT_MS = 10_000;

/** The phone's own id, so a bootstrap caller lands on the same row as its push token. */
function deviceQuery(deviceId?: string | null): string {
  if (!deviceId) return '';
  return `?deviceId=${encodeURIComponent(deviceId)}`;
}

/**
 * A PortalClient for any gateway that serves the Open Gateway Manifest and
 * has no built-in adapter (spec: docs/superpowers/specs/2026-08-10-versutus-gate-design.md §7).
 * Every route comes from `identity.manifest.endpoints` — never a hardcoded
 * Hermes path — so a conforming gate works here with zero app-side code
 * specific to it. A capability the manifest doesn't advertise fails with a
 * named error rather than guessing at a path that may not exist.
 */
/** `?bot=` or `?backendId=` for a chat's own scope; the Bot names its environment. */
function withSessionScope(path: string, scope: { backendId?: string; botId?: string; folderId?: string }): string {
  const parts = [
    scope.botId ? `bot=${encodeURIComponent(scope.botId)}`
      : scope.backendId ? `backendId=${encodeURIComponent(scope.backendId)}` : '',
    scope.folderId ? `folderId=${encodeURIComponent(scope.folderId)}` : '',
  ].filter(Boolean);
  return parts.length ? `${path}${path.includes('?') ? '&' : '?'}${parts.join('&')}` : path;
}

export class ManifestClient implements PortalClient {
  /** Which folder each chat is in. Unset on a client nobody gave folders to. */
  folders?: FolderLookup;
  private closed = false;
  /**
   * Bumped by disconnect(). An attemptConnect that started under an older
   * epoch is talking to a gateway the provider has already discarded, so
   * every await it resumes from has to be able to tell.
   */
  private connectEpoch = 0;
  private authRejectedState = false;
  private status: ConnectionStatus = 'disconnected';
  private detail = '';
  private currentSessionId: string | undefined;
  private selectedBackendId: string | undefined;
  private selectedBotId: string | undefined;
  /**
   * Turns streaming right now, by the turn id the request was sent under.
   *
   * `disconnect()` is the only teardown this client offers, so it is the only
   * place a discarded client can stop the stream it is still reading. Without
   * this the phone kept taking frames for a thread it had left, and the socket
   * stayed open on the Gate for the rest of the turn.
   */
  private readonly pendingRuns = new Map<string, { runId: string; abortController: AbortController }>();
  private lastHealthError: string | null = null;
  private lastHealthFailure: import('@/lib/gateway/probe').ProbeResult | null = null;
  /** Latched once a `/v1/turns` read is answered 404 by this gateway. */
  private turnsMissing = false;
  private transport: HttpTransport;
  private rootTransport: HttpTransport;
  private monitor: ConnectionMonitor;
  private endpoints: Record<string, string>;
  private connectAttempt: Promise<void> | null = null;

  constructor(
    private profile: GatewayProfile,
    private identity: GatewayIdentity,
    private callbacks: PortalClientCallbacks = {},
  ) {
    this.endpoints = identity.manifest?.endpoints ?? {};
    const alternateIpv4 = advertisedIpv4({
      advertised: identity.manifest?.transport?.ipv4,
      configuredHosts: profile.alternateIpv4,
    });
    this.transport = new HttpTransport({
      baseUrl: profile.url,
      token: profile.token,
      sessionKey: profile.sessionKey,
      alternateIpv4,
      // A timed-out request, a refused connection or a stalled stream is
      // evidence of a dead path the 30s interval cannot act on for half a
      // minute more. Hand it to the monitor instead: two quick probes reach
      // `reconnecting` in ~2s.
      onNetworkTrouble: (reason) => this.nudge(reason),
    });
    this.rootTransport = new HttpTransport({
      baseUrl: gatewayRootUrl(profile.url),
      token: profile.token,
      sessionKey: profile.sessionKey,
      alternateIpv4,
      // Every real answer lands on this transport, so it carries the hook too.
      onNetworkTrouble: (reason) => this.nudge(reason),
    });
    this.monitor = new ConnectionMonitor({
      probe: async () => (await this.healthCheck()) !== null,
      // Both transports carry evidence: the profile-scoped transport only
      // ever serves /health here, while every real answer (models, bots,
      // groups, sessions, jobs, runs) lands on the root transport. Watching
      // the profile transport alone made recentlyServedUs blind to all of
      // it, so a gate busy enough to stall /health got declared down
      // mid-session even while it kept answering the phone.
      recentlyServedUs: () =>
        hasRecentContact(
          Math.max(this.transport.lastContactAt, this.rootTransport.lastContactAt),
          Date.now(),
        ),
      failureDetail: () => connectionDiagnosticText(classifyConnectionFailure({
        result: this.lastHealthFailure,
        url: this.profile.url,
        recentContact: hasRecentContact(
          Math.max(this.transport.lastContactAt, this.rootTransport.lastContactAt),
          Date.now(),
        ),
      })),
      onStatus: (status, detail) => this.setStatus(status, detail),
      reconnect: () => this.connect().catch(() => undefined),
    });
  }

  get connectionStatus(): ConnectionStatus {
    return this.status;
  }

  get statusDetail(): string {
    return this.detail;
  }

  /**
   * True while the last disconnect was the gate refusing our credentials.
   * The provider's onStatus handler sees that status before the connect()
   * rejection reaches it, so without this signal it cannot tell "wrong token"
   * from "gate down" and schedules a retry that can never succeed.
   */
  get authRejected(): boolean {
    return this.authRejectedState;
  }

  get sessionId(): string | undefined {
    return this.currentSessionId;
  }

  setSessionId(id: string | undefined) {
    this.currentSessionId = id;
  }

  updateProfile(profile: GatewayProfile) {
    this.profile = profile;
    const alternateIpv4 = advertisedIpv4({
      advertised: this.identity.manifest?.transport?.ipv4,
      configuredHosts: profile.alternateIpv4,
    });
    this.transport.update({
      baseUrl: profile.url,
      token: profile.token,
      sessionKey: profile.sessionKey,
      alternateIpv4,
      // update() REPLACES the whole option set, so the hook has to be restated
      // here or the first profile change silently drops trouble reporting.
      onNetworkTrouble: (reason) => this.nudge(reason),
    });
    this.rootTransport.update({
      baseUrl: gatewayRootUrl(profile.url),
      token: profile.token,
      sessionKey: profile.sessionKey,
      alternateIpv4,
      onNetworkTrouble: (reason) => this.nudge(reason),
    });
  }

  /** The manifest-declared path for `name`, or throws a named error. */
  private requireEndpoint(name: string): string {
    const path = this.endpoints[name];
    if (!path) {
      throw new Error(`This gateway's manifest does not advertise a "${name}" endpoint.`);
    }
    return path;
  }

  /**
   * Up-front capability verdicts read straight off the document this client
   * was built from — no call, no throw. The provider probes them when the
   * client is installed so creation affordances hide themselves on gateways
   * that would only refuse after their sheet is filled.
   */
  get canManageBots(): boolean {
    return Boolean(this.endpoints.bots);
  }

  get canManageGroups(): boolean {
    return Boolean(this.endpoints.botGroups);
  }

  get canManageSessions(): boolean {
    return Boolean(this.endpoints.sessions);
  }

  /**
   * Concurrent callers join the attempt already in flight rather than stack
   * a duplicate one: resumeReconnect() and the monitor's reconnect hook can
   * both fire while an earlier connect() is still awaiting health, models,
   * or capabilities, and each duplicate re-fetched everything and raced its
   * sibling through the status machine. The handle clears once settled, so
   * a connect() after a real failure starts fresh.
   */
  async connect(): Promise<void> {
    if (this.connectAttempt) return this.connectAttempt;
    const attempt: Promise<void> = this.attemptConnect().finally(() => {
      // Clear only our own handle. disconnect() may already have dropped it and
      // a newer connect() may own it now; a stale finally must not null that.
      if (this.connectAttempt === attempt) this.connectAttempt = null;
    });
    this.connectAttempt = attempt;
    return attempt;
  }

  private async attemptConnect(): Promise<void> {
    const epoch = this.connectEpoch;
    this.closed = false;
    this.setStatus('connecting');

    let health: HealthResponse | null;
    try {
      health = await this.healthCheck();
    } catch (error) {
      if (this.connectEpoch !== epoch) return;
      const message = error instanceof Error ? error.message : String(error);
      this.callbacks.onError?.(message);
      this.monitor.scheduleReconnect(message);
      throw error;
    }
    if (this.connectEpoch !== epoch) return;

    if (!health) {
      const reason = this.lastHealthError ?? 'no response';
      this.callbacks.onError?.(`Could not reach ${this.transport.displayHost}: ${reason}`);
      this.monitor.scheduleReconnect(`No answer from ${this.transport.displayHost}`);
      return;
    }

    let capabilities: GatewayCapabilities | null = null;
    const described = this.identity.manifest;
    try {
      capabilities = await this.getCapabilities();
      if (this.connectEpoch !== epoch) return;
      // Prove the token by hitting an authenticated endpoint, mirroring
      // HermesGatewayClient's connect(): a manifest fetch alone is
      // unauthenticated, so it would never catch a rejected token.
      await this.probeAuth();
      if (this.connectEpoch !== epoch) return;
    } catch (error) {
      if (this.connectEpoch !== epoch) return;
      if (isAuthRejection(error)) {
        this.monitor.suspend();
        this.authRejectedState = true;
        const message = error instanceof Error ? error.message : String(error);
        this.setStatus('disconnected', message, { authRejected: true });
        throw error;
      }
      // A capability snapshot or model list failing otherwise doesn't block connect.
    }
    if (this.connectEpoch !== epoch) return;

    // A newer manifest may have been adopted while the auth proof was in flight.
    if (capabilities && this.identity.manifest !== described) {
      capabilities = await this.getCapabilities();
      if (this.connectEpoch !== epoch) return;
    }

    this.authRejectedState = false;
    this.setStatus('connected');
    this.callbacks.onHello?.({ type: 'hello-ok', protocol: 1, server: { version: this.identity.version } });
    if (capabilities) this.callbacks.onCapabilities?.(capabilities);
    this.callbacks.onHealthCheck?.(true, health);
    this.monitor.noteConnected();
    // A suspend() left over from a background cycle silences every tick, and
    // only resume() clears it. A connect that just succeeded re-arms it.
    this.monitor.resume();
    this.monitor.start();
  }

  async adoptManifest(manifest: GatewayManifest): Promise<void> {
    this.identity = { ...this.identity, manifest, providers: manifestProviders(manifest) };
    this.endpoints = manifest.endpoints ?? {};
    const epoch = this.connectEpoch;
    const capabilities = await this.getCapabilities();
    if (this.connectEpoch === epoch) this.callbacks.onCapabilities?.(capabilities);
  }

  disconnect() {
    this.connectEpoch += 1;
    // A connect() after this must start a fresh attempt. Joining the one this
    // epoch orphaned would resolve without connecting.
    this.connectAttempt = null;
    this.closed = true;
    this.monitor.stop();
    // A turn still streaming belongs to the client being discarded: stop it here
    // rather than leaving frames arriving for a thread this phone has left.
    for (const [, run] of this.pendingRuns) run.abortController.abort();
    this.pendingRuns.clear();
    this.monitor.resume();
    if (this.currentSessionId) this.profile.sessionId = this.currentSessionId;
    this.setStatus('disconnected');
  }

  suspendReconnect() {
    this.monitor.suspend();
  }

  /** Re-arm the health monitor without starting a connect; see HermesGatewayClient. */
  resumeMonitoring() {
    this.monitor.resume();
  }

  resumeReconnect() {
    this.monitor.resume();
    if (!this.closed && this.status !== 'connected') {
      void this.connect().catch(() => undefined);
    }
  }

  /**
   * Ask the monitor for a health verdict now, on the caller's own evidence of
   * trouble. Two quick failures reach `reconnecting` in ~2s instead of waiting
   * out two 30s samples.
   */
  nudge(reason: string) {
    this.monitor.nudge(reason);
  }

  /**
   * Re-verify in place. For a caller that doubts a client which still claims
   * 'connected': rebuilding the client throws away a live connection to
   * re-earn the answer, and this runs the same connect() attempt on the
   * existing one.
   */
  forceReconnect() {
    this.setStatus('reconnecting', 'Checking the connection');
    void this.connect().catch(() => undefined);
  }

  async healthCheck(timeoutMs = HEALTH_CHECK_TIMEOUT_MS): Promise<HealthResponse | null> {
    // Missing endpoint must surface to connect() — not be swallowed as "null health".
    const path = this.requireEndpoint('health');
    try {
      const result = await this.transport.request<HealthResponse>('GET', path, undefined, timeoutMs);
      this.lastHealthError = null;
      this.lastHealthFailure = null;
      return result;
    } catch (error) {
      this.lastHealthError = error instanceof Error ? error.message : String(error);
      this.lastHealthFailure = probeResultFromError(this.profile.url, error);
      return null;
    }
  }

  async getModels(): Promise<ModelInfo[]> {
    const path = this.requireEndpoint('models');
    const result = await this.rootTransport.request<unknown>('GET', this.withScope(path));
    // A transitional or malformed gate answer must not escape as a non-list
    // and poison picker state: only a real catalog (a bare array or a
    // { data: [...] } envelope) reaches the caller; anything else is empty.
    if (Array.isArray(result)) return result;
    if (result && typeof result === 'object' && Array.isArray((result as { data?: unknown }).data)) {
      return (result as { data: ModelInfo[] }).data;
    }
    return [];
  }

  /**
   * "Is this token accepted?", and nothing else.
   *
   * `getModels()` used to answer that, but on a Gate `/v1/models` aggregates
   * every provider and every backend and can start backends to do it — a whole
   * catalogue read on the critical path of every connect to ask a yes/no the
   * cheapest advertised route answers identically. So the proof goes to
   * `environments`, then `providers`, and only falls back to the catalogue for a
   * manifest that advertises neither. The answer is discarded: this is a
   * verdict on the key, not data.
   */
  private async probeAuth(): Promise<void> {
    const path = this.endpoints.environments ?? this.endpoints.providers ?? this.endpoints.models;
    if (!path) return;
    await this.rootTransport.request<unknown>('GET', path, undefined, AUTH_PROBE_TIMEOUT_MS);
  }

  /**
   * A manifest-driven gate has no separate live capabilities endpoint —
   * the manifest itself is the capability declaration. Synthesize the same
   * shape HermesGatewayClient reports so the rest of the app (capability
   * snapshot UI, dashboards) needs no gateway-kind branch.
   */
  async getCapabilities(): Promise<GatewayCapabilities> {
    const manifestCaps = this.identity.manifest?.capabilities ?? {};
    const endpointsRecord: Record<string, { method: string; path: string }> = {};
    for (const [name, path] of Object.entries(this.endpoints)) {
      const method = name === 'chat' || name === 'chat_completions' || name === 'runs' ? 'POST' : 'GET';
      endpointsRecord[name] = { method, path };
    }
    // Hermes-shaped aliases so buildCapabilitySnapshot needs no kind branch.
    // Gate manifests say `chat`; the snapshot historically matched `chat_completions`.
    if (endpointsRecord.chat && !endpointsRecord.chat_completions) {
      endpointsRecord.chat_completions = endpointsRecord.chat;
    }

    const features: Record<string, boolean | string> = {};
    for (const [key, value] of Object.entries(manifestCaps)) {
      if (typeof value === 'boolean' || typeof value === 'string') {
        features[key] = value;
      }
    }
    if (features.chat === true && features.chat_completions === undefined) {
      features.chat_completions = true;
      features.chat_completions_streaming =
        features.streaming === true || features.streaming === undefined;
    }
    if (features.runs === true && features.run_submission === undefined) {
      features.run_submission = true;
    }
    if (features.sessions === true && features.session_resources === undefined) {
      features.session_resources = true;
    }
    if (features.approvals === true && features.run_approval_response === undefined) {
      features.run_approval_response = true;
    }

    return {
      object: 'manifest-derived.capabilities',
      platform: this.identity.kindLabel,
      model: '',
      auth: { type: this.identity.auth.schemes[0] ?? 'bearer', required: this.identity.auth.requiresToken },
      runtime: {
        mode: 'gate',
        tool_execution: 'remote',
        split_runtime: false,
        description: this.identity.name ?? '',
      },
      features,
      endpoints: endpointsRecord,
      ...(Array.isArray(this.identity.manifest?.rpcMethods)
        ? { rpcMethods: this.identity.manifest.rpcMethods.filter((m): m is string => typeof m === 'string') }
        : {}),
    };
  }

  /**
   * Today's activity across every backend, from the Gate's own /v1 route.
   *
   * The route is Gate-level, so it rides the root transport even when this
   * client was attached through a child /p/{id} profile. The parsers are the
   * same ones the Hermes client uses: a malformed answer becomes one named
   * failure here rather than a screen full of holes, and the per-backend
   * coverage rows keep a partial read distinguishable from an empty one.
   */
  async getActivityFeed(since: string, backendId?: string): Promise<ActivityFeed> {
    const query = `since=${encodeURIComponent(since)}${backendId?.trim() ? `&backendId=${encodeURIComponent(backendId)}` : ''}`;
    const raw = await this.rootTransport.request<unknown>('GET', `/v1/activity?${query}`);
    return parseActivityFeed(raw);
  }

  /** The same coverage contract for routines: no routines stays distinct from no list. */
  async getRoutineFeed(backendId?: string): Promise<RoutineFeed> {
    const query = backendId?.trim() ? `?backendId=${encodeURIComponent(backendId)}` : '';
    const raw = await this.rootTransport.request<unknown>('GET', `/v1/routines${query}`);
    return parseRoutineFeed(raw);
  }

  /**
   * Plan limits for this PC. `fresh` asks the Gate to skip its minute cache.
   * The parse keeps percents, times and plan names, and drops anything else.
   */
  async readUsage(options?: { fresh?: boolean }): Promise<UsageReading> {
    const query = options?.fresh ? '?fresh=1' : '';
    const raw = await this.rootTransport.request<unknown>('GET', `/v1/usage${query}`);
    return parseUsageReading(raw);
  }

  alertClient(deviceId?: string | null) {
    return createAlertClient(this.rootTransport, deviceId);
  }

  /** The four bells. Anything else in the answer is dropped. */
  async readUsageAlerts(deviceId?: string | null): Promise<UsageAlerts> {
    const raw = await this.rootTransport.request<unknown>('GET', `/v1/usage/alerts${deviceQuery(deviceId)}`);
    return parseUsageAlerts(raw);
  }

  /** Saves the four bells and keeps only those booleans from the answer. */
  async saveUsageAlerts(alerts: UsageAlerts, deviceId?: string | null): Promise<UsageAlerts> {
    const raw = await this.rootTransport.request<unknown>('PUT', `/v1/usage/alerts${deviceQuery(deviceId)}`, {
      nearlyOut: alerts.nearlyOut === true,
      runsOutEarly: alerts.runsOutEarly === true,
      refilled: alerts.refilled === true,
      newWeek: alerts.newWeek === true,
    });
    return parseUsageAlerts(raw);
  }

  /**
   * First model this gate advertises, if any.
   *
   * The first PROVIDER is not necessarily one that can answer — a fresh Gate
   * lists the provider it has no key for first, with no models — so the first
   * provider that actually advertises one supplies the fallback.
   */
  private defaultModelId(): string | undefined {
    const lists = [
      ...(this.identity.providers ?? []).map((provider) => provider.models),
      ...(this.identity.manifest?.providers ?? []).map((provider) => provider.models),
    ];
    for (const models of lists) {
      const first = models?.[0];
      if (typeof first === 'string' && first) return first;
    }
    return undefined;
  }

  async streamChat(
    messages: { role: string; content: string | ChatContentPart[] }[],
    onDelta: (text: string) => void,
    options?: {
      model?: string;
      /** How long the model thinks. Only set when the model's row lists it. */
      effort?: string;
      /** Owning provider, when known — disambiguates a model id declared by more than one. */
      providerId?: string;
      source?: 'voice';
      sessionId?: string;
      folderId?: string;
      evenIfOpen?: boolean;
      signal?: AbortSignal;
      onToolCall?: (tool: import('@/lib/gateway/types').ChatToolCall) => void;
      onReasoning?: (text: string) => void;
      onTelemetryWarning?: (message: string) => void;
      onVoiceApproval?: (approval: import('@/lib/voice/voice-stream-protocol').VoiceApprovalFrame) => void;
      /** Which model actually served the turn, once the Gate reports it. */
      onModelReport?: (report: import('@/lib/gateway/run-failures').ModelReport) => void;
      /** The turn id sent with the request, so a cancel can name it. */
      onTurnId?: (turnId: string) => void;
      /**
       * The id to send under, when the caller minted this line's turn already.
       * A queued line reuses its own, so a resend the Gate already took comes
       * back as a replay of the same turn rather than a second one.
       */
      turnId?: string;
      /** The Gate accepted the turn: its stream started, or it replayed it. */
      onAccepted?: (turnId: string) => void;
      /** A session the Gate adopted for the turn, when it reports one. */
      onSession?: (sessionId: string) => void;
    },
  ): Promise<string> {
    if (options?.source === 'voice') this.requireVoiceTurnPolicy();
    const path = this.requireEndpoint('chat');
    const backendId = this.backendId;
    // Only a turn with nowhere else to go borrows the Gate's first model. A
    // tool or a Bot has its own default, and naming a provider's model here
    // made Codex ask its account for one it cannot run.
    const model = options?.model || (backendId || this.botId ? undefined : this.defaultModelId());
    // A backend supplies its own model catalog and default, so a turn routed to
    // one does not need the app to have picked a model first. When the Gate
    // advertises backends but none was chosen, the turn goes unpinned and the
    // Gate resolves the environment — the backend still owns its default.
    if (!model && !backendId && this.backends.length === 0 && options?.source !== 'voice') {
      throw new Error(
        `${this.identity.kindLabel} has no model selected and advertises none. Pick a model or configure a provider.`,
      );
    }
    const body: Record<string, unknown> = { messages, stream: true };
    if (options?.source === 'voice') body.source = 'voice';
    if (model) body.model = model;
    if (options?.effort) body.effort = options.effort;
    const sentSessionId = options?.sessionId ?? this.currentSessionId;
    if (backendId || this.botId) {
      // A Bot names its own environment (see withScope) — naming the thread's
      // backend too would send the turn to an environment with no Bots.
      if (this.botId) body.bot = this.botId;
      else body.backendId = backendId;
      // The native session holds the history; without it every turn is orphaned.
      if (sentSessionId) body.sessionId = sentSessionId;
    } else if (options?.providerId) {
      // Unqualified, the Gate refuses to guess between providers that declare
      // the same model id (409 ambiguous_model) — a backend owns its catalog
      // outright, so this only applies to the provider-routed path.
      body.providerId = options.providerId;
    }
    if (options?.source === 'voice' && sentSessionId) body.sessionId = sentSessionId;

    // A turn with no chat yet makes one, in the folder chosen for new chats.
    const folderId = options?.folderId ?? (sentSessionId
      ? this.folders?.ofChat(sentSessionId)
      : this.folders?.forNew(this.botId, backendId));
    if (folderId) body.folderId = folderId;
    if (options?.evenIfOpen || (sentSessionId && this.folders?.anyway(sentSessionId))) body.evenIfOpen = true;

    // Named before the request so a caller can cancel the turn even if the
    // POST itself never lands. The Gate correlates the streamed chat with this
    // id for the server-side cancel — and keys the turn's journal by it, which
    // is why a caller that already minted one passes it in: every resend of a
    // queued line has to be the same turn, not a second one.
    const turnId = options?.turnId ?? createTurnId();
    options?.onTurnId?.(turnId);

    const controller = new AbortController();
    // A caller-owned signal is wired INTO this controller rather than used
    // instead of it, so the one signal the request runs under is always one the
    // in-flight registry holds — otherwise `disconnect()` could not stop a turn
    // whose signal belonged to the provider, which is every turn the app sends.
    const callerSignal = options?.signal;
    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
    const signal = controller.signal;
    // Registered for the whole life of the turn, so a client that is discarded
    // mid-stream stops the stream instead of leaving it reading for a thread the
    // phone has left. The exact entry is kept so this call's cleanup cannot
    // delete a later turn that was sent under the same, resent turn id.
    const pendingRun = { runId: turnId, abortController: controller };
    this.pendingRuns.set(turnId, pendingRun);

    try {
      // The Gate holds these headers until the environment it proxies has
      // started the turn (its own upstream bound is 120 s), so the wait for
      // them is bounded here rather than left to the caller's signal. A send
      // that never settled held the provider's busy flags and its recovery
      // guard forever; the shared helper rejects with a connection-class error
      // and aborts `controller`, so both die with it.
      const response = await withHeaderDeadline(
        streamingFetch(`${this.transport.baseUrl}${path}`, {
          method: 'POST',
          headers: { ...this.transport.headers, 'X-Versutus-Turn-Id': turnId },
          body: JSON.stringify(body),
          signal,
        }),
        controller,
      );

      if (!response.ok) {
        // The body is a JSON envelope. Throwing it verbatim is what put
        // `{"error":{"message":"hermes: 500 …","code":"backend_error"}}` inside an
        // assistant bubble on 2026-08-26 — wire text presented as if the model had
        // said it, in the banner as well. Every other call site in this file
        // already unwraps through the same helper.
        // The status and code ride along too: isAuthRejection() reads the status,
        // so a 401 whose body text carries no auth words is still recognized.
        const errorText = await response.text().catch(() => '');
        const code = errorCodeFromHttpBody(errorText);
        throw withHttpQuota(
          new GatewayHttpError(messageFromHttpErrorBody(errorText, response.status), response.status, code),
          code,
          errorText,
        );
      }

      // The Gate has the turn now, whichever way it answered: HTTP 200 opened a
      // new turn, and the same id again is a replay of the one already journaled.
      // A turn that ends here belongs to the Gate, so the caller's outbox may
      // release the line it was holding.
      options?.onAccepted?.(turnId);

      // A turn the Gate opened for itself names its thread in the response, so
      // the app can keep writing to the same session instead of forking a new
      // one on every send.
      const adopted = response.headers?.get('x-versutus-session-id');
      if (adopted && adopted !== sentSessionId) {
        // The chat this turn made, or moved to, is in the same folder.
        if (folderId) this.folders?.created(adopted, folderId);
        options?.onSession?.(adopted);
      }

      const frames = await readChatFrames({
        response,
        transport: this.transport,
        signal,
        callbacks: {
          onDelta,
          onToolCall: options?.onToolCall,
          onReasoning: options?.onReasoning,
          onTelemetryWarning: options?.onTelemetryWarning,
          onVoiceApproval: options?.source === 'voice' ? options.onVoiceApproval : undefined,
          // The model asked for is what this send requested, so a report that
          // names only what ran still says what it was instead of.
          onModelReport: options?.onModelReport
            ? (report) => options.onModelReport!({ ...report, requested: report.requested ?? options?.model })
            : undefined,
        },
      });

      assertChatStreamComplete(frames.completed, frames.error, signal, frames.errorCode, frames.errorPlan);
      return frames.text;
    } finally {
      // The turn is over however it ended, so the registry must not keep a
      // controller no request is listening to any more. A queued line resent
      // under the same turn id owns the entry now: only this call's own entry
      // may be dropped, or a still-running stream would lose its abort handle.
      if (this.pendingRuns.get(turnId) === pendingRun) this.pendingRuns.delete(turnId);
      // The caller owns this signal and reuses it for the life of the session;
      // a listener left behind is one closure (and one controller) per turn.
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  }

  /** Native environments this gate can hold a conversation through. */
  get backends(): GatewayBackend[] {
    return this.identity.manifest?.backends ?? [];
  }

  /**
   * The backend an operator has explicitly chosen for this conversation; nothing
   * until one is picked. A default here is a silent pin: on a four-environment
   * Gate it was whichever advertised first (usually Claude Code), and the Gate
   * answered 501 for the surfaces that environment does not implement. Leaving
   * the route unpinned lets the Gate resolve it by capability.
   */
  get backendId(): string | undefined {
    return this.selectedBackendId;
  }

  setBackendId(id: string | undefined) {
    this.selectedBackendId = id;
  }

  get botId(): string | undefined {
    return this.selectedBotId;
  }

  setBotId(id: string | undefined) {
    this.selectedBotId = id || undefined;
  }

  /** Append backendId so a multi-environment gate knows which one is meant. */
  private withBackend(path: string): string {
    const backendId = this.backendId;
    if (!backendId) return path;
    const separator = path.includes('?') ? '&' : '?';
    return `${path}${separator}backendId=${encodeURIComponent(backendId)}`;
  }

  private withBot(path: string): string {
    const botId = this.botId;
    if (!botId) return path;
    const separator = path.includes('?') ? '&' : '?';
    return `${path}${separator}bot=${encodeURIComponent(botId)}`;
  }

  /**
   * Append the environment that owns a job action.
   *
   * A routine read from every backend carries the one that owns it; without
   * naming it here the Gate resolves to the first environment that serves jobs,
   * so a routine on a second Hermes backend answered "not found". Absent leaves
   * the path exactly as it was, which is what the default roster still sends.
   */
  private withNamedBackend(path: string, backendId?: string): string {
    const id = backendId?.trim();
    if (!id) return path;
    const separator = path.includes('?') ? '&' : '?';
    return `${path}${separator}backendId=${encodeURIComponent(id)}`;
  }

  /**
   * Activity rows carry the exact backend/Bot home that returned a routine.
   * An object scope is authoritative, including `botId: null` for a root-home
   * job; the legacy string form keeps the caller's current Bot behavior.
   */
  private withRoutineScope(path: string, backendId?: string | RoutineScope): string {
    if (typeof backendId === 'string') return this.withNamedBackend(this.withBotOnly(path), backendId);
    if (backendId) {
      const botId = typeof backendId.botId === 'string' ? backendId.botId.trim() : '';
      let scoped = path;
      if (botId) {
        scoped = `${scoped}${scoped.includes('?') ? '&' : '?'}bot=${encodeURIComponent(botId)}`;
      }
      return this.withNamedBackend(scoped, backendId.backendId);
    }
    return this.withBotOnly(path);
  }

  private routineScopeBody(backendId?: string | RoutineScope): Record<string, unknown> {
    const botId = typeof backendId === 'object' && backendId !== null
      ? (typeof backendId.botId === 'string' ? backendId.botId.trim() : '')
      : this.botId;
    return botId ? { bot: botId } : {};
  }

  /** A read of one chat: its own scope if given, and the folder it is in. */
  private chatPath(path: string, sessionId: string, scope?: { backendId?: string; botId?: string; folderId?: string }): string {
    const folderId = scope?.folderId ?? this.folders?.ofChat(sessionId);
    return scope ? withSessionScope(path, { ...scope, folderId }) : withSessionScope(this.withScope(path), { folderId });
  }

  private withChatFolder(method: string, params: Record<string, unknown>): Record<string, unknown> {
    if (!method.startsWith('session.') || typeof params.sessionId !== 'string') return params;
    const folderId = this.folders?.ofChat(params.sessionId);
    return folderId ? { ...params, folderId } : params;
  }

  /**
   * Scope a conversation or run route.
   *
   * A Bot names its own environment — it is a Hermes profile, and the Gate
   * resolves `bot=` to the environment that actually has Bots. Sending the
   * thread's chat backend alongside it overrode that with a deliberate pin,
   * usually onto Claude Code, and the Gate answered 501 "This backend does
   * not implement bots": tapping an agent bounced straight back to the
   * roster. With no Bot selected the chosen environment is exactly right —
   * that is what configurable chat means.
   *
   * Runs follow the same rule: the connect path auto-adopts a configurable-
   * chat backend (gateway-provider), and opening a Bot Chat keeps it — so
   * appending it to a Bot-scoped run pinned every Bot run onto the
   * environment that cannot run a Bot at all. A deliberate environment pick
   * clears the Bot (selectBackend), so a Bot set means the Bot names the
   * environment and the inherited backend has no say.
   */
  private withScope(path: string): string {
    return this.botId ? this.withBot(path) : this.withBackend(path);
  }

  /**
   * Bot and routine surfaces are Gate-level, not thread-level.
   *
   * A Bot is a Hermes profile (CONTEXT.md); Claude Code, Codex and OpenCode
   * are not Bots and cannot inventory them. The Gate already resolves these
   * routes by capability — but only for a caller that names no backend, since
   * an explicit `?backendId=` is treated as a deliberate pin. `backendId`
   * defaults to `backends[0]`, which on a four-environment Gate is Claude
   * Code, so every bots/jobs call arrived pinned to the one environment that
   * could not serve it and came back 501 ("This backend does not implement
   * listBots") — the whole roster, from a Gate that had four Bots.
   *
   * So these paths carry the Bot scope and nothing else: the chat backend the
   * operator picked for *this thread* has no say in where the Bots live.
   */
  private withBotOnly(path: string): string {
    return this.withBot(path);
  }

  async handoffMention(input: { fromId: string; toId: string; text: string }): Promise<unknown> {
    const path = this.requireEndpoint('bots');
    return this.rootTransport.request('POST', `${path.replace(/\/+$/, '')}/handoff`, input);
  }

  async createBot(input: {
    name: string;
    soul?: string;
    inheritKeys?: boolean;
    description?: string;
    modelId?: string | null;
    providerId?: string | null;
    /** The environment the Bot is created on, when the Gate serves Bots from several. */
    backendId?: string;
  }): Promise<PublicBot> {
    const path = this.requireEndpoint('bots');
    return this.rootTransport.request('POST', path, input, CREATE_BOT_TIMEOUT_MS);
  }

  /**
   * Edit an existing Bot through the manifest-declared bots endpoint. Only
   * the fields present in `input` travel — the Gate leaves absent fields
   * untouched, while null explicitly clears a model pin or a description.
   */
  async updateBot(input: {
    id: string;
    soul?: string;
    description?: string | null;
    modelId?: string | null;
    providerId?: string | null;
  }): Promise<PublicBot> {
    const path = this.requireEndpoint('bots');
    const body: Record<string, unknown> = {};
    if (input.soul !== undefined) body.soul = input.soul;
    // The Gate's edit route applies a description only as a string and reads
    // the empty one as "drop the stored line" (backends/hermes.mjs and
    // backends/opencode.mjs updateBot), so the app's null clear travels in
    // that vocabulary instead of a null the route would ignore (VS-235).
    if (input.description !== undefined) body.description = input.description ?? '';
    if (input.modelId !== undefined) body.modelId = input.modelId;
    if (input.providerId !== undefined) body.providerId = input.providerId;
    return this.rootTransport.request(
      'PATCH',
      `${path.replace(/\/+$/, '')}/${encodeURIComponent(input.id)}`,
      body,
    );
  }

  async listJobs(): Promise<{ id: string; name?: string; paused?: boolean }[]> {
    const path = this.endpoints.jobs;
    if (!path) return [];
    type JobRow = { id: string; name?: string; paused?: boolean };
    type JobEnvelope = { data?: JobRow[]; jobs?: JobRow[]; crons?: JobRow[]; items?: JobRow[] };
    const result = await this.rootTransport.request<JobEnvelope | JobRow[]>('GET', this.withBotOnly(path));
    if (Array.isArray(result)) return result;
    // Same key list formatCron reads (['data', 'jobs', 'crons', 'items']): a host
    // answering { jobs: [...] } must not read as empty in the Routines pane.
    for (const key of ['data', 'jobs', 'crons', 'items'] as const) {
      const rows = result[key];
      if (Array.isArray(rows)) return rows;
    }
    return [];
  }

  /**
   * Create a job. With no scope it lands where it always did (the chat's Bot,
   * if any); a scope names the backend and Bot exactly as run/pause/remove do,
   * so Activity's New routine can create on any backend the Gate serves
   * (VS-121), including one the chat is not on.
   */
  async createJob(
    input: { name: string; prompt: string; schedule: string },
    scope?: string | RoutineScope,
  ): Promise<{ id: string; name?: string }> {
    const path = this.requireEndpoint('jobs');
    return this.rootTransport.request('POST', this.withRoutineScope(path, scope), {
      ...input,
      ...this.routineScopeBody(scope),
      ...(typeof scope === 'object' && scope?.backendId?.trim() ? { backendId: scope.backendId.trim() } : {}),
    });
  }

  async runJob(jobId: string, backendId?: string | RoutineScope): Promise<void> {
    const path = this.requireEndpoint('jobs');
    await this.rootTransport.request(
      'POST',
      this.withRoutineScope(`${path.replace(/\/+$/, '')}/${encodeURIComponent(jobId)}/run`, backendId),
      this.routineScopeBody(backendId),
    );
  }

  async setJobPaused(jobId: string, paused: boolean, backendId?: string | RoutineScope): Promise<void> {
    const path = this.requireEndpoint('jobs');
    const action = paused ? 'pause' : 'resume';
    await this.rootTransport.request(
      'POST',
      this.withRoutineScope(`${path.replace(/\/+$/, '')}/${encodeURIComponent(jobId)}/${action}`, backendId),
      this.routineScopeBody(backendId),
    );
  }

  /**
   * Destructive counterpart to setJobPaused. The Gate serves DELETE
   * /v1/jobs/{id} which resolves to `removeJob` on the backend; the
   * Hermes backend answers it with `DELETE /api/jobs/{id}`. A refused
   * remove throws and the caller surfaces the failure.
   */
  async removeJob(jobId: string, backendId?: string | RoutineScope): Promise<void> {
    const path = this.requireEndpoint('jobs');
    await this.rootTransport.request(
      'DELETE',
      this.withRoutineScope(`${path.replace(/\/+$/, '')}/${encodeURIComponent(jobId)}`, backendId),
      this.routineScopeBody(backendId),
    );
  }

  /**
   * Cron transparency. The Gate joins the job record, its latest execution and
   * the sessions its runs wrote; the phone never learns how the host spells a
   * cron session id. A gateway with no cron backend answers with the RPC's own
   * refusal, which the caller surfaces rather than swallowing.
   */
  async listCronJobs(scope?: RoutineScope): Promise<CronJob[]> {
    // Unlike ordinary cron reads, Activity owns each routine's exact backend
    // and Bot home. An explicit root scope keeps a selected Bot from sticking.
    const params = scope
      ? {
          ...(scope.backendId?.trim() ? { backendId: scope.backendId.trim() } : {}),
          ...(typeof scope.botId === 'string' && scope.botId.trim() ? { bot: scope.botId.trim() } : {}),
        }
      : {};
    const result = await this.rpcRequest<{ data?: CronJob[] }>('cron.jobs', params);
    return result?.data ?? [];
  }

  /** Only expose the editor when both the route and this exact home support it. */
  canUpdateJob(scope: RoutineScope): boolean {
    const backendId = scope.backendId?.trim();
    if (!this.endpoints.jobUpdate || !backendId) return false;
    return (this.identity.manifest?.backends ?? []).some(
      (backend) => backend.id === backendId && (backend.capabilities ?? []).includes('cron-edit'),
    );
  }

  async updateJob(
    jobId: string,
    input: { name: string; schedule: string; prompt: string },
    scope: RoutineScope,
  ): Promise<void> {
    const template = this.requireEndpoint('jobUpdate');
    const path = interpolatePath(template, { id: jobId });
    await this.rootTransport.request(
      'PATCH',
      this.withRoutineScope(path, scope),
      input,
    );
  }

  async cronRuns(jobId: string, backendId?: string | RoutineScope): Promise<CronRun[]> {
    // The Gate's cron.runs RPC resolves `params.backendId` through the same
    // scope rules as the job routes, so a routine on a second environment reads
    // its own history instead of the first environment's.
    const scope = typeof backendId === 'object' && backendId !== null ? backendId : undefined;
    const namedBackend = typeof backendId === 'string' ? backendId.trim() : scope?.backendId?.trim();
    const botId = typeof scope?.botId === 'string' ? scope.botId.trim() : undefined;
    const result = await this.rpcRequest<{ data?: CronRun[] }>('cron.runs', {
      jobId,
      ...(namedBackend ? { backendId: namedBackend } : {}),
      ...(botId ? { bot: botId } : {}),
    });
    return result?.data ?? [];
  }

  async cronTranscript(runId: string, limit?: number, scope?: RoutineScope): Promise<CronTurn[]> {
    const result = await this.rpcRequest<{ data?: CronTurn[] }>('cron.transcript', {
      runId,
      ...(limit ? { limit } : {}),
      ...(scope?.backendId ? { backendId: scope.backendId } : {}),
      ...(typeof scope?.botId === 'string' && scope.botId.trim() ? { bot: scope.botId.trim() } : {}),
    });
    return result?.data ?? [];
  }

  async readBots(): Promise<{ bots: PublicBot[]; gaps: string[] }> {
    const path = this.endpoints.bots;
    if (!path) return { bots: [], gaps: [] };
    const result = await this.rootTransport.request<unknown>('GET', path);
    return { bots: botRosterFromResponse(result), gaps: rosterGaps(result) };
  }

  async listBots(): Promise<PublicBot[]> {
    return (await this.readBots()).bots;
  }

  /**
   * Group rooms are Gate-level (shared across environments), so unlike bots
   * and jobs these calls carry no bot/backend scoping — the room store lives
   * in the Gate home, not behind a backend. A gate that does not advertise
   * `botGroups` simply has no rooms: list degrades to empty, the rest name
   * the missing capability through requireEndpoint.
   */
  async listGroups(): Promise<BotGroupRoom[]> {
    const path = this.endpoints.botGroups;
    if (!path) return [];
    const result = await this.rootTransport.request<{ data?: BotGroupRoom[] } | BotGroupRoom[]>('GET', path);
    return Array.isArray(result) ? result : result.data ?? [];
  }

  async createGroup(input: { name: string; memberIds: string[] }): Promise<BotGroupRoom> {
    const path = this.requireEndpoint('botGroups');
    return this.rootTransport.request<BotGroupRoom>('POST', path, input);
  }

  /**
   * One send runs the whole planned round-robin server-side and returns every
   * reply with its author, so a silent bot ends the plan early instead of
   * hanging the phone mid-round. `roomDisbanded` is set only when the room
   * was deleted between the send door and the transcript write — the replies
   * happened but nothing was stored, and the room is gone.
   */
  async sendGroupMessage(
    groupId: string,
    input: { text: string; mentionedIds?: string[] },
    timeoutMs: number = GROUP_SEND_TIMEOUT_MS,
  ): Promise<{ replies: GroupReply[]; errors?: GroupTurnError[]; roomDisbanded?: boolean }> {
    const path = this.requireEndpoint('botGroups');
    return this.rootTransport.request(
      'POST',
      `${path.replace(/\/+$/, '')}/${encodeURIComponent(groupId)}/messages`,
      input,
      timeoutMs,
    );
  }

  /**
   * The Gate keeps each room's transcript so a revisit replays the
   * conversation instead of starting blank. Gates without the rooms
   * capability degrade to empty, like listGroups does.
   */
  async groupHistory(groupId: string): Promise<GroupTranscriptEntry[]> {
    const path = this.endpoints.botGroups;
    if (!path) return [];
    const result = await this.rootTransport.request<{ data?: GroupTranscriptEntry[] } | GroupTranscriptEntry[]>(
      'GET',
      `${path.replace(/\/+$/, '')}/${encodeURIComponent(groupId)}/messages`,
    );
    return Array.isArray(result) ? result : result.data ?? [];
  }

  async renameGroup(groupId: string, name: string): Promise<BotGroupRoom> {
    const path = this.requireEndpoint('botGroups');
    return this.rootTransport.request(
      'PATCH',
      `${path.replace(/\/+$/, '')}/${encodeURIComponent(groupId)}`,
      { name },
    );
  }

  async leaveGroup(groupId: string, memberId: string): Promise<BotGroupRoom> {
    const path = this.requireEndpoint('botGroups');
    return this.rootTransport.request(
      'POST',
      `${path.replace(/\/+$/, '')}/${encodeURIComponent(groupId)}/leave`,
      { memberId },
    );
  }

  /**
   * Disbands a room: every member leaves and the stored transcript is
   * deleted on the Gate, so a disbanded room never resurfaces on the next
   * list. Gates without the rooms capability refuse like the other group
   * calls. The roster copy is authoritative after this returns.
   */
  async deleteGroup(groupId: string): Promise<{ ok: boolean }> {
    const path = this.requireEndpoint('botGroups');
    return this.rootTransport.request(
      'DELETE',
      `${path.replace(/\/+$/, '')}/${encodeURIComponent(groupId)}`,
    );
  }

  /**
   * Appends members to a room and returns the Gate's updated roster — the
   * same PATCH endpoint rename uses, carrying memberIds instead of a name.
   * Ids already in the room are skipped server-side; an add that names no
   * new member is refused there, and this surfaces that refusal.
   */
  async addGroupMembers(groupId: string, memberIds: string[]): Promise<BotGroupRoom> {
    const path = this.requireEndpoint('botGroups');
    return this.rootTransport.request(
      'PATCH',
      `${path.replace(/\/+$/, '')}/${encodeURIComponent(groupId)}`,
      { memberIds },
    );
  }

  /**
   * List sessions via the advertised GET path, with the same bounded retry
   * HermesGatewayClient uses. A missing path throws immediately — that is a
   * capability signal, not a blip, so it is not retried. `limit` also decides
   * the per-attempt budget: a bulk read is a different read.
   *
   * Delegates to `getSessionPage`, which is the read that keeps the gateway's
   * own verdict about the page; this keeps the row list and drops the verdict.
   */
  async getSessions(limit = 20): Promise<HermesSession[]> {
    return (await this.getSessionPage(limit)).sessions;
  }

  /**
   * One page of sessions, and whether the gateway says it is the whole window.
   *
   * The Gate marks a page `partial` when it could not finish the window it was
   * asked for and answered with what its own copy held. Dropping that flag is
   * what made a slow read read as "that is the whole catalogue": the app
   * compares rows against the limit it sent, and 20 rows for a 200 ask is
   * exactly the page that hides older threads. The flag is carried here so
   * completeness can be judged on the gateway's word rather than on the count.
   */
  async getSessionPage(limit = 20): Promise<{ sessions: HermesSession[]; partial?: boolean }> {
    const path = this.endpoints.sessions;
    if (!path) {
      throw new Error(
        `${this.identity.kindLabel} does not advertise session management. This gate has no /api/sessions-style endpoint declared in its manifest.`,
      );
    }
    const separator = path.includes('?') ? '&' : '?';
    const result = await withGetSessionsRetry(
      (timeoutMs) =>
        this.rootTransport.request<SessionsResponse | HermesSession[]>(
          'GET',
          this.withScope(`${path}${separator}limit=${limit}`),
          undefined,
          timeoutMs,
        ),
      { limit },
    );
    if (Array.isArray(result)) return { sessions: result };
    return { sessions: result.data ?? [], partial: result.partial };
  }

  /**
   * One Bot's own session catalogue, for the per-Bot spend read (P5).
   *
   * The app's other catalogue read cannot be scoped to a Bot: `sessions.list`
   * travels as `{ method, params }` to the Gate's RPC, which dispatches by
   * METHOD, so only `params.backendId` ever reaches the resolver. The Gate's
   * REST catalogue does carry one — it reads `?bot=` and resolves that Bot's
   * own Hermes profile — so this names the Bot in the query instead of taking
   * whatever `setBotId` holds. A read of one Bot must not move the app's
   * scope: `openBot` and the Bot Chat pinning both depend on it staying.
   *
   * `options.signal` is the spend fan-out's walk-away: it reaches the retry
   * ladder, so a Bot the operator stopped reading grows no further attempt.
   * The attempt already sent is still the Gate's to finish.
   */
  async listBotSessionCatalogue(
    botId: string,
    limit = 20,
    options: { signal?: AbortSignal } = {},
  ): Promise<HermesSession[]> {
    const path = this.endpoints.sessions;
    if (!path) {
      throw new Error(
        `${this.identity.kindLabel} does not advertise session management. This gate has no /api/sessions-style endpoint declared in its manifest.`,
      );
    }
    const separator = path.includes('?') ? '&' : '?';
    const query = `bot=${encodeURIComponent(botId)}&limit=${limit}`;
    const result = await withGetSessionsRetry(
      (timeoutMs) =>
        this.rootTransport.request<SessionsResponse | HermesSession[]>(
          'GET',
          `${path}${separator}${query}`,
          undefined,
          timeoutMs,
        ),
      { limit, signal: options.signal },
    );
    return Array.isArray(result) ? result : result.data ?? [];
  }

  /**
   * Sessions live in the backend, so creation is only offered when one is
   * attached — the app hides the control rather than failing at the tap.
   */
  /**
   * Opens a session, pinned to `model` when one is given.
   *
   * The model travels with the create call so the chat is listed under the one
   * it was opened on, and a turn that names none answers on it. Every later
   * message carries its own model into the same chat (ADR 0023).
   */
  async createSession(title?: string, model?: string, folderId?: string): Promise<HermesSession> {
    const path = this.requireEndpoint('sessions');
    // Same rule as withScope: the Bot names the environment, so its own
    // chat must not be pinned to whichever backend the thread was using.
    const folder = folderId ?? this.folders?.forNew(this.botId, this.backendId);
    const created = await this.rootTransport.request<HermesSession>('POST', path, {
      ...(this.botId ? { bot: this.botId } : this.backendId ? { backendId: this.backendId } : {}),
      ...(folder ? { folderId: folder } : {}),
      ...(title ? { title } : {}),
      // `{ modelId }` is the shape the Gate hands to backend.createSession.
      ...(model ? { model: { modelId: model } } : {}),
    });
    if (folder && created?.id) this.folders?.created(created.id, folder);
    return created;
  }

  /**
   * One scope's newest chats, without moving the scope the app is on. One
   * attempt, bounded: the all-chats list reads many of these.
   */
  async listScopedSessions(
    scope: { backendId?: string; botId?: string; folderId?: string },
    limit: number,
    timeoutMs: number,
  ): Promise<HermesSession[]> {
    const path = this.requireEndpoint('sessions');
    const separator = path.includes('?') ? '&' : '?';
    const result = await this.rootTransport.request<SessionsResponse | HermesSession[]>(
      'GET',
      withSessionScope(`${path}${separator}limit=${limit}`, scope),
      undefined,
      timeoutMs,
    );
    return Array.isArray(result) ? result : result.data ?? [];
  }

  /** Chats from every allowed folder, or 404 on an old Gate. */
  async readWork(): Promise<unknown> {
    const path = this.endpoints.work ?? '/v1/work';
    return this.rootTransport.request<unknown>('GET', path);
  }

  /** Make a copy of a chat open at the desk, so neither side writes over the other. */
  async copySession(
    sessionId: string,
    body: { backendId: string; botId?: string; folderId?: string | null; title?: string },
  ): Promise<HermesSession> {
    const sessions = this.requireEndpoint('sessions');
    const path = `${sessions.replace(/\/+$/, '')}/${encodeURIComponent(sessionId)}/copy`;
    const folderId = body.folderId ?? this.folders?.ofChat(sessionId);
    const copy = await this.rootTransport.request<HermesSession>('POST', path, {
      backendId: body.backendId,
      ...(body.botId ? { botId: body.botId } : {}),
      ...(folderId ? { folderId } : {}),
      ...(body.title ? { title: body.title } : {}),
    });
    if (folderId && copy?.id) this.folders?.created(copy.id, folderId);
    return copy;
  }

  /** Turn "Chats can work here" on or off for one folder in My folders. */
  async setFolderChats(id: string, on: boolean): Promise<unknown> {
    return this.rootTransport.request<unknown>('PUT', `/v1/folders/${encodeURIComponent(id)}`, { chats: on });
  }

  async deleteSession(sessionId: string, scope?: { backendId?: string; botId?: string; folderId?: string }): Promise<void> {
    const path = this.requireEndpoint('sessions');
    const target = `${path.replace(/\/+$/, '')}/${encodeURIComponent(sessionId)}`;
    const folderId = scope?.folderId ?? this.folders?.ofChat(sessionId);
    await this.rootTransport.request<unknown>(
      'DELETE',
      scope ? withSessionScope(target, { ...scope, folderId }) : withSessionScope(this.withScope(target), { folderId }),
    );
  }

  async getSessionMessages(sessionId: string, limit = 50): Promise<SessionMessage[]> {
    return (await this.getSessionMessagePage(sessionId, limit)).messages;
  }

  /**
   * One page of history, oldest-first, ending just before `before`.
   *
   * The array-returning `getSessionMessages` cannot express "the page before
   * this one", which forced callers to re-fetch the whole window with an
   * ever-larger limit. Gateways that do not report `hasMore`/`nextBefore` leave
   * those undefined, and the caller keeps its short-page heuristic.
   */
  async getSessionMessagePage(
    sessionId: string,
    limit = 50,
    before?: string,
    scope?: { backendId?: string; botId?: string; folderId?: string },
  ): Promise<SessionMessagePage> {
    const template = this.endpoints.sessionMessages;
    const sessions = this.endpoints.sessions;
    if (!template && !sessions) {
      throw new Error(
        `${this.identity.kindLabel} does not advertise session management, so message history is unavailable. This gate has no sessions endpoint declared in its manifest.`,
      );
    }
    const path = template
      ? interpolatePath(template, { id: sessionId, sessionId })
      : `${sessions!.replace(/\/+$/, '')}/${encodeURIComponent(sessionId)}/messages`;
    const separator = path.includes('?') ? '&' : '?';
    const query = `limit=${limit}${before ? `&before=${encodeURIComponent(before)}` : ''}`;
    const result = await this.rootTransport.request<SessionMessagesResponse | SessionMessage[]>(
      'GET',
      this.chatPath(`${path}${separator}${query}`, sessionId, scope),
    );

    if (Array.isArray(result)) return { messages: result };
    return {
      messages: result.data ?? [],
      hasMore: result.hasMore,
      nextBefore: result.nextBefore,
    };
  }

  /** Read the selected backend's real session diff through the Gate route. */
  async getSessionChanges(sessionId: string, scope?: { backendId?: string; botId?: string; folderId?: string }): Promise<SessionChanges> {
    const path = this.chatPath(`/v1/sessions/${encodeURIComponent(sessionId)}/changes`, sessionId, scope);
    const raw = await this.rootTransport.request<unknown>('GET', path);
    if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { files?: unknown }).files)) {
      throw new GatewayHttpError('The gateway answered session changes with data the app could not read.', 200, 'session_changes_unreadable');
    }
    const result = raw as { files: unknown[]; supported?: unknown };
    const files = result.files.filter((file): file is SessionChangeFile => {
      if (!file || typeof file !== 'object') return false;
      const row = file as Record<string, unknown>;
      return typeof row.path === 'string'
        && typeof row.status === 'string'
        && typeof row.additions === 'number'
        && typeof row.deletions === 'number'
        && (row.patch === undefined || typeof row.patch === 'string');
    });
    if (files.length !== result.files.length || typeof result.supported !== 'boolean') {
      throw new GatewayHttpError('The gateway answered session changes with data the app could not read.', 200, 'session_changes_unreadable');
    }
    return { files, supported: result.supported, ...sessionChangesExtras(result as Record<string, unknown>) };
  }

  /**
   * Generic capability RPC. A gate that advertises `capabilitiesRpc` can
   * answer both its built-in `registry.*` methods and anything its capability
   * instances contribute (design spec §6/§8). A gate that doesn't advertise it
   * keeps the old named error rather than guessing at a path.
   *
   * The thread's scope rides along on the methods that read a backend, exactly
   * as `withScope` puts it on the REST routes: without it the Gate resolved
   * `session.restore` against whichever environment sorts first, which is how a
   * Hermes session the operator could see in the sheet read as `Session not
   * found`. Gate-global methods (device.*, voice.*, registry.*, …) are left
   * exactly as the caller wrote them.
   *
   * `options.timeoutMs` is the caller's own budget for a read it may walk away
   * from — the thread-tap validation, which stops waiting at its own bound and
   * lets the switch proceed. Without it the request inherits the transport's
   * 30 s, which is the same number the Gate's own session read uses, so a tap
   * that has moved on leaves a read running on the Gate for the rest of it.
   */
  async rpcRequest<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    options: { timeoutMs?: number } = {},
  ): Promise<T> {
    if (method === 'voice.session.start') this.requireVoiceTurnPolicy();
    const path = this.endpoints.capabilitiesRpc;
    if (!path) {
      throw new Error(
        `${method} is not supported by ${this.identity.kindLabel} — it only advertises: ${Object.keys(this.endpoints).join(', ') || 'nothing'}.`,
      );
    }

    const body = await this.rootTransport.request<{
      result?: T;
      error?: { message?: string; code?: string };
    }>('POST', path, {
      method,
      params: this.withChatFolder(method, rpcParamsWithScope(method, params, { backendId: this.backendId, botId: this.botId })),
    }, options.timeoutMs);

    if (body?.error) {
      // The gate's own code travels on the thrown Error: `unknown_session` is
      // the one refusal a thread tap acts on, and it is indistinguishable from
      // every other failure while the code is dropped here.
      throw new GatewayRpcError(
        body.error.message ?? `${method} failed on ${this.identity.kindLabel}.`,
        body.error.code,
      );
    }
    return body?.result as T;
  }

  private requireVoiceTurnPolicy(): void {
    const manifest = this.identity.manifest;
    if (manifest?.kind !== 'versutus-gate' || manifest.voiceTurnPolicy !== 'per-tool-tap-v1') {
      throw new GatewayRpcError(VOICE_POLICY_REQUIRED, 'voice_approval_policy_unavailable');
    }
  }

  /**
   * Authenticated fetch against the gateway root. Runs live under the root
   * origin even for a child /p/{id} profile, so rootTransport is correct here.
   *
   * This is the CLI-environment run transport — including the SSE event stream
   * (`GET /v1/environments/{id}/runs/{runId}/events`) — so it must go through
   * streamingFetch: React Native's global fetch has no readable response body,
   * and a plain-fetch stream silently delivers zero events on device while
   * every Node-side test stays green. See streaming-fetch.ts.
   */
  async authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = { ...this.rootTransport.headers, ...((init.headers as Record<string, string>) ?? {}) };
    // The transport sets JSON by default; a GET/SSE request should not claim one.
    if (!init.body) delete headers['Content-Type'];
    // Bound only the wait for HEADERS: a stalled non-stream POST (CLI run
    // submission) must settle, while the body stays unlimited because callers
    // stream it. The timer clears once headers arrive.
    const controller = new AbortController();
    // A file on its way up is not a stalled Gate: allow it a slow phone line
    // (64 KB a second) on top.
    const uploading = ArrayBuffer.isView(init.body) ? init.body.byteLength : 0;
    const timer = setTimeout(() => controller.abort(), AUTHORIZED_FETCH_HEADER_TIMEOUT_MS + Math.ceil(uploading / 64));
    const callerSignal = init.signal;
    // The caller's abort stays wired to the fetch signal for the WHOLE life of
    // the response: the finally below runs at HEADERS, and a caller abort after
    // that (the CLI run launcher cancelling a pending reader.read()) must still
    // reach the body. Only the headers timer is cleared there.
    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
    try {
      const response = await streamingFetch(`${this.rootTransport.baseUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
      // With a caller signal the listener is needed until the body settles, not
      // just until headers; the shim releases it there instead of leaking one
      // listener per turn onto a signal the provider reuses all session.
      return callerSignal
        ? releaseWhenBodySettles(response, () => callerSignal.removeEventListener('abort', onCallerAbort))
        : response;
    } catch (error) {
      callerSignal?.removeEventListener('abort', onCallerAbort);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Agentic runs, when the gateway advertises them.
   *
   * A Gate fronting Hermes serves the same paths Hermes does, so these are the
   * shapes the app already parses. A gateway that advertises no `runs` endpoint
   * throws rather than guessing a path — the Activity screen keys off the
   * capability, so it never calls these on a gateway without them.
   */
  async startRun(
    prompt: string,
    options?: { sessionId?: string; model?: string },
  ): Promise<RunResponse> {
    const runs = this.requireRunsEndpoint();
    const body: Record<string, unknown> = { input: prompt };
    if (options?.sessionId) body.session_id = options.sessionId;
    if (options?.model) body.model = options.model;
    return this.rootTransport.request<RunResponse>('POST', this.withScope(runs), body);
  }

  async getRunStatus(runId: string): Promise<RunStatus> {
    const template = this.endpoints.runStatus;
    const path = template
      ? interpolatePath(template, { id: runId, runId, run_id: runId })
      : `${this.requireRunsEndpoint().replace(/\/+$/, '')}/${runId}`;
    return this.rootTransport.request<RunStatus>('GET', this.withScope(path));
  }

  async streamRunEvents(
    runId: string,
    onEvent: (event: RunEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const template = this.endpoints.runEvents;
    const path = template
      ? interpolatePath(template, { id: runId, runId, run_id: runId })
      : `${this.requireRunsEndpoint().replace(/\/+$/, '')}/${runId}/events`;

    const response = await streamingFetch(`${this.rootTransport.baseUrl}${this.withScope(path)}`, {
      headers: this.rootTransport.headers,
      signal,
    });
    if (!response.ok) {
      // The Gate answers a replay miss fail-honestly (404 run_events_unavailable
      // since d1acb9d). Carry the code forward so the run-failure classifiers
      // render a desktop-parity verdict; without one, keep the message every
      // other surface shows — never a bare status when the body said more.
      const errorText = await response.text().catch(() => '');
      const message = messageFromHttpErrorBody(errorText, response.status);
      const code = errorCodeFromHttpBody(errorText);
      throw new Error(code === 'run_events_unavailable' ? `run_events_unavailable: ${message}` : message);
    }

    await this.rootTransport.streamSSE(
      response,
      (data) => {
        try {
          const frame: unknown = JSON.parse(data);
          // A malformed frame must not kill the stream; neither must a frame
          // that parses but is not a run event. Both clients share the guard
          // so neither delivers what the other drops.
          const event = readRunEventFrame(frame);
          if (event) onEvent(event);
        } catch {
          // A malformed frame must not kill the stream.
        }
      },
      signal,
    );
  }

  async resolveApproval(runId: string, approved: boolean, feedback?: string, request?: ApprovalIdentity): Promise<void> {
    const template = this.endpoints.runApproval;
    const path = template
      ? interpolatePath(template, { id: runId, runId, run_id: runId })
      : `${this.requireRunsEndpoint().replace(/\/+$/, '')}/${runId}/approval`;
    await this.rootTransport.request<unknown>('POST', this.withScope(path), approvalAnswerBody(approved, feedback, request));
  }

  private requireRunsEndpoint(): string {
    const runs = this.endpoints.runs;
    if (!runs) {
      throw new Error(
        `${this.identity.kindLabel} does not advertise agentic runs, so a run cannot be started here.`,
      );
    }
    return runs;
  }

  async stopRun(runId: string): Promise<void> {
    const template = this.endpoints.stopRun;
    const runs = this.endpoints.runs;
    if (!template && !runs) {
      throw new Error(
        `${this.identity.kindLabel} does not advertise run management, so a run cannot be stopped remotely.`,
      );
    }
    const path = template
      ? interpolatePath(template, { id: runId, runId })
      : `${runs!.replace(/\/+$/, '')}/${runId}/stop`;
    await this.rootTransport.request<unknown>('POST', this.withScope(path), {});
  }

  /**
   * Stop a turn the Gate is still running.
   *
   * Aborting the phone's stream is not a cancel: the turn keeps burning a
   * provider on the host, and the Gate only knows to stop it when told which
   * turn — the id streamChat now sends. A gate whose manifest advertises no
   * `chatCancel` has no such route (an older Gate), so the call returns
   * without a request rather than guessing a path. It never throws: for most
   * callers a cancel is a courtesy. It answers false when the Gate was not told
   * (an error, or no answer in time), for a caller holding words back until the
   * PC knows. Any answer counts, `cancelled: false` too: that turn had ended.
   */
  async cancelTurn(turnId: string): Promise<boolean> {
    const path = this.endpoints.chatCancel;
    if (!path) return true;
    try {
      await this.rootTransport.request<unknown>('POST', path, { turnId }, CANCEL_TURN_TIMEOUT_MS);
      return true;
    } catch {
      return false;
    }
  }

  // ─── The turn journal (design spec §3) ───────────────────────────
  //
  // A Gate with a journal is what makes a detached turn survivable: the turn is
  // the Gate's, not this request's, so a phone that comes back asks what is
  // still running and follows it. A gateway with no such routes is answered
  // once and then never asked again (`turnsUnsupported`), so an older Gate costs
  // one 404 and then behaves exactly as it always did.

  /**
   * True once this Gate answered 404 for `/v1/turns`. Latched for the client's
   * life: the journal does not appear mid-session, and re-reading a route that
   * does not exist on every foreground return is noise the operator can see.
   */
  get turnsUnsupported(): boolean {
    return this.turnsMissing;
  }

  /** The journal's collection route: the manifest's when it declares one. */
  private turnsPath(): string {
    return (this.endpoints.turns ?? '/v1/turns').replace(/\/+$/, '');
  }

  /** True when a refusal named a turn this device cannot read (retention, or a wrong id). */
  private refusedUnknownTurn(error: unknown): boolean {
    const code = error instanceof Error ? (error as Error & { code?: string }).code : undefined;
    return code === 'unknown_turn';
  }

  /** The HTTP status a refusal carried, when it carried one. */
  private refusalStatus(error: unknown): number | undefined {
    const status = (error as { status?: unknown } | null)?.status;
    return typeof status === 'number' ? status : undefined;
  }

  async listTurns(filter?: TurnListFilter): Promise<TurnMeta[]> {
    if (this.turnsMissing) return [];
    const query = new URLSearchParams();
    if (filter?.sessionId) query.set('sessionId', filter.sessionId);
    if (filter?.status && filter.status !== 'unknown') query.set('status', filter.status);
    if (filter?.limit) query.set('limit', String(filter.limit));
    const suffix = query.toString();
    try {
      const result = await this.rootTransport.request<unknown>(
        'GET',
        `${this.turnsPath()}${suffix ? `?${suffix}` : ''}`,
      );
      return turnsFromListEnvelope(result);
    } catch (error) {
      // A 404 here is a gateway with no journal at all, which is a fact about it
      // rather than a read that failed: latch it, so nothing asks again. Anything
      // else stays retryable, because a flaky host is not a gateway without turns.
      if (this.refusalStatus(error) === 404) {
        this.turnsMissing = true;
        return [];
      }
      throw error;
    }
  }

  async getTurn(turnId: string): Promise<TurnMeta | null> {
    if (this.turnsMissing) return null;
    try {
      const result = await this.rootTransport.request<unknown>(
        'GET',
        `${this.turnsPath()}/${encodeURIComponent(turnId)}`,
      );
      return turnFromMeta(result);
    } catch (error) {
      if (this.refusalStatus(error) === 404) {
        // One turn this device can no longer read (retention) is not a gateway
        // without a journal, so nothing is latched there — only the answer. A
        // bare 404 with no code naming a turn is the route itself missing.
        if (!this.refusedUnknownTurn(error)) this.turnsMissing = true;
        return null;
      }
      throw error;
    }
  }

  /**
   * Replay a turn's journal and follow it live.
   *
   * The very transport the chat stream uses: React Native's global fetch has no
   * readable response body, so a stream read any other way delivers zero events
   * on device while every Node-side test stays green (see streaming-fetch.ts and
   * the comment on `authorizedFetch`). The frames are the chat frames — the
   * Gate journals the payloads it wrote — so this goes through the same reader,
   * and reports each frame's `id:` seq so a drop resumes where it stopped.
   */
  async streamTurnEvents(
    turnId: string,
    options: TurnEventStreamOptions,
  ): Promise<TurnStreamResult> {
    const after = options.after ?? 0;
    if (this.turnsMissing) {
      return { completed: false, text: '', error: null, lastSeq: after };
    }
    const response = await this.authorizedFetch(
      `${this.turnsPath()}/${encodeURIComponent(turnId)}/events?after=${after}`,
      { signal: options.signal },
    );
    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      const message = messageFromHttpErrorBody(errorText, response.status);
      if (response.status === 404) {
        // A turn this device cannot read is this read's own failure; a bare 404
        // is the route itself, which latches so nothing asks for it again.
        if (errorCodeFromHttpBody(errorText) !== 'unknown_turn') {
          this.turnsMissing = true;
          throw new Error(message);
        }
        throw new Error(`unknown_turn: ${message}`);
      }
      throw new Error(message);
    }
    return readChatFrames({
      response,
      transport: this.rootTransport,
      signal: options.signal,
      after,
      callbacks: options,
    });
  }

  private setStatus(status: ConnectionStatus, detail = '', info?: { authRejected?: boolean }) {
    this.status = status;
    this.detail = detail;
    this.callbacks.onStatus?.(status, detail, info);
  }
}
