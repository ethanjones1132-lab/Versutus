import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, copyFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createGate } from '../core/server.mjs';
import { decodeBackendRunHandle } from '../core/cli-environments/backend-run-handle.mjs';

// A Gate usually fronts several CLI environments, and only one of them —
// Hermes — knows what a Bot is. The route that answers "give me this Bot's
// sessions" must therefore pick the environment by capability whenever the
// caller names none, exactly as /v1/bots and /v1/runs already do. Resolving
// to whichever environment happens to sort first answered every Bot request
// with 501 "This backend does not implement bots" on a Gate that had Bots.

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));
const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const session = (id, source) => ({
  id, source, user_id: null, model: null, title: 'Session',
  started_at: 1, ended_at: null, end_reason: null, message_count: 0, tool_call_count: 0,
  input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0,
  reasoning_tokens: 0, estimated_cost_usd: null, actual_cost_usd: null, api_call_count: 0,
  parent_session_id: null, last_active: 1, preview: null, has_system_prompt: false,
  has_model_config: false,
});

function runBackend(calls, scope) {
  return {
    async startRun(prompt, options) {
      calls.push({ action: 'start', scope, prompt, options });
      return { run_id: 'shared-run', status: 'running' };
    },
    async getRunStatus(id) {
      calls.push({ action: 'status', scope, id });
      return { run_id: id, status: 'completed', result: scope };
    },
    async runEvents(id) {
      calls.push({ action: 'events', scope, id });
      return new Response(`data: ${JSON.stringify({ type: 'run.completed', data: { text: scope } })}\n\n`);
    },
    async stopRun(id) { calls.push({ action: 'stop', scope, id }); },
    async replyApproval(id, decision) { calls.push({ action: 'approval', scope, id, decision }); },
  };
}

/** A backend with no idea what a Bot is — Claude Code, Codex, OpenCode. */
function plainBackend(calls = []) {
  return {
    async listSessions(limit) { calls.push(`plainListSessions:${limit}`); return [session('plain_1', 'plaincli')]; },
    async createSession() { return session('plain_new', 'plaincli'); },
    async deleteSession() {},
    async listMessages() { return [{ id: 'p1', role: 'user', content: [{ type: 'text', text: 'plain' }], timestamp: 1 }]; },
    async sendMessage() { return { text: '', message: null }; },
    async listModels() { return []; },
    async abort() {},
    async replyApproval() {},
    async streamEvents() {},
    async getBot({ id } = {}) { throw Object.assign(new Error(`unknown bot "${id}"`), { code: 'unknown_bot', status: 404 }); },
    async getBotMemory({ id } = {}) { throw Object.assign(new Error(`unknown bot "${id}"`), { code: 'unknown_bot', status: 404 }); },
    ...runBackend(calls, 'configurable'),
  };
}

/** A Hermes-shaped backend: it inventories Bots and can scope itself to one. */
function botsBackend(calls, reads = {}) {
  const forBot = (botId) => ({
    async listSessions(limit) {
      calls.push(`listSessions:${botId}:${limit}`);
      if (reads.listSessions) return reads.listSessions(botId, limit);
      return [session('bot_1', 'api_server')];
    },
    async createSession(input) {
      calls.push(`createSession:${botId}`);
      if (input?.title === 'Taken') {
        const error = new Error('hermes: Title already in use by session api_1');
        error.status = 400;
        throw error;
      }
      return { ...session('bot_new', 'api_server'), title: input?.title ?? null };
    },
    async deleteSession() {},
    async listMessages(id) {
      calls.push(`listMessages:${botId}:${id}`);
      if (reads.listMessages) return reads.listMessages(botId, id);
      return [];
    },
    async sendMessage(id, input) {
      calls.push(`sendMessage:${botId}`);
      return { text: 'ok', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] }, runtime: { model: input?.model?.modelId } };
    },
    async listModels() { return []; },
    async abort() {},
    async replyApproval() {},
    async streamEvents() {},
    ...runBackend(calls, botId),
  });
  return {
    ...plainBackend(calls),
    async getBot({ id } = {}) { return { id, soul: `soul of ${id}` }; },
    async getBotMemory({ id } = {}) { return { id, files: [] }; },
    async listBots() { calls.push('listBots'); return { object: 'list', data: [{ id: 'default', displayName: 'default', routable: true }] }; },
    async forBot(botId) {
      if (botId === 'offline') {
        throw Object.assign(new Error('Bot has no listen key'), { code: 'bot_not_routable' });
      }
      if (botId !== 'default' && botId !== 'rook') {
        const error = new Error(`unknown bot "${botId}"`);
        error.code = 'unknown_bot';
        throw error;
      }
      return forBot(botId);
    },
  };
}

function registryFor(calls, reads) {
  const make = (adapterId, capabilities, backend) => ({
    adapterId,
    adapterRevision: '1',
    supportedCliVersions: '1.x',
    protocolVersions: { acp: '1' },
    capabilities,
    server: { defaultPort: 1, healthPath: '/', args: () => [], portFromOutput: () => null },
    async probe() { return { state: 'ready', cliVersion: '1.0.0', protocol: 'acp' }; },
    createBackend: () => backend,
  });
  const adapters = [
    make('plaincli', ['sessions', 'tools', 'models'], plainBackend(calls)),
    make('botscli', ['sessions', 'tools', 'models', 'bots'], botsBackend(calls, reads)),
  ];
  return {
    get(id) {
      const found = adapters.find((adapter) => adapter.adapterId === id);
      if (!found) throw new Error(`unknown CLI adapter "${id}"`);
      return found;
    },
    list() { return adapters; },
  };
}

async function environmentFile(gateHome, id, adapterId) {
  await writeFile(join(gateHome, 'config', 'environments', `${id}.json`), JSON.stringify({
    schemaVersion: 1, kind: 'cli-environment', id, label: id,
    adapterId, executable: { path: 'C:\\stub.exe' }, protocolPreference: ['acp'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' }, providerRefs: [],
    workspacePolicy: { roots: ['C:\\ws'], defaultRoot: 'C:\\ws', defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 },
    enabled: true,
  }), 'utf8');
}

async function makeGate(reads) {
  const calls = [];
  const root = await mkdtemp(join(tmpdir(), 'gate-botres-'));
  roots.push(root);
  const gateHome = join(root, '.gate-home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  await mkdir(join(gateHome, 'config', 'environments'), { recursive: true });
  // "aaa" sorts first on purpose: it is the environment the old code always
  // picked, and the one that cannot serve a Bot.
  await environmentFile(gateHome, 'aaa-plain', 'plaincli');
  await environmentFile(gateHome, 'zzz-bots', 'botscli');

  const gate = await createGate({
    root,
    port: 0,
    gateHome,
    environmentRegistry: registryFor(calls, reads),
    backendServerFactory: () => ({
      ensureRunning: async () => ({ baseUrl: 'http://127.0.0.1:1', attached: true }),
      stop: async () => {},
      isOwned: () => false,
    }),
  });
  return { gate, calls };
}

const auth = (gate) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${gate.token}` });
const base = (gate) => `http://127.0.0.1:${gate.port}`;

test('a Bot\'s sessions resolve to the environment that has Bots, not the first one', async () => {
  const { gate, calls } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?bot=default&limit=20`, { headers: auth(gate) });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data[0].id, 'bot_1');
    assert.ok(calls.some((entry) => entry.startsWith('listSessions:default')));
  } finally {
    await gate.close();
  }
});

test('a Bot\'s history resolves the same way', async () => {
  const { gate, calls } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/sessions/bot_1/messages?bot=default&limit=20`, { headers: auth(gate) });
    assert.equal(response.status, 200);
    assert.ok(calls.includes('listMessages:default:bot_1'));
  } finally {
    await gate.close();
  }
});

test('creating a Bot session resolves the same way', async () => {
  const { gate, calls } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?bot=default`, {
      method: 'POST',
      headers: auth(gate),
      body: JSON.stringify({ title: 'Bot Chat' }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.id, 'bot_new');
    assert.ok(calls.includes('createSession:default'));
  } finally {
    await gate.close();
  }
});

test('naming an environment that cannot serve Bots is still refused, not silently rerouted', async () => {
  // An explicit pin stays a pin: a caller that says "this environment" must
  // hear that it cannot do the job rather than have the Gate quietly answer
  // from somewhere else.
  const { gate } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?bot=default&backendId=aaa-plain`, { headers: auth(gate) });
    assert.equal(response.status, 501);
    const body = await response.json();
    assert.match(body.error.message, /does not implement bots/i);
  } finally {
    await gate.close();
  }
});

test('a plain conversation still uses the first environment when no Bot is named', async () => {
  const { gate } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?limit=20`, { headers: auth(gate) });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data[0].id, 'plain_1', 'no bot named means no capability steering');
  } finally {
    await gate.close();
  }
});

test('an unknown Bot is a 404 from the environment that actually has Bots', async () => {
  const { gate } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?bot=nobody`, { headers: auth(gate) });
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.equal(body.error.code, 'unknown_bot');
  } finally {
    await gate.close();
  }
});

test('a failing Bot session read names the Bot instead of hiding behind a generic error', async () => {
  const { gate } = await makeGate({ listSessions: () => { throw Object.assign(new Error('hermes: sessions API HTTP 503'), { status: 503 }); } });
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?bot=rook&limit=20`, { headers: auth(gate) });
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.error.code, 'bot_read_failed');
    assert.match(body.error.message, /Bot rook/);
    assert.match(body.error.message, /HTTP 503/);
  } finally {
    await gate.close();
  }
});

test('a failing Bot session read cannot name a different Bot the caller never asked for', async () => {
  const { gate } = await makeGate({ listSessions: () => { throw Object.assign(new Error('hermes: sessions API HTTP 503'), { status: 503, code: 'upstream_unavailable' }); } });
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?bot=default`, { headers: auth(gate) });
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.error.code, 'upstream_unavailable');
    assert.match(body.error.message, /Bot default/);
  } finally {
    await gate.close();
  }
});

test('a failing Bot session read cannot leak a listen key into the error', async () => {
  const { gate } = await makeGate({ listSessions: () => { throw Object.assign(new Error('unauthorized: listen key test-listen-key refused'), { status: 401 }); } });
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?bot=rook&limit=20`, { headers: auth(gate) });
    assert.equal(response.status, 401);
    const body = await response.json();
    assert.equal(body.error.code, 'bot_read_failed');
    assert.doesNotMatch(body.error.message, /test-listen-key/, 'a credential value never rides in an error');
    assert.doesNotMatch(JSON.stringify(body), /test-listen-key/);
  } finally {
    await gate.close();
  }
});

test('a failing Bot history read answers with the Bot named, and an unroutable Bot is refused before any read', async () => {
  const { gate, calls } = await makeGate({
    listMessages: () => { throw Object.assign(new Error('hermes: session messages HTTP 500'), { status: 500 }); },
  });
  try {
    const failing = await fetch(`${base(gate)}/v1/sessions/bot_1/messages?bot=rook`, { headers: auth(gate) });
    assert.equal(failing.status, 500);
    const failingBody = await failing.json();
    assert.equal(failingBody.error.code, 'bot_read_failed');
    assert.match(failingBody.error.message, /Bot rook/);

    // Routing still refuses an unroutable Bot before any upstream read.
    const unroutable = await fetch(`${base(gate)}/v1/sessions?bot=offline`, { headers: auth(gate) });
    assert.equal(unroutable.status, 409);
    const unroutableBody = await unroutable.json();
    assert.equal(unroutableBody.error.code, 'bot_not_routable');
    assert.ok(!calls.some((c) => c.startsWith('listSessions:offline')), 'no read may run for a Bot the Gate cannot route');
  } finally {
    await gate.close();
  }
});

for (const [method, path] of [
  ['listSessions', '/v1/sessions'],
  ['listMessages', '/v1/sessions/bot_1/messages'],
]) {
  test(`${method} keeps a late failure separate from another Bot's successful read`, async () => {
    let release;
    let started;
    const waiting = new Promise((resolve) => { started = resolve; });
    const failure = new Promise((resolve) => { release = resolve; });
    const { gate, calls } = await makeGate({
      [method]: async (botId) => {
        if (botId === 'rook') {
          started();
          await failure;
          throw Object.assign(new Error('read unavailable'), { status: 503, code: 'upstream_unavailable' });
        }
        return [{ id: 'default-only' }];
      },
    });
    try {
      const pending = fetch(`${base(gate)}${path}?bot=rook`, { headers: auth(gate) });
      await waiting;
      const success = await fetch(`${base(gate)}${path}?bot=default`, { headers: auth(gate) });
      assert.equal(success.status, 200);
      assert.deepEqual((await success.json()).data, [{ id: 'default-only' }]);
      release();
      const rejected = await pending;
      assert.equal(rejected.status, 503);
      assert.deepEqual(await rejected.json(), {
        error: { message: 'Bot rook: read unavailable', code: 'upstream_unavailable', botId: 'rook' },
      });
      for (const [botId, status] of [['nobody', 404], ['offline', 409]]) {
        const refused = await fetch(`${base(gate)}${path}?bot=${botId}`, { headers: auth(gate) });
        assert.equal(refused.status, status);
        assert.ok(!calls.some((entry) => entry.startsWith(`${method}:${botId}:`)));
      }
    } finally {
      release();
      await gate.close();
    }
  });

  test(`${method} redacts credential fields and authorization diagnostics`, async () => {
    const diagnostic = 'listen_key="fixture" API_SERVER_KEY=fixture Authorization: Basic fixture token=fixture';
    const { gate } = await makeGate({
      [method]: () => { throw Object.assign(new Error(diagnostic), { status: 403, code: 'upstream_forbidden' }); },
    });
    try {
      const response = await fetch(`${base(gate)}${path}?bot=rook`, { headers: auth(gate) });
      assert.equal(response.status, 403);
      const body = await response.json();
      assert.equal(body.error.botId, 'rook');
      assert.equal(body.error.code, 'upstream_forbidden');
      assert.match(body.error.message, /Bot rook/);
      assert.doesNotMatch(JSON.stringify(body), /fixture/);
    } finally {
      await gate.close();
    }
  });
}

test("the caller's session limit reaches the backend instead of dying at the Gate", async () => {
  // Slicing at the Gate cannot recover rows the backend never returned:
  // Hermes answers /api/sessions with its own default page, so asking for 200
  // silently meant 50 — and a Bot Chat older than that window looked absent.
  // The app then tried to create a second one and Hermes refused the title.
  const { gate, calls } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?bot=default&limit=200`, { headers: auth(gate) });
    assert.equal(response.status, 200);
    assert.ok(calls.includes('listSessions:default:200'), `limit never reached the backend: ${calls.join(', ')}`);
  } finally {
    await gate.close();
  }
});

test('a backend refusing to create a session answers with its own status, not 500', async () => {
  const { gate } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/sessions?bot=default`, {
      method: 'POST',
      headers: auth(gate),
      body: JSON.stringify({ title: 'Taken' }),
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.match(body.error.message, /already in use/i);
  } finally {
    await gate.close();
  }
});

test('a Bot turn reaches that Bot\'s environment even with no backendId named', async () => {
  // Naming a Bot is naming an environment. The chat route used to enter the
  // backend path only on `backendId`, so once the app stopped pinning the
  // thread's backend for Bot turns (correct — a Bot owns its own environment)
  // every Bot message fell through to the *provider proxy* instead, and came
  // back as "chat failed: 503 upstream_error" from a vendor that was never
  // meant to serve it.
  const { gate, calls } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/chat/completions`, {
      method: 'POST',
      headers: auth(gate),
      body: JSON.stringify({
        bot: 'default',
        sessionId: 'bot_1',
        model: 'opencode-go/ox-alpha-free',
        messages: [{ role: 'user', content: 'ping' }],
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.choices[0].message.content, 'ok');
    assert.ok(calls.includes('sendMessage:default'), `never reached the Bot: ${calls.join(', ')}`);
    assert.equal(body.model, 'ox-alpha-free', 'the chosen model still travels');
  } finally {
    await gate.close();
  }
});

test('a streamed Bot turn runs through the same turn runner as typed chat', async () => {
  // The spoken call loop will resolve its Bot backend exactly as the chat
  // route does and hand it to the turn runner. Pin that the streamed route
  // reaches that Bot, streams its reply and terminates exactly once.
  const { gate, calls } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/chat/completions`, {
      method: 'POST',
      headers: auth(gate),
      body: JSON.stringify({
        bot: 'default',
        sessionId: 'bot_1',
        messages: [{ role: 'user', content: 'ping' }],
        stream: true,
      }),
    });
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.match(text, /"content":"ok"/);
    assert.equal(text.match(/data: \[DONE\]/g)?.length, 1, 'exactly one terminator');
    assert.doesNotMatch(text, /empty_turn/);
    assert.ok(calls.includes('sendMessage:default'), `never reached the Bot: ${calls.join(', ')}`);
  } finally {
    await gate.close();
  }
});

test('a turn naming neither a backend nor a Bot still uses the provider path', async () => {
  // The provider proxy is the right home for an unscoped turn; this guards
  // the fix from swallowing it.
  const { gate, calls } = await makeGate();
  try {
    const response = await fetch(`${base(gate)}/v1/chat/completions`, {
      method: 'POST',
      headers: auth(gate),
      body: JSON.stringify({ model: 'nothing-declares-this', messages: [{ role: 'user', content: 'ping' }] }),
    });
    assert.equal(response.status, 404, 'no provider declares it, so the provider path answers');
    assert.ok(!calls.some((c) => c.startsWith('sendMessage:')), 'must not reach a backend');
  } finally {
    await gate.close();
  }
});


test('Bot runs select the Bot-capable environment and retain scope across the full lifecycle', async () => {
  const { gate, calls } = await makeGate();
  try {
    const start = await fetch(`${base(gate)}/v1/runs?bot=rook`, {
      method: 'POST', headers: auth(gate),
      body: JSON.stringify({ input: 'check', session_id: 'bot-chat', model: 'chosen-model' }),
    });
    assert.equal(start.status, 200);
    const { run_id: handle } = await start.json();
    assert.deepEqual(decodeBackendRunHandle(handle), { backendId: 'zzz-bots', runId: 'shared-run', botId: 'rook' });
    assert.deepEqual(calls[0], { action: 'start', scope: 'rook', prompt: 'check', options: { sessionId: 'bot-chat', model: 'chosen-model' } });
    // Follow-up requests need no current selection: the handle survives reconnects.
    const status = await fetch(`${base(gate)}/v1/runs/${handle}`, { headers: auth(gate) });
    assert.deepEqual(await status.json(), { run_id: handle, status: 'completed', result: 'rook' });
    const events = await fetch(`${base(gate)}/v1/runs/${handle}/events?bot=rook`, { headers: auth(gate) });
    assert.match(await events.text(), /rook/);
    for (const action of ['approval', 'stop']) {
      const response = await fetch(`${base(gate)}/v1/runs/${handle}/${action}?bot=rook`, {
        method: 'POST', headers: auth(gate), body: JSON.stringify({ approved: false, feedback: 'not now' }),
      });
      assert.equal(response.status, 200);
    }
    assert.deepEqual(calls.slice(1), [
      { action: 'status', scope: 'rook', id: 'shared-run' },
      { action: 'events', scope: 'rook', id: 'shared-run' },
      { action: 'approval', scope: 'rook', id: 'shared-run', decision: { approved: false, choice: 'deny', feedback: 'not now' } },
      { action: 'stop', scope: 'rook', id: 'shared-run' },
    ]);
    const before = calls.length;
    for (const suffix of ['', '/events', '/approval', '/stop']) {
      const response = await fetch(`${base(gate)}/v1/runs/${handle}${suffix}?bot=default`, {
        method: suffix === '/approval' || suffix === '/stop' ? 'POST' : 'GET', headers: auth(gate),
      });
      assert.equal(response.status, 409);
      assert.equal((await response.json()).error.code, 'run_bot_mismatch');
    }
    assert.equal(calls.length, before, 'a changed Bot never reads or controls the old run, including its archive');
  } finally { await gate.close(); }
});

for (const [query, body, status, code] of [
  ['?bot=nobody', {}, 404, 'unknown_bot'],
  ['', { bot: 'offline' }, 409, 'bot_not_routable'],
  ['?bot=rook&backendId=aaa-plain', {}, 501, 'backend_unsupported'],
]) {
  test(`Bot run start refuses ${code} before any run starts`, async () => {
    const { gate, calls } = await makeGate();
    try {
      const response = await fetch(`${base(gate)}/v1/runs${query}`, {
        method: 'POST', headers: auth(gate), body: JSON.stringify({ input: 'check', ...body }),
      });
      assert.equal(response.status, status);
      assert.equal((await response.json()).error.code, code);
      assert.equal(calls.length, 0);
    } finally { await gate.close(); }
  });
}

test('configurable runs stay unscoped and an explicit runnable environment stays pinned', async () => {
  const { gate, calls } = await makeGate();
  try {
    for (const [query, body, backendId, scope] of [
      ['', {}, 'aaa-plain', 'configurable'],
      ['?backendId=zzz-bots', { bot: 'rook' }, 'zzz-bots', 'rook'],
    ]) {
      const response = await fetch(`${base(gate)}/v1/runs${query}`, {
        method: 'POST', headers: auth(gate), body: JSON.stringify({ input: 'check', ...body }),
      });
      assert.equal(response.status, 200);
      const decoded = decodeBackendRunHandle((await response.json()).run_id);
      assert.equal(decoded.backendId, backendId);
      assert.equal(calls.at(-1).scope, scope);
    }
    const response = await fetch(`${base(gate)}/v1/runs/legacy-run?bot=rook`, { headers: auth(gate) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).result, 'rook');
  } finally { await gate.close(); }
});

test('Bots with the same upstream run id keep separate archived event streams', async () => {
  const { gate } = await makeGate();
  try {
    const handles = [];
    for (const bot of ['rook', 'default']) {
      const started = await fetch(`${base(gate)}/v1/runs?bot=${bot}`, {
        method: 'POST', headers: auth(gate), body: JSON.stringify({ input: 'check' }),
      });
      const handle = (await started.json()).run_id;
      handles.push(handle);
      const response = await fetch(`${base(gate)}/v1/runs/${handle}/events`, { headers: auth(gate) });
      assert.match(await response.text(), new RegExp(bot));
    }
    assert.notEqual(handles[0], handles[1]);
    for (const [index, bot] of ['rook', 'default'].entries()) {
      const response = await fetch(`${base(gate)}/v1/runs/${handles[index]}/events`, { headers: auth(gate) });
      assert.match(await response.text(), new RegExp(bot));
    }
  } finally { await gate.close(); }
});

test('reading one Bot asks the environment that owns it, over rpc as over REST', async () => {
  const { gate } = await makeGate();
  try {
    // "offline" cannot be messaged, and still has a soul to read.
    // The phone adds the open chat's own scope to the call; it names the chat's tool, not this Bot's.
    for (const [method, id, scope] of [
      ['bots.get', 'rook', {}], ['bots.get', 'offline', {}], ['bots.memory', 'rook', {}],
      ['bots.get', 'rook', { backendId: 'aaa-plain' }], ['bots.memory', 'rook', { bot: 'default' }],
    ]) {
      const response = await fetch(`${base(gate)}/v1/capabilities/rpc`, {
        method: 'POST', headers: auth(gate), body: JSON.stringify({ method, params: { id, ...scope } }),
      });
      const body = await response.json();
      assert.equal(body.result?.id, id, `${method} ${id}: ${JSON.stringify(body)}`);
    }
  } finally {
    await gate.close();
  }
});
