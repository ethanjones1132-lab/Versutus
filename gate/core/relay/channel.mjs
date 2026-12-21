import { createHandshake, MAX_PLAINTEXT } from './noise.mjs';

/**
 * One encrypted conversation over a relay socket.
 *
 * Every binary frame on the socket starts with one byte that says what it is,
 * outside the encryption, so either end can tell a fresh handshake from a
 * transport message without trying to decrypt it:
 *
 *   0x01  a Noise handshake message (a new one restarts the channel)
 *   0x02  a Noise transport message
 *
 * Transport plaintext is one UTF-8 JSON object per frame. Text frames on the
 * socket come from the relay itself (whether the peer is connected) and never
 * carry data.
 */

export const FRAME_HANDSHAKE = 0x01;
export const FRAME_TRANSPORT = 0x02;

/** The largest JSON object one frame can carry. */
export const MAX_FRAME_JSON = MAX_PLAINTEXT;

function frame(type, body) {
  const out = Buffer.allocUnsafe(body.length + 1);
  out[0] = type;
  body.copy(out, 1);
  return out;
}

/**
 * The responder (Gate) side. The phone always starts the handshake.
 *
 * @param {object} options
 * @param {Function} options.send           write one binary frame to the socket
 * @param {object} options.staticKeyPair    the Gate's long-term X25519 key pair
 * @param {Function} options.onEstablished  ({ remoteStatic, handshakeHash, hello }) — may refuse by returning false
 * @param {Function} options.onMessage      (object) — one decrypted JSON frame
 * @param {Function} [options.onFailure]    (error) — the channel was dropped
 */
export function createResponderChannel({ send, staticKeyPair, onEstablished, onMessage, onFailure }) {
  let handshake = null;
  let transport = null;
  let hello = null;

  function reset() {
    handshake = null;
    transport = null;
    hello = null;
  }

  function fail(error) {
    reset();
    onFailure?.(error);
  }

  return {
    get established() { return transport !== null; },
    reset,

    /** Feed one binary frame from the socket. */
    async receive(data) {
      const bytes = Buffer.from(data);
      if (bytes.length < 2) { fail(new Error('relay: empty frame')); return; }
      const type = bytes[0];
      const body = bytes.subarray(1);
      try {
        if (type === FRAME_HANDSHAKE) {
          if (!handshake || handshake.complete) {
            // A new first message: the phone reconnected, so start over.
            reset();
            handshake = createHandshake({ initiator: false, staticKeyPair });
            hello = parseJson(handshake.readMessage(body));
            send(frame(FRAME_HANDSHAKE, handshake.writeMessage(Buffer.from(JSON.stringify({ v: 1 })))));
            return;
          }
          const final = parseJson(handshake.readMessage(body));
          const result = handshake.result;
          const accepted = await onEstablished?.({
            remoteStatic: result.remoteStatic,
            handshakeHash: result.handshakeHash,
            hello: { ...hello, ...final },
          });
          if (accepted === false) { fail(new Error('relay: peer refused')); return; }
          transport = result;
          handshake = null;
          return;
        }
        if (type === FRAME_TRANSPORT) {
          if (!transport) { fail(new Error('relay: data before the handshake')); return; }
          const plaintext = transport.receive.decryptWithAd(Buffer.alloc(0), body);
          onMessage?.(parseJson(plaintext));
          return;
        }
        fail(new Error('relay: unknown frame type'));
      } catch (error) {
        // A failed decrypt or a malformed handshake ends the channel; the
        // phone has to start a fresh handshake to be heard again.
        fail(error);
      }
    },

    /** Encrypt and send one JSON object. */
    sendMessage(message) {
      if (!transport) throw new Error('relay: channel not established');
      const plaintext = Buffer.from(JSON.stringify(message), 'utf8');
      if (plaintext.length > MAX_FRAME_JSON) throw new Error('relay: message too large for one frame');
      send(frame(FRAME_TRANSPORT, transport.send.encryptWithAd(Buffer.alloc(0), plaintext)));
    },
  };
}

/**
 * The initiator (phone) side, in JavaScript for the Gate's own tests and as
 * the reference for the app's TypeScript copy (src/lib/relay/channel.ts).
 */
export function createInitiatorChannel({ send, staticKeyPair, gatePublicKey, hello = {}, onEstablished, onMessage, onFailure }) {
  const handshake = createHandshake({ initiator: true, staticKeyPair, remoteStatic: gatePublicKey });
  let transport = null;
  let failed = false;

  function fail(error) {
    failed = true;
    transport = null;
    onFailure?.(error);
  }

  return {
    get established() { return transport !== null; },
    start() {
      send(frame(FRAME_HANDSHAKE, handshake.writeMessage(Buffer.from(JSON.stringify({ v: 1, ...hello })))));
    },
    async receive(data) {
      if (failed) return;
      const bytes = Buffer.from(data);
      const type = bytes[0];
      const body = bytes.subarray(1);
      try {
        if (type === FRAME_HANDSHAKE && !handshake.complete) {
          handshake.readMessage(body);
          send(frame(FRAME_HANDSHAKE, handshake.writeMessage(Buffer.from(JSON.stringify({})))));
          transport = handshake.result;
          await onEstablished?.({ handshakeHash: transport.handshakeHash });
          return;
        }
        if (type === FRAME_TRANSPORT && transport) {
          onMessage?.(parseJson(transport.receive.decryptWithAd(Buffer.alloc(0), body)));
          return;
        }
        fail(new Error('relay: unexpected frame'));
      } catch (error) {
        fail(error);
      }
    },
    sendMessage(message) {
      if (!transport) throw new Error('relay: channel not established');
      const plaintext = Buffer.from(JSON.stringify(message), 'utf8');
      if (plaintext.length > MAX_FRAME_JSON) throw new Error('relay: message too large for one frame');
      send(frame(FRAME_TRANSPORT, transport.send.encryptWithAd(Buffer.alloc(0), plaintext)));
    },
  };
}

function parseJson(buffer) {
  if (!buffer || buffer.length === 0) return {};
  const value = JSON.parse(Buffer.from(buffer).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('relay: frame is not an object');
  return value;
}
