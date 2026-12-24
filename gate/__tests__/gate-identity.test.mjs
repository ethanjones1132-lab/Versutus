import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadGateIdentity } from '../core/gate-identity.mjs';
import { createGate } from '../core/server.mjs';

const home = () => mkdtemp(join(tmpdir(), 'gate-identity-'));

test('the Gate id is random, stored in the Gate home, and differs between homes', async () => {
  const first = await home();
  const identity = await loadGateIdentity(first);
  assert.match(identity.gateId, /^[0-9a-f]{32}$/);
  assert.equal(identity.host, hostname());
  assert.equal(JSON.parse(await readFile(join(first, 'gate-id.json'), 'utf8')).gateId, identity.gateId);
  assert.deepEqual(await loadGateIdentity(first), identity);
  assert.notEqual((await loadGateIdentity(await home())).gateId, identity.gateId);
});

test('callers asking at once get one id, and a damaged file is replaced', async () => {
  const dir = await home();
  const [one, two] = await Promise.all([loadGateIdentity(dir), loadGateIdentity(dir)]);
  assert.equal(one.gateId, two.gateId);

  await writeFile(join(dir, 'gate-id.json'), '{"gateId":');
  const replaced = await loadGateIdentity(dir);
  assert.match(replaced.gateId, /^[0-9a-f]{32}$/);
  assert.equal((await loadGateIdentity(dir)).gateId, replaced.gateId);
});

test('/v1/gate answers a paired caller only, keeps its id over a restart, and stays off the manifest', async (t) => {
  const root = await home();
  const gateHome = await home();
  const start = async () => {
    const gate = await createGate({ root, gateHome, port: 0, relayUrl: '' });
    return { gate, base: `http://127.0.0.1:${gate.port}` };
  };
  const read = async ({ gate, base }) => (await fetch(`${base}/v1/gate`, { headers: { authorization: `Bearer ${gate.token}` } })).json();

  const first = await start();
  t.after(() => first.gate.close().catch(() => {}));
  assert.equal((await fetch(`${first.base}/v1/gate`)).status, 401);
  assert.equal((await fetch(`${first.base}/v1/gate`, { headers: { authorization: 'Bearer wrong' } })).status, 401);
  const answer = await read(first);
  assert.deepEqual(Object.keys(answer).sort(), ['gateId', 'host']);
  assert.equal(answer.host, hostname());

  const manifest = await (await fetch(`${first.base}/.well-known/gateway.json`)).text();
  assert.equal(manifest.includes(answer.gateId), false);
  assert.doesNotMatch(manifest, /"(gateId|host)"/);
  await first.gate.close();

  const second = await start();
  t.after(() => second.gate.close());
  assert.equal((await read(second)).gateId, answer.gateId);
});
