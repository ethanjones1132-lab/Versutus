import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createDesk } from '../core/work/desk.mjs';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const claudeChat = (id, folder = 'C:\\ws') => ({ id, backendId: 'claude-local', folder: { id: null, name: 'ws' }, cwd: folder, last_active: NOW / 1000 });
const codexChat = (id, minutesAgo) => ({ id, backendId: 'codex-local', folder: { id: null, name: 'ws' }, last_active: (NOW - minutesAgo * MIN) / 1000 });
const openChat = (id) => ({ id, backendId: 'opencode-local', folder: { id: null, name: 'ws' } });

test('Claude Code interactive and background rows map to working or open', async () => {
  const desk = createDesk({
    now: () => NOW,
    ownTurns: () => new Set(['own-id']),
    run: async (kind) => kind === 'claude' ? {
      ok: true,
      rows: [
        { sessionId: 'busy-1', kind: 'interactive', status: 'busy', cwd: 'C:\\ws' },
        { sessionId: 'wait-1', kind: 'interactive', status: 'waiting', cwd: 'C:\\ws' },
        { sessionId: 'idle-1', kind: 'interactive', status: 'idle', cwd: 'C:\\ws' },
        { sessionId: 'own-id', kind: 'interactive', status: 'busy', cwd: 'C:\\ws' },
        { sessionId: 'bg-work', kind: 'background', state: 'working', cwd: 'C:\\ws' },
        { sessionId: 'bg-blocked', kind: 'background', state: 'blocked', cwd: 'C:\\ws' },
        { sessionId: 'bg-done', kind: 'background', state: 'done', cwd: 'C:\\ws' },
        { sessionId: 'bg-failed', kind: 'background', state: 'failed', cwd: 'C:\\ws' },
        { sessionId: 'bg-stopped', kind: 'background', state: 'stopped', cwd: 'C:\\ws' },
      ],
    } : { ok: true, active: {} },
  });
  await desk.look({ fresh: true, chats: [
    claudeChat('busy-1'), claudeChat('wait-1'), claudeChat('idle-1'), claudeChat('own-id'),
    claudeChat('bg-work'), claudeChat('bg-blocked'), claudeChat('bg-done'), claudeChat('bg-failed'),
    claudeChat('bg-stopped'), claudeChat('absent'),
  ] });
  assert.equal(desk.stateOf('claude-local', claudeChat('busy-1')), 'working');
  assert.equal(desk.stateOf('claude-local', claudeChat('wait-1')), 'working');
  assert.equal(desk.stateOf('claude-local', claudeChat('idle-1')), 'open');
  assert.equal(desk.stateOf('claude-local', claudeChat('own-id')), null);
  assert.equal(desk.stateOf('claude-local', claudeChat('bg-work')), 'working');
  assert.equal(desk.stateOf('claude-local', claudeChat('bg-blocked')), 'working');
  assert.equal(desk.stateOf('claude-local', claudeChat('bg-done')), null);
  assert.equal(desk.stateOf('claude-local', claudeChat('bg-failed')), null);
  assert.equal(desk.stateOf('claude-local', claudeChat('bg-stopped')), null);
  assert.equal(desk.stateOf('claude-local', claudeChat('absent')), null);
});

test('a failed, timed-out or unparseable claude agents probe is maybe, never closed', async () => {
  for (const answer of [
    { ok: false, reason: 'timeout' },
    { ok: false, reason: 'exit 1' },
    { ok: true, rows: [{ cwd: 'C:\\ws', status: 'idle' }] },
  ]) {
    const desk = createDesk({
      now: () => NOW,
      run: async (kind) => kind === 'claude' ? answer : { ok: true, active: {} },
    });
    await desk.look({ fresh: true, chats: [claudeChat('any')] });
    assert.equal(desk.stateOf('claude-local', claudeChat('any')), 'maybe');
  }
  // A malformed row in one folder only makes that folder maybe.
  const desk = createDesk({
    now: () => NOW,
    run: async (kind) => kind === 'claude' ? {
      ok: true,
      rows: [{ cwd: 'C:\\ws\\orchard', status: 'idle' }, { sessionId: 'idle-1', kind: 'interactive', status: 'idle', cwd: 'C:\\ws' }],
    } : { ok: true, active: {} },
  });
  await desk.look({ fresh: true, chats: [claudeChat('any', 'C:\\ws'), claudeChat('other', 'C:\\ws\\orchard')] });
  assert.equal(desk.stateOf('claude-local', claudeChat('any', 'C:\\ws')), null);
  assert.equal(desk.stateOf('claude-local', claudeChat('other', 'C:\\ws\\orchard')), 'maybe');
});

test('Codex changed in the last 30 minutes by something other than the phone is maybe', async () => {
  const desk = createDesk({
    now: () => NOW,
    ownTurns: () => new Set(['from-phone']),
    run: async () => ({ ok: true, active: {} }),
  });
  await desk.look({ fresh: true, chats: [codexChat('recent', 29), codexChat('old', 31), codexChat('from-phone', 1)] });
  assert.equal(desk.stateOf('codex-local', codexChat('recent', 29)), 'maybe');
  assert.equal(desk.stateOf('codex-local', codexChat('old', 31)), null);
  assert.equal(desk.stateOf('codex-local', codexChat('from-phone', 1)), null);
});

test('OpenCode active sessions are working unless the Gate started that turn', async () => {
  const desk = createDesk({
    now: () => NOW,
    ownTurns: () => new Set(['gate-turn']),
    run: async (kind) => kind === 'opencode' ? { ok: true, active: { 'desk-turn': { type: 'running' }, 'gate-turn': { type: 'running' } } } : { ok: true, rows: [] },
  });
  await desk.look({ fresh: true, chats: [openChat('desk-turn'), openChat('gate-turn')] });
  assert.equal(desk.stateOf('opencode-local', openChat('desk-turn')), 'working');
  assert.equal(desk.stateOf('opencode-local', openChat('gate-turn')), null);
});

test('a list reuses the claude probe for five seconds, and fresh asks again', async () => {
  let calls = 0;
  const desk = createDesk({
    now: () => NOW,
    run: async (kind) => {
      if (kind === 'claude') calls += 1;
      return { ok: true, rows: [{ sessionId: 's1', kind: 'interactive', status: 'idle', cwd: 'C:\\ws' }], active: {} };
    },
  });
  await desk.look({ chats: [claudeChat('s1')] });
  await desk.look({ chats: [claudeChat('s1')] });
  assert.equal(calls, 1);
  await desk.look({ fresh: true, chats: [claudeChat('s1')] });
  assert.equal(calls, 2);
});
