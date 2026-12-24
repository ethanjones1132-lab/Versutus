import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PairingStore } from '../core/pairing.mjs';
import { handlePublicRoute } from '../core/routes/public.mjs';

async function store() {
  const dir = await mkdtemp(join(tmpdir(), 'gate-pairing-'));
  return new PairingStore(join(dir, 'pairing.json'));
}

test('window is closed by default', async () => {
  const pairing = await store();
  assert.equal(await pairing.isWindowOpen(), false);
});

test('opening a window makes it open until it expires', async () => {
  const pairing = await store();
  const code = await pairing.openWindow(1000);
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(await pairing.isWindowOpen(), true);
});

test('an open window requires its code for pending requests', async () => {
  const pairing = await store();
  const code = await pairing.openWindow(60_000);
  const request = {
    deviceId: 'device-guarded',
    publicKeyB64Url: 'key',
    clientId: 'mobile',
    role: 'operator',
    scopes: [],
  };

  await assert.rejects(pairing.addPending(request), { message: 'pairing code required' });
  await assert.rejects(pairing.addPending({ ...request, code: 'wrong-code' }), { message: 'pairing code required' });
  const requestId = await pairing.addPending({ ...request, code: `${code.slice(0, 4)}-${code.slice(4).toLowerCase()}` });
  assert.equal((await pairing.listPending())[0].requestId, requestId);
  assert.equal(JSON.stringify(await pairing.listPending()).includes(code), false, 'the presented code is not stored on a pending entry');
});

test('a pairing code verifies case-insensitively and is consumed exactly once', async () => {
  const pairing = await store();
  const code = await pairing.openWindow(60_000);

  const results = await Promise.all([
    pairing.verifyCode(` ${code.slice(0, 3)}-${code.slice(3).toLowerCase()} `),
    pairing.verifyCode(code),
  ]);
  assert.deepEqual(results.sort(), [false, true], 'concurrent verification consumes the code only once');
  assert.equal(await pairing.verifyCode(code), false, 'a consumed code cannot be reused');
});

test('a pairing code cannot be used after its window expires', async () => {
  const pairing = await store();
  const code = await pairing.openWindow(0);

  assert.equal(await pairing.verifyCode(code), false);
  assert.equal(await pairing.isWindowOpen(), false);
});

test('opening another window replaces the previous code', async () => {
  const pairing = await store();
  const oldCode = await pairing.openWindow(60_000);
  const newCode = await pairing.openWindow(60_000);

  assert.notEqual(newCode, oldCode);
  assert.equal(await pairing.verifyCode(oldCode), false);
  assert.equal(await pairing.verifyCode(newCode), true);
});

test('adds a pending request and lists it', async () => {
  const pairing = await store();
  const requestId = await pairing.addPending({
    deviceId: 'device-1',
    publicKeyB64Url: 'key',
    clientId: 'versutus-mobile',
    role: 'operator',
    scopes: ['chat:send'],
  });

  const pending = await pairing.listPending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].requestId, requestId);
  assert.equal(pending[0].deviceId, 'device-1');
});

test('a second request from the same device replaces the first', async () => {
  const pairing = await store();
  await pairing.addPending({ deviceId: 'device-1', publicKeyB64Url: 'key', clientId: 'c', role: 'operator', scopes: [] });
  await pairing.addPending({ deviceId: 'device-1', publicKeyB64Url: 'key2', clientId: 'c', role: 'operator', scopes: [] });

  const pending = await pairing.listPending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].publicKeyB64Url, 'key2');
});

test('a second post from the same device keeps the requestId the operator copied', async () => {
  const pairing = await store();
  const first = await pairing.addPending({
    deviceId: 'device-1', publicKeyB64Url: 'key', clientId: 'c', role: 'operator', scopes: [],
  });
  const second = await pairing.addPending({
    deviceId: 'device-1', publicKeyB64Url: 'key2', clientId: 'c', role: 'operator', scopes: [],
  });

  assert.equal(second, first, 'the id on screen must still resolve');
  const taken = await pairing.takePending(first);
  assert.equal(taken.deviceId, 'device-1');
  assert.equal(taken.publicKeyB64Url, 'key2');
});

test('takePending removes and returns the request', async () => {
  const pairing = await store();
  const requestId = await pairing.addPending({ deviceId: 'device-1', publicKeyB64Url: 'key', clientId: 'c', role: 'operator', scopes: [] });

  const taken = await pairing.takePending(requestId);
  assert.equal(taken.deviceId, 'device-1');
  assert.deepEqual(await pairing.listPending(), []);
});

test('takePending returns null for an unknown id', async () => {
  const pairing = await store();
  assert.equal(await pairing.takePending('nope'), null);
});

test('pairing status reports pending request id without exposing request credentials', async () => {
  const pairing = await store();
  const requestId = await pairing.addPending({
    deviceId: 'device-1',
    publicKeyB64Url: 'private-public-key',
    clientId: 'mobile',
    role: 'operator',
    scopes: ['chat:read'],
  });

  assert.deepEqual(await pairing.statusForDevice('device-1'), { status: 'pending', requestId });
  assert.deepEqual(await pairing.statusForDevice('other-device'), { status: 'not-pending' });
});

test('the public pairing-status route reports pending without returning a token', async () => {
  const pairing = await store();
  const requestId = await pairing.addPending({
    deviceId: 'device-1',
    publicKeyB64Url: 'private-public-key',
    clientId: 'mobile',
    role: 'operator',
    scopes: ['chat:read'],
  });
  let status;
  let body;
  const handled = await handlePublicRoute({
    req: { url: '/.well-known/gateway/access/status?deviceId=device-1' },
    res: {
      writeHead(value) { status = value; },
      end(value) { body = value; },
    },
    pathname: '/.well-known/gateway/access/status',
    method: 'GET',
    pairing,
  });

  assert.equal(handled, true);
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(body), { status: 'pending', requestId });
});

test('the pending list is capped at 50 entries, oldest dropped', async () => {
  const pairing = await store();
  for (let index = 0; index < 60; index += 1) {
    await pairing.addPending({
      deviceId: `device-${index}`,
      publicKeyB64Url: 'key',
      clientId: 'c',
      role: 'operator',
      scopes: [],
    });
  }

  const pending = await pairing.listPending();
  assert.equal(pending.length, 50);
  assert.equal(pending[0].deviceId, 'device-10', 'the ten oldest requests are dropped');
  assert.equal(pending[49].deviceId, 'device-59');
});

test('concurrent addPending calls keep every request (up to the cap)', async () => {
  const pairing = await store();
  await Promise.all(
    Array.from({ length: 30 }, (_, index) => pairing.addPending({
      deviceId: `device-${index}`,
      publicKeyB64Url: 'key',
      clientId: 'c',
      role: 'operator',
      scopes: [],
    })),
  );

  const pending = await pairing.listPending();
  assert.equal(pending.length, 30);
  const ids = new Set(pending.map((entry) => entry.deviceId));
  assert.equal(ids.size, 30, 'no request lost a race');
});

test('read-only calls on a corrupt file create no backups and log nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-pairing-'));
  const path = join(dir, 'pairing.json');
  await writeFile(path, '{ not json', 'utf8');
  const pairing = new PairingStore(path);

  const originalError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args.join(' '));
  try {
    for (let index = 0; index < 20; index += 1) {
      assert.equal(await pairing.isWindowOpen(), false, 'a corrupt file reads as a closed window');
    }
    assert.deepEqual(await pairing.listPending(), [], 'a corrupt file reads as no pending requests');
  } finally {
    console.error = originalError;
  }

  const files = await readdir(dir);
  assert.equal(
    files.filter((name) => name.startsWith('pairing.json.corrupt-')).length,
    0,
    'read-only paths must not quarantine',
  );
  assert.deepEqual(errors, [], 'read-only paths must not log');
});

test('a mutation on a corrupt file quarantines it once, loudly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-pairing-'));
  const path = join(dir, 'pairing.json');
  await writeFile(path, '{ not json', 'utf8');
  const pairing = new PairingStore(path);

  const originalError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args.join(' '));
  try {
    await pairing.addPending({ deviceId: 'device-1', publicKeyB64Url: 'key', clientId: 'c', role: 'operator', scopes: [] });
  } finally {
    console.error = originalError;
  }

  let files = await readdir(dir);
  const backup = files.find((name) => name.startsWith('pairing.json.corrupt-'));
  assert.ok(backup, 'the corrupt file must be copied aside');
  assert.equal(await readFile(join(dir, backup), 'utf8'), '{ not json');
  assert.ok(errors.some((line) => line.includes('unreadable')), 'the failure must be logged loudly');

  // The mutation's write replaced the file, so the corrupt state cleared: a
  // later read-only call writes no second backup and logs no second line.
  const errors2 = [];
  console.error = (...args) => errors2.push(args.join(' '));
  try {
    assert.equal(await pairing.isWindowOpen(), false);
  } finally {
    console.error = originalError;
  }
  files = await readdir(dir);
  assert.equal(
    files.filter((name) => name.startsWith('pairing.json.corrupt-')).length,
    1,
    'the quarantine happened once per corrupt state',
  );
  assert.deepEqual(errors2, []);
});

test('a relay window has its own code: good only through the relay, never an open window', async () => {
  const pairing = await store();
  const code = await pairing.openWindow(60_000, { relayOnly: true });
  assert.equal(await pairing.isWindowOpen(), false);
  assert.equal(await pairing.activeCode(), null);
  assert.equal(await pairing.verifyCode(code), false);
  assert.equal(await pairing.verifyCode(code, { viaRelay: false }), false);
  // A refused try does not spend it, and two relayed tries spend it once.
  const results = await Promise.all([pairing.verifyCode(code, { viaRelay: true }), pairing.verifyCode(code, { viaRelay: true })]);
  assert.deepEqual(results.sort(), [false, true]);
});

test('relay and Wi-Fi windows do not disturb each other, and each closes by its own code', async () => {
  const pairing = await store();
  const wifi = await pairing.openWindow(60_000);
  const relay = await pairing.openWindow(60_000, { relayOnly: true });
  assert.equal(await pairing.activeCode(), wifi);
  assert.equal(await pairing.closeWindow(relay), true);
  assert.equal(await pairing.verifyCode(relay, { viaRelay: true }), false);
  assert.equal(await pairing.verifyCode(wifi), true);
});

test('an expired relay code is no good through the relay either', async () => {
  const pairing = await store();
  const code = await pairing.openWindow(0, { relayOnly: true });
  assert.equal(await pairing.verifyCode(code, { viaRelay: true }), false);
});
