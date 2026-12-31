import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { WebSocketServer } from 'ws';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { generateKeyPairSync, sign } from 'node:crypto';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

import {
  createHandshake,
  generateKeyPair,
  keyPairFromSecret,
  roomIdFor,
  shortAuthenticationCode,
} from '../core/relay/noise.mjs';
import { qrMatrix, qrSvg } from '../core/relay/qr-encode.mjs';
import { createInitiatorChannel, createResponderChannel, FRAME_TRANSPORT } from '../core/relay/channel.mjs';
import { CHUNK_BYTES, createTunnel, RELAY_HOST, RELAY_MARK, RELAY_MARK_HEADER } from '../core/relay/tunnel.mjs';
import { createRelayService, normalizeRelayUrl, PAIRING_WINDOW_MS, pairingLink } from '../core/relay/service.mjs';
import { buildSignedPayload, deriveDeviceId } from '../core/signature.mjs';
import { createGate } from '../core/server.mjs';
import { PairingStore } from '../core/pairing.mjs';
import { parseRoute, MAX_FRAME_BYTES } from '../../relay/src/rules.mjs';
import relayWorker, { Room } from '../../relay/src/worker.mjs';

const hex = (text) => Buffer.from(text, 'hex');
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/relay/${name}`, import.meta.url), 'utf8'));

async function until(check, { timeoutMs = 3_000, what = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

// ---------------------------------------------------------------- Noise

test('Noise XK matches the cacophony test vector, handshake and transport', () => {
  const vector = fixture('noise-xk-cacophony.json');
  assert.equal(vector.protocol_name, 'Noise_XK_25519_ChaChaPoly_BLAKE2s');
  const initiator = createHandshake({
    initiator: true,
    staticKeyPair: keyPairFromSecret(hex(vector.init_static)),
    remoteStatic: hex(vector.init_remote_static),
    prologue: hex(vector.init_prologue),
    ephemeralSecret: hex(vector.init_ephemeral),
  });
  const responder = createHandshake({
    initiator: false,
    staticKeyPair: keyPairFromSecret(hex(vector.resp_static)),
    prologue: hex(vector.resp_prologue),
    ephemeralSecret: hex(vector.resp_ephemeral),
  });
  const [m0, m1, m2, ...transport] = vector.messages;
  const steps = [[initiator, responder, m0], [responder, initiator, m1], [initiator, responder, m2]];
  for (const [writer, reader, message] of steps) {
    const sent = writer.writeMessage(hex(message.payload));
    assert.equal(sent.toString('hex'), message.ciphertext);
    assert.equal(reader.readMessage(sent).toString('hex'), message.payload);
  }
  assert.equal(initiator.result.handshakeHash.toString('hex'), vector.handshake_hash);
  assert.equal(responder.result.handshakeHash.toString('hex'), vector.handshake_hash);
  transport.forEach((message, index) => {
    // The vector keeps alternating after the handshake: the responder speaks first.
    const [from, to] = index % 2 === 0 ? [responder.result, initiator.result] : [initiator.result, responder.result];
    const sealed = from.send.encryptWithAd(Buffer.alloc(0), hex(message.payload));
    assert.equal(sealed.toString('hex'), message.ciphertext);
    assert.equal(to.receive.decryptWithAd(Buffer.alloc(0), sealed).toString('hex'), message.payload);
  });
});

test('Noise refuses a low-order ephemeral, a tampered message and a handshake out of order', () => {
  const gate = generateKeyPair();
  const phone = generateKeyPair();
  const responder = createHandshake({ initiator: false, staticKeyPair: gate });
  assert.throws(() => responder.readMessage(Buffer.alloc(48)));

  const initiator = createHandshake({ initiator: true, staticKeyPair: phone, remoteStatic: gate.publicKey });
  const first = initiator.writeMessage(Buffer.from('hi'));
  first[first.length - 1] ^= 1;
  assert.throws(() => createHandshake({ initiator: false, staticKeyPair: gate }).readMessage(first));

  const fresh = createHandshake({ initiator: false, staticKeyPair: gate });
  assert.throws(() => fresh.writeMessage(), /out of order/);
  assert.throws(() => createHandshake({ initiator: true, staticKeyPair: phone }), /responder static key/);
});

test('a phone that pinned the wrong Gate key cannot finish the handshake', () => {
  const gate = generateKeyPair();
  const impostor = generateKeyPair();
  const phone = generateKeyPair();
  const initiator = createHandshake({ initiator: true, staticKeyPair: phone, remoteStatic: gate.publicKey });
  const responder = createHandshake({ initiator: false, staticKeyPair: impostor });
  assert.throws(() => responder.readMessage(initiator.writeMessage()));
});

test('the pairing code and room id are stable, six digits and 64 hex characters', () => {
  const h = Buffer.alloc(32, 7);
  assert.match(shortAuthenticationCode(h), /^\d{6}$/);
  assert.equal(shortAuthenticationCode(h), shortAuthenticationCode(Buffer.alloc(32, 7)));
  assert.notEqual(shortAuthenticationCode(h), shortAuthenticationCode(Buffer.alloc(32, 8)));
  const room = roomIdFor(Buffer.alloc(32, 1), Buffer.alloc(16, 2));
  assert.match(room, /^[0-9a-f]{64}$/);
  assert.notEqual(room, roomIdFor(Buffer.alloc(32, 1), Buffer.alloc(16, 3)));
});

// ---------------------------------------------------------------- QR

test('the QR encoder matches a reference encoder module for module', () => {
  for (const reference of fixture('qr-reference.json').cases) {
    const matrix = qrMatrix(reference.text, { mask: reference.mask });
    assert.equal(matrix.length, 17 + 4 * reference.version);
    assert.deepEqual(matrix.map((row) => row.map((dark) => (dark ? '1' : '0')).join('')), reference.rows);
  }
});

test('the QR SVG has a quiet zone and escapes its label', () => {
  const svg = qrSvg('hello', { label: 'a "pairing" <code>' });
  assert.match(svg, /viewBox="0 0 29 29"/);
  assert.match(svg, /aria-label="a &#34;pairing&#34; &#60;code&#62;"/);
  assert.throws(() => qrMatrix('x'.repeat(400)));
});

// ---------------------------------------------------------------- channel

function linkedChannels({ gate = generateKeyPair(), phone = generateKeyPair(), gateKeyForPhone, accept = () => true } = {}) {
  const received = { gate: [], phone: [] };
  const state = { established: null, failures: [] };
  let responder;
  let initiator;
  responder = createResponderChannel({
    send: (frame) => queueMicrotask(() => initiator.receive(frame)),
    staticKeyPair: gate,
    onEstablished: (info) => { state.established = info; return accept(info); },
    onMessage: (message) => received.gate.push(message),
    onFailure: (error) => state.failures.push(error),
  });
  initiator = createInitiatorChannel({
    send: (frame) => queueMicrotask(() => responder.receive(frame)),
    staticKeyPair: phone,
    gatePublicKey: gateKeyForPhone ?? gate.publicKey,
    hello: { name: 'Test phone' },
    onMessage: (message) => received.phone.push(message),
    onFailure: (error) => state.failures.push(error),
  });
  return { responder, initiator, received, state, gate, phone };
}

test('a channel carries JSON both ways and both ends see the same code', async () => {
  const link = linkedChannels();
  let phoneHash;
  link.initiator.start();
  await until(() => link.responder.established, { what: 'handshake' });
  phoneHash = link.state.established.handshakeHash;
  assert.deepEqual(link.state.established.remoteStatic, link.phone.publicKey);
  assert.equal(link.state.established.hello.name, 'Test phone');
  link.initiator.sendMessage({ t: 'ping', n: 1 });
  link.responder.sendMessage({ t: 'pong', n: 2 });
  await until(() => link.received.gate.length && link.received.phone.length, { what: 'messages' });
  assert.deepEqual(link.received.gate, [{ t: 'ping', n: 1 }]);
  assert.deepEqual(link.received.phone, [{ t: 'pong', n: 2 }]);
  assert.match(shortAuthenticationCode(phoneHash), /^\d{6}$/);
});

test('a refused or tampered channel never delivers data', async () => {
  const refused = linkedChannels({ accept: () => false });
  refused.initiator.start();
  await until(() => refused.state.failures.length > 0, { what: 'refusal' });
  assert.equal(refused.responder.established, false);

  const link = linkedChannels();
  link.initiator.start();
  await until(() => link.responder.established);
  const forged = Buffer.concat([Buffer.from([FRAME_TRANSPORT]), Buffer.alloc(40, 9)]);
  await link.responder.receive(forged);
  assert.equal(link.responder.established, false);
  assert.equal(link.received.gate.length, 0);
});

// ---------------------------------------------------------------- tunnel

async function upstreamServer() {
  const seen = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
      if (req.url === '/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: one\n\n');
        setTimeout(() => { res.write('data: two\n\n'); res.end(); }, 20);
        return;
      }
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        res.end(Buffer.alloc(100_000, 0x61));
        return;
      }
      if (req.url === '/hang') {
        res.writeHead(200);
        res.write('x');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, seen, port: server.address().port };
}

function collector() {
  const frames = [];
  const byId = (id) => frames.filter((frame) => frame.id === id);
  const body = (id) => Buffer.concat(byId(id).filter((f) => f.t === 'chunk').map((f) => Buffer.from(f.data, 'base64'))).toString();
  const done = (id) => byId(id).some((f) => f.t === 'end' || f.t === 'error');
  return { frames, byId, body, done, send: (frame) => frames.push(frame) };
}

test('the tunnel replays requests to the Gate as a non-loopback host and streams answers back', async (t) => {
  const upstream = await upstreamServer();
  t.after(() => upstream.server.close());
  const out = collector();
  const tunnel = createTunnel({ port: upstream.port, send: out.send });

  tunnel.handle({
    t: 'req',
    id: 'a',
    method: 'post',
    path: '/v1/thing?x=1',
    headers: {
      authorization: 'Bearer device',
      host: '127.0.0.1',
      'x-forwarded-for': '127.0.0.1',
      'tailscale-user-login': 'someone@example.com',
      'x-bad': 'one\r\ntwo',
    },
    body: Buffer.from('{"a":1}').toString('base64'),
  });
  await until(() => out.done('a'), { what: 'response a' });
  assert.equal(out.byId('a')[0].status, 200);
  assert.deepEqual(JSON.parse(out.body('a')), { ok: true });
  const [request] = upstream.seen;
  assert.equal(request.method, 'POST');
  assert.equal(request.url, '/v1/thing?x=1');
  assert.equal(request.body, '{"a":1}');
  assert.equal(request.headers.host, RELAY_HOST);
  assert.equal(request.headers['x-forwarded-for'], 'versutus-relay');
  assert.equal(request.headers.authorization, 'Bearer device');
  assert.equal(request.headers['tailscale-user-login'], undefined);
  assert.equal(request.headers['x-bad'], undefined);

  tunnel.handle({ t: 'req', id: 's', path: '/stream' });
  await until(() => out.done('s'), { what: 'stream' });
  assert.equal(out.body('s'), 'data: one\n\ndata: two\n\n');
  assert.ok(out.byId('s').filter((f) => f.t === 'chunk').length >= 2, 'streamed in pieces');

  tunnel.handle({ t: 'req', id: 'b', path: '/big' });
  await until(() => out.done('b'), { what: 'big' });
  assert.equal(out.body('b').length, 100_000);
  for (const frame of out.byId('b').filter((f) => f.t === 'chunk')) {
    assert.ok(JSON.stringify(frame).length < 65_000, 'every chunk fits one Noise message');
  }
});

/** A stand-in for the Gate's voice socket: echoes, and says what it was asked with. */
async function upstreamVoiceSocket() {
  const seen = [];
  const closes = [];
  const server = createServer();
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (req.headers.authorization !== 'Bearer device') {
      socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return;
    }
    seen.push({ url: req.url, headers: req.headers });
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (data, isBinary) => {
        if (isBinary) ws.send(Buffer.from(data).reverse(), { binary: true });
        else if (String(data) === 'bye') ws.close(1000, 'user');
        else ws.send(`heard ${data}`);
      });
      ws.on('close', (code) => closes.push(code));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, seen, closes, port: server.address().port };
}

const VOICE_PATH = '/v1/voice/stream?voiceSessionId=abc&protocol=2';

test('the tunnel carries the voice socket both ways, marked as the relay', async (t) => {
  const upstream = await upstreamVoiceSocket();
  t.after(() => upstream.server.close());
  const out = collector();
  const tunnel = createTunnel({ port: upstream.port, send: out.send });
  t.after(() => tunnel.closeAll());

  tunnel.handle({ t: 'ws', id: 'v', path: VOICE_PATH, headers: { authorization: 'Bearer device', host: '127.0.0.1' } });
  await until(() => out.byId('v').some((f) => f.t === 'wso'), { what: 'socket open' });
  assert.equal(upstream.seen[0].url, VOICE_PATH);
  assert.equal(upstream.seen[0].headers.host, RELAY_HOST);
  assert.equal(upstream.seen[0].headers[RELAY_MARK_HEADER], RELAY_MARK);

  tunnel.handle({ t: 'wsd', id: 'v', text: 'hello' });
  tunnel.handle({ t: 'wsd', id: 'v', data: Buffer.from([1, 2, 3]).toString('base64') });
  await until(() => out.byId('v').length >= 3, { what: 'both echoes' });
  const [, text, audio] = out.byId('v');
  assert.deepEqual(text, { t: 'wsd', id: 'v', text: 'heard hello' });
  assert.deepEqual([...Buffer.from(audio.data, 'base64')], [3, 2, 1]);

  // The Gate's own close reaches the phone with its code and reason.
  tunnel.handle({ t: 'wsd', id: 'v', text: 'bye' });
  await until(() => out.byId('v').some((f) => f.t === 'wsx'), { what: 'close' });
  assert.deepEqual(out.byId('v').at(-1), { t: 'wsx', id: 'v', code: 1000, reason: 'user' });
  assert.equal(tunnel.openSockets, 0);
});

test('the tunnel opens sockets for voice only, reports a refusal, and drops them with the phone', async (t) => {
  const upstream = await upstreamVoiceSocket();
  t.after(() => upstream.server.close());
  const out = collector();
  const tunnel = createTunnel({ port: upstream.port, send: out.send });
  t.after(() => tunnel.closeAll());
  const auth = { authorization: 'Bearer device' };

  tunnel.handle({ t: 'ws', id: 'other', path: '/v1/terminal', headers: auth });
  tunnel.handle({ t: 'ws', id: 'trick', path: '//elsewhere/v1/voice/stream', headers: auth });
  assert.deepEqual(out.frames.map((f) => [f.id, f.t]), [['other', 'wsx'], ['trick', 'wsx']]);
  assert.equal(upstream.seen.length, 0);

  tunnel.handle({ t: 'ws', id: 'nokey', path: VOICE_PATH, headers: {} });
  await until(() => out.byId('nokey').some((f) => f.t === 'wsx'), { what: 'refusal' });
  assert.equal(out.byId('nokey')[0].reason, 'the PC refused the audio link (401)');

  tunnel.handle({ t: 'ws', id: 'v', path: VOICE_PATH, headers: auth });
  await until(() => out.byId('v').some((f) => f.t === 'wso'), { what: 'socket open' });
  // A third live socket is more than one phone on one call ever needs.
  tunnel.handle({ t: 'ws', id: 'v2', path: VOICE_PATH, headers: auth });
  tunnel.handle({ t: 'ws', id: 'v3', path: VOICE_PATH, headers: auth });
  assert.equal(out.byId('v3')[0].t, 'wsx');

  // The phone left: the Gate sees a lost link (1006), so it holds the call for a resume.
  tunnel.closeAll();
  await until(() => upstream.closes.includes(1006), { what: 'lost link' });
  assert.equal(tunnel.openSockets, 0);
});

test('the tunnel refuses the pairing page, bad paths and floods, and cancels cleanly', async (t) => {
  const upstream = await upstreamServer();
  t.after(() => upstream.server.close());
  const out = collector();
  const tunnel = createTunnel({ port: upstream.port, send: out.send });

  tunnel.handle({ t: 'req', id: 'p', path: '/pair' });
  tunnel.handle({ t: 'req', id: 'q', path: '/pair/approve?x' });
  tunnel.handle({ t: 'req', id: 'r', path: '//evil.example/x' });
  tunnel.handle({ t: 'req', id: 'u', path: 'http://evil.example/' });
  assert.equal(out.byId('p')[0].status, 403);
  assert.equal(out.byId('q')[0].status, 403);
  assert.equal(out.byId('r')[0].t, 'error');
  assert.equal(out.byId('u')[0].t, 'error');
  assert.equal(upstream.seen.length, 0, 'nothing reached the Gate');

  tunnel.handle({ t: 'req', id: 'h', path: '/hang' });
  await until(() => out.byId('h').some((f) => f.t === 'chunk'), { what: 'hang started' });
  assert.equal(tunnel.openStreams, 1);
  tunnel.handle({ t: 'cancel', id: 'h' });
  assert.equal(tunnel.openStreams, 0);

  for (let index = 0; index < 33; index += 1) tunnel.handle({ t: 'req', id: `f${index}`, path: '/hang' });
  assert.equal(out.byId('f32')[0].t, 'error');
  tunnel.closeAll();
  assert.equal(tunnel.openStreams, 0);
});

// ---------------------------------------------------------------- worker

class FakeSocket {
  constructor() { this.sent = []; this.closed = null; }
  send(data) { if (this.closed) throw new Error('closed'); this.sent.push(data); }
  close(code, reason) { this.closed ??= { code, reason }; }
  controls() { return this.sent.filter((d) => typeof d === 'string').map((d) => JSON.parse(d)); }
  binary() { return this.sent.filter((d) => typeof d !== 'string'); }
  serializeAttachment(value) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return this.attachment ?? null; }
}

function fakeState() {
  const sockets = [];
  const store = new Map();
  return {
    sockets,
    store,
    acceptWebSocket(socket, tags) { sockets.push({ socket, tags }); },
    getWebSockets(tag) {
      return sockets.filter((entry) => !entry.socket.closed && (!tag || entry.tags.includes(tag))).map((entry) => entry.socket);
    },
    getTags(socket) { return sockets.find((entry) => entry.socket === socket)?.tags ?? []; },
    storage: {
      async get(key) { return store.get(key); },
      async put(key, value) { store.set(key, value); },
      async deleteAll() { store.clear(); },
      async setAlarm(when) { store.set('__alarm', when); },
    },
  };
}

function withWorkerGlobals(t) {
  const originals = { WebSocketPair: globalThis.WebSocketPair, Response: globalThis.Response };
  globalThis.WebSocketPair = class {
    constructor() { this[0] = new FakeSocket(); this[1] = new FakeSocket(); }
  };
  globalThis.Response = class {
    constructor(body, init = {}) { this.body = body; this.status = init.status ?? 200; this.webSocket = init.webSocket; }
  };
  t.after(() => Object.assign(globalThis, originals));
}

const ROOM = 'a'.repeat(64);
const upgrade = (role) => ({ url: `https://relay.example/v1/rooms/${ROOM}/${role}`, headers: new Headers({ upgrade: 'websocket' }) });

async function joinRoom(room, state, role) {
  const response = await room.fetch(upgrade(role));
  assert.equal(response.status, 101);
  return state.sockets.at(-1).socket;
}

test('the relay only routes 64-hex rooms with a gate or phone side', () => {
  assert.deepEqual(parseRoute(`/v1/rooms/${ROOM}/gate`), { roomId: ROOM, role: 'gate' });
  assert.equal(parseRoute(`/v1/rooms/${ROOM}/admin`), null);
  assert.equal(parseRoute('/v1/rooms/short/gate'), null);
  assert.equal(parseRoute(`/v1/rooms/${ROOM.toUpperCase()}/gate`), null);
  assert.equal(parseRoute(`/v1/rooms/${ROOM}/gate/extra`), null);
});

test('the worker answers health, 404s other paths and needs a websocket upgrade', async () => {
  const env = { ROOMS: { idFromName: (name) => name, get: () => ({ fetch: async () => 'room' }) } };
  assert.equal((await relayWorker.fetch(new Request('https://relay.example/health'), env)).status, 200);
  assert.equal((await relayWorker.fetch(new Request('https://relay.example/v1/rooms/x/gate'), env)).status, 404);
  assert.equal((await relayWorker.fetch(new Request(`https://relay.example/v1/rooms/${ROOM}/gate`), env)).status, 426);
  const upgraded = new Request(`https://relay.example/v1/rooms/${ROOM}/gate`, { headers: { upgrade: 'websocket' } });
  assert.equal(await relayWorker.fetch(upgraded, env), 'room');
});

test('a room passes binary frames between the two sides and tells each whether the other is there', async (t) => {
  withWorkerGlobals(t);
  const state = fakeState();
  const room = new Room(state, {});
  const gate = await joinRoom(room, state, 'gate');
  assert.deepEqual(gate.controls().at(-1), { t: 'peer', present: false });

  const lonely = new Uint8Array([1, 2, 3]).buffer;
  await room.webSocketMessage(gate, lonely);
  assert.deepEqual(gate.controls().at(-1), { t: 'peer', present: false });

  const phone = await joinRoom(room, state, 'phone');
  assert.deepEqual(gate.controls().at(-1), { t: 'peer', present: true });
  assert.deepEqual(phone.controls().at(-1), { t: 'peer', present: true });

  const frame = new Uint8Array([2, 9, 9]).buffer;
  await room.webSocketMessage(phone, frame);
  assert.deepEqual(gate.binary(), [frame]);
  await room.webSocketMessage(gate, frame);
  assert.deepEqual(phone.binary(), [frame]);
  assert.equal((await room.usage()).bytes, 9, 'a frame with nobody to take it still counts');

  // A reconnecting phone replaces the old socket, and the old one's close does
  // not tell the Gate its phone has gone.
  const phone2 = await joinRoom(room, state, 'phone');
  assert.equal(phone.closed.code, 4000);
  const before = gate.controls().length;
  await room.webSocketClose(phone);
  assert.equal(gate.controls().length, before);
  await room.webSocketClose(phone2);
  phone2.close(1000);
  assert.deepEqual(gate.controls().at(-1), { t: 'peer', present: false });
});

test('a room closes sockets that send text, oversized frames, floods or past the daily limit', async (t) => {
  withWorkerGlobals(t);
  const state = fakeState();
  let clock = 1_700_000_000_000;
  const room = new Room(state, { DAILY_BYTES: '10', FRAMES_PER_SECOND: '2' }, { now: () => clock });
  const gate = await joinRoom(room, state, 'gate');
  await room.webSocketMessage(gate, 'hello');
  assert.equal(gate.closed.code, 4002);

  const gate2 = await joinRoom(room, state, 'gate');
  await room.webSocketMessage(gate2, new ArrayBuffer(MAX_FRAME_BYTES + 1));
  assert.equal(gate2.closed.code, 4003);

  const gate3 = await joinRoom(room, state, 'gate');
  await room.webSocketMessage(gate3, new ArrayBuffer(1));
  await room.webSocketMessage(gate3, new ArrayBuffer(1));
  await room.webSocketMessage(gate3, new ArrayBuffer(1));
  assert.equal(gate3.closed.code, 4004);

  clock += 1_000;
  const gate4 = await joinRoom(room, state, 'gate');
  await room.webSocketMessage(gate4, new ArrayBuffer(9));
  assert.equal(gate4.closed.code, 4005);
  const gate5 = await joinRoom(room, state, 'gate');
  await room.webSocketMessage(gate5, new ArrayBuffer(8));
  assert.equal((await room.usage()).bytes, 10);
  assert.equal((await room.fetch(upgrade('phone'))).status, 429, 'a full room takes no new sockets today');

  clock += 24 * 60 * 60 * 1000;
  assert.equal((await room.usage()).bytes, 0, 'a new UTC day starts from zero');
});

test('a room writes its usage now and then, not once per frame', async (t) => {
  withWorkerGlobals(t);
  const state = fakeState();
  let writes = 0;
  const put = state.storage.put;
  state.storage.put = async (key, value) => { if (key === 'usage') writes += 1; await put(key, value); };
  let clock = 1_700_000_000_000;
  const room = new Room(state, {}, { now: () => clock });
  const gate = await joinRoom(room, state, 'gate');
  await joinRoom(room, state, 'phone');
  // Ten seconds of a call: 100 frames a second, 1 KiB each.
  for (let i = 0; i < 1000; i += 1) {
    clock += 10;
    await room.webSocketMessage(gate, new ArrayBuffer(1024));
  }
  assert.ok(writes >= 1 && writes <= 5, `${writes} writes for 1000 frames`);
  assert.equal((await room.usage()).bytes, 1000 * 1024, 'unwritten bytes still count');

  // A new object after hibernation reads the same total off the sockets and storage.
  assert.equal((await new Room(state, {}, { now: () => clock }).usage()).bytes, 1000 * 1024);

  await room.webSocketClose(gate);
  gate.close(1000);
  assert.equal(state.store.get('usage').bytes, 1000 * 1024, 'closing writes what was left');
});

test('a room nobody used for 30 days forgets what it stored', async (t) => {
  withWorkerGlobals(t);
  const state = fakeState();
  let clock = 1_700_000_000_000;
  const room = new Room(state, {}, { now: () => clock });
  const gate = await joinRoom(room, state, 'gate');
  await room.webSocketClose(gate);
  gate.close(1000);
  clock += 29 * 24 * 60 * 60 * 1000;
  await room.alarm();
  assert.ok(state.store.has('lastSeen'));
  clock += 2 * 24 * 60 * 60 * 1000;
  await room.alarm();
  assert.equal(state.store.size, 0);
});

// ---------------------------------------------------------------- service

/** An in-memory relay: the same room/role rules as the worker, over fake WebSockets. */
function fakeRelay() {
  const rooms = new Map();
  const opened = [];
  class RelaySocket extends EventTarget {
    constructor(url) {
      super();
      const match = /\/v1\/rooms\/([0-9a-f]{64})\/(gate|phone)$/.exec(new URL(url).pathname);
      if (!match) throw new Error(`bad relay url ${url}`);
      [, this.roomId, this.role] = match;
      this.url = url;
      this.readyState = 0;
      opened.push(this);
      queueMicrotask(() => {
        if (this.readyState === 3) return; // closed while still connecting
        const room = rooms.get(this.roomId) ?? {};
        rooms.set(this.roomId, room);
        const replaced = room[this.role];
        room[this.role] = this;
        replaced?.close(4000);
        this.readyState = 1;
        this.dispatchEvent(new Event('open'));
        announce(room);
      });
    }
    // The `ws` client's own event style, which it uses for pongs.
    on(name, listener) { this.addEventListener(name, listener); }
    send(data) {
      if (this.readyState !== 1) return;
      const peer = rooms.get(this.roomId)?.[this.role === 'gate' ? 'phone' : 'gate'];
      const copy = Buffer.from(data);
      if (peer?.readyState === 1) queueMicrotask(() => peer.dispatchEvent(Object.assign(new Event('message'), { data: copy })));
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      const room = rooms.get(this.roomId);
      if (room?.[this.role] === this) delete room[this.role];
      queueMicrotask(() => this.dispatchEvent(new Event('close')));
      // As the worker does: a replaced socket closing tells the other side nothing.
      if (room && !room[this.role]) announce(room);
    }
  }
  function announce(room) {
    for (const [role, other] of [['gate', 'phone'], ['phone', 'gate']]) {
      const socket = room[role];
      if (socket?.readyState === 1) {
        const data = JSON.stringify({ t: 'peer', present: Boolean(room[other]) });
        queueMicrotask(() => socket.dispatchEvent(Object.assign(new Event('message'), { data })));
      }
    }
  }
  return { RelaySocket, rooms, opened };
}

/** A phone: dials the room, runs the initiator, and collects decrypted frames. */
function fakePhone(relay, { relayUrl, gatePublicKey, roomId, keyPair = generateKeyPair(), name = 'Pixel' }) {
  const phone = { messages: [], keyPair, handshakeHash: null, failures: [] };
  const socket = new relay.RelaySocket(`${relayUrl}/v1/rooms/${roomId}/phone`);
  phone.socket = socket;
  phone.channel = createInitiatorChannel({
    send: (frame) => socket.send(frame),
    staticKeyPair: keyPair,
    gatePublicKey,
    hello: { name },
    onEstablished: ({ handshakeHash }) => { phone.handshakeHash = handshakeHash; },
    onMessage: (message) => phone.messages.push(message),
    onFailure: (error) => phone.failures.push(error),
  });
  socket.addEventListener('open', () => phone.channel.start());
  socket.addEventListener('message', (event) => {
    if (typeof event.data !== 'string') phone.channel.receive(event.data);
  });
  phone.request = (id, path) => phone.channel.sendMessage({ t: 'req', id, method: 'GET', path, headers: {} });
  return phone;
}

function parseLink(link) {
  const url = new URL(link);
  assert.equal(url.protocol, 'versutus:');
  const k = Buffer.from(url.searchParams.get('k'), 'base64url');
  const p = Buffer.from(url.searchParams.get('p'), 'base64url');
  return { relayUrl: url.searchParams.get('r'), gatePublicKey: k, roomId: roomIdFor(k, p), code: url.searchParams.get('c') };
}

async function serviceFixture(t, { home, pairing = { openWindow: async () => 'ABCD-2345' }, ...options } = {}) {
  const upstream = await upstreamServer();
  t.after(() => upstream.server.close());
  const relay = fakeRelay();
  const logs = [];
  const dir = home ?? await mkdtemp(join(tmpdir(), 'gate-relay-'));
  const make = () => createRelayService({
    home: dir,
    relayUrl: 'https://relay.example.workers.dev/',
    getPort: () => upstream.port,
    pairing,
    WebSocketImpl: relay.RelaySocket,
    log: (line) => logs.push(line),
    ...options,
  });
  const service = make();
  t.after(() => service.stop());
  await service.start();
  return { service, relay, logs, upstream, dir, make };
}

test('relay addresses must be https or wss, except a local test relay', () => {
  assert.equal(normalizeRelayUrl('https://relay.example.dev/'), 'wss://relay.example.dev');
  assert.equal(normalizeRelayUrl('wss://relay.example.dev/base/?x=1#y'), 'wss://relay.example.dev/base');
  assert.equal(normalizeRelayUrl('http://127.0.0.1:8787'), 'ws://127.0.0.1:8787');
  assert.equal(normalizeRelayUrl('http://relay.example.dev'), null);
  assert.equal(normalizeRelayUrl('ftp://relay.example.dev'), null);
  assert.equal(normalizeRelayUrl('not a url'), null);
  assert.equal(normalizeRelayUrl(''), null);
  assert.throws(() => createRelayService({ home: tmpdir(), relayUrl: 'http://x.example', getPort: () => 1 }), /https/);
  const link = pairingLink({ relayUrl: 'wss://r.example', gatePublicKey: Buffer.alloc(32, 1), pairingId: Buffer.alloc(16, 2), pairingCode: 'ABCD-2345' });
  assert.match(link, /^versutus:\/\/relay\?r=wss%3A%2F%2Fr\.example&k=[\w-]{43}&p=[\w-]{22}&c=ABCD-2345$/);
});

test('pairing through the relay: the phone joins, the operator types its code, then requests flow', async (t) => {
  const { service, relay, dir } = await serviceFixture(t);
  const identity = JSON.parse(await readFile(join(dir, 'relay', 'identity.json'), 'utf8'));
  assert.ok(identity.secretKey);
  if (process.platform !== 'win32') assert.equal((await stat(join(dir, 'relay', 'identity.json'))).mode & 0o777, 0o600);

  const { link, expiresAt } = await service.openPairing();
  assert.ok(expiresAt > Date.now());
  const target = parseLink(link);
  assert.equal(target.code, 'ABCD-2345');
  assert.deepEqual(target.gatePublicKey, service.publicKey);
  assert.equal(service.pairingStatus().phone, null);
  assert.ok(!JSON.stringify(service.pairingStatus()).match(/"code"/), 'the page never sees the code');

  const phone = fakePhone(relay, target);
  await until(() => phone.messages.some((m) => m.t === 'pair' && m.state === 'confirm'), { what: 'confirm prompt' });
  assert.deepEqual(service.pairingStatus().phone, { name: 'Pixel' });

  // Before the operator confirms, nothing reaches the Gate.
  phone.request('early', '/v1/anything');
  await until(() => phone.messages.some((m) => m.id === 'early'), { what: 'early refusal' });
  assert.equal(phone.messages.find((m) => m.id === 'early').t, 'error');

  const code = shortAuthenticationCode(phone.handshakeHash);
  const wrong = code === '000000' ? '111111' : '000000';
  assert.equal(await service.confirmPairing(wrong), false);
  assert.equal(await service.confirmPairing(code), true);
  await until(() => phone.messages.some((m) => m.t === 'pair' && m.state === 'paired'), { what: 'paired' });
  assert.equal(service.pairingStatus(), null);
  assert.deepEqual(service.listPairings().map((p) => p.name), ['Pixel']);

  phone.request('r1', '/v1/status');
  await until(() => phone.messages.some((m) => m.id === 'r1' && m.t === 'end'), { what: 'tunnelled response' });
  assert.equal(phone.messages.find((m) => m.id === 'r1' && m.t === 'res').status, 200);

  const saved = JSON.parse(await readFile(join(dir, 'relay', 'pairings.json'), 'utf8'));
  assert.equal(saved.pairings[0].phoneKey, phone.keyPair.publicKey.toString('base64url'));
});

test('three wrong codes end the pairing, and a second phone cannot take over the window', async (t) => {
  const { service, relay, logs } = await serviceFixture(t);
  const target = parseLink((await service.openPairing()).link);
  const phone = fakePhone(relay, target);
  await until(() => service.pairingStatus()?.phone, { what: 'phone joined' });

  const intruder = fakePhone(relay, { ...target, name: 'Not mine' });
  await until(() => logs.some((line) => /second phone/.test(line)), { what: 'second phone refused' });
  assert.deepEqual(service.pairingStatus().phone, { name: 'Pixel' });
  assert.ok(intruder.channel);

  const real = shortAuthenticationCode(phone.handshakeHash);
  const wrong = real === '123456' ? '654321' : '123456';
  assert.equal(await service.confirmPairing(wrong), false);
  assert.equal(await service.confirmPairing('12'), false);
  assert.equal(await service.confirmPairing(wrong), false);
  assert.equal(service.pairingStatus(), null);
  assert.equal(await service.confirmPairing(real), false, 'the window is gone');
  assert.deepEqual(service.listPairings(), []);
});

test('a paired room answers only its pinned phone, survives a restart and closes on revoke', async (t) => {
  const first = await serviceFixture(t);
  const target = parseLink((await first.service.openPairing()).link);
  const keyPair = generateKeyPair();
  const phone = fakePhone(first.relay, { ...target, keyPair });
  await until(() => phone.handshakeHash, { what: 'handshake' });
  await until(() => first.service.pairingStatus()?.phone);
  assert.equal(await first.service.confirmPairing(shortAuthenticationCode(phone.handshakeHash)), true);
  await first.service.stop();

  // A fresh Gate process on the same home reconnects the paired room.
  const relay = fakeRelay();
  const logs = [];
  const service = createRelayService({
    home: first.dir,
    relayUrl: 'https://relay.example.workers.dev',
    getPort: () => first.upstream.port,
    WebSocketImpl: relay.RelaySocket,
    log: (line) => logs.push(line),
  });
  t.after(() => service.stop());
  await service.start();
  assert.deepEqual(service.publicKey, target.gatePublicKey, 'the Gate key survived the restart');
  await until(() => relay.rooms.get(target.roomId)?.gate, { what: 'gate rejoined' });

  const stranger = fakePhone(relay, { ...target, name: 'Stranger' });
  await until(() => logs.some((line) => /refused an unknown phone key/.test(line)), { what: 'stranger refused' });
  stranger.socket.close();

  const back = fakePhone(relay, { ...target, keyPair });
  await until(() => back.messages.some((m) => m.t === 'ready'), { what: 'pinned phone told it may send' });
  assert.equal(stranger.messages.length, 0, 'the stranger never heard ready');
  back.request('r2', '/v1/status');
  await until(() => back.messages.some((m) => m.id === 'r2' && m.t === 'end'), { what: 'pinned phone response' });

  assert.equal(await service.revoke(target.roomId), true);
  assert.equal(await service.revoke(target.roomId), false);
  assert.deepEqual(service.listPairings(), []);
  await until(() => back.messages.some((m) => m.t === 'pair' && m.state === 'revoked'), { what: 'told at once' });
  assert.ok(relay.rooms.get(target.roomId)?.gate, 'the Gate stays in the room to say so again');
});

test('opening a pairing needs a running relay, and cancel closes the unpaired room', async (t) => {
  const { service, relay } = await serviceFixture(t);
  const target = parseLink((await service.openPairing()).link);
  await until(() => relay.rooms.get(target.roomId)?.gate, { what: 'room open' });
  service.cancelPairing();
  assert.equal(service.pairingStatus(), null);
  await until(() => !relay.rooms.get(target.roomId)?.gate, { what: 'room closed' });
  await service.stop();
  await assert.rejects(() => service.openPairing(), /not running/);
});

test('a relay pairing that is cancelled takes the code in its link with it', async (t) => {
  const store = new PairingStore(join(await mkdtemp(join(tmpdir(), 'gate-window-')), 'pairing.json'));
  const { service, relay } = await serviceFixture(t, { pairing: store });

  // The code in the link also opens the direct route, so Cancel must end it.
  const cancelled = parseLink((await service.openPairing()).link);
  await service.cancelPairing();
  assert.equal(await store.verifyCode(cancelled.code), false);
  assert.equal(await store.verifyCode(cancelled.code, { viaRelay: true }), false);
  assert.equal(await store.isWindowOpen(), false);

  // So must the third wrong code.
  const guessed = parseLink((await service.openPairing()).link);
  const phone = fakePhone(relay, guessed);
  await until(() => service.pairingStatus()?.phone, { what: 'phone joined' });
  const real = shortAuthenticationCode(phone.handshakeHash);
  const wrong = real === '123456' ? '654321' : '123456';
  for (let attempt = 0; attempt < 3; attempt += 1) await service.confirmPairing(wrong);
  assert.equal(await store.verifyCode(guessed.code), false);
  assert.equal(await store.verifyCode(guessed.code, { viaRelay: true }), false);
  assert.equal(await store.isWindowOpen(), false);

  // A window the operator opened since belongs to them, and stays.
  await service.openPairing();
  const theirs = await store.openWindow(60_000);
  await service.cancelPairing();
  assert.equal(await store.verifyCode(theirs), true);
});

test('a Gate keeps its relay key in the Gate home, never in the code folder', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gate-relay-root-'));
  const gateHome = await mkdtemp(join(tmpdir(), 'gate-relay-home-'));
  const gate = await createGate({ root, gateHome, port: 0, relayUrl: 'http://127.0.0.1:1' });
  t.after(() => gate.close());
  const identity = join(gateHome, 'relay', 'identity.json');
  for (let attempt = 0; attempt < 100 && !existsSync(identity) && !existsSync(join(root, 'relay')); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(existsSync(join(root, 'relay')), false, 'the relay wrote into the code folder');
  assert.equal(existsSync(identity), true, 'no relay identity in the Gate home');
});

// ---------------------------------------------------------------- how pairing ends, and who the PC is

const said = (phone, state) => phone.messages.find((m) => m.t === 'pair' && m.state === state);
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const wrongFor = (phone) => (shortAuthenticationCode(phone.handshakeHash) === '123456' ? '654321' : '123456');

async function joined(service, relay, target, options = {}) {
  const phone = fakePhone(relay, { ...target, ...options });
  await until(() => said(phone, 'confirm'), { what: 'confirm prompt' });
  return phone;
}

async function paired(fixtureResult, keyPair = generateKeyPair()) {
  const { service, relay } = fixtureResult;
  const target = parseLink((await service.openPairing()).link);
  const phone = await joined(service, relay, target, { keyPair });
  assert.equal(await service.confirmPairing(shortAuthenticationCode(phone.handshakeHash)), true);
  await until(() => said(phone, 'paired'), { what: 'paired' });
  return { target, phone, keyPair };
}

test('paired and ready say who the PC is', async (t) => {
  const fx = await serviceFixture(t);
  const { target, phone, keyPair } = await paired(fx);
  const { gateId } = JSON.parse(await readFile(join(fx.dir, 'gate-id.json'), 'utf8'));
  assert.match(gateId, /^[0-9a-f]{32}$/);
  assert.deepEqual(said(phone, 'paired'), { t: 'pair', state: 'paired', host: hostname(), gateId });

  phone.socket.close();
  const back = fakePhone(fx.relay, { ...target, keyPair });
  await until(() => back.messages.some((m) => m.t === 'ready'), { what: 'ready' });
  assert.deepEqual(back.messages.find((m) => m.t === 'ready'), { t: 'ready', host: hostname(), gateId });
});

test('three wrong codes and Cancel each tell the phone why, then close the room', async (t) => {
  const { service, relay } = await serviceFixture(t);
  for (const reason of ['codes', 'cancelled']) {
    const target = parseLink((await service.openPairing()).link);
    const phone = await joined(service, relay, target);
    if (reason === 'codes') {
      for (let attempt = 0; attempt < 3; attempt += 1) await service.confirmPairing(wrongFor(phone));
    } else await service.cancelPairing();
    await until(() => said(phone, 'ended'), { what: reason });
    assert.deepEqual(said(phone, 'ended'), { t: 'pair', state: 'ended', reason });
    await until(() => !relay.rooms.get(target.roomId)?.gate, { what: 'room closed' });
    phone.socket.close();
  }
});

test('an expired window tells the joined phone, whether the clock or a confirm finds it', async (t) => {
  let clock = Date.now();
  const timers = [];
  const fx = await serviceFixture(t, {
    now: () => clock,
    setTimer: (run, delay) => { const timer = setTimeout(run, delay); timers.push({ run, delay }); return timer; },
  });
  const { service, relay } = fx;

  const byTimer = parseLink((await service.openPairing()).link);
  const first = await joined(service, relay, byTimer);
  timers.filter((timer) => timer.delay === PAIRING_WINDOW_MS).at(-1).run();
  await until(() => said(first, 'ended'), { what: 'expired by timer' });
  assert.equal(said(first, 'ended').reason, 'expired');
  assert.equal(service.pairingStatus(), null);
  await until(() => !relay.rooms.get(byTimer.roomId)?.gate, { what: 'room closed' });

  const late = parseLink((await service.openPairing()).link);
  const second = await joined(service, relay, late);
  clock += PAIRING_WINDOW_MS;
  assert.equal(await service.confirmPairing(shortAuthenticationCode(second.handshakeHash)), false);
  await until(() => said(second, 'ended'), { what: 'expired at confirm' });
  assert.equal(said(second, 'ended').reason, 'expired');
  assert.deepEqual(service.listPairings(), []);
});

test('a phone that leaves unconfirmed frees the window, and the wrong codes still count', async (t) => {
  const { service, relay } = await serviceFixture(t);
  const target = parseLink((await service.openPairing()).link);
  const first = await joined(service, relay, target);
  assert.equal(await service.confirmPairing(wrongFor(first)), false);
  assert.equal(await service.confirmPairing(wrongFor(first)), false);

  first.socket.close();
  await until(() => service.pairingStatus() && !service.pairingStatus().phone, { what: 'window freed' });
  assert.equal(await service.confirmPairing(shortAuthenticationCode(first.handshakeHash)), false, 'nobody to confirm');
  assert.deepEqual(service.listPairings(), []);

  const second = await joined(service, relay, target, { name: 'Second' });
  assert.deepEqual(service.pairingStatus().phone, { name: 'Second' });
  assert.equal(await service.confirmPairing(wrongFor(second)), false);
  assert.equal(service.pairingStatus(), null, 'the third miss of the window ends it');
  await until(() => said(second, 'ended'), { what: 'ended' });
});

test('a paired room that is confirmed once stays with that phone', async (t) => {
  const { service, relay } = await serviceFixture(t);
  const target = parseLink((await service.openPairing()).link);
  const phone = await joined(service, relay, target);
  const code = shortAuthenticationCode(phone.handshakeHash);
  // Confirm tapped twice, and Cancel landing while the first is still saving.
  const results = await Promise.all([service.confirmPairing(code), service.confirmPairing(code), service.cancelPairing()]);
  assert.deepEqual(results.slice(0, 2), [true, false]);
  await until(() => said(phone, 'paired'), { what: 'paired' });
  await settle();
  assert.equal(phone.messages.filter((m) => m.state === 'paired').length, 1);
  assert.equal(said(phone, 'ended'), undefined);
});

test('two Open taps leave one pairing room', async (t) => {
  const { service, relay } = await serviceFixture(t);
  const [one, two] = await Promise.all([service.openPairing(), service.openPairing()]);
  await settle();
  const live = [one, two].map((opened) => parseLink(opened.link).roomId).filter((roomId) => relay.rooms.get(roomId)?.gate);
  assert.deepEqual(live, [parseLink(service.pairingStatus().link).roomId]);
});

test('a removed phone is told so, and only it, and nothing it sends passes', async (t) => {
  const fx = await serviceFixture(t);
  const { service, relay, upstream, dir } = fx;
  const { target, phone, keyPair } = await paired(fx);
  assert.equal(await service.revoke(target.roomId), true);
  await until(() => said(phone, 'revoked'), { what: 'revoked while connected' });
  assert.deepEqual(said(phone, 'revoked'), { t: 'pair', state: 'revoked' });
  const before = upstream.seen.length;
  phone.request('after', '/v1/status');
  await settle();
  phone.socket.close();

  const stranger = fakePhone(relay, target);
  await settle();
  assert.deepEqual(stranger.messages, [], 'a key that was never paired learns nothing');
  stranger.socket.close();

  await service.stop();
  const restarted = fx.make();
  t.after(() => restarted.stop());
  await restarted.start();
  assert.deepEqual(restarted.listPairings(), []);
  await until(() => relay.rooms.get(target.roomId)?.gate, { what: 'gate back in the removed room' });
  const back = fakePhone(relay, { ...target, keyPair });
  await until(() => said(back, 'revoked'), { what: 'revoked on reconnect' });
  back.request('again', '/v1/status');
  await settle();
  assert.deepEqual(back.messages.map((m) => m.state ?? m.t), ['revoked']);
  assert.equal(upstream.seen.length, before, 'nothing reached the Gate');

  const saved = JSON.parse(await readFile(join(dir, 'relay', 'pairings.json'), 'utf8'));
  assert.deepEqual(Object.keys(saved.revoked[0]).sort(), ['phoneKey', 'revokedAt', 'roomId']);
});

test('a phone removed while it is still connecting never gets through', async (t) => {
  const fx = await serviceFixture(t);
  const { service, relay, upstream } = fx;
  const { target, phone, keyPair } = await paired(fx);
  phone.socket.close();
  await settle();

  const back = fakePhone(relay, { ...target, keyPair });
  // Remove lands in the same turn as the phone's last handshake frame.
  await until(() => back.handshakeHash, { what: 'handshake' });
  await service.revoke(target.roomId);
  await settle();
  back.request('raced', '/v1/status');
  await settle();
  assert.equal(upstream.seen.length, 0);
  assert.equal(back.messages.some((m) => m.id === 'raced'), false);
});

test('a removal is forgotten after 30 days', async (t) => {
  let clock = Date.now();
  const fx = await serviceFixture(t, { now: () => clock });
  const { target } = await paired(fx);
  await fx.service.revoke(target.roomId);
  await fx.service.stop();

  clock += 30 * 24 * 60 * 60 * 1000 + 1;
  fx.relay.rooms.delete(target.roomId);
  const restarted = fx.make();
  t.after(() => restarted.stop());
  await restarted.start();
  await settle();
  assert.equal(fx.relay.rooms.get(target.roomId)?.gate, undefined);
  const saved = JSON.parse(await readFile(join(fx.dir, 'relay', 'pairings.json'), 'utf8'));
  assert.deepEqual(saved.revoked, []);
});

// ---------------------------------------------------------------- the relay's code stays on the relay

test('the tunnel marks its own requests and drops any mark a phone sends', async (t) => {
  const upstream = await upstreamServer();
  t.after(() => upstream.server.close());
  const out = collector();
  const tunnel = createTunnel({ port: upstream.port, send: out.send });
  tunnel.handle({
    t: 'req', id: 'a', path: '/v1/thing',
    headers: { [RELAY_MARK_HEADER]: 'guess', [RELAY_MARK_HEADER.toUpperCase()]: 'guess', 'X-Versutus-Relay-Mark': 'guess' },
  });
  await until(() => out.done('a'), { what: 'response' });
  assert.equal(upstream.seen[0].headers[RELAY_MARK_HEADER], RELAY_MARK);
  assert.ok(RELAY_MARK.length >= 32);
});

test('a long body sent in pieces reaches the Gate whole', async (t) => {
  const upstream = await upstreamServer();
  t.after(() => upstream.server.close());
  const out = collector();
  const tunnel = createTunnel({ port: upstream.port, send: out.send });
  const pieces = ['a', 'b', 'c'].map((letter) => letter.repeat(CHUNK_BYTES));
  tunnel.handle({ t: 'req', id: 'long', method: 'POST', path: '/v1/thing', streaming: true });
  for (const piece of pieces) tunnel.handle({ t: 'chunk', id: 'long', data: Buffer.from(piece).toString('base64') });
  tunnel.handle({ t: 'end', id: 'long' });
  await until(() => out.done('long'), { what: 'response' });
  assert.equal(upstream.seen[0].body, pieces.join(''));
});

test('a body on a relayed GET cannot smuggle a second request to the Gate', async (t) => {
  const upstream = await upstreamServer();
  t.after(() => upstream.server.close());
  const out = collector();
  const tunnel = createTunnel({ port: upstream.port, send: out.send });
  const smuggled = Buffer.from('GET /pair HTTP/1.1\r\nHost: localhost\r\n\r\n').toString('base64');
  tunnel.handle({ t: 'req', id: 'whole', method: 'GET', path: '/one', body: smuggled });
  tunnel.handle({ t: 'req', id: 'streamed', method: 'GET', path: '/two', streaming: true });
  tunnel.handle({ t: 'chunk', id: 'streamed', data: smuggled });
  tunnel.handle({ t: 'end', id: 'streamed' });
  await until(() => out.done('whole') && out.done('streamed'), { what: 'both' });
  await settle();
  assert.deepEqual(upstream.seen.map((request) => request.url).sort(), ['/one', '/two']);
});

function signedAccessBody(code) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyB64Url = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  const deviceId = deriveDeviceId(publicKeyB64Url);
  const fields = { deviceId, clientId: 'mobile', role: 'operator', scopes: [], signedAtMs: Date.now() };
  return () => {
    fields.signedAtMs += 1;
    return {
      device: { id: deviceId, publicKey: publicKeyB64Url, clientId: fields.clientId },
      role: fields.role,
      scopes: fields.scopes,
      signedAtMs: fields.signedAtMs,
      signature: sign(null, Buffer.from(buildSignedPayload(fields)), privateKey).toString('base64url'),
      code,
    };
  };
}

test('the code in the relay link pairs through the relay and nowhere else', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'gate-relay-root-'));
  const gateHome = await mkdtemp(join(tmpdir(), 'gate-relay-home-'));
  const gate = await createGate({ root, gateHome, port: 0, relayUrl: '' });
  const port = gate.port;
  t.after(() => gate.close());
  const store = new PairingStore(join(root, '.pairing.json'));
  const relay = fakeRelay();
  const service = createRelayService({
    home: gateHome, relayUrl: 'https://relay.example.workers.dev', getPort: () => port,
    pairing: store, WebSocketImpl: relay.RelaySocket, log: () => {},
  });
  await service.start();
  t.after(() => service.stop());

  const direct = async (body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}/.well-known/gateway/access`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  const target = parseLink((await service.openPairing()).link);
  const attacker = signedAccessBody(target.code);
  const guessing = { [RELAY_MARK_HEADER]: 'A'.repeat(RELAY_MARK.length) };
  for (const headers of [{}, guessing, { [RELAY_MARK_HEADER]: 'short' }]) {
    const answer = await direct(attacker(), headers);
    const wrong = await direct({ ...attacker(), code: 'ZZZZ-ZZZZ' }, headers);
    assert.equal(answer.status, 202, 'no token: it only waits for the operator');
    assert.equal(answer.status, wrong.status);
    assert.equal(answer.body.token, undefined);
  }
  assert.equal(await store.isWindowOpen(), false, 'the relay window grants no direct phone');
  assert.equal(await store.activeCode(), null, 'and its code is not one to show for Wi-Fi');

  // With a Wi-Fi window open the relay code is just another wrong code.
  const wifi = await store.openWindow(60_000);
  const refused = await direct(attacker());
  const wrong = await direct({ ...attacker(), code: 'ZZZZ-ZZZZ' });
  assert.equal(refused.status, 403);
  assert.deepEqual(refused, wrong);

  // Through the tunnel, after the six digits, the same code is good: the failed tries did not spend it.
  const phone = await joined(service, relay, target);
  assert.equal(await service.confirmPairing(shortAuthenticationCode(phone.handshakeHash)), true);
  await until(() => said(phone, 'paired'), { what: 'paired' });
  const owner = signedAccessBody(target.code);
  phone.channel.sendMessage({
    t: 'req', id: 'grant', method: 'POST', path: '/.well-known/gateway/access',
    headers: { 'content-type': 'application/json', 'X-Versutus-Relay-Mark': 'nonsense' },
    body: Buffer.from(JSON.stringify(owner())).toString('base64'),
  });
  await until(() => phone.messages.some((m) => m.id === 'grant' && m.t === 'end'), { what: 'grant' });
  assert.equal(phone.messages.find((m) => m.id === 'grant' && m.t === 'res').status, 200);

  // The Wi-Fi window the operator opened by hand is as it was.
  assert.equal((await direct(signedAccessBody(wifi)())).status, 200);
});

test('a removal is not undone by a save that was already on its way', async (t) => {
  const fx = await serviceFixture(t);
  const { target, phone, keyPair } = await paired(fx);
  phone.socket.close();
  await settle();
  // Each round: the phone connects, which saves its last-seen time, as Remove saves.
  const back = fakePhone(fx.relay, { ...target, keyPair });
  await until(() => back.handshakeHash, { what: 'handshake' });
  await fx.service.revoke(target.roomId);
  await until(() => said(back, 'revoked'), { what: 'told, however the two crossed' });
  await settle();
  const saved = JSON.parse(await readFile(join(fx.dir, 'relay', 'pairings.json'), 'utf8'));
  assert.deepEqual(saved.pairings, []);
});

async function leave(service, phone) {
  phone.socket.close();
  await until(() => !service.pairingStatus()?.phone, { what: 'phone left' });
}

test('a window can be joined ten times, and the tenth phone still pairs', async (t) => {
  const { service, relay } = await serviceFixture(t);
  const target = parseLink((await service.openPairing()).link);
  const keyPair = generateKeyPair();
  for (let join = 1; join < 10; join += 1) await leave(service, await joined(service, relay, target, { keyPair }));
  const tenth = await joined(service, relay, target, { keyPair });
  assert.equal(await service.confirmPairing(shortAuthenticationCode(tenth.handshakeHash)), true);
  await until(() => said(tenth, 'paired'), { what: 'paired' });
});

test('the eleventh join ends the window and takes its relay code with it', async (t) => {
  const store = new PairingStore(join(await mkdtemp(join(tmpdir(), 'gate-window-')), 'pairing.json'));
  const { service, relay } = await serviceFixture(t, { pairing: store });
  const target = parseLink((await service.openPairing()).link);
  for (let count = 1; count <= 10; count += 1) await leave(service, await joined(service, relay, target));

  const eleventh = fakePhone(relay, target);
  await until(() => said(eleventh, 'ended'), { what: 'told it ended' });
  assert.deepEqual(eleventh.messages, [{ t: 'pair', state: 'ended', reason: 'expired' }]);
  assert.equal(service.pairingStatus(), null);
  assert.equal(await service.confirmPairing(shortAuthenticationCode(eleventh.handshakeHash)), false);
  await until(() => !relay.rooms.get(target.roomId)?.gate, { what: 'room closed' });
  await settle();
  assert.equal(await store.verifyCode(target.code, { viaRelay: true }), false);
});

test('the page is told the tries left, why a window ended, and that a phone left', async (t) => {
  const { service, relay } = await serviceFixture(t);
  const target = parseLink((await service.openPairing()).link);
  assert.equal(service.pairingOutcome(), null);
  const first = await joined(service, relay, target);
  const turn = service.pairingStatus().turn;
  assert.equal(service.pairingStatus().triesLeft, 3);
  await service.confirmPairing(wrongFor(first));
  assert.equal(service.pairingStatus().triesLeft, 2);

  await leave(service, first);
  assert.equal(service.pairingOutcome(), 'left');
  const second = await joined(service, relay, target);
  assert.equal(service.pairingOutcome(), null);
  assert.ok(service.pairingStatus().turn > turn, 'a new code on the phone');
  await service.confirmPairing(wrongFor(second));
  await service.confirmPairing(wrongFor(second));
  assert.equal(service.pairingOutcome(), 'codes');

  await service.openPairing();
  assert.equal(service.pairingOutcome(), null);
  await service.cancelPairing();
  assert.equal(service.pairingOutcome(), null, 'the operator knows they cancelled');
});

test('a window that ran out is reported to the page', async (t) => {
  let clock = 1_700_000_000_000;
  const { service } = await serviceFixture(t, { now: () => clock });
  await service.openPairing();
  clock += 5 * 60 * 1000;
  assert.equal(service.pairingStatus(), null);
  assert.equal(service.pairingOutcome(), 'expired');
});

test('a connected phone is listed as here, and leaving is when it was last seen', async (t) => {
  let clock = 1_700_000_000_000;
  const fx = await serviceFixture(t, { now: () => clock });
  const { phone } = await paired(fx);
  await until(() => fx.service.listPairings()[0]?.here, { what: 'here' });
  clock += 60 * 60 * 1000;
  phone.socket.close();
  await until(() => !fx.service.listPairings()[0].here, { what: 'gone' });
  assert.equal(fx.service.listPairings()[0].lastSeenAt, new Date(clock).toISOString());
  await settle();
});

test('the tunnel\'s mark says which room a request came through', async (t) => {
  const upstream = await upstreamServer();
  t.after(() => upstream.server.close());
  const out = collector();
  const roomId = 'a'.repeat(64);
  const tunnel = createTunnel({ port: upstream.port, send: out.send, roomId });
  tunnel.handle({ t: 'req', id: 'a', path: '/v1/thing', headers: { [RELAY_MARK_HEADER]: `${RELAY_MARK}.${'b'.repeat(64)}` } });
  await until(() => out.done('a'), { what: 'response' });
  assert.equal(upstream.seen[0].headers[RELAY_MARK_HEADER], `${RELAY_MARK}.${roomId}`);
});

test('a pairing keeps the device that uses its room, written only when it changes', async (t) => {
  const fx = await serviceFixture(t);
  const { service, dir } = fx;
  const { target, phone } = await paired(fx);
  phone.request('r1', '/v1/status');
  await until(() => phone.messages.some((m) => m.id === 'r1' && m.t === 'end'), { what: 'tunnelled response' });
  assert.equal(fx.upstream.seen.at(-1).headers[RELAY_MARK_HEADER], `${RELAY_MARK}.${target.roomId}`);
  assert.equal(service.deviceFor(target.roomId), null);

  const file = join(dir, 'relay', 'pairings.json');
  await service.noteDevice(target.roomId, 'phone-1');
  assert.equal(service.deviceFor(target.roomId), 'phone-1');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).pairings[0].deviceId, 'phone-1');
  const written = await readFile(file, 'utf8');
  const before = (await stat(file)).mtimeMs;
  await settle();
  await service.noteDevice(target.roomId, 'phone-1');
  await service.noteDevice('f'.repeat(64), 'phone-9');
  assert.equal((await stat(file)).mtimeMs, before);
  assert.equal(await readFile(file, 'utf8'), written);
  assert.ok(!('deviceId' in service.listPairings()[0]), 'the page is not told device ids');
});

test('removing an older pairing of a phone that paired again does not name the device', async (t) => {
  let clock = Date.now();
  const fx = await serviceFixture(t, { now: () => clock });
  const { service } = fx;
  const older = await paired(fx);
  await service.noteDevice(older.target.roomId, 'phone-1');
  clock += 1_000;
  const newer = await paired(fx);
  await service.noteDevice(newer.target.roomId, 'phone-1');
  assert.equal(service.deviceFor(older.target.roomId), null);
  assert.equal(service.deviceFor(newer.target.roomId), 'phone-1');
});

test('a phone whose code was already given in this window ends it and is not paired', async (t) => {
  // Stands in for a phone that ground its last handshake payload until its
  // six digits matched the ones an earlier phone still shows.
  const { service, relay } = await serviceFixture(t, { codeFor: () => '123456' });
  const target = parseLink((await service.openPairing()).link);
  await leave(service, await joined(service, relay, target));

  const attacker = fakePhone(relay, { ...target, name: 'Pixel' });
  await until(() => attacker.messages.length, { what: 'the attacker to hear something' });
  assert.equal(await service.confirmPairing('123456'), false);
  assert.deepEqual(service.listPairings(), []);
  assert.deepEqual(attacker.messages, [{ t: 'pair', state: 'ended', reason: 'expired' }]);
  assert.equal(service.pairingStatus(), null);
  assert.equal(service.pairingOutcome(), 'expired');
});

test('a phone that reconnects over a half-open socket hears nothing from its old streams', async (t) => {
  const open = [];
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: one\n\n');
    open.push(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { service, relay } = await serviceFixture(t, { getPort: () => server.address().port });
  const target = parseLink((await service.openPairing()).link);
  const keyPair = generateKeyPair();
  const first = await joined(service, relay, target, { keyPair });
  assert.equal(await service.confirmPairing(shortAuthenticationCode(first.handshakeHash)), true);
  await until(() => said(first, 'paired'), { what: 'paired' });
  first.request('old', '/stream');
  await until(() => first.messages.some((m) => m.t === 'chunk'), { what: 'the old stream' });

  // The same phone dials again; the relay never said the first one left.
  const second = fakePhone(relay, { ...target, keyPair });
  await until(() => second.messages.some((m) => m.t === 'ready'), { what: 'ready' });
  open[0].write('data: two\n\n');
  await settle();
  assert.deepEqual(second.messages.filter((m) => m.id === 'old'), []);
  assert.equal(open[0].destroyed, true, 'the old request is still running');
});

test('a Confirm keeps its code good for another minute, through Show the code', async (t) => {
  const store = new PairingStore(join(await mkdtemp(join(tmpdir(), 'gate-window-')), 'pairing.json'));
  const { service, relay } = await serviceFixture(t, { pairing: store });
  const target = parseLink((await service.openPairing()).link);
  const phone = await joined(service, relay, target);
  assert.equal(await service.confirmPairing(shortAuthenticationCode(phone.handshakeHash)), true);

  const next = parseLink((await service.openPairing()).link);
  assert.notEqual(next.code, target.code);
  assert.equal(await store.verifyCode(target.code), false, 'still only through the relay');
  assert.equal(await store.verifyCode(target.code, { viaRelay: true }), true);
  assert.equal(await store.verifyCode(target.code, { viaRelay: true }), false, 'spent once');
  assert.equal(await store.verifyCode(next.code, { viaRelay: true }), true);
});

test('a held code outlives its window by the time it was given, and no longer', async () => {
  const store = new PairingStore(join(await mkdtemp(join(tmpdir(), 'gate-window-')), 'pairing.json'));
  const kept = await store.openWindow(20, { relayOnly: true });
  await store.holdRelayCode?.(kept, 60_000);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(await store.verifyCode(kept, { viaRelay: true }), true);

  const lapsed = await store.openWindow(5, { relayOnly: true });
  await store.holdRelayCode?.(lapsed, 20);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(await store.verifyCode(lapsed, { viaRelay: true }), false);
});

test('the page\'s list says which phones have a known device, never which', async (t) => {
  const fx = await serviceFixture(t);
  const { target } = await paired(fx);
  assert.equal(fx.service.listPairings()[0].known, false);
  await fx.service.noteDevice(target.roomId, 'phone-1');
  assert.equal(fx.service.listPairings()[0].known, true);
  assert.ok(!JSON.stringify(fx.service.listPairings()).includes('phone-1'));
});

/** A Gate service on the real WebSocket client, dialling a relay that runs here. */
async function dialledService(t, relay) {
  await new Promise((resolve) => relay.listen(0, '127.0.0.1', resolve));
  const logs = [];
  const service = createRelayService({
    home: await mkdtemp(join(tmpdir(), 'gate-relay-')),
    relayUrl: `http://127.0.0.1:${relay.address().port}`,
    getPort: () => 1,
    heartbeatMs: 50,
    log: (line) => logs.push(line),
  });
  t.after(async () => {
    await service.stop();
    relay.close();
  });
  await service.start();
  await service.openPairing();
  return { service, logs };
}

function webSocketRelay(options) {
  const http = createServer();
  const sockets = new WebSocketServer({ server: http, ...options });
  const seen = { joins: 0, pings: 0 };
  sockets.on('connection', (socket) => {
    seen.joins += 1;
    socket.on('ping', () => { seen.pings += 1; });
  });
  http.on('close', () => { for (const socket of sockets.clients) socket.terminate(); });
  return { http, seen };
}

test('a relay link that stops answering is dropped and dialled again', async (t) => {
  const relay = webSocketRelay({ autoPong: false });
  t.after(() => { relay.http.closeAllConnections(); });
  const { logs } = await dialledService(t, relay.http);
  await until(() => relay.seen.joins >= 2, { what: 'a second dial' });
  assert.ok(logs.some((line) => /stopped answering/.test(line)));
});

test('a relay link that answers the ping is left alone', async (t) => {
  const relay = webSocketRelay();
  t.after(() => { relay.http.closeAllConnections(); });
  await dialledService(t, relay.http);
  await until(() => relay.seen.pings >= 6, { what: 'six pings' });
  assert.equal(relay.seen.joins, 1);
});

test('a dial that never finishes is given up and tried again', async (t) => {
  const held = [];
  const silent = createTcpServer((socket) => { socket.on('error', () => {}); held.push(socket); });
  t.after(() => { for (const socket of held) socket.destroy(); });
  await dialledService(t, silent);
  await until(() => held.length >= 2, { what: 'a second dial' });
});
