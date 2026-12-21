import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
} from 'node:crypto';

/**
 * Noise_XK_25519_ChaChaPoly_BLAKE2s (https://noiseprotocol.org/noise.html),
 * on node:crypto alone so the Gate keeps its no-dependency rule.
 *
 * XK fits the relay: the phone already holds the Gate's static key from the
 * QR code (the `<- s` pre-message), and sends its own static key only once the
 * channel is encrypted. The phone is the initiator, the Gate the responder.
 *
 *   <- s
 *   ...
 *   -> e, es
 *   <- e, ee
 *   -> s, se
 *
 * The app carries the same protocol in TypeScript over @noble
 * (src/lib/relay/noise.ts); both are checked against the cacophony test
 * vector for this exact protocol name, so they agree byte for byte.
 */

export const PROTOCOL_NAME = 'Noise_XK_25519_ChaChaPoly_BLAKE2s';
const DHLEN = 32;
const HASHLEN = 32;
const TAGLEN = 16;
/** A Noise message is at most 65,535 bytes, ciphertext and tag included. */
export const MAX_MESSAGE = 65_535;
/** The largest plaintext one transport message can carry. */
export const MAX_PLAINTEXT = MAX_MESSAGE - TAGLEN;
const MAX_NONCE = 2n ** 64n - 1n;

const EMPTY = Buffer.alloc(0);

function hash(data) {
  return createHash('blake2s256').update(data).digest();
}

function hmac(key, data) {
  return createHmac('blake2s256', key).update(data).digest();
}

/** Noise's HKDF: two or three outputs from a chaining key and input key material. */
function hkdf(chainingKey, inputKeyMaterial, outputs) {
  const temp = hmac(chainingKey, inputKeyMaterial);
  const out1 = hmac(temp, Buffer.from([1]));
  const out2 = hmac(temp, Buffer.concat([out1, Buffer.from([2])]));
  if (outputs === 2) return [out1, out2];
  const out3 = hmac(temp, Buffer.concat([out2, Buffer.from([3])]));
  return [out1, out2, out3];
}

// ---- X25519 keys as raw 32-byte buffers ------------------------------------

const b64u = (buffer) => Buffer.from(buffer).toString('base64url');

function privateKeyObject(secret, publicKey) {
  return createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', d: b64u(secret), x: b64u(publicKey) }, format: 'jwk' });
}

function publicKeyObject(publicKey) {
  return createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: b64u(publicKey) }, format: 'jwk' });
}

/** The public half of a raw X25519 secret key. */
export function publicKeyOf(secretKey) {
  // Node derives the public key from `d` when `x` is absent only for some
  // formats, so go through a PKCS#8 wrapper, which always carries just `d`.
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.from(secretKey)]);
  const key = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  return Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x, 'base64url');
}

/** A fresh X25519 key pair as raw buffers. */
export function generateKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('x25519');
  return {
    secretKey: Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url'),
    publicKey: Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'),
  };
}

/** A key pair from a raw secret key (a stored identity, or a test vector's ephemeral). */
export function keyPairFromSecret(secretKey) {
  const secret = Buffer.from(secretKey);
  return { secretKey: secret, publicKey: publicKeyOf(secret) };
}

function dh(keyPair, remotePublic) {
  if (!remotePublic || remotePublic.length !== DHLEN) throw new Error('noise: bad public key length');
  const shared = diffieHellman({
    privateKey: privateKeyObject(keyPair.secretKey, keyPair.publicKey),
    publicKey: publicKeyObject(remotePublic),
  });
  // A low-order point gives an all-zero secret; accepting it would let a
  // peer force a known key.
  if (shared.every((byte) => byte === 0)) throw new Error('noise: low-order public key');
  return shared;
}

// ---- CipherState -----------------------------------------------------------

function nonceBytes(n) {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64LE(n, 4);
  return nonce;
}

export class CipherState {
  constructor(key = null) {
    this.key = key;
    this.n = 0n;
  }

  hasKey() {
    return this.key !== null;
  }

  encryptWithAd(ad, plaintext) {
    if (!this.key) return Buffer.from(plaintext);
    if (this.n >= MAX_NONCE) throw new Error('noise: nonce exhausted');
    const cipher = createCipheriv('chacha20-poly1305', this.key, nonceBytes(this.n), { authTagLength: TAGLEN });
    cipher.setAAD(ad, { plaintextLength: plaintext.length });
    const out = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    this.n += 1n;
    return out;
  }

  decryptWithAd(ad, ciphertext) {
    if (!this.key) return Buffer.from(ciphertext);
    if (this.n >= MAX_NONCE) throw new Error('noise: nonce exhausted');
    if (ciphertext.length < TAGLEN) throw new Error('noise: message too short');
    const body = ciphertext.subarray(0, ciphertext.length - TAGLEN);
    const tag = ciphertext.subarray(ciphertext.length - TAGLEN);
    const decipher = createDecipheriv('chacha20-poly1305', this.key, nonceBytes(this.n), { authTagLength: TAGLEN });
    decipher.setAAD(ad, { plaintextLength: body.length });
    decipher.setAuthTag(tag);
    let out;
    try {
      out = Buffer.concat([decipher.update(body), decipher.final()]);
    } catch {
      // The nonce does not advance: a forged or reordered frame is fatal to
      // the caller, which closes the channel rather than retrying.
      throw new Error('noise: decryption failed');
    }
    this.n += 1n;
    return out;
  }
}

// ---- SymmetricState --------------------------------------------------------

class SymmetricState {
  constructor() {
    const name = Buffer.from(PROTOCOL_NAME, 'ascii');
    this.h = name.length <= HASHLEN ? Buffer.concat([name, Buffer.alloc(HASHLEN - name.length)]) : hash(name);
    this.ck = Buffer.from(this.h);
    this.cipher = new CipherState();
  }

  mixKey(inputKeyMaterial) {
    const [ck, tempK] = hkdf(this.ck, inputKeyMaterial, 2);
    this.ck = ck;
    this.cipher = new CipherState(tempK.subarray(0, 32));
  }

  mixHash(data) {
    this.h = hash(Buffer.concat([this.h, data]));
  }

  encryptAndHash(plaintext) {
    const ciphertext = this.cipher.encryptWithAd(this.h, plaintext);
    this.mixHash(ciphertext);
    return ciphertext;
  }

  decryptAndHash(ciphertext) {
    const plaintext = this.cipher.decryptWithAd(this.h, ciphertext);
    this.mixHash(ciphertext);
    return plaintext;
  }

  split() {
    const [k1, k2] = hkdf(this.ck, EMPTY, 2);
    return [new CipherState(k1.subarray(0, 32)), new CipherState(k2.subarray(0, 32))];
  }
}

// ---- HandshakeState for XK -------------------------------------------------

/**
 * One side of an XK handshake.
 *
 * @param {object} options
 * @param {boolean} options.initiator   the phone is the initiator, the Gate the responder
 * @param {{secretKey, publicKey}} options.staticKeyPair
 * @param {Buffer} [options.remoteStatic]  the initiator must know the responder's key
 * @param {Buffer} [options.prologue]
 * @param {Buffer} [options.ephemeralSecret]  tests only: a fixed ephemeral key
 */
export function createHandshake({ initiator, staticKeyPair, remoteStatic, prologue = EMPTY, ephemeralSecret } = {}) {
  if (!staticKeyPair) throw new Error('noise: a static key pair is required');
  if (initiator && (!remoteStatic || remoteStatic.length !== DHLEN)) {
    throw new Error('noise: XK needs the responder static key up front');
  }
  const symmetric = new SymmetricState();
  symmetric.mixHash(Buffer.from(prologue));
  // Pre-message `<- s`: both sides hash the responder's static key.
  symmetric.mixHash(initiator ? Buffer.from(remoteStatic) : staticKeyPair.publicKey);

  let e = null;
  let re = null;
  let rs = initiator ? Buffer.from(remoteStatic) : null;
  let step = 0;
  let result = null;
  const ephemeral = () => (ephemeralSecret ? keyPairFromSecret(ephemeralSecret) : generateKeyPair());

  function finish() {
    const [c1, c2] = symmetric.split();
    result = {
      // c1 carries initiator → responder.
      send: initiator ? c1 : c2,
      receive: initiator ? c2 : c1,
      handshakeHash: Buffer.from(symmetric.h),
      remoteStatic: Buffer.from(rs),
    };
  }

  function expect(turn, writing) {
    if (result) throw new Error('noise: handshake already complete');
    const mine = (initiator && turn % 2 === 0) || (!initiator && turn % 2 === 1);
    if (step !== turn || mine !== writing) throw new Error('noise: message out of order');
  }

  return {
    get complete() { return result !== null; },
    get result() { return result; },
    get handshakeHash() { return Buffer.from(symmetric.h); },

    /** Write the next handshake message this side sends. */
    writeMessage(payload = EMPTY) {
      const body = Buffer.from(payload);
      if (step === 0) {
        expect(0, true);
        e = ephemeral();
        symmetric.mixHash(e.publicKey);
        symmetric.mixKey(dh(e, rs));
        const out = Buffer.concat([e.publicKey, symmetric.encryptAndHash(body)]);
        step = 1;
        return out;
      }
      if (step === 1) {
        expect(1, true);
        e = ephemeral();
        symmetric.mixHash(e.publicKey);
        symmetric.mixKey(dh(e, re));
        const out = Buffer.concat([e.publicKey, symmetric.encryptAndHash(body)]);
        step = 2;
        return out;
      }
      expect(2, true);
      const sealedStatic = symmetric.encryptAndHash(staticKeyPair.publicKey);
      symmetric.mixKey(dh(staticKeyPair, re));
      const out = Buffer.concat([sealedStatic, symmetric.encryptAndHash(body)]);
      step = 3;
      finish();
      return out;
    },

    /** Read the next handshake message from the other side; returns its payload. */
    readMessage(message) {
      const input = Buffer.from(message);
      if (input.length > MAX_MESSAGE) throw new Error('noise: message too long');
      if (step === 0) {
        expect(0, false);
        if (input.length < DHLEN + TAGLEN) throw new Error('noise: message too short');
        re = input.subarray(0, DHLEN);
        symmetric.mixHash(re);
        symmetric.mixKey(dh(staticKeyPair, re));
        const payload = symmetric.decryptAndHash(input.subarray(DHLEN));
        step = 1;
        return payload;
      }
      if (step === 1) {
        expect(1, false);
        if (input.length < DHLEN + TAGLEN) throw new Error('noise: message too short');
        re = input.subarray(0, DHLEN);
        symmetric.mixHash(re);
        symmetric.mixKey(dh(e, re));
        const payload = symmetric.decryptAndHash(input.subarray(DHLEN));
        step = 2;
        return payload;
      }
      expect(2, false);
      if (input.length < DHLEN + TAGLEN + TAGLEN) throw new Error('noise: message too short');
      rs = symmetric.decryptAndHash(input.subarray(0, DHLEN + TAGLEN));
      symmetric.mixKey(dh(e, rs));
      const payload = symmetric.decryptAndHash(input.subarray(DHLEN + TAGLEN));
      step = 3;
      finish();
      return payload;
    },
  };
}

/**
 * The 6-digit code both screens show after a pairing handshake. It is read
 * from the handshake hash, which differs if anyone sat in the middle, so the
 * operator confirming the two codes match is what proves the phone in their
 * hand is the one that paired.
 */
export function shortAuthenticationCode(handshakeHash) {
  const digest = hash(Buffer.concat([Buffer.from('versutus-relay-sas-v1', 'ascii'), Buffer.from(handshakeHash)]));
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}

/**
 * The relay room two ends meet in: SHA-256 of the Gate's public key and the
 * pairing id, so nobody without the QR can find it.
 */
export function roomIdFor(gatePublicKey, pairingId) {
  return createHash('sha256')
    .update(Buffer.from('versutus-relay-room-v1', 'ascii'))
    .update(Buffer.from(gatePublicKey))
    .update(Buffer.from(pairingId))
    .digest('hex');
}
