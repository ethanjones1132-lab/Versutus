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

import { readGitChanges } from '../git-changes.mjs';
import { isTextMime, readAttachments, saveAttachments, withAttachmentNote } from '../attachments.mjs';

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
 * Map an ACP `session/update` notification onto the normalized event
 * vocabulary every backend shares (docs/cli-environment-interface-v1.md).
 */
export function normalizeAcpEvent(message) {
  if (message?.method !== 'session/update') {
    return message?.method ? { type: 'diagnostic', payload: { source: message.method } } : null;
  }
  const sessionId = message.params?.sessionId;
  const update = message.params?.update ?? {};
  switch (update.sessionUpdate) {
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
} = {}) {
  const environmentId = record.id ?? 'acp';
  const label = record.label || agentInfo?.agentInfo?.title || agentInfo?.agentInfo?.name || 'ACP agent';
  const canLoad = agentInfo?.agentCapabilities?.loadSession === true;
  const promptImages = agentInfo?.agentCapabilities?.promptCapabilities?.image === true;
  const promptEmbedded = agentInfo?.agentCapabilities?.promptCapabilities?.embeddedContext === true;

  const BOT = Object.freeze({
    id: acpBotId(environmentId),
    displayName: label,
    routable: true,
    routingIssue: null,
    description: agentInfo?.agentInfo?.name
      ? `${agentInfo.agentInfo.name}${agentInfo.agentInfo.version ? ` ${agentInfo.agentInfo.version}` : ''} over the Agent Client Protocol`
      : 'An agent on this computer, over the Agent Client Protocol',
    model: null,
    // The app reads the text after `acp:` as the runtime's name (bots.ts).
    runtime: `acp:${label}`,
  });

  /** sessionId -> { id, title, createdAt, lastActive, messages[] } */
  const sessions = new Map();
  /** sessionId -> AbortController of the turn in flight */
  const running = new Map();

  function sessionRow(session) {
    return {
      id: session.id,
      source: 'acp',
      user_id: null,
      model: null,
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

  function remember(sessionId, title) {
    const at = now();
    const session = { id: sessionId, title: title ?? null, createdAt: at, lastActive: at, messages: [], toolCalls: 0 };
    sessions.set(sessionId, session);
    return session;
  }

  /** Re-open a session the agent can reload, for a Gate that has forgotten it. */
  async function ensureSession(sessionId) {
    if (sessions.has(sessionId)) return;
    if (!canLoad) throw unknownSession(sessionId);
    await rpc.request('session/load', { sessionId, cwd, mcpServers: [] });
    remember(sessionId);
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

  async function prompt(sessionId, text, { signal, images, files } = {}) {
    const session = sessions.get(sessionId);
    if (!session) throw unknownSession(sessionId);
    if (running.has(sessionId)) {
      const error = new Error('acp: this session is already answering a prompt');
      error.code = 'session_busy';
      error.status = 409;
      throw error;
    }
    const attachments = readAttachments({ images, files });
    const controller = new AbortController();
    running.set(sessionId, controller);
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
      const result = await rpc.request('session/prompt', { sessionId, prompt: content }, { timeoutMs: PROMPT_REQUEST_MS });
      const stopReason = result?.stopReason;
      if (controller.signal.aborted) throw stoppedTurn();
      if (idled) {
        const seconds = Math.max(1, Math.round(turnIdleMs / 1000));
        throw new Error(`acp: the agent said nothing for ${seconds}s and the turn was stopped — ask again`);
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
      return { message, text: reply, stopReason };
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
      const normalized = normalizeAcpEvent(message);
      if (normalized) onEvent(normalized);
    };
  }

  const backend = {
    kind: 'acp',
    supportsContentParts: true,
    ensureSession,

    async listSessions(limit = 50) {
      return [...sessions.values()]
        .sort((left, right) => right.lastActive - left.lastActive)
        .slice(0, Math.max(0, limit))
        .map(sessionRow);
    },

    async createSession({ title } = {}) {
      const result = await rpc.request('session/new', { cwd, mcpServers: [] });
      const sessionId = result?.sessionId;
      if (typeof sessionId !== 'string' || !sessionId) {
        throw new Error(`${label} did not return a session id`);
      }
      return sessionRow(remember(sessionId, title));
    },

    /** ACP has no delete; forgetting the session is all the Gate can do. */
    async deleteSession(sessionId) {
      running.get(sessionId)?.abort();
      sessions.delete(sessionId);
    },

    /**
     * This runtime keeps no per-session diff, so the review is the folder's
     * uncommitted changes from git (git-changes.mjs), labelled as the folder's.
     */
    async getSessionChanges() {
      return readGitChanges({ cwd });
    },

    async listMessages(sessionId, limit) {
      const session = sessions.get(sessionId);
      if (!session) throw unknownSession(sessionId);
      const messages = session.messages.slice();
      return typeof limit === 'number' ? (limit === 0 ? [] : messages.slice(-limit)) : messages;
    },

    async sendMessage(sessionId, { text, signal, images, files } = {}) {
      await ensureSession(sessionId);
      return prompt(sessionId, String(text ?? ''), { signal, images, files });
    },

    async abort(sessionId) {
      running.get(sessionId)?.abort();
      try { rpc.notify('session/cancel', { sessionId }); } catch { /* the agent is gone */ }
    },

    /** Approvals are answered through the inbox the manager wired, never here. */
    async replyApproval() {
      throw new Error(`${label}: approvals are answered from the approval inbox`);
    },

    /** ACP leaves the model to the agent's own configuration. */
    async listModels() {
      return [];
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
