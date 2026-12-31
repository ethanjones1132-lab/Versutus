import { base64ToBytes, bytesToBase64, bytesToBase64Url } from '@/lib/encoding';
import { FRAME_HANDSHAKE, FRAME_TRANSPORT } from '@/lib/relay/channel';
import { RelayClient, relayBaseUrl, relayHostKey, type RelayProfile, type RelaySnapshot } from '@/lib/relay/connection';
import { createHandshake, generateKeyPair, shortAuthenticationCode, type HandshakeResult, type KeyPair } from '@/lib/relay/noise';
import { relayPairingView } from '@/lib/relay/pairing-flow';
import {
  beginRelayPairing,
  forgetRelayGate,
  normalizeRelayUrl,
  parseRelayLink,
  relayStateOf,
  replaceRelaySocket,
  resetRelayRegistryForTests,
  retryRelay,
  watchRelay,
  withRelay,
} from '@/lib/relay/registry';
import { deepLinkTarget } from '@/lib/gateway/deep-link';
import { isOnboardingExemptRoute } from '@/lib/onboarding/route-guard';

// Hoisted above the imports by babel-jest; written here to keep imports first.
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
  removeItem: jest.fn(async () => undefined),
}));

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function until(check: () => boolean, what = 'condition') {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await flush();
  }
  throw new Error(`timed out waiting for ${what}`);
}

/**
 * The Gate's side, written against the phone's own Noise code (the Gate's
 * node:crypto copy is checked against the same vector in the Gate's suite,
 * and both against each other there).
 */
class FakeGate {
  transport: HandshakeResult | null = null;
  handshake: ReturnType<typeof createHandshake> | null = null;
  hello: Record<string, unknown> = {};
  handshakeHash: Uint8Array | null = null;
  requests: Record<string, unknown>[] = [];
  /** Bodies sent in pieces, by request id, and each one once whole. */
  private readonly uploads = new Map<unknown, { head: Record<string, unknown>; parts: Uint8Array[] }>();
  uploaded: string[] = [];
  constructor(
    readonly keyPair: KeyPair,
    readonly socket: () => FakeSocket | null,
    readonly mode: { pairing?: boolean; refuse?: boolean } = {},
  ) {}

  send(message: Record<string, unknown>) {
    const sealed = this.transport!.send.encryptWithAd(new Uint8Array(0), encoder.encode(JSON.stringify(message)));
    this.socket()?.deliverToPeer(Uint8Array.of(FRAME_TRANSPORT, ...sealed));
  }

  receive(frame: Uint8Array) {
    const type = frame[0];
    const body = frame.subarray(1);
    if (type === FRAME_HANDSHAKE && !this.handshake) {
      this.handshake = createHandshake({ initiator: false, staticKeyPair: this.keyPair });
      this.hello = JSON.parse(decoder.decode(this.handshake.readMessage(body)));
      const reply = this.handshake.writeMessage(encoder.encode('{"v":1}'));
      this.socket()?.deliverToPeer(Uint8Array.of(FRAME_HANDSHAKE, ...reply));
      return;
    }
    if (type === FRAME_HANDSHAKE && this.handshake) {
      this.handshake.readMessage(body);
      if (this.mode.refuse) return;
      this.transport = this.handshake.result;
      this.handshakeHash = this.transport!.handshakeHash;
      this.send(this.mode.pairing ? { t: 'pair', state: 'confirm' } : { t: 'ready' });
      return;
    }
    let message = JSON.parse(decoder.decode(this.transport!.receive.decryptWithAd(new Uint8Array(0), body)));
    this.requests.push(message);
    if (message.t === 'req' && message.streaming) {
      this.uploads.set(message.id, { head: message, parts: [] });
      return;
    }
    if (message.t === 'chunk') {
      this.uploads.get(message.id)?.parts.push(base64ToBytes(message.data));
      return;
    }
    if (message.t === 'end') {
      const upload = this.uploads.get(message.id);
      if (!upload) return;
      this.uploaded.push(decoder.decode(Uint8Array.from(upload.parts.flatMap((part) => Array.from(part)))));
      this.send({ t: 'res', id: message.id, status: 201, headers: {} });
      this.send({ t: 'end', id: message.id });
      return;
    }
    if (message.t === 'ws') {
      if (message.path.startsWith('/v1/voice/stream')) this.send({ t: 'wso', id: message.id });
      else this.send({ t: 'wsx', id: message.id, code: 1008, reason: 'not a call audio link' });
      return;
    }
    if (message.t === 'wsd') {
      this.send({ t: 'wsd', id: message.id, ...(message.text !== undefined ? { text: `heard ${message.text}` } : { data: message.data }) });
      return;
    }
    if (message.t !== 'req') return;
    if (message.path === '/stream') {
      this.send({ t: 'res', id: message.id, status: 200, headers: { 'content-type': 'text/event-stream' } });
      this.send({ t: 'chunk', id: message.id, data: bytesToBase64(encoder.encode('data: a\n\n')) });
      this.send({ t: 'chunk', id: message.id, data: bytesToBase64(encoder.encode('data: b\n\n')) });
      this.send({ t: 'end', id: message.id });
      return;
    }
    if (message.path === '/hang') {
      this.send({ t: 'res', id: message.id, status: 200, headers: {} });
      return;
    }
    if (message.path === '/broken') {
      this.send({ t: 'error', id: message.id, message: 'connect ECONNREFUSED' });
      return;
    }
    const echo = { method: message.method, path: message.path, headers: message.headers, body: message.body ? decoder.decode(base64ToBytes(message.body)) : null };
    this.send({ t: 'res', id: message.id, status: 201, headers: { 'content-type': 'application/json', 'x-gate': 'yes' } });
    this.send({ t: 'chunk', id: message.id, data: bytesToBase64(encoder.encode(JSON.stringify(echo))) });
    this.send({ t: 'end', id: message.id });
  }
}

type Room = { phone?: FakeSocket; gate?: FakeGate | null };
const rooms = new Map<string, Room>();

class FakeSocket {
  static opened: FakeSocket[] = [];
  binaryType = 'blob';
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readonly roomId: string;
  constructor(readonly url: string) {
    this.roomId = /rooms\/([0-9a-f]{64})\/phone$/.exec(url)![1];
    FakeSocket.opened.push(this);
    setTimeout(() => {
      const room = rooms.get(this.roomId) ?? {};
      rooms.set(this.roomId, room);
      room.phone = this;
      this.readyState = 1;
      this.onopen?.({});
      this.onmessage?.({ data: JSON.stringify({ t: 'peer', present: Boolean(room.gate) }) });
    }, 0);
  }
  send(data: Uint8Array) {
    const copy = Uint8Array.from(data);
    setTimeout(() => rooms.get(this.roomId)?.gate?.receive(copy), 0);
  }
  deliverToPeer(data: Uint8Array) {
    const buffer = Uint8Array.from(data).buffer;
    setTimeout(() => { if (this.readyState === 1) this.onmessage?.({ data: buffer }); }, 0);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    setTimeout(() => this.onclose?.({}), 0);
  }
}

function gateLeaves(roomId: string) {
  const room = rooms.get(roomId)!;
  room.gate = null;
  room.phone?.onmessage?.({ data: JSON.stringify({ t: 'peer', present: false }) });
}

function gateJoins(roomId: string, gate: FakeGate) {
  const room = rooms.get(roomId) ?? {};
  rooms.set(roomId, room);
  room.gate = gate;
  room.phone?.onmessage?.({ data: JSON.stringify({ t: 'peer', present: true }) });
}

function setup(mode: { pairing?: boolean; refuse?: boolean } = {}, pauses: number[] = [], hold?: (resume: () => void) => void) {
  const gateKeys = generateKeyPair();
  const roomId = 'ab'.repeat(32);
  const profile: RelayProfile = {
    relayUrl: 'wss://relay.example',
    gatePublicKey: bytesToBase64Url(gateKeys.publicKey),
    roomId,
    phoneSecretKey: bytesToBase64Url(generateKeyPair().secretKey),
    phoneName: 'Test phone',
  };
  const gate = new FakeGate(gateKeys, () => rooms.get(roomId)?.phone ?? null, mode);
  rooms.set(roomId, { gate });
  const client = new RelayClient(profile, {
    WebSocketImpl: FakeSocket,
    acceptTimeoutMs: 50,
    readyTimeoutMs: 250,
    // The pause between bursts is counted, and not waited out.
    setTimer: (callback, ms) => {
      if (ms !== 200) return setTimeout(callback, ms);
      pauses.push(ms);
      // A test that holds the pause decides when the next burst may go.
      return hold ? hold(callback) : setTimeout(callback, 5);
    },
  });
  const states: RelaySnapshot[] = [];
  client.subscribe((snapshot) => states.push(snapshot));
  return { client, gate, roomId, profile, states };
}

afterEach(() => {
  rooms.clear();
  FakeSocket.opened = [];
});

describe('relay addresses', () => {
  it('maps a room to a base URL under .invalid and back', () => {
    const roomId = 'cd'.repeat(32);
    const base = relayBaseUrl(roomId);
    expect(base).toBe(`https://${'cd'.repeat(16)}.relay.versutus.invalid`);
    expect(relayHostKey(`${base}/v1/chat?x=1`)).toBe('cd'.repeat(16));
    expect(relayHostKey('https://pc.tailnet.ts.net/v1')).toBeNull();
    expect(relayHostKey(`http://${'cd'.repeat(16)}.relay.versutus.invalid`)).toBeNull();
  });

  it('reads a relay link and keeps the Gate rule on relay addresses', () => {
    const k = bytesToBase64Url(new Uint8Array(32).fill(1));
    const p = bytesToBase64Url(new Uint8Array(16).fill(2));
    expect(parseRelayLink({ r: 'wss://relay.example', k, p, c: 'ABCD-2345' })).toEqual({
      relayUrl: 'wss://relay.example', gatePublicKey: k, pairingId: p, pairingCode: 'ABCD-2345',
    });
    expect(parseRelayLink({ r: 'ws://relay.example', k, p })).toBeNull();
    expect(parseRelayLink({ r: 'wss://relay.example', k: 'short', p })).toBeNull();
    expect(normalizeRelayUrl('https://relay.example/base/')).toBe('wss://relay.example/base');
    expect(normalizeRelayUrl('http://127.0.0.1:8787')).toBe('ws://127.0.0.1:8787');
    expect(normalizeRelayUrl('http://relay.example')).toBeNull();

    expect(deepLinkTarget('relay', { r: 'wss://relay.example', k, p, c: 'ABCD-2345', token: 'ignored' })).toEqual({
      kind: 'relay', params: { r: 'wss://relay.example', k, p, c: 'ABCD-2345' },
    });
    expect(deepLinkTarget('relay', { r: 'wss://relay.example' })).toBeNull();
    expect(isOnboardingExemptRoute(['gateway', 'relay'])).toBe(true);
  });
});

describe('RelayClient', () => {
  it('connects to a paired Gate and carries requests, bodies and headers both ways', async () => {
    const { client, gate, states } = setup();
    client.connect();
    await until(() => client.state === 'ready', 'ready');
    expect(states.map((s) => s.state)).toEqual(['connecting', 'waiting', 'handshaking', 'ready']);
    expect(gate.hello).toEqual({ v: 1, name: 'Test phone' });

    const response = await client.fetch('https://x.relay.versutus.invalid/v1/things?a=1', {
      method: 'post',
      headers: { Authorization: 'Bearer device', 'Content-Type': 'application/json' },
      body: '{"hello":true}',
    });
    expect(response.status).toBe(201);
    expect(response.ok).toBe(true);
    expect(response.headers.get('x-gate')).toBe('yes');
    expect(await response.json()).toEqual({
      method: 'POST',
      path: '/v1/things?a=1',
      headers: { authorization: 'Bearer device', 'content-type': 'application/json' },
      body: '{"hello":true}',
    });
    client.close();
  });

  it('keeps what the PC tells about itself, and nothing from an old Gate', async () => {
    const { client, gate } = setup({ pairing: true });
    client.connect();
    await until(() => client.state === 'confirm', 'confirm');
    expect(client.identity).toBeNull();
    gate.send({ t: 'pair', state: 'paired', host: 'ethanspc', gateId: 'abc' });
    await until(() => client.state === 'ready', 'paired');
    expect(client.identity).toEqual({ host: 'ethanspc', gateId: 'abc' });
    client.close();

    const old = setup();
    old.client.connect();
    await until(() => old.client.state === 'ready', 'ready');
    expect(old.client.identity).toBeNull();
    old.client.close();
  });

  it('carries why the PC ended a pairing, and stops', async () => {
    const { client, gate, states } = setup({ pairing: true });
    client.connect();
    await until(() => client.state === 'confirm', 'confirm');
    gate.send({ t: 'pair', state: 'ended', reason: 'codes' });
    await until(() => client.state === 'closed', 'closed');
    expect(states[states.length - 1]).toMatchObject({ state: 'closed', ended: 'codes' });
  });

  it('reads a removed phone as refused and does not wait on', async () => {
    const { client, gate } = setup({ pairing: true });
    client.connect();
    await until(() => client.state === 'confirm', 'confirm');
    gate.send({ t: 'pair', state: 'revoked' });
    await until(() => client.state === 'refused', 'refused');
    client.close();
  });

  it('sends a body too big for one message in pieces, and the PC gets it whole', async () => {
    const { client, gate } = setup();
    client.connect();
    await until(() => client.state === 'ready', 'ready');
    const photo = 'é' + 'x'.repeat(200_000);

    const response = await client.fetch('https://x.relay.versutus.invalid/v1/chat/completions', { method: 'POST', body: photo });

    expect(response.status).toBe(201);
    expect(gate.uploaded).toEqual([photo]);
    const [head, ...rest] = gate.requests;
    expect(head).toMatchObject({ t: 'req', method: 'POST', streaming: true });
    expect(head.body).toBeUndefined();
    expect(rest.map((frame) => frame.t)).toEqual([...Array(7).fill('chunk'), 'end']);
    client.close();
  });

  it('paces a long send, and lets one finish before the next, so the relay never sees a flood', async () => {
    const pauses: number[] = [];
    const { client, gate } = setup({}, pauses);
    client.connect();
    await until(() => client.state === 'ready', 'ready');
    const first = 'a'.repeat(3_000_000);
    const second = 'b'.repeat(100_000);

    await Promise.all([first, second].map((body) =>
      client.fetch('https://x.relay.versutus.invalid/v1/x', { method: 'POST', body })));

    expect(gate.uploaded).toEqual([first, second]);
    expect(pauses).toEqual([200, 200]);
    const chunks = gate.requests.filter((frame) => frame.t === 'chunk').map((frame) => frame.id);
    expect(chunks.lastIndexOf(chunks[0])).toBeLessThan(chunks.indexOf(chunks[chunks.length - 1]));
    client.close();
  });

  it('stops sending a long body once the request is aborted', async () => {
    const held: (() => void)[] = [];
    const { client, gate } = setup({}, [], (resume) => held.push(resume));
    client.connect();
    await until(() => client.state === 'ready', 'ready');
    const stop = new AbortController();
    const sending = client.fetch('https://x.relay.versutus.invalid/v1/x', { method: 'POST', body: 'a'.repeat(5_000_000), signal: stop.signal });
    await until(() => held.length === 1 && gate.requests.length > 40, 'the first burst');
    stop.abort();

    await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
    held.forEach((resume) => resume());
    await new Promise((resolve) => setTimeout(resolve, 50));
    const frames = gate.requests.map((frame) => frame.t);
    expect(frames.filter((t) => t === 'chunk').length).toBe(40);
    expect(frames).toContain('cancel');
    expect(frames).not.toContain('end');
    client.close();
  });

  it('streams a body as it arrives', async () => {
    const { client } = setup();
    const response = await client.fetch('https://x.relay.versutus.invalid/stream');
    const reader = response.body.getReader();
    const parts: string[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(decoder.decode(value));
    }
    expect(parts).toEqual(['data: a\n\n', 'data: b\n\n']);
    client.close();
  });

  it('first pairing shows the same code the Gate derived and waits for the PC', async () => {
    const { client, gate } = setup({ pairing: true });
    client.connect();
    await until(() => client.state === 'confirm', 'confirm');
    expect(client.code).toBe(shortAuthenticationCode(gate.handshakeHash!));
    expect(relayPairingView({ state: 'confirm', code: client.code }).code).toBe(client.code);
    const early = client.fetch('https://x.relay.versutus.invalid/v1/x');
    gate.send({ t: 'pair', state: 'paired' });
    await until(() => client.state === 'ready', 'paired');
    expect((await early).status).toBe(201);
    client.close();
  });

  it('says so when the PC does not accept this phone, and refuses requests after', async () => {
    const { client } = setup({ refuse: true });
    client.connect();
    await until(() => client.state === 'refused', 'refused');
    await expect(client.fetch('https://x.relay.versutus.invalid/v1/x')).rejects.toThrow(/did not accept this phone/);
    expect(relayPairingView({ state: 'refused', code: null }).title).toMatch(/did not accept/);
  });

  it('fails open requests when the PC leaves, and reconnects when it comes back', async () => {
    const { client, gate, roomId } = setup();
    client.connect();
    await until(() => client.state === 'ready');
    const hanging = await client.fetch('https://x.relay.versutus.invalid/hang');
    const read = hanging.body.getReader().read();
    gateLeaves(roomId);
    await expect(read).rejects.toThrow(/PC left the relay/);
    expect(client.state).toBe('waiting');
    await expect(client.fetch('https://x.relay.versutus.invalid/v1/x')).rejects.toThrow(/not connected to the relay/);

    gateJoins(roomId, new FakeGate(gate.keyPair, () => rooms.get(roomId)?.phone ?? null));
    await until(() => client.state === 'ready', 'ready again');
    expect((await client.fetch('https://x.relay.versutus.invalid/v1/x')).status).toBe(201);
    client.close();
  });

  it('starts over when the PC dials in again without having left', async () => {
    const { client, gate, roomId } = setup();
    client.connect();
    await until(() => client.state === 'ready');
    const hanging = await client.fetch('https://x.relay.versutus.invalid/hang');
    const read = hanging.body.getReader().read();

    // The relay gives the PC's new socket the old one's place, with no "left" first.
    const again = new FakeGate(gate.keyPair, () => rooms.get(roomId)?.phone ?? null);
    gateJoins(roomId, again);
    await expect(read).rejects.toThrow(/PC reconnected/);
    await until(() => again.transport !== null && client.state === 'ready', 'a channel with the new socket');
    expect((await client.fetch('https://x.relay.versutus.invalid/v1/x')).status).toBe(201);
    expect(again.requests).toHaveLength(1);
    client.close();
  });

  it('turns a Gate error into a network error, and an abort into AbortError with a cancel sent', async () => {
    const { client, gate } = setup();
    await expect(client.fetch('https://x.relay.versutus.invalid/broken')).rejects.toThrow(/ECONNREFUSED/);
    const controller = new AbortController();
    const pending = client.fetch('https://x.relay.versutus.invalid/hang', { signal: controller.signal });
    const response = await pending;
    const read = response.body.getReader().read();
    controller.abort();
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
    await until(() => gate.requests.some((m) => m.t === 'cancel'), 'cancel frame');
    await expect(client.fetch('https://x.relay.versutus.invalid/v1/x', { body: new FormData() as unknown as BodyInit }))
      .rejects.toThrow(/cannot go through the relay/);
    client.close();
    expect(client.state).toBe('closed');
  });
});

describe('a socket through the relay', () => {
  const VOICE = 'wss://x.relay.versutus.invalid/v1/voice/stream?protocol=2&voiceSessionId=abc';

  function open(client: RelayClient, url = VOICE) {
    const seen: unknown[] = [];
    const socket = client.openSocket(url, { authorization: 'Bearer device' }, {
      onOpen: () => seen.push('open'),
      onText: (text) => seen.push(['text', text]),
      onData: (data) => seen.push(['data', data]),
      onClose: (code, reason) => seen.push(['close', code, reason]),
    });
    return { socket, seen };
  }

  it('opens once the channel is up, carries text and audio both ways, and closes', async () => {
    const { client, gate } = setup();
    // Asked for before the channel is ready: it waits for it.
    const { socket, seen } = open(client);
    await until(() => seen.includes('open'), 'open');
    expect(gate.requests[0]).toEqual({
      t: 'ws', id: expect.any(String), path: '/v1/voice/stream?protocol=2&voiceSessionId=abc',
      headers: { authorization: 'Bearer device' },
    });

    socket.send({ text: '{"t":"mute"}' });
    socket.send({ data: 'AQID' });
    await until(() => seen.length === 3, 'echoes');
    expect(seen.slice(1)).toEqual([['text', 'heard {"t":"mute"}'], ['data', 'AQID']]);

    socket.close(1000, 'call ended');
    await until(() => gate.requests.some((m) => m.t === 'wsx'), 'close frame');
    expect(gate.requests.at(-1)).toMatchObject({ t: 'wsx', code: 1000, reason: 'call ended' });
    // This side closed it, so it is not told again, and sends nothing more.
    const sent = gate.requests.length;
    socket.send({ data: 'AQID' });
    await flush();
    expect(gate.requests.length).toBe(sent);
    expect(seen.length).toBe(3);
    client.close();
  });

  it('reports the PC refusing it, and the PC leaving, as closes', async () => {
    const { client, roomId } = setup();
    const refused = open(client, 'wss://x.relay.versutus.invalid/v1/terminal');
    await until(() => refused.seen.length === 1, 'refusal');
    expect(refused.seen).toEqual([['close', 1008, 'not a call audio link']]);

    const live = open(client);
    await until(() => live.seen.includes('open'), 'open');
    gateLeaves(roomId);
    expect(live.seen.at(-1)).toEqual(['close', 1006, 'your PC left the relay']);
    client.close();
  });
});

describe('relay registry', () => {
  it('pairs from a link, routes only relay URLs through the relay, and forgets on request', async () => {
    const store = new Map<string, string>();
    resetRelayRegistryForTests({
      storage: { getItem: async (key) => store.get(key) ?? null, setItem: async (key, value) => { store.set(key, value); } },
      clientOptions: { WebSocketImpl: FakeSocket, acceptTimeoutMs: 50, readyTimeoutMs: 200 },
    });
    const gateKeys = generateKeyPair();
    const link = parseRelayLink({
      r: 'wss://relay.example',
      k: bytesToBase64Url(gateKeys.publicKey),
      p: bytesToBase64Url(new Uint8Array(16).fill(5)),
    })!;
    const { baseUrl, client } = await beginRelayPairing(link, 'Pixel');
    const roomId = (JSON.parse(store.get('versutus:relay-profiles')!) as RelayProfile[])[0].roomId;
    expect(baseUrl).toBe(relayBaseUrl(roomId));
    gateJoins(roomId, new FakeGate(gateKeys, () => rooms.get(roomId)?.phone ?? null));
    await until(() => client.state === 'ready', 'registry client ready');

    const base = jest.fn(async () => new Response('plain'));
    const wrapped = withRelay(base as unknown as typeof fetch);
    expect((await wrapped(`${baseUrl}/v1/x`)).status).toBe(201);
    expect(base).not.toHaveBeenCalled();
    await wrapped('https://example.com/');
    expect(base).toHaveBeenCalledTimes(1);
    await expect(wrapped(`https://${'0'.repeat(32)}.relay.versutus.invalid/v1`)).rejects.toThrow(/no relay pairing/);

    await forgetRelayGate(baseUrl);
    expect(JSON.parse(store.get('versutus:relay-profiles')!)).toEqual([]);
    resetRelayRegistryForTests();
  });
});

describe('how long the relay has been that way', () => {
  function clocked(mode: { refuse?: boolean } = {}) {
    let time = 1_000;
    const timers: { run: () => void; ms: number; off: boolean }[] = [];
    const made = setup(mode);
    const client = new RelayClient(made.profile, {
      WebSocketImpl: FakeSocket,
      acceptTimeoutMs: 50,
      now: () => time,
      setTimer: (run, ms) => { const timer = { run, ms, off: false }; timers.push(timer); return timer; },
      clearTimer: (handle) => { if (handle) (handle as { off: boolean }).off = true; },
    });
    const fire = (ms: number) => {
      const timer = timers.find((entry) => !entry.off && entry.ms === ms);
      if (!timer) throw new Error(`no ${ms} ms timer`);
      timer.off = true;
      timer.run();
    };
    const since = () => { let value = { state: client.state, sinceMs: -1 }; client.subscribe((s) => { value = s; })(); return value.sinceMs; };
    return { ...made, client, timers, fire, since, at: (next: number) => { time = next; } };
  }

  it('counts a lost socket from when it was lost, not from each redial', async () => {
    const { client, since, at, fire } = clocked();
    client.connect();
    await until(() => client.state === 'ready');
    at(5_000);
    FakeSocket.opened.at(-1)!.close();
    await until(() => client.state === 'connecting');
    expect(since()).toBe(5_000);
    at(9_000);
    fire(1_000);
    FakeSocket.opened.at(-1)!.readyState = 3;
    FakeSocket.opened.at(-1)!.onclose?.({});
    expect(client.state).toBe('connecting');
    expect(since()).toBe(5_000);
    client.close();
  });

  it('counts an absent PC from the later of the socket opening and the PC last being there', async () => {
    const { client, roomId, gate, since, at } = clocked();
    rooms.get(roomId)!.gate = null;
    at(2_000);
    client.connect();
    await until(() => client.state === 'waiting');
    expect(since()).toBe(2_000);
    at(8_000);
    gateJoins(roomId, gate);
    await until(() => client.state === 'ready');
    at(20_000);
    gateLeaves(roomId);
    expect(client.state).toBe('waiting');
    expect(since()).toBe(20_000);
    // A handshake that starts and fails does not restart it.
    at(25_000);
    rooms.get(roomId)!.phone!.onmessage!({ data: JSON.stringify({ t: 'peer', present: true }) });
    expect(client.state).toBe('handshaking');
    expect(since()).toBe(20_000);
    at(26_000);
    gateLeaves(roomId);
    expect(since()).toBe(20_000);
    client.close();
    // Let the abandoned handshake frame land before the next test's Gate exists.
    await flush();
    await flush();
  });

  it('dials now on retryNow, dropping the wait and the backoff', async () => {
    const { client, fire, timers } = clocked();
    client.connect();
    await until(() => client.state === 'ready');
    FakeSocket.opened.at(-1)!.close();
    await until(() => client.state === 'connecting');
    fire(1_000);
    FakeSocket.opened.at(-1)!.onclose?.({});
    const waiting = timers.find((entry) => !entry.off && entry.ms === 2_000)!;
    const opened = FakeSocket.opened.length;
    client.retryNow();
    expect(FakeSocket.opened.length).toBe(opened + 1);
    expect(waiting.off).toBe(true);
    FakeSocket.opened.at(-1)!.onclose?.({});
    expect(timers.filter((entry) => !entry.off).map((entry) => entry.ms)).toEqual([1_000]);
    client.close();
  });

  it('retryNow replaces the socket of an absent PC, and ignores a live channel', async () => {
    const { client, roomId, gate } = clocked();
    client.connect();
    await until(() => client.state === 'ready');
    const count = FakeSocket.opened.length;
    client.retryNow();
    expect(FakeSocket.opened.length).toBe(count);
    gateLeaves(roomId);
    client.retryNow();
    expect(FakeSocket.opened.length).toBe(count + 1);
    expect(FakeSocket.opened.at(-2)!.readyState).toBe(3);
    rooms.get(roomId)!.gate = gate;
    gate.handshake = null;
    gate.transport = null;
    await until(() => client.state === 'ready', 'ready on the new socket');
    // The old socket's late close must not take the new channel with it.
    await flush();
    expect(client.state).toBe('ready');
    client.close();
  });

  it('dials again for a PC that refused it', async () => {
    const { client, fire } = clocked({ refuse: true });
    client.connect();
    await until(() => client.state === 'handshaking');
    for (let i = 0; i < 20; i += 1) await flush();
    fire(50);
    expect(client.state).toBe('refused');
    const count = FakeSocket.opened.length;
    client.retryNow();
    expect(FakeSocket.opened.length).toBe(count + 1);
    expect(client.state).toBe('connecting');
    client.close();
  });

  it('replaces the socket under a channel that only claims to be ready', async () => {
    const { client, gate } = clocked();
    client.connect();
    await until(() => client.state === 'ready');
    const count = FakeSocket.opened.length;
    gate.handshake = null;
    gate.transport = null;
    client.replaceSocket();
    expect(client.state).toBe('connecting');
    expect(FakeSocket.opened.length).toBe(count + 1);
    await until(() => client.state === 'ready', 'ready again');
    client.close();
  });
});

describe('watching a relay Gate', () => {
  function reset() {
    const store = new Map<string, string>();
    resetRelayRegistryForTests({
      storage: { getItem: async (key) => store.get(key) ?? null, setItem: async (key, value) => { store.set(key, value); } },
      clientOptions: { WebSocketImpl: FakeSocket, acceptTimeoutMs: 50, readyTimeoutMs: 200, now: () => 7 },
    });
    return store;
  }
  const link = () => parseRelayLink({
    r: 'wss://relay.example',
    k: bytesToBase64Url(generateKeyPair().publicKey),
    p: bytesToBase64Url(new Uint8Array(16).fill(9)),
  })!;

  afterEach(() => resetRelayRegistryForTests());

  it('reports each state with its clock until it is removed', async () => {
    reset();
    const { baseUrl } = await beginRelayPairing(link());
    const seen: { state: string; sinceMs: number }[] = [];
    const stop = watchRelay(baseUrl, (s) => seen.push(s));
    await until(() => seen.some((s) => s.state === 'waiting'), 'waiting');
    expect(seen.at(-1)).toEqual({ state: 'waiting', sinceMs: 7 });
    expect(relayStateOf(baseUrl)).toBe('waiting');
    stop();
    const count = seen.length;
    await retryRelay(baseUrl);
    replaceRelaySocket(baseUrl);
    await flush();
    expect(seen).toHaveLength(count);
  });

  it('says refused when this phone holds no pairing for the Gate', async () => {
    reset();
    const seen: string[] = [];
    watchRelay(`https://${'0'.repeat(32)}.relay.versutus.invalid`, (s) => seen.push(s.state));
    await until(() => seen.length > 0, 'a report');
    expect(seen).toEqual(['refused']);
  });

  it('does nothing for another address, or when removed before the store is read', async () => {
    reset();
    const listener = jest.fn();
    watchRelay('http://192.168.1.2:8760', listener)();
    watchRelay(`https://${'0'.repeat(32)}.relay.versutus.invalid`, listener)();
    await flush();
    await flush();
    expect(listener).not.toHaveBeenCalled();
    expect(relayStateOf('http://192.168.1.2:8760')).toBeNull();
    await expect(retryRelay('http://192.168.1.2:8760')).resolves.toBeUndefined();
  });
});
