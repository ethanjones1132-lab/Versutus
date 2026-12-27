import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createGate } from '../core/server.mjs';
import { profileRecord, assertSafeProfileRecord } from '../core/cli-environments/acp-tools.mjs';

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));

async function startGate() {
  const root = await mkdtemp(join(tmpdir(), 'gate-tools-route-'));
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  const gateHome = join(root, '.gate-home');
  const gate = await createGate({
    root,
    port: 0,
    gateHome,
    codingToolsEnv: { PATH: '', LOCALAPPDATA: '' },
    codingToolsAccess: async () => { throw new Error('ENOENT'); },
  });
  return { gate, root };
}

async function api(gate, pathname, { method = 'GET', body } = {}) {
  const response = await fetch(`http://127.0.0.1:${gate.port}${pathname}`, {
    method,
    headers: { Authorization: `Bearer ${gate.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}

test('GET /v1/environments/tools lists both coding tools with their install commands', async () => {
  const { gate } = await startGate();
  try {
    const listed = await api(gate, '/v1/environments/tools');
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.tools.map((tool) => [tool.tool, tool.label, tool.state]), [
      ['grok', 'Grok Build', 'missing'],
      ['antigravity', 'Antigravity', 'missing'],
    ]);
    assert.match(listed.body.tools[0].installCommand, /x\.ai\/cli\/install/);
    assert.match(listed.body.tools[1].installCommand, /antigravity\.google\/cli\/install/);
  } finally {
    await gate.close();
  }
});

test('a connected coding tool is reported as connected and exposes its tool on the environment', async () => {
  const { gate } = await startGate();
  try {
    const record = profileRecord('grok', 'C:\\Tools\\grok.exe');
    const validation = assertSafeProfileRecord(record);
    assert.equal(validation.ok, true, JSON.stringify(validation.errors));
    const created = await api(gate, '/v1/capabilities/rpc', {
      method: 'POST',
      body: { method: 'environments.create', params: record },
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const env = await api(gate, '/v1/environments');
    assert.equal(env.body.environments[0].tool, 'grok');
    assert.equal(env.body.environments[0].executable.args, undefined);
    const tools = await api(gate, '/v1/environments/tools');
    assert.equal(tools.body.tools.find((tool) => tool.tool === 'grok').state, 'connected');
  } finally {
    await gate.close();
  }
});

test('connecting an unknown tool is a 404 and a missing tool refuses with its install command', async () => {
  const { gate } = await startGate();
  try {
    const unknown = await api(gate, '/v1/environments/tools/cursor', { method: 'POST' });
    assert.equal(unknown.status, 404);
    const missing = await api(gate, '/v1/environments/tools/grok', { method: 'POST' });
    assert.equal(missing.status, 409);
    assert.equal(missing.body.error.code, 'missing');
    assert.match(missing.body.error.installCommand, /x\.ai\/cli\/install/);
  } finally {
    await gate.close();
  }
});
