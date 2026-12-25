import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createGate } from '../core/server.mjs';

const kindModulePath = fileURLToPath(new URL('../core/capabilities/provider/kind.mjs', import.meta.url));
const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function makeGate(usageService) {
  const root = await mkdtemp(join(tmpdir(), 'gate-usage-'));
  roots.push(root);
  const gateHome = join(root, '.gate-home');
  await mkdir(join(root, 'core', 'capabilities', 'provider'), { recursive: true });
  await copyFile(kindModulePath, join(root, 'core', 'capabilities', 'provider', 'kind.mjs'));
  await mkdir(join(root, 'registry'), { recursive: true });
  const gate = await createGate({
    root,
    gateHome,
    port: 0,
    usageService,
    environmentRegistry: { get() { return null; }, list() { return []; } },
  });
  return gate;
}

test('GET /v1/usage requires the same sign-in as routines and returns only the service answer', async () => {
  const seen = [];
  const usageService = {
    async read({ fresh = false } = {}) {
      seen.push(fresh);
      return {
        readAt: '2026-12-24T18:46:00.000Z',
        plans: [{
          id: 'chatgpt',
          state: 'ok',
          plan: 'Plus',
          readAt: '2026-12-24T18:46:00.000Z',
          limits: [{ id: 'secondary', name: 'Week', percent: 89, minutes: 10080, out: false }],
        }],
      };
    },
  };
  const gate = await makeGate(usageService);
  try {
    const base = `http://127.0.0.1:${gate.port}`;
    const refused = await fetch(`${base}/v1/usage`);
    assert.equal(refused.status, 401);

    const response = await fetch(`${base}/v1/usage?fresh=1`, {
      headers: { Authorization: `Bearer ${gate.token}` },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json');
    const body = await response.json();
    assert.equal(body.readAt, '2026-12-24T18:46:00.000Z');
    assert.equal(body.plans[0].limits[0].percent, 89);
    assert.deepEqual(seen, [true]);
    assert.equal(JSON.stringify(body).includes('accountId'), false);
  } finally {
    await gate.close();
  }
});
