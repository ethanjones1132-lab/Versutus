import { spawn as nodeSpawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { spawnCommand } from '../adapters/shared.mjs';
import { claudeAliasEfforts } from '../../usage/effort.mjs';
import { scanAgentDirs } from '../claude-agents.mjs';
import { createWindowsJob } from '../windows-job.mjs';
import { discardGitChange, readGitChanges } from '../git-changes.mjs';
import { readAttachments, saveAttachments, withAttachmentNote } from '../attachments.mjs';

/**
 * Claude Code as a chat backend.
 *
 * Claude Code runs one `--print` process per turn, emitting newline-delimited
 * events. Both voice and typed turns use the same native transcript; a new
 * conversation binds the Gate's reserved UUID and an existing one resumes it.
 *
 * Its agent files become Bots: each one is listed from disk and a turn taken
 * as that Bot passes `--agent <name>`, which is how the CLI selects it.
 */

/** Claude Code names a project directory after its cwd, with separators flattened. */
export function transcriptDirFor(claudeHome, cwd) {
  return join(claudeHome, 'projects', String(cwd).replace(/[:\\/.]/g, '-'));
}

// Listing hundreds of transcripts one at a time is the serial read that made
// /v1/sessions miss its budget; a few in flight keeps the disk busy without
// opening a file descriptor per transcript.
const STAT_CONCURRENCY = 8;
const READ_CONCURRENCY = 4;
/**
 * How long an id handed out by createSession is still a live conversation.
 *
 * Claude Code writes a transcript the moment a turn runs, so a reservation with
 * none is either a chat the operator is about to type into or one they opened
 * and walked away from. Nothing in the Gate can tell those two apart — but a
 * reservation that is never retired sorts by its own creation time, so it sits
 * at the top of every session page for the life of the process, and a few dozen
 * of them push the conversations that do exist off the first page entirely. Any
 * failed first turn leaves one behind, and the transcript is only written when a
 * turn completes.
 */
const RESERVATION_TTL_MS = 5 * 60_000;

/**
 * The MCP server each permission-checked turn points Claude Code at.
 *
 * Resolved from this module's own URL, not the working directory: the Gate is
 * started from wherever the operator was, and the CLI's cwd is the environment's
 * workspace, so a relative path would name a file that does not exist.
 */
const PERMISSION_TOOL_PATH = fileURLToPath(new URL('../claude-permission-tool.mjs', import.meta.url));

/** The MCP server name and tool the CLI is told to call for a ruling. */
const PERMISSION_SERVER_NAME = 'gate-permissions';
const PERMISSION_PROMPT_TOOL = `mcp__${PERMISSION_SERVER_NAME}__approve`;
// Normally `close` follows `exit` once the final stdout bytes have drained.
// A descendant retaining the pipe must not hold a dead turn open forever.
const EXIT_DRAIN_MS = 1_000;

/** Map a transcript entry onto the app's message shape. */
export function toGatewayMessage(entry) {
  const message = entry.message ?? {};
  const parts = Array.isArray(message.content)
    ? message.content
    : [{ type: 'text', text: String(message.content ?? '') }];
  const content = parts
    .filter((part) => part.type === 'text' && typeof part.text === 'string' && part.text)
    .map((part) => ({ type: 'text', text: part.text }));
  const toolCalls = parts
    .filter((part) => part.type === 'tool_use')
    .map((part) => ({ name: part.name, id: part.id, status: 'complete' }));
  return {
    id: entry.uuid,
    role: message.role ?? entry.type,
    content,
    timestamp: Date.parse(entry.timestamp ?? '') || undefined,
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
  };
}

/**
 * Map a stream-json event onto the normalized vocabulary. Claude Code emits
 * whole assistant messages rather than token deltas unless
 * `--include-partial-messages` is set, so a text block becomes one delta.
 */
export function normalizeClaudeEvent(event) {
  if (!event?.type) return null;

  if (event.type === 'assistant') {
    const parts = event.message?.content ?? [];
    const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('');
    const tool = parts.find((p) => p.type === 'tool_use');
    if (tool) return { type: 'tool.started', payload: { name: tool.name, callId: tool.id, input: tool.input } };
    if (text) return { type: 'message.delta', payload: { text, sessionId: event.session_id } };
    const thinking = parts.filter((p) => p.type === 'thinking').map((p) => p.thinking).join('');
    if (thinking) return { type: 'message.reasoning.delta', payload: { text: thinking, sessionId: event.session_id } };
    return { type: 'diagnostic', payload: { source: 'assistant', parts: parts.map((p) => p.type) } };
  }

  if (event.type === 'user') {
    const parts = event.message?.content ?? [];
    const result = parts.find((p) => p.type === 'tool_result');
    if (result) {
      return { type: 'tool.output', payload: { callId: result.tool_use_id, isError: Boolean(result.is_error) } };
    }
    return { type: 'diagnostic', payload: { source: 'user' } };
  }

  if (event.type === 'stream_event') {
    const block = event.event?.content_block;
    if (event.event?.type === 'content_block_start' && block?.type === 'tool_use') {
      return { type: 'tool.started', payload: {
        name: block.name, callId: block.id,
        ...(block.input !== undefined ? { input: block.input } : {}),
      } };
    }
    const delta = event.event?.delta;
    if (delta?.type === 'text_delta' && delta.text) {
      return { type: 'message.delta', payload: { text: delta.text, sessionId: event.session_id } };
    }
    if (delta?.type === 'thinking_delta' && delta.thinking) {
      return { type: 'message.reasoning.delta', payload: { text: delta.thinking, sessionId: event.session_id } };
    }
    return { type: 'diagnostic', payload: { source: 'stream_event' } };
  }

  if (event.type === 'result') {
    // `subtype: 'success'` still carries auth and tool failures in `result`.
    const failed = event.subtype !== 'success'
      || event.is_error
      || /^(Failed to authenticate|API Error)/i.test(String(event.result ?? ''));
    return {
      type: failed ? 'run.failed' : 'run.completed',
      payload: {
        sessionId: event.session_id,
        text: event.result,
        costUsd: event.total_cost_usd,
        turns: event.num_turns,
      },
    };
  }

  return { type: 'diagnostic', payload: { source: `${event.type}${event.subtype ? `/${event.subtype}` : ''}` } };
}

/**
 * The built-in Bot every Claude Code environment serves: the agent itself
 * (ADR 0016). Agent files add rows after it; it never goes away.
 *
 * A Bot is routable when the backend that lists it can answer, and only a
 * healthy backend ever reaches `listBots`, so this row is always routable.
 * `runtime` is what lets the roster tell two agents apart, exactly as the
 * OpenCode rows do.
 */
const CLAUDE_CODE_BOT = {
  id: 'claude-code',
  displayName: 'Claude Code',
  routable: true,
  routingIssue: null,
  description: "Anthropic's coding agent on this computer",
  model: null,
  runtime: 'claude-code',
};

/**
 * A Bot id for one of the CLI's agent files.
 *
 * The runtime is part of the id because a bare name also addresses a Hermes
 * profile or an OpenCode agent, and the roster must keep the three apart.
 */
const AGENT_BOT_PREFIX = 'claude-code:';

/** The refusal every Bot lookup shares: this environment has never heard of that id. */
function unknownBot(id) {
  const error = new Error(`unknown bot "${id}"`);
  error.code = 'unknown_bot';
  error.status = 404;
  return error;
}

export function createClaudeCodeBackend({
  attachmentRoot,
  executablePath,
  cwd,
  claudeHome,
  model: defaultModel,
  spawnImpl = nodeSpawn,
  jobFactory = createWindowsJob,
  permissionMode = 'default',
  // True for a chat on Planning: the turn runs in Claude Code's plan mode,
  // which reads and plans and changes nothing (chat-modes.mjs).
  planningOf,
  // When present, the turn's tool calls are put in front of the operator: an
  // MCP server posting to this bridge is what `--permission-prompt-tool` names.
  permissionBridge,
  // Injectable so a suite can walk a reservation past its lifetime.
  now = Date.now,
  // Claude's initialize answer. Absent means the alias list carries no efforts,
  // and listModels does not start a process to go and ask.
  readEffortLevels,
  // Persistent store of copies waiting for their first turn. The Gate supplies
  // one under <gate home>/work/copies.json so a restart still knows a copy.
  copies: copyRecords = (() => {
    const map = new Map();
    return {
      get: (id) => map.get(id) ?? null,
      peek: (id) => map.get(id) ?? null,
      list: () => Object.fromEntries(map),
      register: (id, row) => map.set(id, row),
      forget: (id) => map.delete(id),
    };
  })(),
} = {}) {
  const dirFor = (targetCwd) => transcriptDirFor(claudeHome, targetCwd);
  let effortsKnown = true;

  /**
   * Ids handed out by createSession that no turn has bound yet.
   *
   * Claude Code writes a transcript only when a turn runs, so a just-created
   * session has no file. Without this the id was indistinguishable from one
   * the Gate never issued: listSessions omitted it and listMessages threw
   * "not found", which the route reported as a 500. The app opens a chat the
   * instant it creates one, so *every* new conversation opened onto that
   * error — and because the session never appeared in the list either, the
   * app could not recognise its own and minted another on each reconnect.
   *
   * Reservations are process-local on purpose: they hold no history, so
   * losing them across a Gate restart costs nothing.
   */
  const reserved = new Map();

  /** The session row shape the app parses, for a reservation or a pending copy. */
  function emptySessionRow({ id, title = null, at = now() } = {}) {
    return {
      id,
      source: 'claude-code',
      user_id: null,
      model: null,
      title,
      started_at: at,
      ended_at: null,
      end_reason: null,
      message_count: 0,
      tool_call_count: 0,
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      reasoning_tokens: 0,
      estimated_cost_usd: null,
      actual_cost_usd: null,
      api_call_count: 0,
      parent_session_id: null,
      last_active: at,
      preview: null,
      has_system_prompt: false,
      has_model_config: false,
    };
  }
  const normalize = (path) => (process.platform === 'win32'
    ? String(path).replace(/\//g, '\\').toLowerCase()
    : String(path));

  /**
   * Whether a reserved id is still a live conversation, forgetting it when it is
   * not.
   *
   * Two things retire one: the transcript landing — the id is a real session now,
   * and keeping it would make every message read pay a full `readdir` of the
   * transcripts directory for nothing — and the reservation outliving
   * RESERVATION_TTL_MS with nothing on disk, which is a chat the operator opened
   * and never used in.
   */
  function reservationLive(sessionId, transcriptOnDisk) {
    const record = reserved.get(sessionId);
    if (!record) return false;
    if (!transcriptOnDisk && now() - record.last_active <= RESERVATION_TTL_MS) return true;
    reserved.delete(sessionId);
    return false;
  }

  // A separate handle per process: independent typed sends do not queue
  // behind each other, and stopping one conversation must not kill another.
  const inflight = new Set();

  /** What a stopped turn rejects with: a cancellation, not a failed run. */
  function stoppedError() {
    const error = new Error('claude-code: turn stopped');
    error.name = 'AbortError';
    error.code = 'aborted';
    return error;
  }

  async function transcripts(targetCwd) {
    try {
      const names = await readdir(dirFor(targetCwd));
      return names.filter((name) => name.endsWith('.jsonl'));
    } catch {
      return [];
    }
  }

  async function readTranscript(sessionId, targetCwd) {
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('invalid session id');
    const raw = await readFile(join(dirFor(targetCwd), `${sessionId}.jsonl`), 'utf8').catch(() => null);
    if (raw === null) throw new Error(`session "${sessionId}" not found`);
    return raw
      .split('\n')
      .filter(Boolean)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  }

  /**
   * Assemble one `claude --print` turn from its own output stream. A result
   * alone is not terminal: wait for the child and drain its stdout.
   *
   * `agent` is passed in rather than held on the backend. The backend serves
   * every Bot on this environment, so the choice belongs to the turn — a scoped
   * view that mutated shared state would silently change the next turn taken
   * by anyone else.
   */
  async function sendTurn(sessionId, { text, model, effort, signal, agent, source, voicePermission, includesHandoff, images, files, cwd: targetCwd } = {}, onEvent) {
    // Synchronous when the store has a hydrated peek: no await before spawn,
    // so stream listeners attach on the same tick the child is created.
    const copy = typeof copyRecords.peek === 'function'
      ? copyRecords.peek(sessionId)
      : await copyRecords.get(sessionId);
    const dir = dirFor(copy?.cwd ?? targetCwd);
    // Claude Code has no attachment flag: it is handed paths, and told it may read them.
    const attachments = readAttachments({ images, files });
    const saved = attachments.length > 0 ? await saveAttachments(attachments, { root: attachmentRoot }) : null;
    // A transcript with history must be resumed whichever channel sends next.
    // An empty reservation still binds the UUID as before. Check synchronously
    // so all listeners attach with the launch, before the child can write.
    const validId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId);
    const transcript = validId
      ? statSync(join(dir, `${copy?.from ?? sessionId}.jsonl`), { throwIfNoEntry: false })
      : null;
    if (copy && !transcript?.isFile()) {
      throw Object.assign(new Error('The chat this was copied from is gone.'), { status: 409, code: 'copy_source_gone' });
    }
    const resume = transcript?.isFile() && (transcript.size > 0 || includesHandoff);
    const args = [
      '--print',
      '--output-format', 'stream-json',
      '--include-partial-messages',
      '--verbose',
      // --add-dir takes several values, so it must be followed by another flag.
      ...(saved ? ['--add-dir', saved.directory] : []),
      '--permission-mode', planningOf?.(sessionId) ? 'plan' : permissionMode,
      ...(copy
        ? ['--resume', copy.from, '--fork-session', '--session-id', sessionId]
        : [resume ? '--resume' : '--session-id', sessionId]),
    ];
    if (agent) args.push('--agent', agent);
    const chosen = model?.modelId ?? defaultModel;
    if (chosen) args.push('--model', chosen);
    if (typeof effort === 'string' && effort) args.push('--effort', effort);
    if (permissionBridge) {
      args.push('--mcp-config', JSON.stringify({
        mcpServers: {
          [PERMISSION_SERVER_NAME]: {
            type: 'stdio',
            command: process.execPath,
            args: [PERMISSION_TOOL_PATH],
            env: {
              GATE_PERMISSION_URL: voicePermission?.url ?? permissionBridge.url,
              GATE_PERMISSION_SECRET: voicePermission?.secret ?? permissionBridge.secret,
            },
          },
        },
      }), '--permission-prompt-tool', PERMISSION_PROMPT_TOOL);
    }
    if (source === 'voice') args.push('--');
    args.push(saved ? withAttachmentNote(text, saved.files) : text ?? '');

    const { command, prefix } = spawnCommand(executablePath);
    const child = spawnImpl(command, [...prefix, ...args], { cwd: copy?.cwd ?? targetCwd, windowsHide: true });
    const job = jobFactory();
    job.add(child);
    const turn = { sessionId, cancelled: false, stopped: null };
    inflight.add(turn);
    let exited = false;
    /**
     * Kill the tree, then reject — in that order. Stop is a promise to the
     * operator that the agent stops working in the workspace, so a rejection
     * that outran the kill would be a lie.
     *
     * The chain is returned so `abort()` can wait for the kill too: it awaits
     * this, and `await undefined` would have resolved on the next microtask
     * while the Job Object terminate was still in flight.
     */
    const cancel = (reject) => {
      if (turn.cancelled) return turn.stopped;
      turn.cancelled = true;
      turn.stopped = Promise.resolve()
        .then(() => { if (!exited) return job.terminate(); })
        .catch(() => undefined)
        .then(() => reject(stoppedError()));
      return turn.stopped;
    };

    let assembled = '';
    let failure = null;
    let result = null;
    let sawPartialText = false;
    let sawPartialThinking = false;
    const partialToolIds = new Set();
    const partialToolBlocks = new Map();
    const handle = (line) => {
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      // Claude repeats every partial block in its complete `assistant`
      // message. Emit the complete message only for blocks whose partials
      // never arrived, so neither the transcript nor a tool card doubles.
      if (parsed.type === 'assistant' && Array.isArray(parsed.message?.content)) {
        for (const part of parsed.message.content) {
          let event = null;
          if (part.type === 'text' && part.text && !sawPartialText) {
            event = { type: 'message.delta', payload: { text: part.text, sessionId: parsed.session_id } };
          } else if (part.type === 'thinking' && part.thinking && !sawPartialThinking) {
            event = { type: 'message.reasoning.delta', payload: { text: part.thinking, sessionId: parsed.session_id } };
          } else if (part.type === 'tool_use' && part.name && !partialToolIds.has(part.id)) {
            event = { type: 'tool.started', payload: { name: part.name, callId: part.id, input: part.input } };
          }
          if (event?.type === 'message.delta') assembled += event.payload.text;
          if (event) onEvent?.(event);
        }
        sawPartialText = false;
        sawPartialThinking = false;
        partialToolIds.clear();
        return;
      }
      if (parsed.type === 'stream_event') {
        const streamEvent = parsed.event ?? {};
        const index = streamEvent.index;
        if (streamEvent.type === 'content_block_delta'
          && streamEvent.delta?.type === 'input_json_delta'
          && Number.isInteger(index)) {
          const block = partialToolBlocks.get(index);
          if (block && typeof streamEvent.delta.partial_json === 'string') {
            block.partialJson = `${block.partialJson}${streamEvent.delta.partial_json}`.slice(0, 2048);
          }
          return;
        }
        if (streamEvent.type === 'content_block_stop' && Number.isInteger(index)) {
          const block = partialToolBlocks.get(index);
          if (block?.partialJson) {
            onEvent?.({ type: 'tool.progress', payload: {
              name: block.name,
              callId: block.callId,
              detail: block.partialJson,
              snapshot: true,
            } });
          }
          partialToolBlocks.delete(index);
          return;
        }
      }
      const normalized = normalizeClaudeEvent(parsed);
      if (!normalized) return;
      if (parsed.type === 'stream_event') {
        if (normalized.type === 'message.delta') sawPartialText = true;
        else if (normalized.type === 'message.reasoning.delta') sawPartialThinking = true;
        else if (normalized.type === 'tool.started' && normalized.payload.callId) {
          partialToolIds.add(normalized.payload.callId);
          const index = parsed.event?.index;
          if (Number.isInteger(index)) {
            partialToolBlocks.set(index, {
              callId: normalized.payload.callId,
              name: normalized.payload.name,
              partialJson: '',
            });
          }
        }
      }
      if (normalized.type === 'message.delta') assembled += normalized.payload.text;
      if (normalized.type === 'run.failed') failure = normalized;
      else if (normalized.type === 'run.completed') result = normalized;
      else onEvent?.(normalized);
    };

    const decoder = new StringDecoder('utf8');
    let buffer = '';
    const onData = (chunk) => {
      if (turn.cancelled) return;
      buffer += decoder.write(chunk);
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) handle(line.trim());
    };
    let onAbort;
    let onExit;
    let onClose;
    let drainTimer;
    let outcome;
    try {
      outcome = await new Promise((resolve, reject) => {
        // A cancelled turn settles as a cancellation however its child dies:
        // the exit code of a process that was killed is not the turn's outcome.
        child.on('error', (error) => { if (!turn.cancelled) resolve({ error }); });
        onExit = (code) => {
          exited = true;
          if (turn.cancelled) return;
          drainTimer = setTimeout(() => {
            resolve({ code, drainTimedOut: true });
            child.stdout?.destroy?.();
            child.stderr?.destroy?.();
          }, EXIT_DRAIN_MS);
        };
        onClose = (code) => {
          exited = true;
          if (!turn.cancelled) resolve({ code });
        };
        child.once('exit', onExit);
        child.once('close', onClose);
        child.stdout?.on('data', onData);
        child.stderr?.resume?.();
        // `signal` is how the runner hands the turn's cancellation down: the
        // runner's own race settles the HTTP turn, but only this kills the
        // agent still reading the workspace and calling the vendor.
        if (signal) {
          onAbort = () => cancel(reject);
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort, { once: true });
        }
        turn.cancel = () => cancel(reject);
      });
    } finally {
      // A turn that ended on its own leaves nothing on the caller's signal:
      // hundreds of turns would otherwise stack listeners on it, and a late
      // abort would try to kill a process that already exited.
      if (onAbort) signal.removeEventListener('abort', onAbort);
      clearTimeout(drainTimer);
      if (onExit) child.off('exit', onExit);
      if (onClose) child.off('close', onClose);
      child.stdout?.off('data', onData);
      inflight.delete(turn);
    }
    // `close` follows stdout, including an unterminated final JSON line.
    // Flush bytes already received on the error path too.
    buffer += decoder.end();
    if (buffer.trim()) handle(buffer.trim());

    const partialText = assembled;
    if (outcome.error) {
      const error = Object.assign(outcome.error, {
        payload: { message: outcome.error.message, partialText },
        partialText,
      });
      onEvent?.({ type: 'run.failed', payload: error.payload });
      throw error;
    }
    const failedResult = failure
      ? Object.assign(new Error(`claude-code: ${failure.payload.text ?? 'run failed'}`), {
        payload: { ...failure.payload, partialText },
        partialText,
      })
      : null;
    if (failedResult) {
      onEvent?.({ ...failure, payload: { ...failure.payload, partialText } });
      throw failedResult;
    }
    if (outcome.code !== 0 || outcome.drainTimedOut || !result) {
      const reason = outcome.code !== 0
        ? `claude-code exited with code ${outcome.code}`
        : outcome.drainTimedOut ? 'claude-code exited without closing its output'
          : 'claude-code exited without a successful result';
      const error = Object.assign(new Error(reason), {
        payload: { message: reason, partialText },
        partialText,
      });
      onEvent?.({ type: 'run.failed', payload: error.payload });
      throw error;
    }
    if (!assembled) assembled = result.payload.text ?? '';
    if (copy) await copyRecords.forget(sessionId);
    onEvent?.(result);
    return {
      message: assembled ? { id: sessionId, role: 'assistant', content: [{ type: 'text', text: assembled }] } : null,
      text: assembled,
    };
  }

  async function sendWithApprovals(sessionId, opts, onEvent) {
    if (opts.source === 'voice' && opts.signal?.aborted) throw stoppedError();
    const voice = opts.source === 'voice' ? permissionBridge?.registerVoiceTurn?.({
      sessionId, deviceId: opts.voiceDeviceId, botId: opts.botId ?? opts.voiceGate?.botId ?? CLAUDE_CODE_BOT.id,
      signal: opts.signal, timeoutMs: opts.voiceGate?.timeoutMs,
      announce: (payload) => onEvent?.({ type: 'approval.required', payload }),
    }) : undefined;
    try {
      return await sendTurn(sessionId, { ...opts, voicePermission: voice }, onEvent);
    } finally {
      voice?.close();
    }
  }

  /** The agent files this environment can serve; a failed scan is simply none. */
  async function agentFiles(targetCwd) {
    try {
      return await scanAgentDirs({ claudeHome, cwd: targetCwd });
    } catch {
      // A scan that throws (a refused read, say) must not cost the roster its
      // built-in Bot: it is the same roster, with no agent files on it.
      return [];
    }
  }

  /** The roster row for one agent file, shaped exactly like the built-in Bot. */
  function toAgentBot(agent) {
    return {
      id: `${AGENT_BOT_PREFIX}${agent.name}`,
      displayName: agent.name,
      routable: true,
      routingIssue: null,
      description: agent.description,
      // The app's `PublicBot.model` is a pin (`{ default, provider }`), not a
      // bare alias, so an agent's `model:` is reported in that shape. Claude
      // Code resolves the alias itself, so the provider is genuinely unknown.
      model: agent.model ? { default: agent.model, provider: null } : null,
      runtime: 'claude-code',
    };
  }

  /**
   * The agent file a Bot id names, or null when there is none.
   *
   * Resolved by scanning rather than trusting the id: the file may have been
   * deleted or renamed since the roster was read, and a turn must never run as
   * a name the CLI would reject.
   */
  async function namedAgent(botId, targetCwd) {
    if (typeof botId !== 'string' || !botId.startsWith(AGENT_BOT_PREFIX)) return null;
    const name = botId.slice(AGENT_BOT_PREFIX.length);
    return (await agentFiles(targetCwd)).find((agent) => agent.name === name) ?? null;
  }

  /**
   * One view of this environment, bound to a working directory and sharing one
   * `reserved` map and one set of running turns with every other view. A folder
   * travels with a chat by asking `inFolder(path)` for a view at that path.
   */
  function makeView(targetCwd, { bot, agent } = {}) {
    const dir = dirFor(targetCwd);
    return {
    kind: 'claude-code',
    supportsContentParts: true,
    workFolder: targetCwd,
    ...(bot ? { bot } : {}),

    async listSessions(limit = 50) {
      const files = await transcripts(targetCwd);
      // `stat` is cheap; reading a transcript is not. A project grows one file
      // per conversation and nothing prunes them, so the files are ranked on
      // their mtime first and only the rows the caller asked for are opened —
      // parsing all of them serialised is what blew the phone's read budget.
      const infos = await mapConcurrently(files, STAT_CONCURRENCY, (file) =>
        stat(join(dir, file)).catch(() => null));
      const newest = files
        .map((file, index) => ({ file, info: infos[index] }))
        .filter((entry) => entry.info)
        .sort((a, b) => b.info.mtimeMs - a.info.mtimeMs)
        .slice(0, limit);
      const previews = await mapConcurrently(newest, READ_CONCURRENCY, async ({ file }) => {
        try {
          const entries = await readTranscript(file.slice(0, -'.jsonl'.length), targetCwd);
          const firstUser = entries.find((e) => e.type === 'user' && e.message);
          return toGatewayMessage(firstUser ?? {}).content[0]?.text?.slice(0, 80) ?? null;
        } catch {
          // an unreadable transcript still lists, just without a preview
          return null;
        }
      });
      const sessions = newest.map(({ file, info }, index) => {
        const id = file.slice(0, -'.jsonl'.length);
        return {
          id,
          source: 'claude-code',
          user_id: null,
          model: null,
          title: previews[index],
          started_at: info.birthtimeMs || info.mtimeMs,
          ended_at: null,
          end_reason: null,
          message_count: 0,
          tool_call_count: 0,
          input_tokens: 0,
          output_tokens: 0,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          reasoning_tokens: 0,
          estimated_cost_usd: null,
          actual_cost_usd: null,
          api_call_count: 0,
          parent_session_id: null,
          last_active: info.mtimeMs,
          preview: previews[index],
          has_system_prompt: false,
          has_model_config: false,
        };
      });
      // Reserved-but-unbound ids belong in the list too: a session the caller
      // just created must be findable, or it cannot tell its own thread from
      // one the Gate never issued. A reservation that has been outlived by
      // nothing — no transcript, older than its lifetime — is a conversation
      // that does not exist, and is dropped rather than sorted above every real
      // one; the page is then cut to the size the caller asked for, which the
      // reservations must not be able to push it past.
      const onDisk = new Set(sessions.map((session) => session.id));
      for (const id of [...reserved.keys()]) {
        if (reservationLive(id, onDisk.has(id))) sessions.push(reserved.get(id));
      }
      for (const [id, record] of Object.entries(await copyRecords.list())) {
        if (onDisk.has(id) || !record?.cwd) continue;
        if (normalize(record.cwd) !== normalize(targetCwd)) continue;
        const at = record.at ?? now();
        sessions.push(emptySessionRow({ id, title: record.title ?? null, at }));
      }
      sessions.sort((a, b) => b.last_active - a.last_active);
      return sessions.slice(0, limit);
    },

    /**
     * A session exists once a turn has written its transcript, so this only
     * reserves an id — the same id `--session-id` will bind on first use.
     */
    async createSession({ title } = {}) {
      const record = emptySessionRow({ id: randomUUID(), title: title ?? null });
      reserved.set(record.id, record);
      return record;
    },

    /**
     * Offer a copy of an existing chat. Claude forks on the first message, so
     * the copy id is remembered with its source until that turn succeeds.
     */
    async copySession(sessionId, { title } = {}) {
      if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('invalid session id');
      const source = await stat(join(dir, `${sessionId}.jsonl`)).catch(() => null);
      if (!source?.isFile()) {
        throw Object.assign(new Error('The chat this was copied from is gone.'), { status: 409, code: 'copy_source_gone' });
      }
      const id = randomUUID();
      const finalTitle = title ?? null;
      await copyRecords.register(id, { from: sessionId, cwd: targetCwd, title: finalTitle, at: now() });
      return emptySessionRow({ id, title: finalTitle });
    },

    async deleteSession(sessionId) {
      if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('invalid session id');
      reserved.delete(sessionId);
      await copyRecords.forget(sessionId);
      await rm(join(dir, `${sessionId}.jsonl`), { force: true });
    },

    /**
     * This runtime keeps no per-session diff, so the review is the folder's
     * uncommitted changes from git (git-changes.mjs), labelled as the folder's.
     */
    async getSessionChanges() {
      return readGitChanges({ cwd: targetCwd });
    },

    /** Put one listed file back as committed, keeping a copy (git-changes.mjs). */
    async discardSessionChange(_sessionId, { path, fingerprint, home } = {}) {
      return discardGitChange({ cwd: targetCwd, path, fingerprint, home });
    },

    async listMessages(sessionId, limit) {
      const copy = await copyRecords.get(sessionId);
      if (copy) {
        // Until the first message forks the source, a copy reads as the source.
        const entries = await readTranscript(copy.from, copy.cwd ?? targetCwd);
        const mapped = entries
          .filter((entry) => entry.message && (entry.type === 'user' || entry.type === 'assistant'))
          .map(toGatewayMessage)
          .filter((message) => message.content.length > 0 || message.tool_calls);
        return typeof limit === 'number' ? mapped.slice(-limit) : mapped;
      }
      // A reserved id with no transcript is an empty conversation, not a
      // missing one — answering [] is what lets a brand-new chat open. Once the
      // transcript is there the reservation is retired and the read is the
      // transcript, as it is for any other session.
      if (reservationLive(sessionId, (await transcripts(targetCwd)).includes(`${sessionId}.jsonl`))) return [];
      const entries = await readTranscript(sessionId, targetCwd);
      const mapped = entries
        .filter((entry) => entry.message && (entry.type === 'user' || entry.type === 'assistant'))
        .map(toGatewayMessage)
        .filter((message) => message.content.length > 0 || message.tool_calls);
      return typeof limit === 'number' ? mapped.slice(-limit) : mapped;
    },

    /**
     * Run one turn on the native conversation.
     * The built-in Bot runs as the CLI's default agent, so no `--agent` is
     * passed here — a named agent is the scoped view's turn.
     */
    async sendMessage(sessionId, opts = {}, onEvent) {
      return sendWithApprovals(sessionId, {
        ...opts,
        cwd: targetCwd,
        ...(agent ? { agent, botId: bot } : {}),
      }, onEvent);
    },

    /**
     * Stop the turn in flight. Terminate the current process tree and resume
     * the same native transcript on the next send.
     *
     * It resolves only once that kill has completed: the caller of this method
     * is told the agent has stopped, and the Job Object terminate is what makes
     * that true.
     */
    async abort(sessionId) {
      const turn = Array.from(inflight).findLast((active) => !sessionId || active.sessionId === sessionId);
      await turn?.cancel?.();
    },

    async replyApproval() {
      throw new Error('claude-code approvals are answered in its own permission prompt');
    },

    /**
     * Claude Code exposes no model list. These are the aliases `--model`
     * documents; a full model name may also be passed through.
     */
    /** False once a read of the effort levels came back with nothing. */
    effortsKnown: () => effortsKnown,

    async listModels() {
      let catalog = null;
      if (typeof readEffortLevels === 'function') {
        try { catalog = await readEffortLevels(); } catch { catalog = null; }
        effortsKnown = Array.isArray(catalog) && catalog.length > 0;
      }
      return ['opus', 'sonnet', 'haiku'].map((alias) => ({
        id: alias,
        providerId: 'anthropic',
        modelId: alias,
        label: `Claude ${alias[0].toUpperCase()}${alias.slice(1)}`,
        available: true,
        ...claudeAliasEfforts(catalog, alias),
      }));
    },

    // ---- Bots: the agent itself, plus the CLI's agent files (ADR 0016) ---
    // Every session on this environment belongs to the agent, so the built-in
    // Bot stays first and keeps its fixed identity. Agent files are the CLI's
    // own: they are listed, never written, so createBot/updateBot stay absent
    // and the Gate refuses them by name rather than inventing an editable
    // roster. A chat with one runs `claude --agent <name>`.

    async listBots() {
      return {
        object: 'list',
        data: [{ ...CLAUDE_CODE_BOT }, ...(await agentFiles(targetCwd)).map(toAgentBot)],
      };
    },

    /**
     * One Bot, plus the `soul` field every Gate Bot read carries.
     *
     * The built-in agent has no soul the Gate can read or edit — the CLI's own
     * configuration is its instructions — so it is explicitly null ("genuinely
     * none") rather than absent, which the app would report as a failed read.
     * An agent file's instructions are its body, which only Claude Code reads,
     * so its soul is null for the same reason.
     */
    async getBot({ id } = {}) {
      if (id === CLAUDE_CODE_BOT.id) return { ...CLAUDE_CODE_BOT, soul: null };
      const agent = await namedAgent(id, targetCwd);
      if (!agent) throw unknownBot(id);
      return { ...toAgentBot(agent), soul: null };
    },

    /**
     * The same backend, scoped to one Bot. Sessions stay the environment's own —
     * a Claude Code transcript records no agent, so there is nothing to filter
     * them by — but every turn taken through the view names the agent.
     */
    async forBot(botId) {
      if (botId === CLAUDE_CODE_BOT.id) return makeView(targetCwd, { bot: botId, agent });
      const found = await namedAgent(botId, targetCwd);
      if (!found) throw unknownBot(botId);
      return makeView(targetCwd, { bot: botId, agent: found.name });
    },

    /** The same shared turns and reservations, with a different working folder. */
    inFolder(path) {
      return makeView(path, { bot, agent });
    },
    };
  }

  return makeView(cwd);
}

/** `Promise.all` over a long list, with at most `limit` in flight. */
async function mapConcurrently(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (let index = next++; index < items.length; index = next++) {
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}
