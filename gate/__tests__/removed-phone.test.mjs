import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { createTerminalSessions } from '../core/cli-environments/terminal.mjs';
import { createDeviceStreams } from '../core/device-streams.mjs';
import { DeviceTokenStore } from '../core/device-tokens.mjs';
import { RELAY_MARK, RELAY_MARK_HEADER } from '../core/relay/tunnel.mjs';
import { createGate } from '../core/server.mjs';
import { readModelsLock, voicePaths } from '../core/voice/runtime.mjs';

const ROOM = 'c'.repeat(64);
const SCOPES = { role: 'operator', scopes: ['operator.read', 'terminal:use', 'devices:manage'] };

function fakeShells() {
  const children = [];
  const spawnImpl = () => {
    const child = new EventEmitter();
    child.exitCode = null;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { writable: true, write: () => true });
    child.kill = () => { child.killed = true; };
    children.push(child);
    return child;
  };
  return { children, sessions: createTerminalSessions({ spawnImpl }) };
}

/** Real terminals as far as the Gate can tell, with no process behind them. */
function fakePty() {
  const sessions = new Map();
  let next = 0;
  return {
    sessions,
    open({ owner }) {
      const session = {
        sid: `pty-${next += 1}`, owner, cols: 80, rows: 24,
        attach() {}, detach() {}, resize() {},
        close() { sessions.delete(session.sid); },
      };
      sessions.set(session.sid, session);
      return session;
    },
    get: (sid) => sessions.get(sid) ?? null,
    list: (owner) => [...sessions.values()].filter((session) => session.owner === owner),
    closeFor(owner) { for (const session of this.list(owner)) session.close(); },
    closeAll() { sessions.clear(); },
  };
}

async function gateWith(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'gate-removed-'));
  const path = join(root, '.device-tokens.json');
  const token = await new DeviceTokenStore(path).issue('phone-1', SCOPES);
  const gate = await createGate({ root, port: 0, ...options });
  t.after(() => gate.close());
  return { gate, token, path, url: `http://127.0.0.1:${gate.port}` };
}

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

/** An open stream, and whether it has ended. */
async function openStream(url, token) {
  const response = await fetch(url, { headers: bearer(token) });
  assert.equal(response.status, 200);
  const stream = { ended: false };
  const reader = response.body.getReader();
  stream.done = (async () => {
    try { while (!(await reader.read()).done); } catch { /* cut */ }
    stream.ended = true;
  })();
  stream.cancel = () => reader.cancel().catch(() => undefined);
  return stream;
}

async function within(ms, check, what) {
  const deadline = Date.now() + ms;
  while (!check()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test('a revoke from another process ends the shell and its stream, and no one else\'s', async (t) => {
  const shells = fakeShells();
  const { gate, token, path, url } = await gateWith(t, { terminalSessions: shells.sessions });
  const phone = await openStream(`${url}/v1/terminal/stream`, token);
  const operator = await openStream(`${url}/v1/terminal/stream`, gate.token);
  await within(1_000, () => shells.children.length === 2, 'both shells');

  await new DeviceTokenStore(path).revoke('phone-1');
  await within(5_000, () => phone.ended, 'the phone\'s stream');
  assert.equal(shells.children[0].killed, true);
  assert.equal(operator.ended, false);
  assert.equal(shells.children[1].killed, undefined);
  await operator.cancel();
});

test('a revoke from the app ends a line-mode shell', async (t) => {
  const shells = fakeShells();
  const { gate, token, url } = await gateWith(t, { terminalSessions: shells.sessions });
  const phone = await openStream(`${url}/v1/terminal/stream`, token);
  await within(1_000, () => shells.children.length === 1, 'the shell');
  const response = await fetch(`${url}/v1/capabilities/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...bearer(gate.token) },
    body: JSON.stringify({ method: 'device.revoke', params: { deviceId: 'phone-1' } }),
  });
  assert.equal(response.status, 200);
  await within(1_000, () => phone.ended && shells.children[0].killed, 'the shell to end');
  assert.equal(shells.sessions.size, 0);
});

test('a revoke from another process closes a terminal that is waiting for its phone', async (t) => {
  const pty = fakePty();
  const { token, path, url } = await gateWith(t, { ptySessions: pty });
  const phone = await openStream(`${url}/v1/terminal/stream?mode=pty&wait=1`, token);
  await within(1_000, () => pty.sessions.size === 1, 'the terminal');
  await phone.cancel();
  await new DeviceTokenStore(path).revoke('phone-1');
  await within(5_000, () => pty.sessions.size === 0, 'the terminal to close');
});

test('the token file is read only when it changed, and only while a stream is open', async () => {
  let reads = 0;
  const watch = createDeviceStreams({
    deviceTokens: { activeIfChanged: async () => { reads += 1; return null; } },
    hasShells: () => false,
    endDevice: async () => {},
    intervalMs: 5,
  });
  const response = (type) => Object.assign(new EventEmitter(), { headersSent: true, getHeader: () => type });
  const plain = response('application/json');
  watch.track('phone-1', plain);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(reads, 0);
  const stream = response('text/event-stream');
  watch.track('phone-1', stream);
  await within(1_000, () => reads > 0, 'a read');
  stream.emit('close');
  plain.emit('close');
  await new Promise((resolve) => setTimeout(resolve, 15));
  const after = reads;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(reads, after);

  const path = join(await mkdtemp(join(tmpdir(), 'gate-removed-')), 'tokens.json');
  const store = new DeviceTokenStore(path);
  await store.issue('phone-1', SCOPES);
  assert.deepEqual([...(await store.activeIfChanged())], ['phone-1']);
  assert.equal(await store.activeIfChanged(), null);
  await store.revoke('phone-1');
  assert.deepEqual([...(await store.activeIfChanged())], []);
});

/** The relay service as the Gate and the pairing page see it. */
function stubRelay(deviceId) {
  const noted = [];
  const removed = [];
  return {
    noted,
    removed,
    start: async () => {},
    stop: async () => {},
    noteDevice: async (roomId, device) => { noted.push([roomId, device]); },
    deviceFor: () => deviceId,
    revoke: async (roomId) => { removed.push(roomId); return true; },
    pairingStatus: () => null,
    pairingOutcome: () => null,
    listPairings: () => [],
  };
}

test('only an authenticated device on the tunnel\'s own request is noted for its room', async (t) => {
  const relay = stubRelay(null);
  const { gate, token, url } = await gateWith(t, { relayService: relay });
  const ask = (headers) => fetch(`${url}/v1/gate`, { headers });
  await ask({ ...bearer(token), [RELAY_MARK_HEADER]: `guess.${ROOM}` });
  await ask(bearer(token));
  await ask({ ...bearer(gate.token), [RELAY_MARK_HEADER]: `${RELAY_MARK}.${ROOM}` });
  await ask({ ...bearer('nothing'), [RELAY_MARK_HEADER]: `${RELAY_MARK}.${ROOM}` });
  assert.deepEqual(relay.noted, []);
  await ask({ ...bearer(token), [RELAY_MARK_HEADER]: `${RELAY_MARK}.${ROOM}` });
  assert.deepEqual(relay.noted, [[ROOM, 'phone-1']]);
});

async function removeOnPage(url, roomId) {
  const page = await (await fetch(`${url}/pair`)).text();
  const csrf = /name="csrf" value="([^"]+)"/.exec(page)[1];
  return fetch(`${url}/pair/relay/revoke`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrf, roomId }).toString(),
  });
}

test('Remove on the pairing page also takes the device\'s key and ends its shell', async (t) => {
  const shells = fakeShells();
  const relay = stubRelay('phone-1');
  const { token, url } = await gateWith(t, { relayService: relay, terminalSessions: shells.sessions });
  const phone = await openStream(`${url}/v1/terminal/stream`, token);
  await within(1_000, () => shells.children.length === 1, 'the shell');
  assert.equal((await removeOnPage(url, ROOM)).status, 303);
  assert.deepEqual(relay.removed, [ROOM]);
  await within(1_000, () => phone.ended && shells.children[0].killed, 'the shell to end');
  assert.equal((await fetch(`${url}/v1/gate`, { headers: bearer(token) })).status, 401);
});

test('Remove of a pairing with no known device leaves the keys alone', async (t) => {
  const relay = stubRelay(null);
  const { token, url } = await gateWith(t, { relayService: relay });
  assert.equal((await removeOnPage(url, ROOM)).status, 303);
  assert.deepEqual(relay.removed, [ROOM]);
  assert.equal((await fetch(`${url}/v1/gate`, { headers: bearer(token) })).status, 200);
});

test('a revoke ends the phone\'s live voice call, and the next phone can call', async (t) => {
  // A voice engine that looks installed, in a temporary Gate home; nothing runs.
  const home = await mkdtemp(join(tmpdir(), 'gate-removed-voice-'));
  const before = process.env.VERSUTUS_GATE_HOME;
  process.env.VERSUTUS_GATE_HOME = home;
  t.after(() => {
    if (before === undefined) delete process.env.VERSUTUS_GATE_HOME;
    else process.env.VERSUTUS_GATE_HOME = before;
  });
  const paths = voicePaths();
  await mkdir(dirname(paths.python), { recursive: true });
  await writeFile(paths.python, '');
  for (const name of Object.keys(readModelsLock(paths).models ?? {})) {
    await mkdir(join(paths.models, name), { recursive: true });
  }
  const scopes = { role: 'operator', scopes: ['operator.read', 'voice:manage', 'devices:manage'] };
  const { gate, path, url } = await gateWith(t, {
    voiceWarmStart: false,
    voicePool: { warm: async () => {}, shutdown: async () => {} },
  });
  const store = new DeviceTokenStore(path);
  const first = await store.issue('phone-1', scopes);
  const second = await store.issue('phone-2', scopes);
  const call = async (token, method, params = {}) => {
    const response = await fetch(`${url}/v1/capabilities/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...bearer(token) },
      body: JSON.stringify({ method, params }),
    });
    return { status: response.status, body: await response.json() };
  };
  const thread = { kind: 'configurable', sessionId: 's1' };
  assert.equal((await call(first, 'voice.session.start', { engine: 'local', thread })).status, 200);
  assert.equal((await call(second, 'voice.session.start', { engine: 'local', thread })).status, 409, 'one call at a time');

  assert.equal((await call(gate.token, 'device.revoke', { deviceId: 'phone-1' })).status, 200);
  const next = await call(second, 'voice.session.start', { engine: 'local', thread });
  assert.equal(next.status, 200, JSON.stringify(next.body));
});

test('Remove says what it cannot take away when the phone\'s device is not known', async (t) => {
  const words = 'It can’t come through the relay any more. If it also connects over Wi-Fi or Tailscale, remove it in Versutus on another phone: Gateways, then Phones.';
  let rows = [
    { roomId: ROOM, name: 'Old phone', pairedAt: new Date().toISOString(), here: false, known: false },
    { roomId: 'd'.repeat(64), name: 'New phone', pairedAt: new Date().toISOString(), here: false, known: true },
  ];
  const relay = {
    ...stubRelay(null),
    listPairings: () => rows,
    revoke: async (roomId) => { rows = rows.filter((row) => row.roomId !== roomId); return true; },
  };
  const { url } = await gateWith(t, { relayService: relay });
  const page = async () => (await fetch(`${url}/pair`)).text();
  const row = (text, name) => text.split('<li class="phone">').find((part) => part.includes(`<b>${name}</b>`)).split('</li>')[0];

  const before = await page();
  assert.ok(row(before, 'Old phone').includes(words), 'said on the confirm');
  assert.ok(!row(before, 'New phone').includes(words));
  assert.ok(row(before, 'New phone').includes('It loses access until you pair it again.'));

  await removeOnPage(url, 'd'.repeat(64));
  assert.ok(!(await page()).includes('role="status">It can’t'), 'a known phone needs no such line');
  await removeOnPage(url, ROOM);
  assert.ok((await page()).includes(`<p class="done" role="status">${words}</p>`), 'said after it');
});
