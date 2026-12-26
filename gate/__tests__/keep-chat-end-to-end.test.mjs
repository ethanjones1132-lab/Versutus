import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, copyFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createGate } from '../core/server.mjs';
import { createHermesBackend } from '../core/cli-environments/backends/hermes.mjs';

// Stand-in end-to-end proof for keeping the chat when the model changes:
// a REAL Gate on a temp home, its REAL Hermes backend and turn-runner, against
// a stand-in Hermes API server whose replies follow the 2026-12-26 measurements
// in keep-chat-spike/. No real model, home, port 8760 or 8642 is touched.

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));
const roots = [];
const servers = [];
const gates = [];

afterEach(async () => {
  for (const gate of gates.splice(0)) await gate.close();
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const FALLBACK_TEXT =
  '⚠️ Model fallback: broken via custom unavailable (model not found); using rescue via custom:twob.';

const chunk = (content, model) =>
  `data: ${JSON.stringify({ model, choices: [{ delta: { content } }] })}\n\n`;
const status = (text) =>
  `event: hermes.status\ndata: ${JSON.stringify({ kind: 'lifecycle', text })}\n\n`;
const DONE = 'data: [DONE]\n\n';

/**
 * A stand-in Hermes that streams like the measured host: every request names
 * its own model and the same session header, and the reply's chunks copy the
 * requested model — only `hermes.status` tells the truth about a fallback.
 */
async function startStandInHermes({ onRequest } = {}) {
  const requests = [];
  let hold = null;
  const release = () => {
    const fn = hold;
    hold = null;
    fn?.();
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/api/model/options') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ providers: [
        { slug: 'custom:onea', name: 'One A', authenticated: true, models: ['alpha', 'beta', 'broken', 'too-long'] },
        { slug: 'custom:oneb', name: 'One B', authenticated: true, models: ['gamma', 'slow', 'approval'] },
      ] }));
      return;
    }
    if (url.pathname !== '/v1/chat/completions') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{}');
      return;
    }
    const body = await new Promise((resolve) => {
      let raw = '';
      req.on('data', (part) => { raw += part; });
      req.on('end', () => resolve(JSON.parse(raw || '{}')));
    });
    const entry = {
      model: body.model,
      provider: body.provider,
      sessionId: req.headers['x-hermes-session-id'],
      text: body.messages?.at(-1)?.content,
    };
    requests.push(entry);
    onRequest?.(entry);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.flushHeaders?.();

    if (body.model === 'too-long') {
      // A refusal written as the reply on HTTP 200, the way Hermes refuses a
      // chat that is too long for the picked model.
      res.write(`data: ${JSON.stringify({ error: { message: 'HTTP 400: chat too long for too-long', code: 'context_length_exceeded' } })}\n\n`);
      res.write(DONE);
      res.end();
      return;
    }
    if (body.model === 'slow') {
      res.write(chunk('still answering ', body.model));
      hold = () => {
        res.write(chunk('finished on slow', body.model));
        res.write(DONE);
        res.end();
      };
      return;
    }
    if (body.model === 'approval') {
      res.write(status('Tool approval requested.'));
      res.write('event: approval.required\n');
      res.write(`data: ${JSON.stringify({ type: 'approval.required', payload: { tool: 'terminal', summary: 'Run a command' } })}\n\n`);
      hold = () => {
        res.write(chunk('approved and answered', body.model));
        res.write(DONE);
        res.end();
      };
      return;
    }
    if (body.model === 'broken') {
      res.write(chunk('I am rescue', body.model));
      res.write(status(FALLBACK_TEXT));
      res.write(DONE);
      res.end();
      return;
    }
    res.write(chunk(`I am ${body.model}`, body.model));
    res.write(DONE);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, resolve));
  servers.push(server);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return { baseUrl, requests, release };
}

async function startGate(upstream) {
  const root = await mkdtemp(join(tmpdir(), 'gate-keep-chat-e2e-'));
  roots.push(root);
  const gateHome = join(root, '.gate-home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  await mkdir(join(gateHome, 'config', 'environments'), { recursive: true });
  await writeFile(join(gateHome, 'config', 'environments', 'hermes-local.json'), JSON.stringify({
    schemaVersion: 1, kind: 'cli-environment', id: 'hermes-local', label: 'Hermes',
    adapterId: 'hermes', executable: { path: 'C:\\stub-hermes.exe' },
    protocolPreference: ['http'],
    versionPolicy: { supported: '1.x', adapterRevision: '1' }, providerRefs: [],
    workspacePolicy: { roots: ['C:\\ws'], defaultRoot: 'C:\\ws', defaultSandbox: 'workspace_write', allowAdditionalRoots: false },
    lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 },
    enabled: true,
  }), 'utf8');

  const adapter = {
    adapterId: 'hermes', adapterRevision: '1', supportedCliVersions: '1.x',
    protocolVersions: { http: '1' }, capabilities: ['sessions', 'models'],
    server: { defaultPort: 1, healthPath: '/health', args: () => [], portFromOutput: () => null },
    async probe() { return { state: 'ready', cliVersion: '1.0.0', protocol: 'http' }; },
    createBackend({ baseUrl }) {
      return createHermesBackend({ baseUrl, fetchImpl: fetch });
    },
  };
  const gate = await createGate({
    root, port: 0, gateHome, voiceWarmStart: false, relayUrl: null,
    environmentRegistry: { get: (id) => (id === 'hermes' ? adapter : undefined), list: () => [adapter] },
    backendServerFactory: () => ({
      reachable: async () => true,
      attachIfReachable: async () => ({ baseUrl: upstream, attached: true }),
      ensureRunning: async () => ({ baseUrl: upstream, attached: true }),
      stop: async () => {},
      isOwned: () => false,
    }),
  });
  gates.push(gate);
  return gate;
}

const SESSION_ID = 'api_1798311210_5e16553f';

async function turn(gate, { model, provider, text, signal }) {
  const response = await fetch(`http://127.0.0.1:${gate.port}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${gate.token}`,
      'X-Hermes-Session-Id': SESSION_ID,
    },
    signal,
    body: JSON.stringify({
      backendId: 'hermes-local', sessionId: SESSION_ID,
      model, provider, messages: [{ role: 'user', content: text }], stream: true,
    }),
  });
  assert.equal(response.status, 200);
  return response;
}

const framesOf = (text) => text
  .split('\n\n')
  .filter((frame) => frame.startsWith('data: '))
  .map((frame) => frame.slice('data: '.length));

test('three models, a fallback and a too-long refusal in one chat', async () => {
  const hermes = await startStandInHermes();
  const gate = await startGate(hermes.baseUrl);

  const first = framesOf(await (await turn(gate, { model: 'alpha', provider: 'custom:onea', text: 'one' })).text());
  const second = framesOf(await (await turn(gate, { model: 'beta', provider: 'custom:onea', text: 'two' })).text());
  const third = framesOf(await (await turn(gate, { model: 'gamma', provider: 'custom:oneb', text: 'three' })).text());
  const fallback = framesOf(await (await turn(gate, { model: 'broken', provider: 'custom:onea', text: 'four' })).text());
  const refused = framesOf(await (await turn(gate, { model: 'too-long', provider: 'custom:onea', text: 'five' })).text());
  const after = framesOf(await (await turn(gate, { model: 'alpha', provider: 'custom:onea', text: 'six' })).text());

  assert.deepEqual(
    hermes.requests.map((r) => [r.model, r.provider, r.sessionId]),
    [
      ['alpha', 'custom:onea', SESSION_ID],
      ['beta', 'custom:onea', SESSION_ID],
      ['gamma', 'custom:oneb', SESSION_ID],
      ['broken', 'custom:onea', SESSION_ID],
      ['too-long', 'custom:onea', SESSION_ID],
      ['alpha', 'custom:onea', SESSION_ID],
    ],
    'each request names its own model and the same chat',
  );
  assert.ok(first.some((f) => /I am alpha/.test(f)));
  assert.ok(second.some((f) => /I am beta/.test(f)));
  assert.ok(third.some((f) => /I am gamma/.test(f)));
  assert.ok(fallback.some((f) => {
    try {
      const parsed = JSON.parse(f);
      return parsed.model === 'rescue' && parsed.requested_model === 'broken' && parsed.provider === 'custom:twob';
    } catch { return false; }
  }), 'the fallback is reported with both names');
  assert.ok(refused.some((f) => /too-long/.test(f)), 'the refusal reaches the phone as an error frame');
  assert.ok(after.some((f) => /I am alpha/.test(f)), 'the chat is intact and the old model answers the next message');
});

test('stop, approval and reconnect mid-reply on a chat whose model changed', async () => {
  const hermes = await startStandInHermes();
  const gate = await startGate(hermes.baseUrl);

  // Open on alpha, then change to slow: the new model is asked for in the same chat.
  await (await turn(gate, { model: 'alpha', provider: 'custom:onea', text: 'one' })).text();
  const controller = new AbortController();
  const stopped = await turn(gate, { model: 'slow', provider: 'custom:oneb', text: 'two', signal: controller.signal });
  const reader = stopped.body.getReader();
  const decoder = new TextDecoder();
  let partial = '';
  while (!partial.includes('still answering')) {
    partial += decoder.decode((await reader.read()).value, { stream: true });
  }
  controller.abort();
  hermes.release();
  assert.equal(partial.includes('finished on slow'), false, 'stopped before the rest of the reply');
  assert.deepEqual(hermes.requests.at(-1).sessionId, SESSION_ID, 'stop stayed in the same chat');

  // Approval on a chat whose model changed (slow → approval).
  const approval = await turn(gate, { model: 'approval', provider: 'custom:oneb', text: 'three' });
  const approvalReader = approval.body.getReader();
  let approvalText = '';
  while (!approvalText.includes('approval.required')) {
    approvalText += new TextDecoder().decode((await approvalReader.read()).value, { stream: true });
  }
  assert.match(approvalText, /"tool":"terminal"/);
  hermes.release();
  await approvalReader.cancel();
  assert.deepEqual(hermes.requests.at(-1).sessionId, SESSION_ID);

  // Reconnect in the middle of a reply on the same changed chat.
  const reconnectController = new AbortController();
  const firstReply = await turn(gate, {
    model: 'slow', provider: 'custom:oneb', text: 'four', signal: reconnectController.signal,
  });
  const firstReader = firstReply.body.getReader();
  let beforeDrop = '';
  while (!beforeDrop.includes('still answering')) {
    beforeDrop += new TextDecoder().decode((await firstReader.read()).value, { stream: true });
  }
  reconnectController.abort();
  hermes.release();
  const resumed = framesOf(await (await turn(gate, { model: 'gamma', provider: 'custom:oneb', text: 'five' })).text());
  assert.ok(resumed.some((f) => /I am gamma/.test(f)));
  assert.equal(new Set(hermes.requests.map((r) => r.sessionId)).size, 1, 'one chat throughout');
});
