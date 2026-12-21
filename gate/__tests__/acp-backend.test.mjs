import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import { acpAdapter, acpArgs, probeAcpAgent } from '../core/cli-environments/adapters/acp.mjs';
import { acpBotId, normalizeAcpEvent } from '../core/cli-environments/backends/acp.mjs';
import {
  acpPermissionOutcome,
  acpPermissionSummary,
  answerAcpServerRequest,
} from '../core/cli-environments/acp-permissions.mjs';
import { createStdioServer } from '../core/cli-environments/stdio-server.mjs';
import { validateCliEnvironmentRegistration } from '../core/cli-environments/schema.mjs';
import { validEnvironment } from './fixtures/cli-environment.mjs';
import { keepEventLoopAlive } from './fixtures/keep-event-loop-alive.mjs';

const AGENT = fileURLToPath(new URL('./fixtures/cli-protocols/fake-acp-agent.mjs', import.meta.url));

function acpRecord(overrides = {}) {
  return {
    id: 'fake-acp',
    label: 'Fake ACP Agent',
    adapterId: 'acp',
    executable: { path: AGENT, args: [] },
    lifecycle: { startup: 'on_demand' },
    workspacePolicy: { defaultRoot: process.cwd() },
    ...overrides,
  };
}

/**
 * The real agent process behind the real stdio supervisor, wired the way the
 * backend manager wires it: notifications fan out to subscribers, and the
 * agent's own requests reach `onServerRequest`.
 */
async function connect({ onServerRequest, record = acpRecord(), turnIdleMs } = {}) {
  const listeners = new Set();
  const server = createStdioServer({
    record,
    adapter: acpAdapter,
    onNotification: (message) => { for (const listener of listeners) listener(message); },
    onServerRequest: onServerRequest ?? (async ({ method }) => { throw new Error(`unexpected ${method}`); }),
  });
  const handle = await server.ensureRunning();
  const backend = acpAdapter.createBackend({
    rpc: handle.rpc,
    cwd: process.cwd(),
    record,
    agentInfo: handle.handshakeResult,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    ...(turnIdleMs ? { turnIdleMs } : {}),
  });
  return { backend, handle, stop: () => server.stop() };
}

test('the probe proves the protocol with a real initialize, not a version flag', async () => {
  const probe = await probeAcpAgent(AGENT, { record: acpRecord() });
  assert.equal(probe.state, 'ready');
  assert.equal(probe.protocol, 'acp');
  assert.equal(probe.cliVersion, '0.3.1');
});

test('the probe reports an agent on another protocol version as incompatible', async () => {
  const probe = await probeAcpAgent(AGENT, { record: acpRecord({ executable: { path: AGENT, args: ['--protocol', '2'] } }) });
  assert.equal(probe.state, 'incompatible');
  assert.match(probe.message, /ACP version 2/);
});

test('the probe reports a missing executable as not installed', async () => {
  const probe = await probeAcpAgent('/nowhere/agent-that-does-not-exist', { record: acpRecord() });
  assert.equal(probe.state, 'not_installed');
});

test('the handshake declares no file or terminal capability and keeps the agent result', async () => {
  const { handle, stop } = await connect();
  try {
    assert.equal(handle.handshakeResult.protocolVersion, 1);
    assert.equal(handle.handshakeResult.agentInfo.title, 'Fake ACP Agent');
    assert.deepEqual(acpAdapter.server.handshake.params.clientCapabilities, {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
    });
  } finally {
    await stop();
  }
});

test('a session answers a prompt with the streamed reply and keeps its transcript', async () => {
  const { backend, stop } = await connect();
  try {
    const session = await backend.createSession({ title: 'Hello' });
    assert.equal(session.id, 'sess-1');
    const events = [];
    const controller = new AbortController();
    const feed = backend.streamEvents(session.id, (event) => events.push(event), controller.signal);
    const result = await backend.sendMessage(session.id, { text: 'hi' });
    controller.abort();
    await feed;
    assert.equal(result.text, 'Hello from ACP: hi');
    assert.equal(result.message.role, 'assistant');
    assert.deepEqual(events.filter((event) => event.type === 'message.delta').map((event) => event.payload.text),
      ['Hello', ' from', ' ACP: hi']);
    assert.ok(events.some((event) => event.type === 'plan'));

    const messages = await backend.listMessages(session.id);
    assert.deepEqual(messages.map((message) => [message.role, message.content[0].text]),
      [['user', 'hi'], ['assistant', 'Hello from ACP: hi']]);
    const [row] = await backend.listSessions();
    assert.equal(row.id, session.id);
    assert.equal(row.title, 'Hello');
    assert.equal(row.message_count, 2);
  } finally {
    await stop();
  }
});

test('the agent is one Bot on the roster, named after the environment, and not writable', async () => {
  const { backend, stop } = await connect();
  try {
    const { data } = await backend.listBots();
    assert.deepEqual(data.map((bot) => [bot.id, bot.displayName, bot.runtime]),
      [[acpBotId('fake-acp'), 'Fake ACP Agent', 'acp:Fake ACP Agent']]);
    assert.equal(typeof backend.createBot, 'undefined');
    await assert.rejects(backend.getBot({ id: 'someone-else' }), { code: 'unknown_bot' });
    const scoped = await backend.forBot(acpBotId('fake-acp'));
    assert.equal(scoped.bot, acpBotId('fake-acp'));
  } finally {
    await stop();
  }
});

test('a tool the agent wants to run waits for the inbox and gets a one-time allow', async () => {
  const asked = [];
  const approvals = {
    async normalize(request) { asked.push(request); return { approvalId: 'appr-1', decision: 'pending' }; },
    async waitForDecision() { return { decision: 'approve' }; },
    async decide() { return { decision: 'deny' }; },
  };
  const { backend, stop } = await connect({
    onServerRequest: (request) => answerAcpServerRequest(request, { approvals, environmentId: 'fake-acp', timeoutMs: 5_000 }),
  });
  try {
    const session = await backend.createSession();
    const result = await backend.sendMessage(session.id, { text: 'use a tool' });
    // The one-time option, never the "always" grant the agent also offered.
    assert.equal(result.text, 'tool allowed (yes-once)');
    assert.equal(asked.length, 1);
    assert.equal(asked[0].type, 'workspace_write');
    assert.equal(asked[0].summary, 'Write notes.md');
    assert.equal(asked[0].runId, session.id);
  } finally {
    await stop();
  }
});

test('a denied tool is answered with the agent\'s own reject option', async () => {
  const approvals = {
    async normalize() { return { approvalId: 'appr-2', decision: 'pending' }; },
    async waitForDecision() { return { decision: 'deny' }; },
    async decide() { return { decision: 'deny' }; },
  };
  const { backend, stop } = await connect({
    onServerRequest: (request) => answerAcpServerRequest(request, { approvals, environmentId: 'fake-acp', timeoutMs: 5_000 }),
  });
  try {
    const session = await backend.createSession();
    const result = await backend.sendMessage(session.id, { text: 'use a tool' });
    assert.equal(result.text, 'tool denied');
  } finally {
    await stop();
  }
});

test('Stop cancels the prompt and the turn ends as stopped, not failed', async () => {
  const { backend, stop } = await connect();
  try {
    const session = await backend.createSession();
    const controller = new AbortController();
    const turn = backend.sendMessage(session.id, { text: 'be slow', signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await assert.rejects(turn, { code: 'aborted' });
    // The session is free for the next prompt.
    const next = await backend.sendMessage(session.id, { text: 'again' });
    assert.equal(next.text, 'Hello from ACP: again');
  } finally {
    await stop();
  }
});

test('a silent turn is cancelled by the idle bound and named as such', async () => {
  const { backend, stop } = await connect({ turnIdleMs: 100 });
  try {
    const session = await backend.createSession();
    // "slow" sends one thought and then nothing until it is cancelled.
    await assert.rejects(backend.sendMessage(session.id, { text: 'be slow' }), /said nothing for 1s/);
  } finally {
    await stop();
  }
});

test('a refusal is a failed turn that names the agent', async () => {
  const { backend, stop } = await connect();
  try {
    const session = await backend.createSession();
    await assert.rejects(backend.sendMessage(session.id, { text: 'refuse this' }), /Fake ACP Agent refused/);
  } finally {
    await stop();
  }
});

test('a session the agent no longer has is refused by name', async () => {
  const { backend, stop } = await connect();
  try {
    await assert.rejects(backend.sendMessage('sess-404', { text: 'hi' }), { code: 'unknown_session' });
    await assert.rejects(backend.listMessages('sess-404'), { code: 'unknown_session' });
  } finally {
    await stop();
  }
});

test('the Gate refuses file and terminal requests it never offered', async () => {
  await assert.rejects(
    answerAcpServerRequest({ method: 'fs/read_text_file', params: { path: '/etc/passwd' } }, { approvals: {} }),
    { code: 'method_not_supported' },
  );
  await assert.rejects(
    answerAcpServerRequest({ method: 'terminal/create', params: {} }, { approvals: {} }),
    { code: 'method_not_supported' },
  );
});

test('an unanswered approval expires as a denial', async (t) => {
  keepEventLoopAlive(t);
  const decided = [];
  const approvals = {
    async normalize() { return { approvalId: 'appr-3', decision: 'pending' }; },
    waitForDecision() { return new Promise(() => {}); },
    async decide(id, decision, options) { decided.push([id, decision, options]); return { decision }; },
  };
  const announced = [];
  const outcome = await answerAcpServerRequest({
    method: 'session/request_permission',
    params: {
      sessionId: 's',
      toolCall: { title: 'Run tests', kind: 'execute' },
      options: [{ optionId: 'ok', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }],
    },
  }, { approvals, environmentId: 'e', timeoutMs: 20, announce: (payload) => announced.push(payload.state) });
  assert.deepEqual(outcome, { outcome: { outcome: 'selected', optionId: 'no' } });
  assert.deepEqual(decided, [['appr-3', 'deny', { outcome: 'expired' }]]);
  assert.deepEqual(announced, ['pending', 'expired']);
});

test('read-only tool kinds go to the inbox as reads', async () => {
  let type;
  const approvals = { async normalize(request) { type = request.type; return { decision: 'approve' }; } };
  const outcome = await answerAcpServerRequest({
    method: 'session/request_permission',
    params: { sessionId: 's', toolCall: { title: 'Read README', kind: 'read' }, options: [{ optionId: 'ok', kind: 'allow_once' }] },
  }, { approvals, environmentId: 'e', timeoutMs: 1_000 });
  assert.equal(type, 'read');
  assert.deepEqual(outcome, { outcome: { outcome: 'selected', optionId: 'ok' } });
});

test('option choice: one-time first, "always" only when nothing else allows, cancelled when nothing fits', () => {
  assert.deepEqual(acpPermissionOutcome([{ optionId: 'a', kind: 'allow_always' }], true),
    { outcome: { outcome: 'selected', optionId: 'a' } });
  assert.deepEqual(acpPermissionOutcome([{ optionId: 'a', kind: 'allow_once' }], false),
    { outcome: { outcome: 'cancelled' } });
  assert.deepEqual(acpPermissionOutcome(undefined, true), { outcome: { outcome: 'cancelled' } });
  assert.equal(acpPermissionSummary({ title: 'Edit\nfile' }), 'Edit file');
  assert.equal(acpPermissionSummary({}), 'tool call');
});

test('session updates map onto the shared event vocabulary', () => {
  const at = (update) => normalizeAcpEvent({ method: 'session/update', params: { sessionId: 's', update } });
  assert.deepEqual(at({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } }),
    { type: 'message.delta', payload: { text: 'hi', sessionId: 's' } });
  assert.equal(at({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' } }).type,
    'message.reasoning.delta');
  assert.deepEqual(at({ sessionUpdate: 'tool_call', toolCallId: 't', title: 'Edit', rawInput: { a: 1 } }),
    { type: 'tool.started', payload: { name: 'Edit', callId: 't', input: { a: 1 }, sessionId: 's' } });
  assert.equal(at({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'failed' }).payload.isError, true);
  assert.equal(at({ sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'in_progress' }).type, 'tool.progress');
  assert.equal(at({ sessionUpdate: 'available_commands_update' }).type, 'diagnostic');
  // An empty chunk is not an event.
  assert.equal(at({ sessionUpdate: 'agent_message_chunk', content: { type: 'image' } }), null);
});

test('start arguments are an ACP-only record field', () => {
  const ok = validateCliEnvironmentRegistration(validEnvironment({
    id: 'gemini-acp', adapterId: 'acp', protocolPreference: ['acp'],
    executable: { path: 'C:\\Tools\\gemini.cmd', args: ['--experimental-acp'] },
  }));
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const other = validateCliEnvironmentRegistration(validEnvironment({
    executable: { path: 'C:\\Tools\\hermes.exe', args: ['acp'] },
  }));
  assert.equal(other.ok, false);
  assert.ok(other.errors.some((error) => error.field === 'executable.args'));
  const multiline = validateCliEnvironmentRegistration(validEnvironment({
    id: 'gemini-acp', adapterId: 'acp', protocolPreference: ['acp'],
    executable: { path: 'C:\\Tools\\gemini.cmd', args: ['--acp\n--yolo'] },
  }));
  assert.equal(multiline.ok, false);
  assert.deepEqual(acpArgs({ executable: { args: ['acp'] } }), ['acp']);
  assert.deepEqual(acpArgs({}), []);
});
