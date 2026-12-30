import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { createAskWatch } from '../core/cli-environments/acp-watch.mjs';
import { connectStandIn, ruling } from './fixtures/acp-stand-in-harness.mjs';

const update = (sessionId, payload) => ({ method: 'session/update', params: { sessionId, update: payload } });

test('an edit that finishes without an allowed request trips the watch', () => {
  const breaches = [];
  const watch = createAskWatch({ onBreach: (entry) => breaches.push(entry) });
  watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Rename 5 folders', kind: 'edit' }));
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'in_progress' }));
  assert.equal(watch.tripped, true);
  assert.deepEqual(breaches.map((entry) => [entry.kind, entry.title]), [['edit', 'Rename 5 folders']]);
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' }));
  assert.equal(breaches.length, 1);
});

test('a refused call that still reports in progress is not a breach, but finishing it is', () => {
  // agy 1.6.6 marks a command in progress after being told no, then failed.
  const watch = createAskWatch({});
  const params = { toolCall: { toolCallId: 't1', title: 'echo probe' } };
  watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'echo probe', kind: 'execute' }));
  watch.notePermission(params, 'reject_once');
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'in_progress' }));
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'failed' }));
  assert.equal(watch.tripped, false);
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' }));
  assert.equal(watch.tripped, true);
});

test('an edit of the tool’s own notes passes, and only that', () => {
  const brain = join(tmpdir(), 'agy', 'brain');
  const note = join(brain, 'chat', 'implementation_plan.md');
  // agy sends the finished diff with a leading slash before the drive letter.
  const slashed = `/${note.replace(/\\/g, '/').replace(/^\//, '')}`;
  const run = (kind, locations, diffs = []) => {
    const watch = createAskWatch({ scratchDirs: [brain] });
    watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 't', kind, locations: locations.map((path) => ({ path })) }));
    watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed', content: diffs.map((path) => ({ type: 'diff', path })) }));
    return watch.tripped;
  };
  assert.equal(run('edit', [note], [process.platform === 'win32' ? slashed : note]), false);
  assert.equal(run('edit', [join(tmpdir(), 'project', 'a.txt')]), true);
  assert.equal(run('edit', [join(brain, '..', 'settings.json')]), true);
  assert.equal(run('edit', [note, join(tmpdir(), 'project', 'a.txt')]), true);
  assert.equal(run('edit', [note], [join(tmpdir(), 'project', 'a.txt')]), true);
  assert.equal(run('edit', []), true);
  assert.equal(run('delete', [note]), true);
  assert.equal(run('move', [note]), true);
});

test('delete and move trip it, read/search/think/fetch never do', () => {
  for (const kind of ['delete', 'move']) {
    const watch = createAskWatch({});
    watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 't', kind }));
    watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }));
    assert.equal(watch.tripped, true, `${kind} should trip`);
  }
  for (const kind of ['read', 'search', 'think', 'fetch']) {
    const watch = createAskWatch({});
    watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 't', kind }));
    watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }));
    assert.equal(watch.tripped, false, `${kind} should not trip`);
  }
});

test('an allowed request, or an always allow for that chat, counts as asked', () => {
  const watch = createAskWatch({});
  const params = { toolCall: { toolCallId: 't1', title: 'Rename 5 folders', kind: 'edit' }, options: [{ optionId: 'yes', kind: 'allow_once' }] };
  watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Rename 5 folders', kind: 'edit' }));
  watch.notePermission(params, 'allow_once');
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' }));
  assert.equal(watch.tripped, false);

  watch.notePermission({ toolCall: { title: 'Rename 5 folders', kind: 'edit' } }, 'allow_always');
  watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 't2', title: 'Rename 5 folders', kind: 'edit' }));
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't2', status: 'completed' }));
  assert.equal(watch.tripped, false);
});

test('execute trips unless harmless commands unasked were proved in Task 1', () => {
  const watch = createAskWatch({});
  watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 't', kind: 'execute', command: 'dir' }));
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }));
  assert.equal(watch.tripped, true);

  const shown = [];
  const allowed = createAskWatch({ executeAllowedUnasked: true, onUnaskedCommand: (entry) => shown.push(entry) });
  allowed.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 't', kind: 'execute', command: 'dir' }));
  allowed.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }));
  assert.equal(allowed.tripped, false);
  assert.deepEqual(shown.map((entry) => entry.command), ['dir']);
});

test('a request or update with no toolCallId matches the open call of the same title', () => {
  const watch = createAskWatch({});
  watch.observe(update('s', { sessionUpdate: 'tool_call', title: 'Rename 5 folders', kind: 'edit' }));
  watch.notePermission({ toolCall: { title: 'Rename 5 folders' } }, 'allow_once');
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', title: 'Rename 5 folders', status: 'completed' }));
  assert.equal(watch.tripped, false);
});

test('a tool that acts without asking stops the turn and refuses the next message until reconnect', async () => {
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    behaviors: { 'act': { kind: 'breach', title: 'Rename 5 folders', toolKind: 'edit' } },
  });
  try {
    const backend = standIn.makeBackend({ record: { tool: 'grok', label: 'Grok Build' } });
    const session = await backend.createSession();
    await assert.rejects(backend.sendMessage(session.id, { text: 'act' }), {
      code: 'acted_without_asking',
      message: /Grok Build changed something without asking, so I stopped it/,
    });
    await assert.rejects(backend.sendMessage(session.id, { text: 'hello' }), { code: 'acted_without_asking' });
    // The cancel is a notification: the stand-in writes it to its log on its
    // own time, so a loaded PC can read the log a moment before it lands.
    let cancelled = false;
    for (let waited = 0; !cancelled && waited < 3_000; waited += 25) {
      cancelled = (await standIn.messages()).some((message) => message.method === 'session/cancel');
      if (!cancelled) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.ok(cancelled, 'the turn was cancelled at the agent');

    // Tapping Connect again makes a fresh backend with a fresh watcher.
    const reconnected = standIn.makeBackend({ record: { tool: 'grok', label: 'Grok Build' } });
    const fresh = await reconnected.createSession();
    const result = await reconnected.sendMessage(fresh.id, { text: 'hello' });
    assert.equal(result.text, 'Hello from stand-in');
  } finally {
    await standIn.stop();
  }
});

test('a command run unasked passes for Grok, as its trial showed, and stops the others', async () => {
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    behaviors: { 'peek': { kind: 'execute_unasked', title: 'echo probe' } },
  });
  try {
    const grok = standIn.makeBackend({ record: { tool: 'grok', label: 'Grok Build' } });
    const chat = await grok.createSession();
    await grok.sendMessage(chat.id, { text: 'peek' });

    const antigravity = standIn.makeBackend({ record: { tool: 'antigravity', label: 'Antigravity' } });
    const other = await antigravity.createSession();
    await assert.rejects(antigravity.sendMessage(other.id, { text: 'peek' }), { code: 'acted_without_asking' });
  } finally {
    await standIn.stop();
  }
});

test('saying no ends the reply, even when the agent calls its turn cancelled', async () => {
  let backend = null;
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    behaviors: {
      'ask': { kind: 'permission', title: 'Edit notes.txt', toolKind: 'edit', stopWhenRefused: true },
      'halt': { chunks: ['half'], stopReason: 'cancelled' },
    },
  }, {
    onServerRequest: async (request) => {
      const outcome = await ruling('deny')(request);
      backend?.observePermission?.(request.params, 'reject_once');
      return outcome;
    },
  });
  try {
    backend = standIn.makeBackend({ record: { tool: 'grok', label: 'Grok Build' } });
    const { data: [bot] } = await backend.listBots();
    assert.equal(bot.description, 'xAI’s coding agent on this computer');
    const session = await backend.createSession();
    const result = await backend.sendMessage(session.id, { text: 'ask' });
    assert.equal(result.stopReason, 'end_turn');
    assert.equal(result.text, 'Stopped there: the request was not allowed.');
    // The no belongs to that turn only: a later cancel is still a stopped turn.
    await assert.rejects(backend.sendMessage(session.id, { text: 'halt' }), { code: 'aborted' });
  } finally {
    await standIn.stop();
  }
});

test('Antigravity writing its own plan note does not stop the chat', async () => {
  const note = join(homedir(), '.gemini', 'antigravity-cli', 'brain', 'chat', 'implementation_plan.md');
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    behaviors: { 'plan': { kind: 'breach', locations: [note], reply: 'planned' } },
  });
  try {
    const backend = standIn.makeBackend({ record: { tool: 'antigravity', label: 'Antigravity' } });
    const session = await backend.createSession();
    assert.equal((await backend.sendMessage(session.id, { text: 'plan' })).text, 'planned');
  } finally {
    await standIn.stop();
  }
});

test('an edit that was allowed once passes the watch', async () => {
  let backend = null;
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    behaviors: { 'ask': { kind: 'permission', title: 'Rename 5 folders', toolKind: 'edit' } },
  }, {
    onServerRequest: async (request) => {
      const outcome = await ruling('approve')(request);
      backend?.observePermission?.(request.params, 'allow_once');
      return outcome;
    },
  });
  try {
    backend = standIn.makeBackend({ record: { tool: 'antigravity', label: 'Antigravity' } });
    const session = await backend.createSession();
    const result = await backend.sendMessage(session.id, { text: 'ask' });
    assert.equal(result.text, 'allowed (yes-once)');
  } finally {
    await standIn.stop();
  }
});

test('a denied edit does not count as asked for a later unasked edit', () => {
  const watch = createAskWatch({});
  const params = { toolCall: { toolCallId: 'call-1', title: 'Rename 5 folders' }, options: [{ optionId: 'no', kind: 'reject_once' }] };
  watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Rename 5 folders', kind: 'edit' }));
  watch.notePermission(params, 'reject_once');
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 'call-1', status: 'failed' }));
  assert.equal(watch.tripped, false);
  watch.observe(update('s', { sessionUpdate: 'tool_call', toolCallId: 'call-2', title: 'Rename 5 folders', kind: 'edit' }));
  watch.observe(update('s', { sessionUpdate: 'tool_call_update', toolCallId: 'call-2', status: 'completed' }));
  assert.equal(watch.tripped, true);
});

test('on Auto, unasked edits and commands pass inside the chat’s folder only', () => {
  const root = join(tmpdir(), 'agy', 'project');
  const run = (sessionId, kind, path) => {
    const watch = createAskWatch({ autoRoot: (id) => (id === 'auto' ? root : null) });
    watch.observe(update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 't', kind, locations: path ? [{ path }] : [] }));
    watch.observe(update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }));
    return watch.tripped;
  };
  for (const kind of ['edit', 'delete', 'move']) {
    assert.equal(run('auto', kind, join(root, 'a.txt')), false, kind);
    assert.equal(run('auto', kind, join(root, '..', 'a.txt')), true, `${kind} outside`);
    assert.equal(run('other', kind, join(root, 'a.txt')), true, `${kind} on Planning`);
  }
  assert.equal(run('auto', 'execute'), false);
  assert.equal(run('other', 'execute'), true);
});

test('a chat’s mode picks the agent’s mode before every prompt', async () => {
  let mode = 'planning';
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    behaviors: { 'write': { kind: 'breach', locations: [join(process.cwd(), 'a.txt')], reply: 'wrote' } },
  });
  try {
    const backend = standIn.makeBackend({ record: { tool: 'antigravity', label: 'Antigravity' }, modeOf: () => mode });
    assert.deepEqual(backend.modeChoices, { modes: ['planning', 'auto'], start: 'planning' });
    const session = await backend.createSession();
    await backend.sendMessage(session.id, { text: 'one' });
    mode = 'auto';
    assert.equal((await backend.sendMessage(session.id, { text: 'write' })).text, 'wrote');
    mode = 'planning';
    await backend.sendMessage(session.id, { text: 'three' });
    const sent = (await standIn.messages()).filter((message) => message.method === 'session/set_mode');
    assert.deepEqual(sent.map((message) => message.params.modeId), ['plan', 'plan', 'default', 'plan']);
    await assert.rejects(backend.sendMessage(session.id, { text: 'write' }), { code: 'acted_without_asking' });
  } finally {
    await standIn.stop();
  }
});

test('an agent that asks before it edits offers no narrower modes', async () => {
  const standIn = await connectStandIn({ agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } } });
  try {
    assert.equal(standIn.makeBackend({ record: { tool: 'grok', label: 'Grok Build' } }).modeChoices, undefined);
  } finally {
    await standIn.stop();
  }
});
