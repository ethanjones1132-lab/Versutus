import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, copyFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createGate } from '../core/server.mjs';
import { readFallback, runBackendTurn } from '../core/voice/turn-runner.mjs';

// The recorded stream from keep-chat-spike/out2.txt: Hermes says the asked
// model is unavailable in a `hermes.status` event, and its chunks go on
// naming the model asked for — never the one that answered.
const FALLBACK_TEXT =
  '⚠️ Model fallback: broken via custom unavailable (model not found); using rescue via custom:twob.';

const statusFrame = (text) =>
  `event: hermes.status\ndata: ${JSON.stringify({ kind: 'lifecycle', text })}\n\n`;
const chunk = (content, model = 'broken') =>
  `data: ${JSON.stringify({ model, choices: [{ delta: { content } }] })}\n\n`;
const DONE = 'data: [DONE]\n\n';

function sseResponse(frames) {
  const encoder = new TextEncoder();
  return {
    ok: true,
    status: 200,
    body: new ReadableStream({
      start(controller) {
        for (const frame of frames) controller.enqueue(encoder.encode(frame));
        controller.close();
      },
    }),
  };
}

function streamingBackend(frames) {
  return {
    kind: 'hermes',
    async sendMessageStreaming() {
      return sseResponse(frames);
    },
  };
}

test('a fallback is reported with both names', () => {
  assert.deepEqual(readFallback(FALLBACK_TEXT), {
    asked: 'broken',
    ran: 'rescue',
    provider: 'custom:twob',
  });
});

test('a rate-limited model is reported too, with the retry line Hermes adds', () => {
  // Hermes appends this whenever it knows when the limit lifts, which is the
  // commonest fallback there is.
  assert.deepEqual(
    readFallback(`⚠️ Model fallback: moonshotai/kimi-k3 via openrouter unavailable (rate limit (429)); using minimax-m3 via minimax. Primary retry eligible in ~54 s; recovery is not guaranteed.`),
    { asked: 'moonshotai/kimi-k3', ran: 'minimax-m3', provider: 'minimax' },
  );
});

test('two fallbacks report the model asked for first and the one that answered last', async () => {
  const backend = streamingBackend([
    chunk('working'),
    statusFrame(FALLBACK_TEXT),
    statusFrame(
      '⚠️ Model fallback: rescue via custom:twob unavailable (model not found); using final via custom:three.',
    ),
    chunk('done', 'rescue'),
    DONE,
  ]);
  const { report } = await runBackendTurn(backend, 'ses_1', {
    text: 'hi',
    model: { modelId: 'broken', providerId: 'custom' },
  });
  assert.deepEqual(report, {
    model: 'final',
    requested_model: 'broken',
    provider: 'custom:three',
  });
});

test('a reply without a status event reports nothing', async () => {
  // The chunks name a model — the asked-for one Hermes copied from the
  // request. A chunk's own `model` is never a report.
  const backend = streamingBackend([chunk('I am beta', 'beta'), DONE]);
  const { report } = await runBackendTurn(backend, 'ses_1', {
    text: 'hi',
    model: { modelId: 'beta', providerId: 'custom:onea' },
  });
  assert.deepEqual(report, {});
});

test('another status text is not read as a fallback', () => {
  assert.equal(readFallback('⚠️ Model fallback: broken via custom unavailable; using rescue via custom:twob.'), null);
  assert.equal(readFallback(`Model fallback: broken via custom unavailable (model not found); using rescue via custom:twob`), null);
  assert.equal(readFallback('Thinking about the question…'), null);
  assert.equal(readFallback(`${FALLBACK_TEXT} Something else happened.`), null);
  assert.equal(readFallback(''), null);
  assert.equal(readFallback(undefined), null);
});

// ─── Through the real chat route ─────────────────────────────────────

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));
const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const SESSION = {
  id: 'ses_1', source: 'stubcli', user_id: null, model: null, title: 'Stub session',
  started_at: 1, ended_at: null, end_reason: null, message_count: 0, tool_call_count: 0,
  input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0,
  reasoning_tokens: 0, estimated_cost_usd: null, actual_cost_usd: null, api_call_count: 0,
  parent_session_id: null, last_active: 1, preview: null, has_system_prompt: false, has_model_config: false,
};

async function makeGate(frames) {
  const root = await mkdtemp(join(tmpdir(), 'gate-turn-model-report-'));
  roots.push(root);
  const gateHome = join(root, '.gate-home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  await mkdir(join(gateHome, 'config', 'environments'), { recursive: true });
  await writeFile(join(gateHome, 'config', 'environments', 'stub-local.json'), JSON.stringify({
    schemaVersion: 1, kind: 'cli-environment', id: 'stub-local', label: 'Stub hermes',
    adapterId: 'stubcli', executable: { path: 'C:\\stub.exe' },
    protocolPreference: ['acp'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' }, providerRefs: [],
    workspacePolicy: { roots: ['C:\\ws'], defaultRoot: 'C:\\ws', defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 },
    enabled: true,
  }), 'utf8');

  const adapter = {
    adapterId: 'stubcli', adapterRevision: '1', supportedCliVersions: '1.x',
    protocolVersions: { acp: '1' }, capabilities: ['sessions', 'tools', 'models'],
    server: { defaultPort: 1, healthPath: '/', args: () => [], portFromOutput: () => null },
    async probe() { return { state: 'ready', cliVersion: '1.0.0', protocol: 'acp' }; },
    createBackend() {
      return {
        kind: 'hermes',
        supportsContentParts: true,
        async listSessions() { return [SESSION]; },
        async createSession() { return SESSION; },
        async deleteSession() {},
        async listMessages() { return []; },
        async sendMessage() { return { text: '' }; },
        async listModels() { return []; },
        async abort() {},
        async replyApproval() {},
        async streamEvents() {},
        async sendMessageStreaming() { return sseResponse(frames); },
      };
    },
  };
  const registry = {
    get(id) { if (id !== 'stubcli') throw new Error(`unknown CLI adapter "${id}"`); return adapter; },
    list() { return [adapter]; },
  };
  const gate = await createGate({
    root, port: 0, gateHome,
    environmentRegistry: registry,
    backendServerFactory: () => ({
      ensureRunning: async () => ({ baseUrl: 'http://127.0.0.1:1', attached: true }),
      stop: async () => {},
      isOwned: () => false,
    }),
  });
  return gate;
}

test('the phone receives one report frame before the end of the reply', async () => {
  const gate = await makeGate([
    chunk('I am '),
    statusFrame(FALLBACK_TEXT),
    chunk('rescue'),
    DONE,
  ]);
  try {
    const response = await fetch(`http://127.0.0.1:${gate.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gate.token}` },
      body: JSON.stringify({
        backendId: 'stub-local', sessionId: 'ses_1',
        model: 'broken', provider: 'custom',
        messages: [{ role: 'user', content: 'hi' }], stream: true,
      }),
    });
    assert.equal(response.status, 200);
    const text = await response.text();
    const frames = text
      .split('\n\n')
      .filter((frame) => frame.startsWith('data: '))
      .map((frame) => frame.slice('data: '.length))
      .filter((data) => data !== '[DONE]')
      .map((data) => {
        try { return JSON.parse(data); } catch { return null; }
      });
    const reports = frames.filter((frame) => frame?.requested_model === 'broken');
    assert.deepEqual(reports, [{
      model: 'rescue', requested_model: 'broken', provider: 'custom:twob', choices: [],
    }]);
    assert.ok(
      text.indexOf('"requested_model":"broken"') < text.indexOf('data: [DONE]'),
      'the report frame arrives before the end of the reply',
    );
  } finally {
    await gate.close();
  }
});
