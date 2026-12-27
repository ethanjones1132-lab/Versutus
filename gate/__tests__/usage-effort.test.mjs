import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { createClaudeCodeBackend } from '../core/cli-environments/backends/claude-code.mjs';
import { createCodexBackend } from '../core/cli-environments/backends/codex.mjs';
import { createHermesBackend } from '../core/cli-environments/backends/hermes.mjs';
import { createOpenCodeBackend } from '../core/cli-environments/backends/opencode.mjs';
import { describeTurnFailure } from '../core/voice/turn-failure.mjs';

const SESSION_ID = '11111111-2222-4333-8444-555555555555';

function codexRpc(handlers) {
  const calls = [];
  const subscribers = new Set();
  const rpc = {
    request(method, params) {
      calls.push({ method, params });
      const handler = handlers[method];
      const result = typeof handler === 'function' ? handler(params) : handler;
      return Promise.resolve(result ?? {});
    },
  };
  const backend = createCodexBackend({
    rpc,
    cwd: 'C:\\ws',
    subscribe: (handler) => {
      subscribers.add(handler);
      return () => subscribers.delete(handler);
    },
  });
  return { calls, backend, subscribers };
}

function completeCodex(subscribers, threadId = 'th_1') {
  setTimeout(() => {
    for (const handler of subscribers) {
      handler({ method: 'turn/completed', params: { threadId } });
    }
  }, 1);
}

test('Codex lists reasoning efforts and sends one only when the turn names it', async () => {
  const listed = codexRpc({
    'model/list': {
      models: [
        {
          id: 'gpt-5.6',
          displayName: 'GPT-5.6',
          defaultReasoningEffort: 'medium',
          supportedReasoningEfforts: [
            { reasoningEffort: 'low' },
            { reasoningEffort: 'medium' },
            { reasoningEffort: 'high' },
          ],
        },
        { id: 'gpt-5.6-fast', displayName: 'Fast' },
      ],
    },
  });
  const models = await listed.backend.listModels();
  assert.deepEqual(models[0].efforts, ['low', 'medium', 'high']);
  assert.equal(models[0].defaultEffort, 'medium');
  assert.equal(Object.hasOwn(models[1], 'efforts'), false);
  assert.equal(Object.hasOwn(models[1], 'defaultEffort'), false);

  const sent = codexRpc({
    'turn/start': () => {
      completeCodex(sent.subscribers);
      return { turnId: 'tu_1' };
    },
  });
  await sent.backend.sendMessage('th_1', { text: 'hi', model: { modelId: 'gpt-5.6' }, effort: 'high' });
  assert.equal(sent.calls[0].params.effort, 'high');
  assert.equal(sent.calls[0].params.model, 'gpt-5.6');

  const plain = codexRpc({
    'turn/start': () => {
      completeCodex(plain.subscribers);
      return { turnId: 'tu_2' };
    },
  });
  await plain.backend.sendMessage('th_1', { text: 'hi', model: { modelId: 'gpt-5.6' } });
  assert.equal(Object.hasOwn(plain.calls[0].params, 'effort'), false);
});

function claudeChild(lines) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { write() { return true; } };
  child.kill = () => { child.emit('close', 0); };
  child.pid = 4242;
  setImmediate(() => {
    for (const line of lines) child.stdout.emit('data', `${JSON.stringify(line)}\n`);
    child.emit('close', 0);
  });
  return child;
}

test('Claude lists effort levels from initialize and passes --effort only when named', async () => {
  const { home } = await import('node:fs/promises').then(async (fs) => {
    const { mkdtemp } = fs;
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'usage-effort-'));
    return { home: dir };
  });
  const backend = createClaudeCodeBackend({
    claudeHome: home,
    cwd: home,
    executablePath: 'claude.exe',
    readEffortLevels: async () => ([
      { id: 'claude-sonnet-4-5', supportedEffortLevels: ['low', 'high'], defaultEffortLevel: 'low' },
      { id: 'claude-opus-4-5', supportedEffortLevels: ['medium'] },
    ]),
  });
  const models = await backend.listModels();
  const sonnet = models.find((model) => model.id === 'sonnet');
  const haiku = models.find((model) => model.id === 'haiku');
  assert.deepEqual(sonnet.efforts, ['low', 'high']);
  assert.equal(sonnet.defaultEffort, 'low');
  assert.deepEqual(models.find((model) => model.id === 'opus').efforts, ['medium']);
  assert.equal(Object.hasOwn(haiku, 'efforts'), false);

  let args = null;
  const sending = createClaudeCodeBackend({
    claudeHome: home,
    cwd: home,
    executablePath: 'claude.exe',
    jobFactory: () => ({ add() {}, remove() {}, async terminate() {} }),
    spawnImpl: (_command, argv) => {
      args = argv;
      return claudeChild([{ type: 'result', subtype: 'success', result: 'ok' }]);
    },
  });
  await sending.sendMessage(SESSION_ID, { text: 'hi', model: { modelId: 'sonnet' }, effort: 'high' });
  assert.equal(args[args.indexOf('--effort') + 1], 'high');
  assert.equal(args.at(-1), 'hi');

  args = null;
  await sending.sendMessage(SESSION_ID, { text: 'hi', model: { modelId: 'sonnet' } });
  assert.equal(args.includes('--effort'), false);
});

test('Claude initialize is the only control request used to read effort levels', async () => {
  const { readClaudeEffortCatalog } = await import('../core/usage/claude-plan.mjs');
  const written = [];
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = {
    write(line) {
      written.push(JSON.parse(line));
      const message = written.at(-1);
      setImmediate(() => child.stdout.emit('data', `${JSON.stringify({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: message.request_id,
          response: { models: [{ id: 'claude-haiku', supportedEffortLevels: ['low'] }] },
        },
      })}\n`));
      return true;
    },
  };
  child.pid = 5151;
  child.kill = () => { child.kills = (child.kills ?? 0) + 1; child.emit('exit', 0); };
  const models = await readClaudeEffortCatalog({
    executable: 'C:\\claude.exe',
    parentEnv: { PATH: 'C:\\Windows', ANTHROPIC_API_KEY: 'sk-no' },
    platform: 'win32',
    spawnImpl: (command, args, options) => {
      child.command = command;
      child.args = args;
      child.env = options.env;
      return child;
    },
    jobFactory: () => ({ add() {}, async terminate() { child.kill(); } }),
  });
  assert.equal(written.length, 1);
  assert.equal(written[0].request.subtype, 'initialize');
  assert.equal(written.some((line) => line.type === 'user'), false);
  assert.deepEqual(models, [{ id: 'claude-haiku', supportedEffortLevels: ['low'] }]);
  assert.equal(Object.hasOwn(child.env, 'ANTHROPIC_API_KEY'), false);
  assert.equal(child.kills > 0, true);
});

function openCodeFetch(routes) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init = {}) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '');
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ path, method: init.method ?? 'GET', body });
      const handler = routes[`${init.method ?? 'GET'} ${path}`] ?? routes[path];
      if (!handler) return { ok: false, status: 404, async text() { return 'not found'; } };
      const value = typeof handler === 'function' ? handler() : handler;
      return {
        ok: true,
        status: 200,
        async json() { return value; },
        async text() { return JSON.stringify(value); },
      };
    },
  };
}

test('OpenCode lists variant keys and sends variant only when the turn names an effort', async () => {
  const listed = openCodeFetch({
    'GET /session': [],
    'GET /config/providers': {
      providers: [{
        id: 'opencode-go',
        name: 'OpenCode Go',
        models: {
          'gpt-5.6': { variants: { low: {}, high: {}, max: {} }, defaultVariant: 'high' },
          plain: {},
        },
      }],
    },
  });
  const backend = createOpenCodeBackend({ baseUrl: 'http://127.0.0.1:4096', fetchImpl: listed.fetchImpl });
  const models = await backend.listModels();
  const named = models.find((model) => model.modelId === 'gpt-5.6');
  assert.deepEqual(named.efforts, ['low', 'high', 'max']);
  assert.equal(named.defaultEffort, 'high');
  assert.equal(Object.hasOwn(models.find((model) => model.modelId === 'plain'), 'efforts'), false);

  const sent = openCodeFetch({
    'POST /session/ses_abc/message': {
      info: { id: 'msg_9', role: 'assistant', time: { created: 5 } },
      parts: [{ type: 'text', text: 'ok' }],
    },
  });
  const sender = createOpenCodeBackend({ baseUrl: 'http://127.0.0.1:4096', fetchImpl: sent.fetchImpl });
  await sender.sendMessage('ses_abc', {
    text: 'hi',
    model: { providerId: 'opencode-go', modelId: 'gpt-5.6' },
    effort: 'max',
  });
  const posted = sent.calls.find((call) => call.path === '/session/ses_abc/message');
  assert.equal(posted.body.variant, 'max');
  assert.deepEqual(posted.body.model, { providerID: 'opencode-go', modelID: 'gpt-5.6' });

  const plain = openCodeFetch({
    'POST /session/ses_abc/message': {
      info: { id: 'msg_9', role: 'assistant', time: { created: 5 } },
      parts: [{ type: 'text', text: 'ok' }],
    },
  });
  const plainSender = createOpenCodeBackend({ baseUrl: 'http://127.0.0.1:4096', fetchImpl: plain.fetchImpl });
  await plainSender.sendMessage('ses_abc', {
    text: 'hi',
    model: { providerId: 'opencode-go', modelId: 'gpt-5.6' },
  });
  const plainBody = plain.calls.find((call) => call.path === '/session/ses_abc/message').body;
  assert.equal(Object.hasOwn(plainBody, 'variant'), false);
});

test('Hermes names efforts only when the catalog does, and sends reasoning_effort only then', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body });
    if (String(url).endsWith('/api/model/options')) {
      const catalog = {
        providers: [{
          slug: 'openai',
          name: 'OpenAI',
          authenticated: true,
          models: [
            'plain-model',
            { id: 'gpt-5.6', reasoning_efforts: ['low', 'high'], default_reasoning_effort: 'low' },
          ],
        }],
      };
      return {
        ok: true,
        status: 200,
        async json() { return catalog; },
        async text() { return JSON.stringify(catalog); },
      };
    }
    const chat = { status: 'ok', message: { id: 'm', role: 'assistant', content: 'ok' } };
    return {
      ok: true,
      status: 200,
      async json() { return chat; },
      async text() { return JSON.stringify(chat); },
    };
  };
  const hermes = createHermesBackend({ baseUrl: 'http://h:8642', apiKey: 'k', fetchImpl });
  const models = await hermes.listModels();
  const named = models.find((model) => model.modelId === 'gpt-5.6');
  const plain = models.find((model) => model.modelId === 'plain-model');
  assert.deepEqual(named.efforts, ['low', 'high']);
  assert.equal(named.defaultEffort, 'low');
  assert.equal(plain.id, 'openai/plain-model');
  assert.equal(Object.hasOwn(plain, 'efforts'), false);

  calls.length = 0;
  await hermes.sendMessage('ses_1', { text: 'hi', model: { providerId: 'openai', modelId: 'gpt-5.6' }, effort: 'high' });
  assert.equal(calls[0].body.model_options.reasoning_effort, 'high');
  assert.equal(calls[0].body.model, 'gpt-5.6');

  calls.length = 0;
  await hermes.sendMessage('ses_1', { text: 'hi', model: { providerId: 'openai', modelId: 'plain-model' } });
  assert.equal(Object.hasOwn(calls[0].body, 'model_options'), false);

  calls.length = 0;
  await hermes.sendMessageStreaming('ses_1', { text: 'hi', model: { providerId: 'openai', modelId: 'gpt-5.6' }, effort: 'low' });
  assert.equal(calls[0].body.model_options.reasoning_effort, 'low');
  calls.length = 0;
  await hermes.sendMessageStreaming('ses_1', { text: 'hi', model: { providerId: 'openai', modelId: 'gpt-5.6' } });
  assert.equal(Object.hasOwn(calls[0].body, 'model_options'), false);
});

test('an effort is refused in a plain sentence unless that model lists it', async () => {
  const { assertKnownEffort } = await import('../core/usage/effort.mjs');
  const models = [{ providerId: 'openai', modelId: 'gpt-5.6', efforts: ['low', 'high'] }];
  assert.equal(assertKnownEffort(models, { providerId: 'openai', modelId: 'gpt-5.6' }, 'high'), 'high');
  assert.equal(assertKnownEffort(models, { modelId: 'gpt-5.6' }, undefined), undefined);
  assert.throws(
    () => assertKnownEffort(models, { modelId: 'gpt-5.6' }, 'max'),
    (error) => error.status === 400 && error.message === 'This model has no effort called ‘max’.',
  );
  assert.throws(
    () => assertKnownEffort([{ modelId: 'plain' }], { modelId: 'plain' }, 'low'),
    (error) => error.status === 400 && error.message === 'This model does not take an effort.',
  );
});

test('a spent plan keeps backend_quota and gains planId and resetsAt when known', () => {
  const spent = describeTurnFailure(
    Object.assign(new Error("codex: You've hit your usage limit. Try again at 3:12 PM."), {
      resetsAt: '2026-12-24T20:12:00.000Z',
    }),
    { backend: 'codex-local' },
  );
  assert.equal(spent.code, 'backend_quota');
  assert.equal(spent.planId, 'chatgpt');
  assert.equal(spent.resetsAt, '2026-12-24T20:12:00.000Z');

  const claude = describeTurnFailure(new Error('claude-code: usage limit reached'), { backend: 'claude-code' });
  assert.equal(claude.code, 'backend_quota');
  assert.equal(claude.planId, 'claude');
  assert.equal(Object.hasOwn(claude, 'resetsAt'), false);

  const named = describeTurnFailure(
    Object.assign(new Error('opencode: rate limit exceeded; resets in 2 hours'), { planId: 'opencode-go' }),
    { backend: 'opencode' },
  );
  assert.equal(named.code, 'backend_quota');
  assert.equal(named.planId, 'opencode-go');

  for (const [environment, plan] of [['grok-local', 'grok'], ['antigravity-local', 'antigravity']]) {
    const failure = describeTurnFailure(new Error('usage limit reached'), { backend: environment });
    assert.equal(failure.code, 'backend_quota');
    assert.equal(failure.planId, plan);
  }

  const slow = describeTurnFailure(Object.assign(new Error('slow down'), { status: 429 }), { backend: 'codex' });
  assert.deepEqual(slow, { code: 'backend_rate_limited', message: 'Codex is rate limited right now.' });
});
