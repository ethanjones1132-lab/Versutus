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
  resetRelayRegistryForTests,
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
    const message = JSON.parse(decoder.decode(this.transport!.receive.decryptWithAd(new Uint8Array(0), body)));
    this.requests.push(message);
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

function setup(mode: { pairing?: boolean; refuse?: boolean } = {}) {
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
  const client = new RelayClient(profile, { WebSocketImpl: FakeSocket, acceptTimeoutMs: 50, readyTimeoutMs: 200 });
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
