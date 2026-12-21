import vector from '../gate/__tests__/fixtures/relay/noise-xk-cacophony.json';
import { createInitiatorChannel, FRAME_TRANSPORT } from '@/lib/relay/channel';
import {
  createHandshake,
  generateKeyPair,
  keyPairFromSecret,
  roomIdFor,
  shortAuthenticationCode,
} from '@/lib/relay/noise';

jest.mock('expo-crypto', () => ({
  getRandomValues: jest.fn((array: Uint8Array<ArrayBuffer>) => jest.requireActual<typeof import('node:crypto')>('node:crypto').webcrypto.getRandomValues(array)),
}));

const hex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));
const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

describe('relay encryption on the phone', () => {
  it('matches the cacophony Noise_XK_25519_ChaChaPoly_BLAKE2s vector the Gate also passes', () => {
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
    for (const [writer, reader, message] of [[initiator, responder, m0], [responder, initiator, m1], [initiator, responder, m2]] as const) {
      const sent = writer.writeMessage(hex(message.payload));
      expect(toHex(sent)).toBe(message.ciphertext);
      expect(toHex(reader.readMessage(sent))).toBe(message.payload);
    }
    expect(toHex(initiator.result!.handshakeHash)).toBe(vector.handshake_hash);
    transport.forEach((message, index) => {
      const [from, to] = index % 2 === 0 ? [responder.result!, initiator.result!] : [initiator.result!, responder.result!];
      const sealed = from.send.encryptWithAd(new Uint8Array(0), hex(message.payload));
      expect(toHex(sealed)).toBe(message.ciphertext);
      expect(toHex(to.receive.decryptWithAd(new Uint8Array(0), sealed))).toBe(message.payload);
    });
  });

  it('agrees with the Gate on the pairing code and the room id', () => {
    // Values computed by gate/core/relay/noise.mjs for the same inputs.
    expect(roomIdFor(new Uint8Array(32).fill(1), new Uint8Array(16).fill(2)))
      .toBe('980e01ea7afc23d66087b4b19654917ae9263e9c22ffa3357a4452d3eef2cab6');
    expect(shortAuthenticationCode(new Uint8Array(32).fill(7))).toBe('872698');
    expect(shortAuthenticationCode(new Uint8Array(32).fill(7))).not.toBe(shortAuthenticationCode(new Uint8Array(32).fill(8)));
  });

  it('refuses a wrong Gate key, a forged frame and a low-order key', () => {
    const gate = generateKeyPair();
    const impostor = generateKeyPair();
    const phone = createHandshake({ initiator: true, staticKeyPair: generateKeyPair(), remoteStatic: gate.publicKey });
    expect(() => createHandshake({ initiator: false, staticKeyPair: impostor }).readMessage(phone.writeMessage())).toThrow();
    expect(() => createHandshake({ initiator: false, staticKeyPair: gate }).readMessage(new Uint8Array(48))).toThrow(/noise/);

    const failures: Error[] = [];
    const channel = createInitiatorChannel({
      send: () => undefined,
      staticKeyPair: generateKeyPair(),
      gatePublicKey: gate.publicKey,
      onFailure: (error) => failures.push(error),
    });
    channel.receive(Uint8Array.of(FRAME_TRANSPORT, 1, 2, 3));
    expect(failures).toHaveLength(1);
    expect(() => channel.sendMessage({ t: 'x' })).toThrow(/not established/);
  });
});

// Hermes has no crypto.getRandomValues, which noble's default key generator
// calls, so relay pairing failed on the phone while passing here on Node.
describe('relay keys on Hermes', () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  afterEach(() => {
    if (real) Object.defineProperty(globalThis, 'crypto', real);
  });

  it('completes a whole handshake with no global crypto', () => {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
    const gate = generateKeyPair();
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
    const phone = createHandshake({ initiator: true, staticKeyPair: generateKeyPair(), remoteStatic: gate.publicKey });
    const responder = createHandshake({ initiator: false, staticKeyPair: gate });
    responder.readMessage(phone.writeMessage());
    phone.readMessage(responder.writeMessage());
    responder.readMessage(phone.writeMessage());
    expect(toHex(phone.result!.handshakeHash)).toBe(toHex(responder.result!.handshakeHash));
  });
});
