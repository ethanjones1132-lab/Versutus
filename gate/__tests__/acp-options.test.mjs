import { test } from 'node:test';
import assert from 'node:assert/strict';

import { connectStandIn } from './fixtures/acp-stand-in-harness.mjs';

const OPTIONS = [
  {
    id: 'model',
    category: 'model',
    label: 'Model',
    options: [
      { value: 'grok-4.7', name: 'Grok 4.7', description: 'Default' },
      { value: 'grok-4.7-fast', name: 'Grok 4.7 Fast', description: '2x the price' },
    ],
  },
  {
    id: 'reasoning',
    category: 'thought_level',
    label: 'Effort',
    options: [
      { value: 'low', name: 'Low' },
      { value: 'high', name: 'High' },
    ],
  },
];

const CONFIG = {
  agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
  configOptions: OPTIONS,
};

test('models and efforts come from the agent with its own descriptions', async () => {
  const standIn = await connectStandIn(CONFIG);
  try {
    assert.deepEqual((await standIn.backend.listModels()).map((model) => [model.modelId, model.label, model.description]),
      [
        ['grok-4.7', 'Grok 4.7', 'Default'],
        ['grok-4.7-fast', 'Grok 4.7 Fast', '2x the price'],
      ]);
    assert.deepEqual((await standIn.backend.listEfforts()).map((effort) => effort.id), ['low', 'high']);
    // The model list is headed by this name; without one the phone shows the id.
    for (const model of await standIn.backend.listModels()) {
      assert.ok(model.provider && !model.provider.startsWith('acp:'), `no name on ${model.modelId}`);
    }
  } finally {
    await standIn.stop();
  }
});

test('only changed options are sent before the prompt, and the session remembers its own model', async () => {
  const standIn = await connectStandIn(CONFIG);
  try {
    const first = await standIn.backend.createSession();
    const second = await standIn.backend.createSession();
    await standIn.backend.sendMessage(first.id, { text: 'one', model: 'grok-4.7-fast', effort: 'high' });
    await standIn.backend.sendMessage(first.id, { text: 'two', model: 'grok-4.7-fast', effort: 'high' });
    await standIn.backend.sendMessage(second.id, { text: 'three', model: 'grok-4.7', effort: 'low' });
    const log = await standIn.messages();
    const sets = log.filter((message) => message.method === 'session/set_config_option');
    assert.deepEqual(sets.map((message) => [message.params.sessionId, message.params.configId, message.params.value.value]), [
      [first.id, 'model', 'grok-4.7-fast'],
      [first.id, 'reasoning', 'high'],
      [second.id, 'model', 'grok-4.7'],
      [second.id, 'reasoning', 'low'],
    ]);
    const promptOrder = log.findIndex((message) => message.method === 'session/prompt');
    const firstSet = log.findIndex((message) => message.method === 'session/set_config_option');
    assert.ok(firstSet < promptOrder);
    const rows = await standIn.backend.listSessions();
    assert.equal(rows.find((row) => row.id === first.id).model, 'grok-4.7-fast');
    assert.equal(rows.find((row) => row.id === second.id).model, 'grok-4.7');
  } finally {
    await standIn.stop();
  }
});

test('a model the agent no longer offers is skipped and the turn says so', async () => {
  const standIn = await connectStandIn(CONFIG);
  try {
    const session = await standIn.backend.createSession();
    const result = await standIn.backend.sendMessage(session.id, { text: 'hi', model: 'retired-model' });
    assert.equal(result.modelFellBack, true);
    const sets = (await standIn.messages()).filter((message) => message.method === 'session/set_config_option');
    assert.equal(sets.length, 0);
  } finally {
    await standIn.stop();
  }
});

test('an option the agent does not offer is never sent', async () => {
  const standIn = await connectStandIn(CONFIG);
  try {
    const session = await standIn.backend.createSession();
    await standIn.backend.sendMessage(session.id, { text: 'hi', model: 'grok-4.7', effort: 'nonexistent' });
    assert.deepEqual((await standIn.messages()).filter((message) => message.method === 'session/set_config_option')
      .map((message) => message.params.configId), ['model']);
  } finally {
    await standIn.stop();
  }
});

test('a config option that fails stops the turn before the prompt', async () => {
  const standIn = await connectStandIn({ ...CONFIG, configOptionError: true });
  try {
    const session = await standIn.backend.createSession();
    await assert.rejects(standIn.backend.sendMessage(session.id, { text: 'hi', model: 'grok-4.7' }), /config option refused/);
    assert.equal((await standIn.messages()).some((message) => message.method === 'session/prompt'), false);
  } finally {
    await standIn.stop();
  }
});

test('before any options, one empty chat is opened and reused as the next new chat', async () => {
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: false } },
    sessionNewOptions: OPTIONS,
  });
  try {
    assert.deepEqual((await standIn.backend.listModels()).map((model) => model.modelId), ['grok-4.7', 'grok-4.7-fast']);
    const session = await standIn.backend.createSession();
    const rows = await standIn.backend.listSessions();
    assert.deepEqual(rows.map((row) => row.id), [session.id]);
    assert.equal((await standIn.messages()).filter((message) => message.method === 'session/new').length, 1);
  } finally {
    await standIn.stop();
  }
});

test('newest session/load answer wins when the agent renames its models', async () => {
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: true, sessionCapabilities: { list: true } },
    configOptions: OPTIONS,
    sessions: [{ sessionId: 'old-1', cwd: process.cwd(), messages: [{ role: 'user', text: 'hi' }] }],
  });
  try {
    await standIn.backend.listMessages('old-1');
    assert.deepEqual((await standIn.backend.listModels()).map((model) => model.modelId), ['grok-4.7', 'grok-4.7-fast']);
  } finally {
    await standIn.stop();
  }
});

test('the empty chat opened to read the options is not listed until it is used', async () => {
  const standIn = await connectStandIn({
    agentCapabilities: { loadSession: false, sessionCapabilities: { list: {} } },
    sessionNewOptions: OPTIONS,
  });
  try {
    await standIn.backend.listModels();
    assert.deepEqual(await standIn.backend.listSessions(), []);
    const session = await standIn.backend.createSession();
    assert.deepEqual((await standIn.backend.listSessions()).map((row) => row.id), [session.id]);
  } finally {
    await standIn.stop();
  }
});
