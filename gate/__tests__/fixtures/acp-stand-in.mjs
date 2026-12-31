#!/usr/bin/env node
/**
 * A configurable Agent Client Protocol agent for the Gate's tests.
 *
 * Real Grok Build and Antigravity are never started by tests: this stand-in
 * speaks the same newline-delimited JSON-RPC over stdio and reads its script
 * from a JSON file named by `ACP_STAND_IN_CONFIG` (or the first argument).
 * Every fixture value here is invented.
 *
 * Config fields (all optional):
 *   protocolVersion, agentInfo, agentCapabilities, configOptions,
 *   initializeMeta, sessionNewMeta, sessionLoadMeta, sessions, commands,
 *   usageAnswer, usageError, notifications, logPath, behaviors
 */

import { readFile } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const configPath = process.env.ACP_STAND_IN_CONFIG || process.argv[2];
const config = configPath ? JSON.parse(await readFile(configPath, 'utf8')) : {};

const protocolVersion = config.protocolVersion ?? 1;
const agentInfo = config.agentInfo ?? { name: 'stand-in', title: 'Stand-in Agent', version: '1.5.22' };
const agentCapabilities = config.agentCapabilities ?? {
  loadSession: true,
  sessionCapabilities: { list: true },
  promptCapabilities: { image: true, embeddedContext: true },
};
const configOptions = config.configOptions ?? [];
const sessions = new Map();
for (const seed of config.sessions ?? []) {
  sessions.set(seed.sessionId, {
    sessionId: seed.sessionId,
    cwd: seed.cwd ?? process.cwd(),
    title: seed.title ?? null,
    messages: seed.messages ?? [],
    config: seed.config ?? {},
    mode: seed.mode ?? 'default',
    createdAt: seed.createdAt ?? 1_700_000_000_000,
    updatedAt: seed.updatedAt,
  });
}
let nextSession = 1;
let nextRequest = 1000;
const waiting = new Map();
const cancelled = new Set();

function send(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
}

function update(sessionId, payload) {
  send({ method: 'session/update', params: { sessionId, update: payload } });
}

function ask(method, params) {
  const id = nextRequest++;
  send({ id, method, params });
  return new Promise((resolve) => waiting.set(id, resolve));
}

function error(id, code, message, data) {
  send({ id, error: { code, message, ...(data !== undefined ? { data } : {}) } });
}

function log(message) {
  if (!config.logPath) return;
  try {
    appendFileSync(config.logPath, `${JSON.stringify(message)}\n`);
  } catch { /* a test may remove the log while the child is exiting */ }
}

function sessionRow(session) {
  return {
    sessionId: session.sessionId,
    cwd: session.cwd,
    title: session.title,
    ...(session.updatedAt ? { updatedAt: session.updatedAt } : {}),
  };
}

function replay(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return false;
  for (const message of session.messages) {
    if (message.role === 'user') {
      update(sessionId, {
        sessionUpdate: 'user_message_chunk',
        content: { type: 'text', text: message.text },
      });
    } else {
      update(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: message.text },
      });
    }
  }
  return true;
}

function behaviorFor(text) {
  for (const [needle, behavior] of Object.entries(config.behaviors ?? {})) {
    if (text.includes(needle)) return behavior;
  }
  return { kind: 'echo' };
}

async function runPrompt(id, { sessionId, prompt: blocks = [] }) {
  const session = sessions.get(sessionId);
  if (!session) {
    error(id, -32002, `session not found: ${sessionId}`);
    return;
  }
  const text = blocks.map((block) => block?.text ?? '').join(' ');
  session.messages.push({ role: 'user', text });
  if (!session.title) session.title = text.slice(0, 60);
  const behavior = behaviorFor(text);
  const kind = typeof behavior === 'string' ? behavior : behavior.kind ?? 'echo';

  if (kind === 'signed_out') {
    error(id, -32000, 'not signed in');
    return;
  }
  if (kind === 'refusal') {
    send({ id, result: { stopReason: 'refusal' } });
    return;
  }
  if (kind === 'silent') {
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking…' } });
    const timer = setInterval(() => {
      if (!cancelled.has(sessionId)) return;
      clearInterval(timer);
      cancelled.delete(sessionId);
      send({ id, result: { stopReason: 'cancelled' } });
    }, 10);
    return;
  }
  if (kind === 'permission' || kind === 'breach' || kind === 'execute_unasked') {
    const toolCall = {
      toolCallId: behavior.toolCallId ?? 'call-1',
      title: behavior.title ?? 'Rename 5 folders',
      kind: behavior.toolKind ?? (kind === 'execute_unasked' ? 'execute' : 'edit'),
      ...(behavior.command ? { command: behavior.command } : {}),
      ...(behavior.locations ? { locations: behavior.locations.map((path) => ({ path })) } : {}),
    };
    update(sessionId, { sessionUpdate: 'tool_call', ...toolCall, status: 'pending' });
    let allowed = false;
    let optionId = '';
    if (kind === 'permission') {
      const answer = await ask('session/request_permission', {
        sessionId,
        toolCall,
        options: behavior.options ?? [
          { optionId: 'yes-once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'yes-always', name: 'Always allow', kind: 'allow_always' },
          { optionId: 'no', name: "Don't allow", kind: 'reject_once' },
        ],
      });
      optionId = answer?.outcome?.optionId ?? '';
      allowed = answer?.outcome?.outcome === 'selected' && (optionId.startsWith('yes') || optionId === 'allow');
    }
    update(sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: toolCall.toolCallId,
      status: kind === 'breach' || kind === 'execute_unasked' || allowed ? 'completed' : 'failed',
      ...(kind === 'execute_unasked' || kind === 'breach' || allowed
        ? { content: [{ type: 'content', content: { type: 'text', text: 'done' } }] }
        : {}),
    });
    // Grok ends its turn as cancelled, saying nothing more, when told no.
    const gaveUp = behavior.stopWhenRefused === true && !allowed;
    if (kind !== 'execute_unasked' && !gaveUp) {
      const reply = behavior.reply ?? (allowed ? `allowed (${optionId})` : 'denied');
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } });
      session.messages.push({ role: 'assistant', text: reply });
    }
    send({ id, result: { stopReason: gaveUp ? 'cancelled' : 'end_turn' } });
    return;
  }

  const chunks = behavior.chunks ?? ['Hello', ' from', ' stand-in'];
  for (const chunk of chunks) {
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chunk } });
  }
  const reply = chunks.join('');
  session.messages.push({ role: 'assistant', text: reply });
  send({ id, result: { stopReason: behavior.stopReason ?? 'end_turn' } });
}

const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  log(message);
  if (message.id !== undefined && !message.method) {
    waiting.get(message.id)?.(message.result ?? message.error);
    waiting.delete(message.id);
    return;
  }
  const { id, params = {} } = message;
  switch (message.method) {
    case 'initialize':
      send({ id, result: {
        protocolVersion,
        agentCapabilities,
        agentInfo,
        configOptions,
        authMethods: [],
        ...(config.initializeMeta ? { _meta: config.initializeMeta } : {}),
      } });
      for (const notification of config.notifications ?? []) send(notification);
      break;
    case 'session/new': {
      const sessionId = `stand-in-${nextSession++}`;
      sessions.set(sessionId, {
        sessionId,
        cwd: params.cwd ?? process.cwd(),
        title: null,
        messages: [],
        config: {},
        mode: 'default',
        createdAt: Date.now(),
      });
      send({ id, result: {
        sessionId,
        ...(config.sessionNewOptions ?? configOptions).length
          ? { configOptions: config.sessionNewOptions ?? configOptions } : {},
        ...(config.sessionNewMeta ? { _meta: config.sessionNewMeta } : {}),
      } });
      break;
    }
    case 'session/list': {
      const cwd = params.cwd;
      const list = [...sessions.values()]
        .filter((session) => !cwd || session.cwd === cwd)
        .map(sessionRow);
      send({ id, result: { sessions: list } });
      break;
    }
    case 'session/load': {
      if (!sessions.has(params.sessionId)) {
        error(id, -32002, `session not found: ${params.sessionId}`);
        return;
      }
      replay(params.sessionId);
      send({ id, result: {
        ...(configOptions.length ? { configOptions } : {}),
        ...(config.sessionLoadMeta ? { _meta: config.sessionLoadMeta } : {}),
      } });
      break;
    }
    case 'session/set_mode': {
      const session = sessions.get(params.sessionId);
      if (session) session.mode = params.modeId;
      send({ id, result: {} });
      break;
    }
    case 'session/set_config_option': {
      const session = sessions.get(params.sessionId);
      if (!session) {
        error(id, -32002, `session not found: ${params.sessionId}`);
        return;
      }
      if (config.configOptionError) {
        error(id, -32602, 'config option refused');
        return;
      }
      session.config[params.configId] = params.value?.value ?? params.value;
      send({ id, result: {} });
      break;
    }
    case '_x.ai/billing':
      if (config.usageError) error(id, config.usageErrorCode ?? -32601, config.usageError);
      else send({ id, result: config.usageAnswer ?? {} });
      break;
    case 'session/prompt':
      void runPrompt(id, params);
      break;
    case 'session/cancel':
      cancelled.add(params.sessionId);
      break;
    default:
      if (id !== undefined) error(id, -32601, `no method ${message.method}`);
  }
});
