import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';

import { createGate } from '../core/server.mjs';
import { ProviderStore } from '../core/providers/store.mjs';
import { CredentialVault } from '../core/credentials/vault.mjs';

// VS-214: a chat that named a provider but omitted the model used to borrow the
// first model ANY provider advertised (`if (!body.model && advertised[0])` in
// server.mjs), then dispatch it to the provider the caller actually named. A
// turn for `beta` therefore ran `alpha`'s model — or, when the named provider
// declared nothing, was answered by another provider's catalogue entirely.
//
// These tests pin the honest shape: an omitted model is selected only from the
// named provider's own declared catalogue, or refused with nothing sent.

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));
const roots = [];

// Credentials are not what these tests are about, and the default vault backend
// shells out to Windows DPAPI, so the passthrough backend keeps them portable.
const passthroughBackend = {
  protect: async (buffer) => buffer,
  unprotect: async (buffer) => buffer,
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) =>
    rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })));
});

function registration(id, baseUrl) {
  return {
    schemaVersion: 2,
    kind: 'provider',
    id,
    label: id,
    providerType: 'openai-compatible',
    enabled: true,
    registration: {
      mode: 'api_key',
      protocol: 'openai_chat',
      baseUrl,
      credentialRef: `provider/${id}/api-key`,
    },
    catalogPolicy: { ttlSeconds: 300, allowLastKnownGood: true },
    requestPolicy: { timeoutMs: 5000 },
  };
}

/** Release the upstream and every keep-alive socket the Gate's fetch left on it. */
async function closeUpstream(server) {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}

/** Upstream that records the model each chat actually asked for. */
async function startRecordingUpstream() {
  const seen = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw); } catch { /* the model field is all this test reads */ }
      seen.push({ model: body.model ?? null, url: req.url });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, resolve));
  return { server, seen, baseUrl: `http://127.0.0.1:${server.address().port}/v1` };
}

/**
 * A Gate with one v2 provider per entry, each declaring its own catalogue and
 * holding a working credential. All of them share one upstream, so the model
 * that arrives is proof of which catalogue the turn was selected from.
 */
async function gateWithProviders(providers) {
  const upstream = await startRecordingUpstream();
  const root = await mkdtemp(join(tmpdir(), 'gate-model-scope-'));
  roots.push(root);
  const gateHome = join(root, '.gate-home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });

  const store = new ProviderStore(gateHome);
  const vault = new CredentialVault({ gateHome, backend: passthroughBackend });
  for (const { id, models } of providers) {
    await store.put(registration(id, upstream.baseUrl), {
      auth: { state: 'ready', credentialCustodian: 'gate' },
      readiness: { state: 'ready', checkedAt: '2026-01-01T00:00:00.000Z' },
      catalog: {
        source: 'live',
        state: 'fresh',
        generation: 1,
        observedAt: '2026-01-01T00:00:00.000Z',
        models: models.map((modelId) => ({ id: modelId, providerId: id, available: true })),
      },
    });
    await vault.set(`provider/${id}/api-key`, `${id}-credential`);
  }

  const gate = await createGate({ root, gateHome, port: 0, vault });
  return { gate, upstream };
}

async function postChat(gate, body) {
  return fetch(`http://127.0.0.1:${gate.port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gate.token}` },
    body: JSON.stringify(body),
  });
}

test('an omitted model is selected only from the catalogue of the provider the turn names', async () => {
  // `alpha` sorts first, so it is the provider the old global fallback read.
  const { gate, upstream } = await gateWithProviders([
    { id: 'alpha', models: ['alpha-model'] },
    { id: 'beta', models: ['beta-model'] },
  ]);
  try {
    const response = await postChat(gate, {
      providerId: 'beta',
      messages: [{ role: 'user', content: 'hi' }],
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(upstream.seen.length, 1, 'the named provider is the one that ran the turn');
    assert.equal(
      upstream.seen[0].model,
      'beta-model',
      'the named provider decides the model; another provider\'s catalogue must never supply it',
    );
  } finally {
    await gate.close();
    await closeUpstream(upstream.server);
  }
});

test('a named provider that declares no model is refused honestly instead of borrowing one', async () => {
  const { gate, upstream } = await gateWithProviders([
    { id: 'alpha', models: ['alpha-model'] },
    { id: 'gamma', models: [] },
  ]);
  try {
    const response = await postChat(gate, {
      providerId: 'gamma',
      messages: [{ role: 'user', content: 'hi' }],
    });
    const body = await response.json();
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(body.error.code, 'model_required');
    assert.equal(
      upstream.seen.length,
      0,
      'nothing may be sent about a model the named provider never declared',
    );
  } finally {
    await gate.close();
    await closeUpstream(upstream.server);
  }
});

test('an explicit model still wins over the named provider\'s first declared model', async () => {
  const { gate, upstream } = await gateWithProviders([
    { id: 'alpha', models: ['alpha-model'] },
    { id: 'beta', models: ['beta-model', 'beta-other'] },
  ]);
  try {
    const response = await postChat(gate, {
      providerId: 'beta',
      model: 'beta-other',
      messages: [{ role: 'user', content: 'hi' }],
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(upstream.seen.length, 1);
    assert.equal(upstream.seen[0].model, 'beta-other');
  } finally {
    await gate.close();
    await closeUpstream(upstream.server);
  }
});
