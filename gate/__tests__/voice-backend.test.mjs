import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runVoiceTurn } from '../core/server.mjs';
import { resolveVoiceBackend } from '../core/voice/voice-backend.mjs';

// The order a typical Gate lists its environments in: Claude Code first.
function manager() {
  const backends = {
    'claude-local': { id: 'claude-local', sendMessage: async () => ({}) },
    'hermes-local': {
      id: 'hermes-local',
      sendMessage: async () => ({}),
      sendMessageStreaming: async () => null,
      forBot: async (botId) => ({ id: `hermes-local:${botId}` }),
    },
  };
  return {
    list: async () => Object.keys(backends).map((id) => ({ id })),
    get: async (id) => {
      if (!backends[id]) throw new Error(`unknown backend ${id}`);
      return backends[id];
    },
  };
}

test('an unscoped thread speaks to the streaming chat backend, not the first listed one', async () => {
  // 2026-09-19: every spoken turn on a Hermes thread went to Claude Code.
  const backend = await resolveVoiceBackend(manager(), { kind: 'configurable', sessionId: 's1' });
  assert.equal(backend.id, 'hermes-local');
});

test('an explicit backendId still wins', async () => {
  const backend = await resolveVoiceBackend(manager(), { sessionId: 's1', backendId: 'claude-local' });
  assert.equal(backend.id, 'claude-local');
});

test('a Bot thread resolves through the environment that owns Bots', async () => {
  const backend = await resolveVoiceBackend(manager(), { sessionId: 's1', botId: 'anvil' });
  assert.equal(backend.id, 'hermes-local:anvil');
});

test('a Gate with no streaming chat backend falls back to the first listed one', async () => {
  const only = {
    list: async () => [{ id: 'claude-local' }],
    get: async () => ({ id: 'claude-local', sendMessage: async () => ({}) }),
  };
  const backend = await resolveVoiceBackend(only, { sessionId: 's1' });
  assert.equal(backend.id, 'claude-local');
});

test('a Gate with no backends answers null', async () => {
  const none = { list: async () => [], get: async () => null };
  assert.equal(await resolveVoiceBackend(none, { sessionId: 's1' }), null);
});

// ─── VS-217: a Bot is never answered by an environment that does not own it ──
// A Bot names its environment (ADR 0016). The typed path refuses when no
// environment accepts the Bot; the spoken path used to fall through to the
// first-listed environment, which on a typical Gate is Claude Code — a backend
// with no Bots at all — so the call was answered by the wrong one.

/** Claude Code first (no Bots), Hermes second (owns Bots, answers the roster). */
function twoEnvironments({ forBot }) {
  const sent = [];
  const claude = {
    id: 'claude-local',
    async sendMessage() { sent.push('claude-local'); return { text: 'answered by the wrong backend' }; },
  };
  const hermes = {
    id: 'hermes-local',
    async sendMessage() { sent.push('hermes-local'); return { text: 'answered by the wrong backend' }; },
    async sendMessageStreaming() { sent.push('hermes-local'); return null; },
    forBot,
  };
  return {
    sent,
    manager: {
      list: async () => [{ id: 'claude-local' }, { id: 'hermes-local' }],
      get: async (id) => (id === 'claude-local' ? claude : hermes),
    },
  };
}

const unknownBot = async (botId) => {
  throw Object.assign(new Error(`unknown bot "${botId}"`), { code: 'unknown_bot', status: 404 });
};

test('a Bot no environment accepts is refused, never answered by a foreign backend', async () => {
  const { manager, sent } = twoEnvironments({ forBot: unknownBot });

  assert.equal(
    await resolveVoiceBackend(manager, { sessionId: 's1', botId: 'ghost' }),
    null,
    'no owner is a refusal, not the first-listed backend',
  );
  await assert.rejects(
    () => runVoiceTurn(manager, { thread: { sessionId: 's1', botId: 'ghost' } }, 'hello', {}),
    (error) => error?.code === 'no_voice_backend',
    'the turn refuses instead of running somewhere else',
  );
  assert.deepEqual(sent, [], 'no environment was asked to answer for a Bot it does not own');
});

test('a Bot its owner cannot route is that owner\'s refusal, not a sibling\'s turn', async () => {
  // The Bot exists on Hermes but has no listen key. Typed answer: 409
  // bot_not_routable from Hermes. Trying Claude Code instead would hide an
  // unhealthy owner behind a backend that cannot own the Bot at all.
  const { manager, sent } = twoEnvironments({
    forBot: async () => {
      throw Object.assign(new Error('Bot has no listen key'), { code: 'bot_not_routable', status: 409 });
    },
  });

  await assert.rejects(
    () => resolveVoiceBackend(manager, { sessionId: 's1', botId: 'silent' }),
    (error) => error?.code === 'no_voice_backend'
      && error.reason === 'bot_not_routable'
      && /hermes-local owns Bot "silent" but could not route to it: Bot has no listen key/.test(error.message),
  );
  assert.deepEqual(sent, [], 'an unroutable Bot does not become another environment\'s turn');
});

test('an environment that cannot have Bots is not attached to answer for one', async () => {
  const { manager, sent } = twoEnvironments({ forBot: unknownBot });
  const attached = [];
  const get = manager.get;
  manager.get = async (id) => { attached.push(id); return get(id); };
  manager.methodsOf = async (id) => new Set(
    id === 'hermes-local' ? ['sendMessage', 'forBot'] : ['sendMessage'],
  );

  assert.equal(await resolveVoiceBackend(manager, { sessionId: 's1', botId: 'ghost' }), null);
  assert.deepEqual(attached, ['hermes-local'], 'Claude Code was never started just to be asked about a Bot');
  assert.deepEqual(sent, []);
});
