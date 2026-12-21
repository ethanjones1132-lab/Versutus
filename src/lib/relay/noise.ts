import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { blake2s } from '@noble/hashes/blake2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { getRandomValues } from 'expo-crypto';

/**
 * Noise_XK_25519_ChaChaPoly_BLAKE2s, the phone's side of the relay channel.
 *
 * The Gate runs the same protocol on node:crypto (gate/core/relay/noise.mjs).
 * Both are checked against the cacophony test vector for this protocol name,
 * so they agree byte for byte. The phone is the initiator: it learned the
 * Gate's static key from the pairing QR code, and sends its own only once the
 * channel is encrypted.
 *
 *   <- s
 *   ...
 *   -> e, es
 *   <- e, ee
 *   -> s, se
 */

export const PROTOCOL_NAME = 'Noise_XK_25519_ChaChaPoly_BLAKE2s';
const DHLEN = 32;
const HASHLEN = 32;
const TAGLEN = 16;
export const MAX_MESSAGE = 65_535;
export const MAX_PLAINTEXT = MAX_MESSAGE - TAGLEN;
const MAX_NONCE = 2n ** 64n - 1n;
const EMPTY = new Uint8Array(0);

export type KeyPair = { secretKey: Uint8Array; publicKey: Uint8Array };

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function hash(data: Uint8Array): Uint8Array {
  return blake2s(data);
}

function mac(key: Uint8Array, data: Uint8Array): Uint8Array {
  return hmac(blake2s, key, data);
}

function hkdf(chainingKey: Uint8Array, inputKeyMaterial: Uint8Array): [Uint8Array, Uint8Array] {
  const temp = mac(chainingKey, inputKeyMaterial);
  const out1 = mac(temp, Uint8Array.of(1));
  const out2 = mac(temp, concatBytes(out1, Uint8Array.of(2)));
  return [out1, out2];
}

/**
 * Hermes has no crypto.getRandomValues, and @noble calls it to make a key and
 * again to blind the scalar while deriving a public key or a shared secret.
 * Give it expo-crypto's, only where the engine has none.
 */
function ensureRandomSource(): void {
  if (typeof globalThis.crypto?.getRandomValues === 'function') return;
  Object.defineProperty(globalThis, 'crypto', {
    value: { ...globalThis.crypto, getRandomValues },
    configurable: true,
    writable: true,
  });
}

export function keyPairFromSecret(secretKey: Uint8Array): KeyPair {
  ensureRandomSource();
  return { secretKey: Uint8Array.from(secretKey), publicKey: x25519.getPublicKey(secretKey) };
}

export function generateKeyPair(): KeyPair {
  ensureRandomSource();
  return keyPairFromSecret(x25519.utils.randomSecretKey());
}

function dh(keyPair: KeyPair, remotePublic: Uint8Array): Uint8Array {
  if (remotePublic.length !== DHLEN) throw new Error('noise: bad public key length');
  // A low-order point gives an all-zero secret; accepting it would let the
  // peer force a key it knows. @noble refuses it itself; the check below is
  // for any version that does not.
  ensureRandomSource();
  let shared: Uint8Array;
  try {
    shared = x25519.getSharedSecret(keyPair.secretKey, remotePublic);
  } catch {
    throw new Error('noise: low-order public key');
  }
  if (shared.every((byte) => byte === 0)) throw new Error('noise: low-order public key');
  return shared;
}

function nonceBytes(n: bigint): Uint8Array {
  const nonce = new Uint8Array(12);
  new DataView(nonce.buffer).setBigUint64(4, n, true);
  return nonce;
}

export class CipherState {
  private n = 0n;

  constructor(private readonly key: Uint8Array | null = null) {}

  encryptWithAd(ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    if (!this.key) return Uint8Array.from(plaintext);
    if (this.n >= MAX_NONCE) throw new Error('noise: nonce exhausted');
    const out = chacha20poly1305(this.key, nonceBytes(this.n), ad).encrypt(plaintext);
    this.n += 1n;
    return out;
  }

  decryptWithAd(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (!this.key) return Uint8Array.from(ciphertext);
    if (this.n >= MAX_NONCE) throw new Error('noise: nonce exhausted');
    if (ciphertext.length < TAGLEN) throw new Error('noise: message too short');
    let out: Uint8Array;
    try {
      out = chacha20poly1305(this.key, nonceBytes(this.n), ad).decrypt(ciphertext);
    } catch {
      throw new Error('noise: decryption failed');
    }
    this.n += 1n;
    return out;
  }
}

class SymmetricState {
  h: Uint8Array;
  private ck: Uint8Array;
  private cipher = new CipherState();

  constructor() {
    const name = new TextEncoder().encode(PROTOCOL_NAME);
    this.h = name.length <= HASHLEN ? concatBytes(name, new Uint8Array(HASHLEN - name.length)) : hash(name);
    this.ck = Uint8Array.from(this.h);
  }

  mixKey(inputKeyMaterial: Uint8Array): void {
    const [ck, tempK] = hkdf(this.ck, inputKeyMaterial);
    this.ck = ck;
    this.cipher = new CipherState(tempK.subarray(0, 32));
  }

  mixHash(data: Uint8Array): void {
    this.h = hash(concatBytes(this.h, data));
  }

  encryptAndHash(plaintext: Uint8Array): Uint8Array {
    const ciphertext = this.cipher.encryptWithAd(this.h, plaintext);
    this.mixHash(ciphertext);
    return ciphertext;
  }

  decryptAndHash(ciphertext: Uint8Array): Uint8Array {
    const plaintext = this.cipher.decryptWithAd(this.h, ciphertext);
    this.mixHash(ciphertext);
    return plaintext;
  }

  split(): [CipherState, CipherState] {
    const [k1, k2] = hkdf(this.ck, EMPTY);
    return [new CipherState(k1.subarray(0, 32)), new CipherState(k2.subarray(0, 32))];
  }
}

export type HandshakeResult = {
  send: CipherState;
  receive: CipherState;
  handshakeHash: Uint8Array;
  remoteStatic: Uint8Array;
};

export type HandshakeOptions = {
  initiator: boolean;
  staticKeyPair: KeyPair;
  remoteStatic?: Uint8Array;
  prologue?: Uint8Array;
  /** Tests only: a fixed ephemeral key. */
  ephemeralSecret?: Uint8Array;
};

/** One side of an XK handshake: three messages, then a pair of cipher states. */
export function createHandshake({ initiator, staticKeyPair, remoteStatic, prologue = EMPTY, ephemeralSecret }: HandshakeOptions) {
  if (initiator && (!remoteStatic || remoteStatic.length !== DHLEN)) {
    throw new Error('noise: XK needs the responder static key up front');
  }
  const symmetric = new SymmetricState();
  symmetric.mixHash(prologue);
  symmetric.mixHash(initiator ? (remoteStatic as Uint8Array) : staticKeyPair.publicKey);

  let e: KeyPair | null = null;
  let re: Uint8Array | null = null;
  let rs: Uint8Array | null = initiator ? Uint8Array.from(remoteStatic as Uint8Array) : null;
  let step = 0;
  let result: HandshakeResult | null = null;
  const ephemeral = () => (ephemeralSecret ? keyPairFromSecret(ephemeralSecret) : generateKeyPair());

  const finish = () => {
    const [c1, c2] = symmetric.split();
    result = {
      send: initiator ? c1 : c2,
      receive: initiator ? c2 : c1,
      handshakeHash: Uint8Array.from(symmetric.h),
      remoteStatic: Uint8Array.from(rs as Uint8Array),
    };
  };

  const expect = (turn: number, writing: boolean) => {
    if (result) throw new Error('noise: handshake already complete');
    const mine = (initiator && turn % 2 === 0) || (!initiator && turn % 2 === 1);
    if (step !== turn || mine !== writing) throw new Error('noise: message out of order');
  };

  return {
    get complete() { return result !== null; },
    get result() { return result; },

    writeMessage(payload: Uint8Array = EMPTY): Uint8Array {
      if (step === 0 || step === 1) {
        expect(step, true);
        e = ephemeral();
        symmetric.mixHash(e.publicKey);
        symmetric.mixKey(dh(e, (step === 0 ? rs : re) as Uint8Array));
        const out = concatBytes(e.publicKey, symmetric.encryptAndHash(payload));
        step += 1;
        return out;
      }
      expect(2, true);
      const sealedStatic = symmetric.encryptAndHash(staticKeyPair.publicKey);
      symmetric.mixKey(dh(staticKeyPair, re as Uint8Array));
      const out = concatBytes(sealedStatic, symmetric.encryptAndHash(payload));
      step = 3;
      finish();
      return out;
    },

    readMessage(message: Uint8Array): Uint8Array {
      if (message.length > MAX_MESSAGE) throw new Error('noise: message too long');
      if (step === 0 || step === 1) {
        expect(step, false);
        if (message.length < DHLEN + TAGLEN) throw new Error('noise: message too short');
        re = message.subarray(0, DHLEN);
        symmetric.mixHash(re);
        symmetric.mixKey(step === 0 ? dh(staticKeyPair, re) : dh(e as KeyPair, re));
        const payload = symmetric.decryptAndHash(message.subarray(DHLEN));
        step += 1;
        return payload;
      }
      expect(2, false);
      if (message.length < DHLEN + TAGLEN + TAGLEN) throw new Error('noise: message too short');
      rs = symmetric.decryptAndHash(message.subarray(0, DHLEN + TAGLEN));
      symmetric.mixKey(dh(e as KeyPair, rs));
      const payload = symmetric.decryptAndHash(message.subarray(DHLEN + TAGLEN));
      step = 3;
      finish();
      return payload;
    },
  };
}

/** The 6-digit code the phone shows and the operator types on the PC. */
export function shortAuthenticationCode(handshakeHash: Uint8Array): string {
  const digest = hash(concatBytes(new TextEncoder().encode('versutus-relay-sas-v1'), handshakeHash));
  const value = new DataView(digest.buffer, digest.byteOffset, digest.byteLength).getUint32(0, false);
  return String(value % 1_000_000).padStart(6, '0');
}

/** The relay room both ends meet in. */
export function roomIdFor(gatePublicKey: Uint8Array, pairingId: Uint8Array): string {
  const digest = sha256(concatBytes(new TextEncoder().encode('versutus-relay-room-v1'), gatePublicKey, pairingId));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
