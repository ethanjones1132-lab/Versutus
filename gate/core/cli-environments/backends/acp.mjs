/**
 * Any Agent Client Protocol (ACP) agent as a chat backend.
 *
 * ACP is newline-delimited JSON-RPC over the agent's stdio
 * (https://agentclientprotocol.com). Gemini CLI, Goose, Kimi CLI, Qwen Code
 * and dozens more speak it, so one adapter puts every one of them on the
 * roster instead of one hand-written backend per CLI.
 *
 * The Gate is the ACP *client*. It declares no filesystem or terminal client
 * capability, so the agent does its own file and shell work inside its own
 * process — and asks first through `session/request_permission`, which the
 * backend manager routes into the approval inbox (acp-permissions.mjs).
 *
 * ACP has no "list sessions" method, so the Gate keeps the session list and
 * the transcript it relayed itself. They live for the life of the agent
 * process: a restarted agent cannot continue a session it no longer has,
 * unless it advertises `loadSession`, which `ensureSession` then uses.
 */

import { discardGitChange, readGitChanges } from '../git-changes.mjs';
import { isTextMime, readAttachments, saveAttachments, withAttachmentNote } from '../attachments.mjs';
import { ACP_TOOLS } from '../acp-tools.mjs';
import { createAskWatch } from '../acp-watch.mjs';

/** The ACP protocol version this client speaks. */
export const ACP_PROTOCOL_VERSION = 1;

/**
 * What the Gate tells the agent it can do. Every capability is false on
 * purpose: reading and writing the operator's files or running commands on
 * the agent's behalf would route the agent's work through the Gate with none
 * of the agent's own permission prompts in front of it.
 */
export const ACP_CLIENT_CAPABILITIES = Object.freeze({
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
});

/**
 * How long a prompt may stay silent. Measured from the last sign of life, as
 * the Codex backend does: a turn streaming text or running a tool is working.
 * A tool call the agent opened and has not finished suspends the bound, since
 * it may be parked on an approval the operator has not ruled on yet.
 */
const TURN_IDLE_MS = 180_000;

/** The bound on the prompt request itself; the idle bound is what really ends a stuck turn. */
const PROMPT_REQUEST_MS = 6 * 60 * 60_000;

/** Stop reasons that are a finished turn rather than a failure. */
const FINISHED = new Set(['end_turn', 'max_tokens', 'max_turn_requests']);

/** Text of one ACP content block, or '' for a block that carries none. */
function blockText(content) {
  if (!content) return '';
  if (Array.isArray(content)) return content.map(blockText).join('');
  if (content.type === 'text' && typeof content.text === 'string') return content.text;
  // tool_call content wraps a content block: { type: 'content', content: {...} }
  if (content.type === 'content') return blockText(content.content);
  if (content.type === 'diff' && typeof content.path === 'string') return `edited ${content.path}`;
  return '';
}

/**
 * Vendor notifications (`_x.ai/billing`, `_x.ai/...`) are status traffic, not
 * chat lines or faults. They never become a message or a phone diagnostic.
 */
function isQuietAcpNotification(message) {
  return typeof message?.method === 'string' && message.method.startsWith('_');
}

/**
 * Join replayed `session/update` chunks into whole messages, in order.
 * `addedCommand` is a command the tool writes in front of the person's message
 * as a chunk of its own; it is not something they said. A reply that stopped to
 * use a tool goes on in a new paragraph.
 */
export function collectAcpTranscript(notifications, { addedCommand } = {}) {
  const joined = [];
  let current = null;
  let paused = false;
  for (const message of Array.isArray(notifications) ? notifications : []) {
    if (message?.method !== 'session/update') continue;
    const update = message.params?.update;
    if (update?.sessionUpdate === 'tool_call') paused = true;
    const role = update?.sessionUpdate === 'user_message_chunk' ? 'user'
      : update?.sessionUpdate === 'agent_message_chunk' ? 'assistant' : null;
    if (!role) continue;
    const text = blockText(update.content);
    if (!text) continue;
    if (current && current.role === role) {
      current.text += paused && role === 'assistant' ? `\n\n${text}` : text;
    } else {
      current = { role, text, added: role === 'user' && text === addedCommand };
      joined.push(current);
    }
    paused = false;
  }
  return joined
    .map(({ role, text, added }) => ({ role, text: added ? text.slice(addedCommand.length).trimStart() : text }))
    .filter((entry) => entry.text);
}

/**
 * Map an ACP `session/update` notification onto the normalized event
 * vocabulary every backend shares (docs/cli-environment-interface-v1.md).
 */
export function normalizeAcpEvent(message) {
  if (isQuietAcpNotification(message)) return null;
  if (message?.method !== 'session/update') {
    return message?.method ? { type: 'diagnostic', payload: { source: message.method } } : null;
  }
  const sessionId = message.params?.sessionId;
  const update = message.params?.update ?? {};
  switch (update.sessionUpdate) {
    case 'user_message_chunk':
      // Replayed user text belongs to the transcript, never to a streamed reply.
      return null;
    case 'agent_message_chunk': {
      const text = blockText(update.content);
      return text ? { type: 'message.delta', payload: { text, sessionId } } : null;
    }
    case 'agent_thought_chunk': {
      const text = blockText(update.content);
      return text ? { type: 'message.reasoning.delta', payload: { text, sessionId } } : null;
    }
    case 'tool_call':
      return {
        type: 'tool.started',
        payload: {
          name: update.title || update.kind || 'tool',
          callId: update.toolCallId,
          ...(update.rawInput !== undefined ? { input: update.rawInput } : {}),
          sessionId,
        },
      };
    case 'tool_call_update': {
      const status = update.status;
      const output = blockText(update.content) || undefined;
      if (status === 'completed' || status === 'failed') {
        return {
          type: 'tool.output',
          payload: {
            name: update.title || update.kind || 'tool',
            callId: update.toolCallId,
            status,
            isError: status === 'failed',
            ...(output ? { output } : {}),
            sessionId,
          },
        };
      }
      return {
        type: 'tool.progress',
        payload: { name: update.title || 'tool', callId: update.toolCallId, text: output ?? '', sessionId },
      };
    }
    case 'plan':
      return {
        type: 'plan',
        payload: {
          sessionId,
          entries: Array.isArray(update.entries)
            ? update.entries.map((entry) => ({ content: String(entry?.content ?? ''), status: entry?.status ?? 'pending' }))
            : [],
        },
      };
    default:
      return { type: 'diagnostic', payload: { source: `session/update/${update.sessionUpdate ?? 'unknown'}`, sessionId } };
  }
}

/** The refusal every Bot lookup shares: this environment has never heard of that id. */
function unknownBot(id) {
  const error = new Error(`unknown bot "${id}"`);
  error.code = 'unknown_bot';
  error.status = 404;
  return error;
}

function unknownSession(id) {
  const error = new Error(`unknown session "${id}" — an ACP agent only keeps sessions while its process runs`);
  error.code = 'unknown_session';
  error.status = 404;
  return error;
}

function stoppedTurn() {
  const error = new Error('acp: turn stopped');
  error.name = 'AbortError';
  error.code = 'aborted';
  return error;
}

function actedWithoutAsking(label) {
  const error = new Error(`${label} changed something without asking, so I stopped it`);
  error.code = 'acted_without_asking';
  error.status = 409;
  return error;
}

function signedOutFailure(label, profile, cause) {
  const error = new Error(`${label} is signed out. Open a terminal on the PC, run \`${profile.signInCommand}\`, and sign in.`);
  error.code = 'backend_signed_out';
  error.status = 401;
  error.cause = cause;
  return error;
}

/**
 * The Bot id for an ACP environment. The environment id is already unique and
 * path-safe, and the `acp:` prefix keeps it apart from a Hermes profile or an
 * OpenCode agent of the same name.
 */
export function acpBotId(environmentId) {
  return `acp:${environmentId}`;
}

/**
 * Build a backend over a connected ACP agent.
 *
 * @param {object} options
 * @param {object} options.rpc        createStdioJsonRpc peer for the agent process
 * @param {string} options.cwd        the environment's workspace root
 * @param {Function} options.subscribe raw notification feed for this environment
 * @param {object} options.record     the environment record (id, label)
 * @param {object} [options.agentInfo] the agent's `initialize` result
 */
export function createAcpBackend({
  rpc,
  attachmentRoot,
  cwd,
  subscribe,
  record = {},
  agentInfo = null,
  turnIdleMs = TURN_IDLE_MS,
  now = () => Date.now(),
  // Chats deleted here; the Gate passes one that outlasts a restart.
  removed = new Set(),
  watch: suppliedWatch = null,
  executeAllowedUnasked,
  onUnaskedCommand,
  // The chat's own mode (chat-modes.mjs), for a tool that offers its own set.
  modeOf,
} = {}) {
  const environmentId = record.id ?? 'acp';
  const profile = typeof record.tool === 'string' && Object.hasOwn(ACP_TOOLS, record.tool)
    ? ACP_TOOLS[record.tool]
    : null;
  const label = record.label || profile?.label || agentInfo?.agentInfo?.title || agentInfo?.agentInfo?.name || 'ACP agent';
  const watch = suppliedWatch ?? (profile ? createAskWatch({
    executeAllowedUnasked: executeAllowedUnasked ?? profile.executeAllowedUnasked === true,
    onUnaskedCommand,
    scratchDirs: profile.scratchDirs,
    autoRoot: profile.chatModes && modeOf ? (sessionId) => (modeOf(sessionId) === 'auto' ? cwd : null) : undefined,
    onBreach: () => {
      breachReject?.(actedWithoutAsking(label));
      for (const [sessionId, controller] of running.entries()) {
        controller.abort(actedWithoutAsking(label));
        try { rpc.notify('session/cancel', { sessionId }); } catch { /* the agent is gone */ }
      }
    },
  }) : null);
  const canLoad = agentInfo?.agentCapabilities?.loadSession === true;
  // The protocol says it as `list: {}`; `true` is accepted too.
  const listing = agentInfo?.agentCapabilities?.sessionCapabilities?.list;
  const canList = listing === true || (typeof listing === 'object' && listing !== null);
  const promptImages = agentInfo?.agentCapabilities?.promptCapabilities?.image === true;
  const promptEmbedded = agentInfo?.agentCapabilities?.promptCapabilities?.embeddedContext === true;

  /** Options the agent offered, newest `session/new` or `session/load` answer wins. */
  let options = Array.isArray(agentInfo?.configOptions) ? agentInfo.configOptions : [];
  /** A chat opened only to discover options, reused as the next new chat. */
  let spareSessionId = null;
  /** Chats whose running turn had a request refused. */
  const refused = new Set();

  function optionWith(predicate) {
    return options.find((option) => option && typeof option === 'object' && predicate(option)) ?? null;
  }

  function optionEntries(option) {
    return Array.isArray(option?.options) ? option.options : [];
  }

  function modelOption() {
    return optionWith((option) => option.category === 'model' || option.id === 'model');
  }

  function effortOption() {
    return optionWith((option) => option.category === 'thought_level');
  }

  function updateOptions(result) {
    if (Array.isArray(result?.configOptions)) options = result.configOptions;
    if (Array.isArray(result?.models) && !modelOption()) {
      options = [...options, { id: 'model', category: 'model', options: result.models }];
    }
  }

  /** The selectable values of an option, as `{ value, name, description }`. */
  function entriesOf(option) {
    return optionEntries(option)
      .map((entry) => {
        if (typeof entry === 'string') return { value: entry, name: entry, description: null };
        if (!entry || typeof entry !== 'object') return null;
        const value = entry.value ?? entry.id ?? entry.name;
        if (value == null || value === '') return null;
        return {
          value: String(value),
          name: typeof entry.name === 'string' ? entry.name : typeof entry.label === 'string' ? entry.label : String(value),
          description: typeof entry.description === 'string' && entry.description.trim() ? entry.description.trim() : null,
        };
      })
      .filter(Boolean);
  }

  const BOT = Object.freeze({
    id: acpBotId(environmentId),
    displayName: label,
    routable: true,
    routingIssue: null,
    description: profile?.description ?? (agentInfo?.agentInfo?.name
      ? `${agentInfo.agentInfo.name}${agentInfo.agentInfo.version ? ` ${agentInfo.agentInfo.version}` : ''} over the Agent Client Protocol`
      : 'An agent on this computer, over the Agent Client Protocol'),
    model: null,
    // The app reads the text after `acp:` as the runtime's name (bots.ts).
    runtime: `acp:${label}`,
  });

  /** sessionId -> { id, title, createdAt, lastActive, messages[] } */
  const sessions = new Map();
  /** sessionId -> AbortController of the turn in flight */
  const running = new Map();
  /** Rejects the pending prompt request immediately on a permission breach. */
  let breachReject = null;

  function sessionRow(session) {
    return {
      id: session.id,
      source: 'acp',
      user_id: null,
      model: session.config?.[modelOption()?.id] ?? null,
      title: session.title ?? null,
      started_at: session.createdAt,
      ended_at: null,
      end_reason: null,
      message_count: session.messages.length,
      tool_call_count: session.toolCalls,
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      reasoning_tokens: 0,
      estimated_cost_usd: null,
      actual_cost_usd: null,
      api_call_count: 0,
      parent_session_id: null,
      last_active: session.lastActive,
      preview: session.messages.find((message) => message.role === 'user')?.content?.[0]?.text?.slice(0, 120) ?? null,
      has_system_prompt: false,
      has_model_config: false,
    };
  }

  function remember(sessionId, title, extra = {}) {
    const at = now();
    const session = {
      id: sessionId,
      title: title ?? null,
      createdAt: at,
      lastActive: at,
      messages: [],
      toolCalls: 0,
      config: {},
      loaded: true,
      ...extra,
    };
    sessions.set(sessionId, session);
    return session;
  }

  function unavailableSession() {
    const error = new Error('This chat can’t be opened from here.');
    error.code = 'unknown_session';
    error.status = 404;
    return error;
  }

  /**
   * Chats being reopened. What the agent sends for one of them now is its
   * history, so no listener for a reply may hear it, and a second caller waits
   * for the same reopen instead of starting another replay.
   */
  const loading = new Map();

  function loadSession(sessionId) {
    let pending = loading.get(sessionId);
    if (!pending) {
      pending = replaySession(sessionId).finally(() => loading.delete(sessionId));
      loading.set(sessionId, pending);
    }
    return pending;
  }

  /** Replay a chat from the agent and turn its chunks into a transcript. */
  async function replaySession(sessionId) {
    const replayed = [];
    const unsubscribe = subscribe ? subscribe((message) => {
      watch?.observe(message);
      if (message?.method === 'session/update' && message.params?.sessionId === sessionId) replayed.push(message);
    }) : () => {};
    let result;
    try {
      result = await rpc.request('session/load', sessionParams(sessionId), { timeoutMs: 30_000 });
    } catch (error) {
      if (error?.rpcCode === -32002) throw unavailableSession();
      if (profile?.signedOut?.(error)) throw signedOutFailure(label, profile, error);
      throw error;
    } finally {
      unsubscribe();
    }
    await enforceAsking(sessionId);
    updateOptions(result);
    const at = now();
    // No `timestamp`: ACP replays a chat without one, and stamping the moment it
    // was reopened made an old chat read as written today.
    const messages = collectAcpTranscript(replayed, { addedCommand: profile?.planCommand }).map((entry, index) => ({
      id: `r-${at}-${index}`,
      role: entry.role,
      content: [{ type: 'text', text: entry.text }],
    }));
    const existing = sessions.get(sessionId);
    if (existing) {
      existing.messages = messages;
      existing.loaded = true;
      if (!existing.title) existing.title = messages.find((m) => m.role === 'user')?.content?.[0]?.text?.slice(0, 60) ?? null;
      return existing;
    }
    return remember(sessionId, messages.find((m) => m.role === 'user')?.content?.[0]?.text?.slice(0, 60) ?? null, {
      createdAt: at,
      messages,
    });
  }

  /** Re-open a session the agent can reload, for a Gate that has forgotten it. */
  async function ensureSession(sessionId) {
    const known = sessions.get(sessionId);
    if (known?.loaded) return;
    if (!canLoad) {
      if (known) return;
      throw unknownSession(sessionId);
    }
    await loadSession(sessionId);
  }

  /** The parameters every new or loaded chat gets, including asking mode. */
  function sessionParams(sessionId = null) {
    return {
      ...(sessionId ? { sessionId } : {}),
      cwd,
      mcpServers: [],
      ...(profile ? { _meta: profile.sessionMeta } : {}),
    };
  }

  /** Set the agent's mode for this chat: asking, or what the chat was put on. */
  async function enforceAsking(sessionId) {
    const modeId = profile?.chatModes?.[modeOf?.(sessionId)] ?? profile?.mode;
    if (!modeId) return;
    await rpc.request('session/set_mode', { sessionId, modeId }, { timeoutMs: 15_000 });
  }

  /** Open one empty chat to learn the agent's options before any real chat exists. */
  async function ensureOptions() {
    if (options.length > 0) return;
    if (spareSessionId && sessions.has(spareSessionId)) return;
    let result;
    try {
      result = await rpc.request('session/new', sessionParams());
    } catch (error) {
      if (profile?.signedOut?.(error)) throw signedOutFailure(label, profile, error);
      throw error;
    }
    const sessionId = result?.sessionId;
    if (typeof sessionId !== 'string' || !sessionId) {
      throw new Error(`${label} did not return a session id`);
    }
    await enforceAsking(sessionId);
    updateOptions(result);
    remember(sessionId);
    spareSessionId = sessionId;
  }

  /**
   * Run one prompt and collect its reply. The reply arrives as `session/update`
   * notifications; the `session/prompt` response only says why the turn ended.
   */
  /**
   * The prompt's content blocks. An attachment goes inline when the agent's
   * handshake says it takes that kind, and as a path on this computer when it
   * does not, so nothing attached is silently left out.
   */
  async function promptContent(text, attachments) {
    const inline = [];
    const byPath = [];
    for (const entry of attachments) {
      if (entry.kind === 'image' && promptImages) {
        inline.push({ type: 'image', mimeType: entry.mime, data: entry.data });
      } else if (entry.kind === 'file' && promptEmbedded) {
        inline.push({
          type: 'resource',
          resource: {
            uri: `file:///${encodeURIComponent(entry.name)}`,
            mimeType: entry.mime,
            ...(isTextMime(entry.mime)
              ? { text: Buffer.from(entry.data, 'base64').toString('utf8') }
              : { blob: entry.data }),
          },
        });
      } else {
        byPath.push(entry);
      }
    }
    const saved = byPath.length > 0 ? await saveAttachments(byPath, { root: attachmentRoot }) : null;
    return [{ type: 'text', text: saved ? withAttachmentNote(text, saved.files) : text }, ...inline];
  }

  /** Apply only the options that changed, before the prompt is sent. */
  async function applyOptions(session, { model, effort }) {
    const choices = [
      [modelOption(), model],
      [effortOption(), effort],
    ];
    let modelFellBack = false;
    for (const [option, wanted] of choices) {
      if (wanted == null || wanted === '') continue;
      if (!option) continue;
      const allowed = entriesOf(option);
      const match = allowed.find((entry) => entry.value === String(wanted) || entry.name === String(wanted));
      if (!match) {
        if (option === modelOption()) modelFellBack = true;
        continue;
      }
      if (session.config[option.id] === match.value) continue;
      await rpc.request('session/set_config_option', {
        sessionId: session.id,
        configId: option.id,
        value: { value: match.value },
      }, { timeoutMs: 30_000 });
      session.config[option.id] = match.value;
    }
    return modelFellBack;
  }

  async function prompt(sessionId, text, { signal, images, files, model, effort } = {}) {
    if (watch?.tripped) throw actedWithoutAsking(label);
    const session = sessions.get(sessionId);
    if (!session) throw unknownSession(sessionId);
    if (running.has(sessionId)) {
      const error = new Error('acp: this session is already answering a prompt');
      error.code = 'session_busy';
      error.status = 409;
      throw error;
    }
    const modelFellBack = await applyOptions(session, { model, effort });
    if (profile?.chatModes) await enforceAsking(sessionId);
    const attachments = readAttachments({ images, files });
    const controller = new AbortController();
    running.set(sessionId, controller);
    refused.delete(sessionId);
    const userAt = now();
    session.messages.push({ id: `u-${userAt}-${session.messages.length}`, role: 'user', content: [{ type: 'text', text: [text, ...(attachments.length ? [`Attached: ${attachments.map((entry) => entry.name).join(', ')}`] : [])].filter(Boolean).join('\n') }], timestamp: userAt });
    session.lastActive = userAt;
    if (!session.title) session.title = text.slice(0, 60);

    let reply = '';
    const openTools = new Set();
    let timer = null;
    let idled = false;
    const cancel = () => {
      try { rpc.notify('session/cancel', { sessionId }); } catch { /* the agent is gone */ }
    };
    const arm = () => {
      clearTimeout(timer);
      timer = null;
      if (openTools.size > 0) return;
      timer = setTimeout(() => { idled = true; cancel(); }, turnIdleMs);
      timer.unref?.();
    };
    const unsubscribe = subscribe ? subscribe((message) => {
      watch?.observe(message);
      if (watch?.tripped) return;
      if (message?.params?.sessionId !== sessionId) return;
      const event = normalizeAcpEvent(message);
      if (event?.type === 'message.delta') reply += event.payload.text;
      else if (event?.type === 'tool.started') { openTools.add(event.payload.callId); session.toolCalls += 1; }
      else if (event?.type === 'tool.output') openTools.delete(event.payload.callId);
      arm();
    }) : () => {};
    const onAbort = () => { controller.abort(); cancel(); };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });

    try {
      arm();
      const content = await promptContent(text, attachments);
      const promptRequest = rpc.request('session/prompt', { sessionId, prompt: content }, { timeoutMs: PROMPT_REQUEST_MS })
        .catch((error) => {
          if (profile?.signedOut?.(error)) throw signedOutFailure(label, profile, error);
          throw error;
        });
      const result = await new Promise((resolve, reject) => {
        breachReject = reject;
        promptRequest.then(resolve, reject);
      }).finally(() => { breachReject = null; });
      if (watch?.tripped) throw actedWithoutAsking(label);
      let stopReason = result?.stopReason;
      if (controller.signal.aborted) throw stoppedTurn();
      if (idled) {
        const seconds = Math.max(1, Math.round(turnIdleMs / 1000));
        throw new Error(`acp: the agent said nothing for ${seconds}s and the turn was stopped — ask again`);
      }
      // Grok ends its turn as cancelled when told no. That is the operator's
      // answer, not a failure.
      if (stopReason === 'cancelled' && refused.has(sessionId)) {
        stopReason = 'end_turn';
        reply ||= 'Stopped there: the request was not allowed.';
      }
      if (stopReason === 'cancelled') throw stoppedTurn();
      if (stopReason === 'refusal') throw new Error(`${label} refused to answer this prompt.`);
      if (stopReason && !FINISHED.has(stopReason)) throw new Error(`${label} ended the turn: ${stopReason}`);
      const at = now();
      const message = reply
        ? { id: `a-${at}-${session.messages.length}`, role: 'assistant', content: [{ type: 'text', text: reply }], timestamp: at }
        : null;
      if (message) session.messages.push(message);
      session.lastActive = at;
      return { message, text: reply, stopReason, ...(modelFellBack ? { modelFellBack: true } : {}) };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      unsubscribe?.();
      running.delete(sessionId);
    }
  }

  function scopedHandler(sessionId, onEvent) {
    return (message) => {
      if (sessionId && message?.params?.sessionId && message.params.sessionId !== sessionId) return;
      if (loading.has(message?.params?.sessionId)) return;
      const normalized = normalizeAcpEvent(message);
      if (normalized) onEvent(normalized);
    };
  }

  const backend = {
    kind: 'acp',
    supportsContentParts: true,
    ...(profile?.chatModes ? {
      modeChoices: {
        modes: Object.keys(profile.chatModes),
        start: Object.keys(profile.chatModes).find((name) => profile.chatModes[name] === profile.mode),
      },
    } : {}),
    ensureSession,

    async listSessions(limit = 50) {
      const rows = new Map();
      // The chat opened only to read the options is nobody's until it is used.
      const unused = (id) => id === spareSessionId && !sessions.get(id)?.messages.length;
      if (canList) {
        try {
          const result = await rpc.request('session/list', { cwd }, { timeoutMs: 15_000 });
          for (const entry of Array.isArray(result?.sessions) ? result.sessions : []) {
            const id = entry?.sessionId ?? entry?.id;
            if (typeof id !== 'string' || !id || unused(id) || removed.has(id)) continue;
            if (!sessions.has(id)) {
              const at = typeof entry.lastActive === 'number' ? entry.lastActive
                : Date.parse(entry.updatedAt) || now();
              remember(id, entry.title ?? null, {
                createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : at,
                lastActive: at,
                loaded: false,
              });
            } else if (!sessions.get(id).title && entry.title) {
              sessions.get(id).title = entry.title;
            }
            rows.set(id, sessionRow(sessions.get(id)));
          }
        } catch {
          // An agent that fails to list is still able to talk about its own chats.
        }
      }
      for (const session of sessions.values()) {
        if (!unused(session.id)) rows.set(session.id, sessionRow(session));
      }
      return [...rows.values()]
        .sort((left, right) => right.last_active - left.last_active)
        .slice(0, Math.max(0, limit));
    },

    async createSession({ title } = {}) {
      if (spareSessionId && sessions.has(spareSessionId)) {
        const session = sessions.get(spareSessionId);
        spareSessionId = null;
        if (title) session.title = title;
        session.lastActive = now();
        return sessionRow(session);
      }
      let result;
      try {
        result = await rpc.request('session/new', sessionParams());
      } catch (error) {
        if (profile?.signedOut?.(error)) throw signedOutFailure(label, profile, error);
        throw error;
      }
      const sessionId = result?.sessionId;
      if (typeof sessionId !== 'string' || !sessionId) {
        throw new Error(`${label} did not return a session id`);
      }
      await enforceAsking(sessionId);
      updateOptions(result);
      return sessionRow(remember(sessionId, title));
    },

    /** ACP has no delete; forgetting the session is all the Gate can do. */
    async deleteSession(sessionId) {
      running.get(sessionId)?.abort();
      sessions.delete(sessionId);
      await removed.add(sessionId);
    },

    /**
     * This runtime keeps no per-session diff, so the review is the folder's
     * uncommitted changes from git (git-changes.mjs), labelled as the folder's.
     */
    /** The folder this agent works in; Auto approves edits only inside it. */
    workFolder: cwd,

    async getSessionChanges() {
      return readGitChanges({ cwd });
    },

    /** Put one listed file back as committed, keeping a copy (git-changes.mjs). */
    async discardSessionChange(_sessionId, { path, fingerprint, home } = {}) {
      return discardGitChange({ cwd, path, fingerprint, home });
    },

    async listMessages(sessionId, limit) {
      await ensureSession(sessionId);
      const session = sessions.get(sessionId);
      if (!session) throw unknownSession(sessionId);
      const messages = session.messages.slice();
      return typeof limit === 'number' ? (limit === 0 ? [] : messages.slice(-limit)) : messages;
    },

    async sendMessage(sessionId, { text, signal, images, files, model, effort } = {}) {
      await ensureSession(sessionId);
      return prompt(sessionId, String(text ?? ''), { signal, images, files, model, effort });
    },

    async abort(sessionId) {
      running.get(sessionId)?.abort();
      try { rpc.notify('session/cancel', { sessionId }); } catch { /* the agent is gone */ }
    },

    /** The manager calls this with what was answered to an ACP permission. */
    observePermission(params, optionKind) {
      if (!String(optionKind ?? '').startsWith('allow') && params?.sessionId) refused.add(params.sessionId);
      watch?.notePermission(params, optionKind);
    },

    /** Approvals are answered through the inbox the manager wired, never here. */
    async replyApproval() {
      throw new Error(`${label}: approvals are answered from the approval inbox`);
    },

    /** The model option the agent itself offered, with its own descriptions. */
    async listModels() {
      await ensureOptions();
      const effortValues = entriesOf(effortOption()).map((entry) => entry.value);
      return entriesOf(modelOption()).map((entry) => ({
        id: entry.value,
        providerId: `acp:${environmentId}`,
        provider: label,
        modelId: entry.value,
        label: entry.name,
        available: true,
        ...(entry.description ? { description: entry.description } : {}),
        ...(effortValues.length > 0 ? { efforts: effortValues } : {}),
      }));
    },

    /** The `thought_level` option the agent itself offered, or [] when none. */
    async listEfforts() {
      await ensureOptions();
      return entriesOf(effortOption()).map((entry) => ({
        id: entry.value,
        name: entry.name,
        ...(entry.description ? { description: entry.description } : {}),
      }));
    },

    streamEvents(sessionId, onEvent, signal) {
      if (!subscribe) return Promise.resolve();
      return new Promise((resolve) => {
        const unsubscribe = subscribe(scopedHandler(sessionId, onEvent));
        const finish = () => {
          signal?.removeEventListener('abort', finish);
          unsubscribe();
          resolve();
        };
        if (signal?.aborted) finish();
        else signal?.addEventListener('abort', finish, { once: true });
      });
    },

    subscribe(sessionId, onEvent) {
      return scopedHandler(sessionId, onEvent);
    },

    // ---- Bots: the agent itself (ADR 0017) --------------------------------
    async listBots() {
      return { object: 'list', data: [{ ...BOT }] };
    },

    async getBot({ id } = {}) {
      if (id !== BOT.id) throw unknownBot(id);
      return { ...BOT, soul: null };
    },

    async forBot(botId) {
      if (botId !== BOT.id) throw unknownBot(botId);
      return { ...backend, bot: botId };
    },
  };

  return backend;
}
