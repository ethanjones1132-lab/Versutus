// ─── Hermes Gateway API Types ─────────────────────────────────────
// The Hermes API server exposes an OpenAI-compatible HTTP REST API
// with Bearer token auth (default port 8642).

import type { ChatAttachment } from '@/lib/gateway/chat-parts';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'pairing';

/**
 * Gateway kinds the portal can identify and connect to.
 * 'custom' = a gateway serving the Open Gateway Manifest with its own kind id.
 */
export type GatewayKind = 'hermes' | 'openclaw' | 'custom' | 'unknown';

export type GatewayProfile = {
  id: string;
  name: string;
  /** The PC's own name, as its Gate reported it. */
  hostName?: string;
  /** The Gate's id: two addresses with the same one lead to the same Gate. */
  gateId?: string;
  /** Base URL of the gateway, e.g. http://host:8642 */
  url: string;
  /** Kind identified by the portal (hermes/openclaw/custom/unknown) */
  kind?: GatewayKind;
  /** Bearer token for API_SERVER_KEY auth */
  token?: string;
  /** SHA-256 fingerprint observed from discovery; native fetch does not verify it. */
  tlsFingerprint?: string;
  /** True once the user has explicitly trusted the observed fingerprint. */
  tlsFingerprintTrusted?: boolean;
  /** When the observed fingerprint was first trusted. */
  tlsFingerprintFirstSeenAt?: number;
  /** OpenClaw bootstrap/setup token (one-time pairing secret) */
  bootstrapToken?: string;
  /** Session key for scoping long-term memory (optional) */
  sessionKey?: string;
  /** Optional session ID for continuity */
  sessionId?: string;
  /** Target agent on the gateway (OpenClaw chat.send targeting) */
  agentId?: string;
  /**
   * Chat backend this gateway last used. Remembered so a reconnect lands where
   * the operator left off instead of resetting to "nothing selected" — which
   * previously meant Gate setup showed `backends[0]` (claude-local) as chosen
   * while the provider held undefined, and every launch needed a manual switch
   * to the Hermes environment the Bots actually live in.
   */
  backendId?: string;
  /** Per-request model override (Hermes-native model selection) */
  model?: string;
  /**
   * Model remembered per chat backend. A Codex model id is meaningless to
   * OpenCode, so one profile-wide override cannot serve both.
   */
  backendModels?: Record<string, string>;
  /**
   * Model remembered per Hermes Bot (profile id). Qualified `providerId/modelId`.
   * Not a backend — see ADR 0014.
   */
  botModels?: Record<string, string>;
  /** Effort kept the way the model is: per profile, backend and Bot. */
  effort?: string;
  backendEfforts?: Record<string, string>;
  botEfforts?: Record<string, string>;
  /**
   * Model ids this device recorded a failed turn for, keyed by the model the
   * failed turn was sent with (run-failures.ts `ModelTurnLock`).
   */
  modelLocks?: Record<string, import('@/lib/gateway/run-failures').ModelTurnLock>;
  /** Provider that owns the selected model. */
  providerId?: string;
  createdAt: number;
  discoverySource?: 'local' | 'wide-area' | 'manual' | 'tailscale' | 'relay' | 'deep-link';
  /**
   * Set on a profile materialized from a parent gateway's manifest
   * providers[] entry — see child-sync.ts. Absent on a profile the user
   * added directly.
   */
  parentId?: string;
  /**
   * IPv4s this device last saw the Gate advertise. Used to retry a request
   * when MagicDNS cannot resolve the hostname.
   */
  alternateIpv4?: string[];
};

// ─── Health ───────────────────────────────────────────────────────

export type HealthResponse = {
  status: string;
  platform: string;
  version: string;
};

// ─── Capabilities ──────────────────────────────────────────────────

export type GatewayCapabilities = {
  object: string;
  platform: string;
  model: string;
  auth: { type: string; required: boolean };
  runtime: {
    mode: string;
    tool_execution: string;
    split_runtime: boolean;
    description: string;
  };
  features: Record<string, boolean | string>;
  endpoints: Record<string, { method: string; path: string }>;
  /**
   * Every RPC method name this gateway will answer, when it can say so.
   *
   * A Gate reports it from its own dispatch table. Hermes does not report one,
   * so it stays undefined there and the caller falls back to the route map in
   * `rpc-routes.ts`. Undefined means "this gateway cannot tell us" — never
   * "this gateway dispatches nothing".
   */
  rpcMethods?: string[];
};

// ─── Models ────────────────────────────────────────────────────────

export type ModelInfo = {
  id: string;
  object: string;
  created?: number;
  owned_by?: string;
  /** Display name of the owning provider, when the catalog reports one. */
  provider?: string;
  /** Stable provider slug used for grouping and wire `provider`. */
  providerId?: string;
  /** Inner model id, without the outer `providerId/` qualification. */
  modelId?: string;
  /** False when the owning provider is not signed in. */
  available?: boolean;
  /** Owning CLI backend, when the catalog is a Gate's cross-backend /v1/models list. */
  backendId?: string;
  /**
   * Capabilities the catalog declares for this model (P1). `image`/`vision`
   * here (or in `input_modalities`) is the ONLY signal that turns the composer
   * attach control on; absent means "cannot take an image".
   */
  capabilities?: string[];
  /** OpenAI-style input modalities, when the catalog reports them. */
  input_modalities?: string[];
};

export type ModelsResponse = {
  object: string;
  data: ModelInfo[];
};

// ─── Sessions ──────────────────────────────────────────────────────

export type HermesSession = {
  id: string;
  source: string;
  user_id: string | null;
  model: string | null;
  title: string | null;
  started_at: number;
  ended_at: number | null;
  end_reason: string | null;
  message_count: number;
  tool_call_count: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  estimated_cost_usd: number | null;
  actual_cost_usd: number | null;
  api_call_count: number;
  parent_session_id: string | null;
  last_active: number;
  preview: string | null;
  has_system_prompt: boolean;
  has_model_config: boolean;
};

export type SessionsResponse = {
  object: string;
  data: HermesSession[];
  /**
   * True when the gateway could not finish the window that was asked for and
   * answered with a shorter one (`gate/core/server.mjs` `readIndexedSessions`).
   * It is the gateway being honest about a truncated page, and the only signal
   * that says "there may be older rows" when the count alone cannot.
   */
  partial?: boolean;
};

export type SessionMessage = {
  id?: string;
  role: string;
  content: string | { type?: string; text?: string }[];
  timestamp?: number;
};

export type SessionMessagesResponse = {
  object: string;
  data: SessionMessage[];
  /** True when older turns exist before this page. Absent on gateways without cursor support. */
  hasMore?: boolean;
  /** Cursor to pass as `before` for the next older page. */
  nextBefore?: string | null;
};

/** One page of history, with whatever paging information the gateway supplied. */
export type SessionMessagePage = {
  messages: SessionMessage[];
  /**
   * Undefined means the gateway did not report paging at all — the caller must
   * fall back to inferring "reached the beginning" from a short page.
   */
  hasMore?: boolean;
  nextBefore?: string | null;
};

// ─── Chat ──────────────────────────────────────────────────────────

/** A single tool invocation surfaced during a response (rendered as a card). */
export type ChatToolCall = {
  /** Stable within one turn; keeps two calls of the same tool separate. */
  id?: string;
  name: string;
  status?: 'running' | 'complete' | 'error';
  durationMs?: number;
  detail?: string;
};

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp?: number;
  streaming?: boolean;
  /** True while an offline message waits for the next connected state. */
  queued?: boolean;
  /**
   * The app authored this bubble, not the model: today the error notice a
   * failed turn leaves in the thread. The notice is shown, but it is not a
   * conversational turn, so outgoing context must never send it back as an
   * assistant message. Cleared when model output replaces the text.
   */
  synthetic?: 'error';
  /** Set on the line of a turn that failed because a plan was out. */
  outOfPlan?: import('@/lib/usage/quota').OutOfPlan;
  /** Set when the connection drops mid-stream; the bubble may be reconciled later. */
  interrupted?: boolean;
  /**
   * The picked model id this system line marks: "kimi-k3 from here". Set only
   * on the divider line a model change leaves in the thread (see
   * `src/lib/chat/model-changes.ts`). The line is the app's own furniture —
   * a system message, never sent to a model.
   */
  modelChange?: string;
  /**
   * What the chat's mode did on its own: a command Auto ran, an edit it made,
   * or a request Planning refused (ADR 0028). Furniture like `modelChange`:
   * a system line drawn in the thread, never sent to a model.
   */
  modeRuling?: { decision: 'approve' | 'deny'; mode: 'auto' | 'planning' | 'ask'; kind: string; summary: string };
  /**
   * The bubble was raised by joining a turn already running, so its timestamp is
   * when this phone joined, not when the turn began.
   */
  startUnknown?: boolean;
  /**
   * The GATE's own id for the run this bubble is streaming, when the turn is one
   * the gateway tracks as a run.
   *
   * Never the bubble id. A chat turn's bubble is keyed by a client-local id
   * (`createMessageId('run')`), and asking the gateway to resolve that string as
   * a run handle costs a backend resolve and a round trip per interrupted bubble
   * per recovery window, for a run the gateway never issued — the answer is an
   * error, which the caller throws away. This field is the only thing that can be
   * looked up, so its absence means "there is nothing to ask about".
   */
  runHandle?: string;
  /** Human-readable cause for an interruption, surfaced in the transcript bubble. */
  interruptedReason?: string;
  /**
   * The Gate turn this bubble is the reply to.
   *
   * A turn belongs to the Gate, so this is what lets a reopened app settle the
   * bubble by IDENTITY — `GET /v1/turns/{id}` says what became of it — instead
   * of matching its half-answer against reloaded history by text prefix. It is
   * also the bubble's own key, so a re-attached turn writes into the bubble the
   * live send was already filling rather than starting a second one.
   */
  turnId?: string;
  /** Tool calls attached to this message, when the stream exposes them. */
  toolCalls?: ChatToolCall[];
  /**
   * Where in `text` the activity block (thinking + tool cards) belongs.
   *
   * The bubble used to paint the activity block above every word of the reply,
   * so a turn that streamed a sentence, called a tool, then answered rendered
   * the card above the sentence that came BEFORE it — the transcript was not in
   * the order it happened. The reducer records `text.length` at the moment the
   * block first holds anything (the first tool call or the first thought), and
   * `splitBodyAroundActivity` uses it to keep that earlier text above the card.
   *
   * Absent on history rows and on command turns: with no recorded moment, the
   * block stays above the answer exactly as it always did.
   */
  activityAnchor?: number;
  /**
   * Image attachments the user sent with this turn (P1). Persisted so the
   * transcript can render them and later turns keep the same content parts.
   */
  attachments?: ChatAttachment[];
  /** Reasoning/thinking streamed alongside content, when the model exposes it. */
  reasoning?: string;
  command?: {
    input?: string;
    title?: string;
    raw?: string;
    status?: 'running' | 'complete' | 'error';
    ephemeral?: boolean;
    durationMs?: number;
  };
};

export type ChatCompletionResponse = {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: {
    index: number;
    message: { role: string; content: string };
    finish_reason: string;
  }[];
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
};

// ─── Runs (async agent tasks) ─────────────────────────────────────

export type RunResponse = {
  run_id: string;
  status: string;
  session_id?: string;
};

export type RunStatus = {
  run_id: string;
  status: string;
  result?: string;
  error?: string;
  events?: RunEvent[];
  /** Hermes: the request a `waiting_for_approval` run is parked on. */
  approval?: unknown;
  /** A Hermes that fences answers lists its parked requests here instead. */
  pending_controls?: unknown;
};

export type RunEvent = {
  type: string;
  data?: Record<string, unknown>;
  timestamp?: number;
  /**
   * The Gate's own per-run counter. A live run re-opened after a dropped
   * socket replays from sequence 0, so this is what tells a replayed frame
   * from a new one. Optional: older backends and relayed frames carry none.
   */
  sequence?: number;
};

// ─── Skills / Toolsets ─────────────────────────────────────────────

export type SkillInfo = {
  name: string;
  description: string;
  version?: string;
  tags?: string[];
};

export type ToolsetInfo = {
  name: string;
  tools: string[];
};

// ─── Gateway Hello (kept for compat with UI components) ────────────

export type GatewayHelloOk = {
  type: 'hello-ok';
  protocol: number;
  server: { version?: string; connId?: string };
  auth?: {
    role?: string;
    scopes?: string[];
    deviceToken?: string;
  };
};

// ─── Pairing (Hermes uses simple API key, no pairing) ─────────────

export type PairingDetails = {
  reason?: 'not-paired' | 'role-upgrade' | 'scope-upgrade' | 'metadata-upgrade';
  requestId?: string;
  remediationHint?: string;
  requestedRole?: string;
  requestedScopes?: string[];
  approvedRoles?: string[];
  approvedScopes?: string[];
};

// ─── Command Center Types ──────────────────────────────────────────

export type CommandVerification = 'verified' | 'unverified' | 'experimental' | 'blocked';

export type GatewayFeatureFamily =
  | 'Chat'
  | 'Agent'
  | 'Terminal'
  | 'Sessions'
  | 'Channels'
  | 'Approvals'
  | 'Config'
  | 'Models'
  | 'Plugins'
  | 'Logs'
  | 'Diagnostics'
  | 'Cron'
  | 'Environments'
  | 'Skills'
  | 'Artifacts'
  | 'Tools'
  | 'Devices'
  | 'Nodes'
  | 'Voice'
  | 'Bots'
  | 'Other';

export type GatewayCommandDanger = 'safe' | 'write' | 'destructive';

export type GatewayCommand = {
  id: string;
  label: string;
  group: GatewayFeatureFamily;
  transport: 'rpc' | 'agent' | 'http';
  method?: string;
  httpMethod?: string;
  httpPath?: string;
  params?: Record<string, unknown>;
  agentCommand?: string;
  requiredScope?: string;
  danger: GatewayCommandDanger;
  slash?: string;
  description?: string;
  usage?: string;
  aliases?: string[];
};

export type GatewayMethodAvailability = {
  available: boolean;
  reason?: string;
};

export type GatewayCapabilityGroup = {
  id: string;
  label: string;
  /**
   * `undeclared` means no gateway this app knows how to talk to defines the
   * group at all — distinct from `unsupported`, which means a real capability
   * this gateway does not offer. Undeclared groups are excluded from the
   * ready/total headline; counting them made the figure permanently wrong.
   */
  status: 'available' | 'unavailable' | 'unknown' | 'ready' | 'missing-scope' | 'unsupported' | 'warming' | 'stale' | 'partial' | 'unhealthy' | 'experimental' | 'undeclared';
  availableCount?: number;
  totalCount?: number;
  note?: string;
};

export type GatewayCapabilitySnapshot = {
  checkedAt: number;
  status: 'fresh' | 'stale' | 'warming' | 'partial' | 'offline';
  groups: GatewayCapabilityGroup[];
  methods: Record<string, GatewayMethodAvailability>;
  scopes: string[];
  /**
   * The live RPC dispatch table the snapshot block judges commands by, when
   * the gateway can report one. Undefined means "unknown", never "none" —
   * Hermes reports none and falls back to the route map in `rpc-routes.ts`.
   */
  rpcMethods?: string[];
};

export type CommandTranscriptEntry = {
  id: string;
  gatewayId: string;
  sessionKey: string;
  sessionId?: string;
  input: string;
  title: string;
  status: 'running' | 'complete' | 'error' | 'cancelled';
  summary: string;
  raw?: string;
  createdAt: number;
  durationMs?: number;
  ephemeral?: boolean;
  /**
   * The run this command drove, when it drove one (`/run`). Present on the
   * record so a command's transcript can be traced to the Activity tab row
   * the same run produced — undefined for commands that run nothing.
   */
  runId?: string;
};

export type GatewayActionPreview = {
  title: string;
  summary: string;
  risk: 'low' | 'medium' | 'high';
  diff?: { label: string; before: string; after: string }[];
  applyCommand: string;
  affectedTarget?: string;
};
