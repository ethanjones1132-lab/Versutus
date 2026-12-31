import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { collectAcpTranscript, normalizeAcpEvent } from '../core/cli-environments/backends/acp.mjs';
import { createRemovedChats } from '../core/removed-chats.mjs';
import { connectStandIn } from './fixtures/acp-stand-in-harness.mjs';
import { keepEventLoopAlive } from './fixtures/keep-event-loop-alive.mjs';

const CWD = process.cwd();

const LISTING = {
  agentCapabilities: {
    loadSession: true,
    sessionCapabilities: { list: true },
    promptCapabilities: { image: false },
  },
  sessions: [
    {
      sessionId: 'old-1',
      cwd: CWD,
      title: 'From the desk',
      createdAt: 1_700_000_000_000,
      messages: [
        { role: 'user', text: 'Check ' },
        { role: 'user', text: 'the garden' },
        { role: 'assistant', text: 'It is ' },
        { role: 'assistant', text: 'fine.' },
      ],
    },
  ],
};

test('a new backend on the same agent lists its chats from session/list', async () => {
  // A restarted Gate has no memory of these chats, but the agent process still does.
  const standIn = await connectStandIn(LISTING);
  try {
    const first = standIn.backend;
    await first.createSession({ title: 'Hello' });
    await first.sendMessage('stand-in-1', { text: 'hi' });
    const second = standIn.makeBackend();
    const rows = await second.listSessions();
    assert.deepEqual(rows.map((row) => [row.id, row.title]).sort(), [
      ['old-1', 'From the desk'],
      ['stand-in-1', 'hi'],
    ]);
    assert.deepEqual((await second.listMessages('stand-in-1')).map((m) => [m.role, m.content[0].text]),
      [['user', 'hi'], ['assistant', 'Hello from stand-in']]);
  } finally {
    await standIn.stop();
  }
});

test('a chat in both the agent list and memory is one row', async () => {
  const standIn = await connectStandIn(LISTING);
  try {
    await standIn.backend.createSession({ title: 'Hello' });
    await standIn.backend.sendMessage('stand-in-1', { text: 'hi' });
    const rows = await standIn.backend.listSessions();
    assert.equal(rows.filter((row) => row.id === 'stand-in-1').length, 1);
    assert.equal(rows.find((row) => row.id === 'stand-in-1').message_count, 2);
  } finally {
    await standIn.stop();
  }
});

test('a chat loaded from the agent joins replayed chunks into whole messages, quietly', async () => {
  const standIn = await connectStandIn(LISTING);
  try {
    const messages = await standIn.backend.listMessages('old-1');
    assert.deepEqual(messages.map((message) => [message.role, message.content[0].text]), [
      ['user', 'Check the garden'],
      ['assistant', 'It is fine.'],
    ]);
    // The replay carries no times, and the hour it was reopened is not one: a
    // message with none gets no day line on the phone.
    assert.deepEqual(messages.map((message) => message.timestamp), [undefined, undefined]);
    // Nothing was streamed as a new reply and no notification was sent to the phone.
    const events = [];
    const controller = new AbortController();
    const feed = standIn.backend.streamEvents('old-1', (event) => events.push(event), controller.signal);
    controller.abort();
    await feed;
    assert.deepEqual(events, []);
  } finally {
    await standIn.stop();
  }
});

test('reopening a chat while the reply is being listened for sends none of its history', async () => {
  // A streamed turn starts listening before it sends, and after a Gate restart
  // the send reopens the chat, so the agent's replay arrives in between.
  const standIn = await connectStandIn(LISTING);
  try {
    const said = [];
    const controller = new AbortController();
    const feed = standIn.backend.streamEvents('old-1', (event) => {
      if (event.type === 'message.delta') said.push(event.payload.text);
    }, controller.signal);
    const result = await standIn.backend.sendMessage('old-1', { text: 'hi' });
    controller.abort();
    await feed;
    assert.equal(said.join(''), result.text);
    assert.doesNotMatch(said.join(''), /It is fine\./);
  } finally {
    await standIn.stop();
  }
});

test('two callers reopening one chat at once share a single load', async () => {
  const standIn = await connectStandIn(LISTING);
  try {
    await Promise.all([standIn.backend.listMessages('old-1'), standIn.backend.listMessages('old-1')]);
    const loads = (await standIn.messages()).filter((message) => message.method === 'session/load');
    assert.equal(loads.length, 1);
  } finally {
    await standIn.stop();
  }
});

test('a reopened Antigravity chat does not show the /plan the tool added itself', async () => {
  // agy 1.6.6 replays a Planning message as two chunks: "/plan", then the words.
  const standIn = await connectStandIn({
    ...LISTING,
    sessions: [{
      ...LISTING.sessions[0],
      messages: [
        { role: 'user', text: '/plan' },
        { role: 'user', text: ' Check the garden' },
        { role: 'assistant', text: 'Planned.' },
        { role: 'user', text: '/plan the beds, please' },
        { role: 'assistant', text: 'Done.' },
      ],
    }],
  });
  try {
    const backend = standIn.makeBackend({ record: { tool: 'antigravity' } });
    const messages = await backend.listMessages('old-1');
    assert.deepEqual(messages.map((message) => message.content[0].text),
      // What the person typed themselves stays as typed.
      ['Check the garden', 'Planned.', '/plan the beds, please', 'Done.']);
  } finally {
    await standIn.stop();
  }
});

test('a chat that cannot be loaded says so in one sentence', async () => {
  const standIn = await connectStandIn(LISTING);
  try {
    await assert.rejects(
      standIn.backend.listMessages('missing-chat'),
      /This chat can’t be opened from here\./,
    );
  } finally {
    await standIn.stop();
  }
});

test('an agent without session/list behaves as before', async () => {
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
  });
  try {
    const session = await standIn.backend.createSession({ title: 'Local only' });
    assert.deepEqual((await standIn.backend.listSessions()).map((row) => row.id), [session.id]);
  } finally {
    await standIn.stop();
  }
});

test('_x.ai notifications make no chat line and no phone diagnostic', async (t) => {
  keepEventLoopAlive(t);
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    notifications: [
      { jsonrpc: '2.0', method: '_x.ai/billing', params: { creditUsagePercent: 86 } },
      { jsonrpc: '2.0', method: '_x.ai/heartbeat', params: {} },
    ],
  });
  try {
    const events = [];
    const controller = new AbortController();
    const feed = standIn.backend.streamEvents('any', (event) => events.push(event), controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort();
    await feed;
    assert.deepEqual(events, []);
    assert.equal(normalizeAcpEvent({ method: '_x.ai/billing', params: {} }), null);
    assert.equal(normalizeAcpEvent({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' } } } }), null);
  } finally {
    await standIn.stop();
  }
});

test('replayed transcript assembly joins adjacent chunks of the same role only', () => {
  const at = (sessionUpdate, text) => ({
    method: 'session/update',
    params: { sessionId: 's', update: { sessionUpdate, content: { type: 'text', text } } },
  });
  assert.deepEqual(collectAcpTranscript([
    at('agent_thought_chunk', 'ignored'),
    at('user_message_chunk', 'Hello '),
    at('user_message_chunk', 'there'),
    at('agent_message_chunk', 'Hi'),
    at('agent_message_chunk', '!'),
    at('user_message_chunk', 'Again'),
  ]), [
    { role: 'user', text: 'Hello there' },
    { role: 'assistant', text: 'Hi!' },
    { role: 'user', text: 'Again' },
  ]);
});

test('a reply that stopped to use a tool keeps its two parts apart', () => {
  const chunk = (sessionUpdate, text) => ({
    method: 'session/update',
    params: { update: { sessionUpdate, content: { type: 'text', text } } },
  });
  const tool = { method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: 't1' } } };
  assert.deepEqual(collectAcpTranscript([
    chunk('user_message_chunk', 'write it'),
    tool,
    chunk('agent_message_chunk', 'I will write '),
    chunk('agent_message_chunk', 'the file.'),
    tool,
    tool,
    chunk('agent_message_chunk', 'Done.'),
  ]), [
    { role: 'user', text: 'write it' },
    { role: 'assistant', text: 'I will write the file.\n\nDone.' },
  ]);
});

test('chats are listed for a tool that says it can list the way the protocol does', async () => {
  // grok 1.x and agy 1.6.6 send `list: {}`, and date each chat with `updatedAt`.
  const standIn = await connectStandIn({
    ...LISTING,
    agentCapabilities: { ...LISTING.agentCapabilities, sessionCapabilities: { list: {} } },
    sessions: [{ ...LISTING.sessions[0], updatedAt: '2026-10-22T02:18:35.393448400+00:00' }],
  });
  try {
    const rows = await standIn.backend.listSessions();
    assert.deepEqual(rows.map((row) => [row.id, row.title, row.last_active]),
      [['old-1', 'From the desk', Date.parse('2026-10-22T02:18:35.393Z')]]);
  } finally {
    await standIn.stop();
  }
});

test('a deleted chat stays off the list, though the tool still has it', async () => {
  // ACP has no delete, so the Gate has to remember what was deleted.
  const home = await mkdtemp(join(tmpdir(), 'versutus-removed-'));
  const standIn = await connectStandIn(LISTING);
  const open = async () => {
    const kept = createRemovedChats({ gateHome: home });
    await kept.ready();
    return standIn.makeBackend({
      removed: { has: (id) => kept.has('env', id), add: (id) => kept.add('env', id) },
    });
  };
  try {
    const backend = await open();
    assert.deepEqual((await backend.listSessions()).map((row) => row.id), ['old-1']);
    await backend.deleteSession('old-1');
    assert.deepEqual(await backend.listSessions(), []);
    // After a restart of the Gate, read back from disk.
    assert.deepEqual(await (await open()).listSessions(), []);
  } finally {
    await standIn.stop();
    await rm(home, { recursive: true, force: true });
  }
});
