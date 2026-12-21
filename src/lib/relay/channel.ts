import { concatBytes, createHandshake, MAX_PLAINTEXT, type HandshakeResult, type KeyPair } from './noise';

/**
 * The phone's end of one encrypted conversation over a relay socket. It
 * mirrors gate/core/relay/channel.mjs: each binary frame starts with one
 * byte, 0x01 for a Noise handshake message and 0x02 for a transport message,
 * and each transport plaintext is one UTF-8 JSON object.
 */

export const FRAME_HANDSHAKE = 0x01;
export const FRAME_TRANSPORT = 0x02;

export type RelayFrameMessage = Record<string, unknown> & { t?: string };

export type InitiatorChannelOptions = {
  send: (frame: Uint8Array) => void;
  staticKeyPair: KeyPair;
  gatePublicKey: Uint8Array;
  hello?: Record<string, unknown>;
  onEstablished?: (info: { handshakeHash: Uint8Array }) => void;
  onMessage?: (message: RelayFrameMessage) => void;
  onFailure?: (error: Error) => void;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function frame(type: number, body: Uint8Array): Uint8Array {
  return concatBytes(Uint8Array.of(type), body);
}

function parse(bytes: Uint8Array): RelayFrameMessage {
  if (bytes.length === 0) return {};
  const value: unknown = JSON.parse(decoder.decode(bytes));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('relay: frame is not an object');
  return value as RelayFrameMessage;
}

export function createInitiatorChannel(options: InitiatorChannelOptions) {
  const handshake = createHandshake({ initiator: true, staticKeyPair: options.staticKeyPair, remoteStatic: options.gatePublicKey });
  let transport: HandshakeResult | null = null;
  let failed = false;

  const fail = (error: Error) => {
    failed = true;
    transport = null;
    options.onFailure?.(error);
  };

  return {
    get established() { return transport !== null; },
    get failed() { return failed; },

    start() {
      const payload = encoder.encode(JSON.stringify({ v: 1, ...(options.hello ?? {}) }));
      options.send(frame(FRAME_HANDSHAKE, handshake.writeMessage(payload)));
    },

    receive(data: Uint8Array) {
      if (failed) return;
      const type = data[0];
      const body = data.subarray(1);
      try {
        if (type === FRAME_HANDSHAKE && !handshake.complete) {
          handshake.readMessage(body);
          options.send(frame(FRAME_HANDSHAKE, handshake.writeMessage(encoder.encode('{}'))));
          transport = handshake.result;
          options.onEstablished?.({ handshakeHash: (transport as HandshakeResult).handshakeHash });
          return;
        }
        if (type === FRAME_TRANSPORT && transport) {
          options.onMessage?.(parse(transport.receive.decryptWithAd(new Uint8Array(0), body)));
          return;
        }
        fail(new Error('relay: unexpected frame'));
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    },

    sendMessage(message: RelayFrameMessage) {
      if (!transport) throw new Error('relay: channel not established');
      const plaintext = encoder.encode(JSON.stringify(message));
      if (plaintext.length > MAX_PLAINTEXT) throw new Error('relay: message too large for one frame');
      options.send(frame(FRAME_TRANSPORT, transport.send.encryptWithAd(new Uint8Array(0), plaintext)));
    },
  };
}

export type InitiatorChannel = ReturnType<typeof createInitiatorChannel>;
