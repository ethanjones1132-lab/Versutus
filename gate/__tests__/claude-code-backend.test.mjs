import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createVoiceHandoff } from '../core/voice/handoff.mjs';

import {
  createClaudeCodeBackend,
  normalizeClaudeEvent,
  toGatewayMessage,
  transcriptDirFor,
} from '../core/cli-environments/backends/claude-code.mjs';

const roots = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

const SESSION_ID = '896a9c65-7554-453a-8e20-ccf419617968';

async function makeHome(lines = []) {
  const home = await mkdtemp(join(tmpdir(), 'claude-home-'));
  roots.push(home);
  const cwd = 'C:\\Projects\\Versutus';
  const dir = transcriptDirFor(home, cwd);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${SESSION_ID}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'), 'utf8');
  return { home, cwd };
}

/** A child that emits stream-json lines then exits. */
function fakeChild(lines, exitCode = 0) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  setTimeout(() => {
    for (const line of lines) child.stdout.emit('data', `${JSON.stringify(line)}\n`);
    child.emit('close', exitCode);
  }, 5);
  return child;
}

test('the transcript directory is derived from the workspace path', () => {
  assert.equal(
    transcriptDirFor('C:\\Users\\me\\.claude', 'C:\\Projects\\Versutus'),
    join('C:\\Users\\me\\.claude', 'projects', 'C--Projects-Versutus'),
  );
});

test('a transcript entry becomes a renderable message', () => {
  const mapped = toGatewayMessage({
    uuid: 'u1',
    timestamp: '2026-08-15T00:00:00.000Z',
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'hello' }] },
  });
  assert.equal(mapped.role, 'assistant');
  // Thinking blocks are not conversation content.
  assert.deepEqual(mapped.content, [{ type: 'text', text: 'hello' }]);
});

test('a tool_use block surfaces as a tool call', () => {
  const mapped = toGatewayMessage({
    uuid: 'u2',
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] },
  });
  assert.equal(mapped.tool_calls[0].name, 'Read');
});

test('stream-json events normalize', () => {
  assert.equal(
    normalizeClaudeEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } }).type,
    'message.delta',
  );
  assert.equal(
    normalizeClaudeEvent({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Read' }] } }).type,
    'tool.started',
  );
  assert.equal(
    normalizeClaudeEvent({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' }] } }).type,
    'tool.output',
  );
  assert.equal(normalizeClaudeEvent({ type: 'system', subtype: 'init' }).type, 'diagnostic');
});

test('partial message deltas normalize when enabled', () => {
  const event = normalizeClaudeEvent({
    type: 'stream_event',
    event: { delta: { type: 'text_delta', text: 'chunk' } },
  });
  assert.equal(event.type, 'message.delta');
  assert.equal(event.payload.text, 'chunk');
});

test('partial thinking and tool start events normalize', () => {
  assert.deepEqual(normalizeClaudeEvent({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'checking' } },
  }), { type: 'message.reasoning.delta', payload: { text: 'checking', sessionId: undefined } });
  assert.deepEqual(normalizeClaudeEvent({
    type: 'stream_event',
    event: { type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 't1', name: 'Read', input: {} } },
  }), { type: 'tool.started', payload: { name: 'Read', callId: 't1', input: {} } });
});

// An auth failure arrives as subtype 'success' with the error in `result` —
// treating that as a completed turn would surface the error as the answer.
test('an authentication failure is a failed run, not a successful one', () => {
  const event = normalizeClaudeEvent({
    type: 'result',
    subtype: 'success',
    result: 'Failed to authenticate. API Error: 401 OAuth access token has been revoked.',
    total_cost_usd: 0,
  });
  assert.equal(event.type, 'run.failed');
});

test('a genuine result completes the run', () => {
  const event = normalizeClaudeEvent({ type: 'result', subtype: 'success', result: 'claude ok', num_turns: 1 });
  assert.equal(event.type, 'run.completed');
  assert.equal(event.payload.text, 'claude ok');
});

test('sessions are listed from on-disk transcripts, newest first', async () => {
  const { home, cwd } = await makeHome([
    { type: 'user', uuid: 'u1', timestamp: '2026-08-15T00:00:00Z', message: { role: 'user', content: [{ type: 'text', text: 'first question' }] } },
  ]);
  const backend = createClaudeCodeBackend({ claudeHome: home, cwd, executablePath: 'claude.exe' });
  const sessions = await backend.listSessions();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].id, SESSION_ID);
  assert.equal(sessions[0].source, 'claude-code');
  assert.equal(sessions[0].preview, 'first question');
});

test('history comes from the transcript', async () => {
  const { home, cwd } = await makeHome([
    { type: 'user', uuid: 'u1', message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } },
    { type: 'assistant', uuid: 'u2', message: { role: 'assistant', content: [{ type: 'text', text: 'hello' }] } },
    { type: 'queue-operation', operation: 'noop' },
  ]);
  const backend = createClaudeCodeBackend({ claudeHome: home, cwd, executablePath: 'claude.exe' });
  const messages = await backend.listMessages(SESSION_ID);
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant']);
});

test('a freshly created session is empty, not missing', async () => {
  // createSession only reserves the id Claude Code will bind on the first
  // turn, so no transcript exists yet. The app opens the chat immediately
  // after creating it: reading that session must answer "no messages", never
  // throw — a throw reached the route as a 500 and every new chat opened onto
  // an error instead of an empty thread.
  const { home, cwd } = await makeHome([]);
  const backend = createClaudeCodeBackend({ claudeHome: home, cwd, executablePath: 'claude.exe' });

  const created = await backend.createSession({ title: 'Bot Chat' });
  assert.deepEqual(await backend.listMessages(created.id), []);

  // And it must be visible, or the caller cannot tell it apart from an id the
  // gate never issued — which is how the app minted a fresh session on every
  // single reconnect.
  const sessions = await backend.listSessions();
  assert.ok(sessions.some((session) => session.id === created.id));
});

test('a session id the gate never issued is still reported missing', async () => {
  const { home, cwd } = await makeHome([]);
  const backend = createClaudeCodeBackend({ claudeHome: home, cwd, executablePath: 'claude.exe' });
  await assert.rejects(
    () => backend.listMessages('11111111-2222-3333-4444-555555555555'),
    /not found/i,
  );
});

test('a session id that could escape the transcript directory is refused', async () => {
  const { home, cwd } = await makeHome([]);
  const backend = createClaudeCodeBackend({ claudeHome: home, cwd, executablePath: 'claude.exe' });
  await assert.rejects(() => backend.listMessages('../../secrets'), /invalid session id/i);
  await assert.rejects(() => backend.deleteSession('../../secrets'), /invalid session id/i);
});

test('a turn binds the session id and assembles the reply', async () => {
  const { home, cwd } = await makeHome([]);
  let args = null;
  const backend = createClaudeCodeBackend({
    claudeHome: home, cwd, executablePath: 'claude.exe',
    spawnImpl: (_cmd, argv) => {
      args = argv;
      return fakeChild([
        { type: 'system', subtype: 'init', session_id: SESSION_ID },
        { type: 'assistant', message: { content: [{ type: 'text', text: 'claude ok' }] } },
        { type: 'result', subtype: 'success', result: 'claude ok', num_turns: 1 },
      ]);
    },
  });
  const result = await backend.sendMessage(SESSION_ID, { text: 'say hi', model: { modelId: 'sonnet' } });
  assert.equal(result.text, 'claude ok');
  assert.ok(args.includes('--session-id'), 'the turn must bind a session for continuity');
  assert.equal(args[args.indexOf('--session-id') + 1], SESSION_ID);
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
  assert.ok(args.includes('--include-partial-messages'));
  // Approval bypass flags are prohibited (ADR 0002/0003).
  assert.ok(!args.some((a) => /dangerously|bypassPermissions|dontAsk/i.test(a)), 'must never bypass permissions');
});

test('changing model passes the new model with the same session id', async () => {
  // Plan: Claude Code takes a model with each message, so picking another one
  // stays in this chat — no new session, no --resume to a different id.
  const { home, cwd } = await makeHome([]);
  const launches = [];
  const backend = createClaudeCodeBackend({
    claudeHome: home, cwd, executablePath: 'claude.exe',
    spawnImpl: (_cmd, argv) => {
      launches.push(argv);
      return fakeChild([
        { type: 'system', subtype: 'init', session_id: SESSION_ID },
        { type: 'assistant', message: { content: [{ type: 'text', text: 'ok' }] } },
        { type: 'result', subtype: 'success', result: 'ok', num_turns: 1 },
      ]);
    },
  });
  await backend.sendMessage(SESSION_ID, { text: 'first', model: { modelId: 'sonnet' } });
  await backend.sendMessage(SESSION_ID, { text: 'second', model: { modelId: 'opus' } });

  assert.deepEqual(
    launches.map((argv) => [argv[argv.indexOf('--session-id') + 1], argv[argv.indexOf('--model') + 1]]),
    [[SESSION_ID, 'sonnet'], [SESSION_ID, 'opus']],
  );
});

test('Claude Code delivers a pending voice handoff into the original typed transcript with --resume', async () => {
  const { home, cwd } = await makeHome([]);
  const launches = [];
  const backend = createClaudeCodeBackend({
    claudeHome: home, cwd, executablePath: 'claude.exe',
    spawnImpl: (_cmd, argv) => {
      launches.push(argv);
      return fakeChild([{ type: 'result', subtype: 'success', result: 'claude ok' }]);
    },
  });
  const handoff = createVoiceHandoff({ gateHome: home });
  const scope = { backend, environmentId: 'claude', sessionId: SESSION_ID };
  await handoff.commit(scope, { user: 'voice question', assistant: 'voice answer' });
  const send = (text, includesHandoff) => backend.sendMessage(SESSION_ID, { text, includesHandoff });
  const succeeded = (result) => result.text === 'claude ok';
  assert.equal((await handoff.sendTyped(scope, 'typed question', send, succeeded)).text, 'claude ok');
  const [continued] = launches;
  assert.equal(continued[continued.indexOf('--resume') + 1], SESSION_ID);
  assert.ok(!continued.includes('--session-id'));
  assert.ok(!continued.includes('--no-session-persistence'));
  assert.match(continued.at(-1), /voice question[\s\S]+voice answer[\s\S]+typed question$/);
  await handoff.sendTyped(scope, 'ordinary', send, succeeded);
  const [, ordinary] = launches;
  assert.equal(ordinary[ordinary.indexOf('--session-id') + 1], SESSION_ID);
  assert.ok(!ordinary.includes('--resume'));
  assert.equal(ordinary.at(-1), 'ordinary');
});

test('partial text reaches the callback once without a duplicate whole assistant message', async () => {
  const { home, cwd } = await makeHome([]);
  const backend = createClaudeCodeBackend({
    claudeHome: home, cwd, executablePath: 'claude.exe',
    spawnImpl: () => fakeChild([
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'live ' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'answer' } } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'live answer' }] } },
      { type: 'result', subtype: 'success', result: 'live answer' },
    ]),
  });
  const seen = [];
  const result = await backend.sendMessage(SESSION_ID, { text: 'hi' }, (event) => {
    if (event.type === 'message.delta') seen.push(event.payload.text);
  });
  assert.deepEqual(seen, ['live ', 'answer']);
  assert.equal(result.text, 'live answer');
});

test('partial tool JSON reaches the caller before completion without duplicating the tool start', async () => {
  const { home, cwd } = await makeHome([]);
  const backend = createClaudeCodeBackend({
    claudeHome: home, cwd, executablePath: 'claude.exe',
    spawnImpl: () => fakeChild([
      { type: 'stream_event', event: { type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 't2', name: 'Read', input: {} } } },
      { type: 'stream_event', event: { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: '{"file_path":' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: '"AGENTS.md"}' } } },
      { type: 'stream_event', event: { type: 'content_block_stop', index: 3 } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'AGENTS.md' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2' }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } },
      { type: 'result', subtype: 'success', result: 'done' },
    ]),
  });
  const seen = [];

  const result = await backend.sendMessage(SESSION_ID, { text: 'read it' }, (event) => seen.push(event));

  assert.equal(result.text, 'done');
  assert.equal(seen.filter((event) => event.type === 'tool.started' && event.payload.callId === 't2').length, 1);
  const progress = seen.find((event) => event.type === 'tool.progress' && event.payload.callId === 't2');
  assert.deepEqual(progress, {
    type: 'tool.progress',
    payload: { name: 'Read', callId: 't2', detail: '{"file_path":"AGENTS.md"}', snapshot: true },
  });
  assert.deepEqual(seen.map((event) => event.type), [
    'tool.started', 'tool.progress', 'tool.output', 'message.delta', 'run.completed',
  ]);
});

test('an auth failure during a turn rejects rather than returning the error as the answer', async () => {
  const { home, cwd } = await makeHome([]);
  const backend = createClaudeCodeBackend({
    claudeHome: home, cwd, executablePath: 'claude.exe',
    spawnImpl: () => fakeChild([
      { type: 'result', subtype: 'success', result: 'Failed to authenticate. API Error: 401 OAuth access token has been revoked.' },
    ]),
  });
  await assert.rejects(() => backend.sendMessage(SESSION_ID, { text: 'hi' }), /authenticate|revoked/i);
});

test('tool events reach the caller during a turn', async () => {
  const { home, cwd } = await makeHome([]);
  const backend = createClaudeCodeBackend({
    claudeHome: home, cwd, executablePath: 'claude.exe',
    spawnImpl: () => fakeChild([
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } },
      { type: 'result', subtype: 'success', result: 'done' },
    ]),
  });
  const seen = [];
  await backend.sendMessage(SESSION_ID, { text: 'read a file' }, (e) => seen.push(e.type));
  assert.deepEqual(seen, ['tool.started', 'tool.output', 'message.delta', 'run.completed']);
});

test('models are the documented aliases', async () => {
  const { home, cwd } = await makeHome([]);
  const backend = createClaudeCodeBackend({ claudeHome: home, cwd, executablePath: 'claude.exe' });
  assert.deepEqual((await backend.listModels()).map((m) => m.id), ['opus', 'sonnet', 'haiku']);
});
