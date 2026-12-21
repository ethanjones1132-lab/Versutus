#!/usr/bin/env node
/**
 * A minimal Agent Client Protocol agent for the Gate's tests.
 *
 * It speaks newline-delimited JSON-RPC on stdio, as real ACP agents do:
 * `initialize`, `session/new`, `session/prompt` (streamed back as
 * `session/update` notifications), `session/cancel`. A prompt containing
 * "tool" asks the client for permission first; one containing "slow" waits
 * until it is cancelled; one containing "refuse" ends with `refusal`.
 * `--protocol N` makes it claim another protocol version.
 */
import { createInterface } from 'node:readline';

const versionFlag = process.argv.indexOf('--protocol');
const protocolVersion = versionFlag >= 0 ? Number(process.argv[versionFlag + 1]) : 1;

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

async function prompt(id, { sessionId, prompt: blocks = [] }) {
  const text = blocks.map((block) => block?.text ?? '').join(' ');
  if (text.includes('refuse')) {
    send({ id, result: { stopReason: 'refusal' } });
    return;
  }
  if (text.includes('slow')) {
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking…' } });
    const timer = setInterval(() => {
      if (!cancelled.has(sessionId)) return;
      clearInterval(timer);
      cancelled.delete(sessionId);
      send({ id, result: { stopReason: 'cancelled' } });
    }, 10);
    return;
  }
  if (text.includes('tool')) {
    update(sessionId, {
      sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Write notes.md', kind: 'edit', status: 'pending',
      rawInput: { path: 'notes.md' },
    });
    const answer = await ask('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: 'call-1', title: 'Write notes.md', kind: 'edit' },
      options: [
        { optionId: 'yes-once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'yes-always', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'no-once', name: 'Reject', kind: 'reject_once' },
      ],
    });
    const allowed = answer?.outcome?.outcome === 'selected' && answer.outcome.optionId.startsWith('yes');
    update(sessionId, {
      sessionUpdate: 'tool_call_update', toolCallId: 'call-1', status: allowed ? 'completed' : 'failed',
      content: [{ type: 'content', content: { type: 'text', text: allowed ? 'wrote notes.md' : 'not allowed' } }],
    });
    update(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: allowed ? `tool allowed (${answer.outcome.optionId})` : 'tool denied' },
    });
    send({ id, result: { stopReason: 'end_turn' } });
    return;
  }
  update(sessionId, { sessionUpdate: 'plan', entries: [{ content: 'Answer', status: 'in_progress' }] });
  for (const word of ['Hello', ' from', ` ACP: ${text}`]) {
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: word } });
  }
  send({ id, result: { stopReason: 'end_turn' } });
}

const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id !== undefined && !message.method) {
    waiting.get(message.id)?.(message.result ?? message.error);
    waiting.delete(message.id);
    return;
  }
  switch (message.method) {
    case 'initialize':
      send({ id: message.id, result: {
        protocolVersion,
        agentCapabilities: { loadSession: false, promptCapabilities: { image: false } },
        agentInfo: { name: 'fake-acp', title: 'Fake ACP Agent', version: '0.3.1' },
        authMethods: [],
      } });
      break;
    case 'session/new':
      send({ id: message.id, result: { sessionId: `sess-${nextSession++}` } });
      break;
    case 'session/prompt':
      void prompt(message.id, message.params ?? {});
      break;
    case 'session/cancel':
      cancelled.add(message.params?.sessionId);
      break;
    default:
      if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: `no method ${message.method}` } });
  }
});
