import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import WebSocket from 'ws';

/**
 * HTTP through the encrypted relay channel, into the Gate's own port.
 *
 * The phone sends what it would have sent over the network; the Gate replays
 * it to itself on 127.0.0.1 and streams the answer back, so every route keeps
 * its own device authentication and scopes. Frames (all JSON):
 *
 *   phone → Gate   { t: 'req', id, method, path, headers, body? }   body in base64
 *                  { t: 'chunk', id, data }  { t: 'end', id }  { t: 'cancel', id }
 *   Gate → phone   { t: 'res', id, status, headers }
 *                  { t: 'chunk', id, data }  { t: 'end', id }  { t: 'error', id, message }
 *
 * A request that arrives through the relay must never look like the operator
 * at the PC: the Gate's loopback-only pages (the pairing page) trust a
 * 127.0.0.1 socket with a loopback Host. So the replay names a non-loopback
 * Host and carries X-Forwarded-For, which those pages already refuse, and the
 * pairing page's paths are refused here before any replay.
 *
 * The replay also carries a mark that only this process knows, so the Gate can
 * tell its own tunnel from anyone else naming the same headers. The mark ends
 * with the room the request came through, which the phone cannot choose.
 */

/** Raw bytes per chunk frame: 32 KiB becomes about 43 KiB of base64, inside one Noise message. */
export const CHUNK_BYTES = 32 * 1024;

/** Streams one phone may have open through one channel. */
export const MAX_STREAMS = 32;

/** The one socket a phone may open through the relay: a call's audio. */
const SOCKET_PATH = '/v1/voice/stream';

/** One call, and the socket a reconnect replaces while the old one is still closing. */
export const MAX_SOCKETS = 2;

/** Request headers a phone may not set: hop-by-hop, proxy and Tailscale identity headers. */
const DROPPED_REQUEST_HEADERS = new Set([
  'host', 'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer',
  'content-length', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip',
]);

/** The Host a relayed request is replayed with: not loopback, so loopback-only pages refuse it. */
export const RELAY_HOST = 'versutus-relay.invalid';

/** Set on every replayed request. The value is new each process and is never logged. */
export const RELAY_MARK_HEADER = 'x-versutus-relay-mark';
export const RELAY_MARK = randomBytes(32).toString('base64url');

function cleanHeaders(headers, mark) {
  const out = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    const key = String(name).toLowerCase();
    if (DROPPED_REQUEST_HEADERS.has(key) || key.startsWith('tailscale-')) continue;
    if (typeof value !== 'string' || /[\r\n]/.test(value)) continue;
    out[key] = value;
  }
  out.host = RELAY_HOST;
  out['x-forwarded-for'] = 'versutus-relay';
  // Over whatever the phone sent under this name: the names are lower-cased above.
  out[RELAY_MARK_HEADER] = mark;
  return out;
}

function responseHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (name === 'connection' || name === 'transfer-encoding' || name === 'keep-alive') continue;
    out[name] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return out;
}

function isPairingPagePath(path) {
  const pathname = String(path).split('?')[0];
  return pathname === '/pair' || pathname.startsWith('/pair/');
}

/**
 * @param {object} options
 * @param {number} options.port               the Gate's own listening port
 * @param {Function} options.send             send one JSON frame back to the phone
 * @param {string} [options.roomId]           the relay room this tunnel serves
 * @param {Function} [options.requestImpl]    node:http request, injectable for tests
 */
export function createTunnel({ port, send, roomId, requestImpl = httpRequest, WebSocketImpl = WebSocket }) {
  const streams = new Map();
  const sockets = new Map();
  const mark = roomId ? `${RELAY_MARK}.${roomId}` : RELAY_MARK;

  function sendSafe(message) {
    try { send(message); return true; } catch { return false; /* the channel is gone; the stream is cleaned up on close */ }
  }

  /**
   * The call's audio socket, opened from here to the Gate's own port and
   * carried frame for frame. It is authenticated like any other: the phone's
   * token is in the headers, and the socket carries the relay's mark.
   */
  function openSocket(message) {
    const { id, path, headers = {} } = message;
    if (typeof id !== 'string' || !id || id.length > 64 || sockets.has(id)) return;
    const refuse = (reason) => sendSafe({ t: 'wsx', id, code: 1008, reason });
    if (typeof path !== 'string' || path.split('?')[0] !== SOCKET_PATH) return void refuse('not a call audio link');
    if (sockets.size >= MAX_SOCKETS) return void refuse('too many audio links through the relay');
    const socket = new WebSocketImpl(`ws://127.0.0.1:${port}${path}`, { headers: cleanHeaders(headers, mark) });
    sockets.set(id, socket);
    let refused = null;
    // A socket this tunnel already let go of has nothing left to say to the phone.
    const live = () => sockets.get(id) === socket;
    socket.on('open', () => { if (live()) sendSafe({ t: 'wso', id }); });
    socket.on('message', (data, isBinary) => {
      if (!live()) return;
      const frame = isBinary ? { data: data.toString('base64') } : { text: data.toString('utf8') };
      // A frame the channel cannot carry would leave a hole in the audio or the
      // call's state, so the link is closed and the phone starts a new one.
      if (!sendSafe({ t: 'wsd', id, ...frame })) socket.close(1009, 'frame too large for the relay');
    });
    socket.on('unexpected-response', (request, response) => {
      refused = `the PC refused the audio link (${response.statusCode})`;
      request.destroy();
      socket.terminate();
    });
    socket.on('error', () => { /* close follows */ });
    socket.on('close', (code, reason) => {
      if (!live()) return;
      sockets.delete(id);
      sendSafe({ t: 'wsx', id, code, reason: refused ?? reason.toString() });
    });
  }

  function socketData(message) {
    const socket = sockets.get(message.id);
    if (!socket || socket.readyState !== 1) return;
    if (typeof message.text === 'string') socket.send(message.text);
    else if (typeof message.data === 'string') socket.send(Buffer.from(message.data, 'base64'), { binary: true });
  }

  function closeSocket(message) {
    const socket = sockets.get(message.id);
    if (!socket) return;
    sockets.delete(message.id);
    const code = message.code === 1000 || (message.code >= 3000 && message.code <= 4999) ? message.code : 1000;
    if (socket.readyState === 1) socket.close(code, String(message.reason ?? '').slice(0, 100));
    else socket.terminate();
  }

  function finish(id) {
    streams.delete(id);
  }

  function start(message) {
    const { id, method = 'GET', path = '/', headers = {} } = message;
    if (typeof id !== 'string' || !id || id.length > 64 || streams.has(id)) return;
    if (streams.size >= MAX_STREAMS) {
      sendSafe({ t: 'error', id, message: 'too many open requests through the relay' });
      return;
    }
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
      sendSafe({ t: 'error', id, message: 'invalid path' });
      return;
    }
    if (isPairingPagePath(path)) {
      sendSafe({ t: 'res', id, status: 403, headers: { 'content-type': 'text/plain' } });
      sendSafe({ t: 'chunk', id, data: Buffer.from('The pairing page is available on the PC only.').toString('base64') });
      sendSafe({ t: 'end', id });
      return;
    }
    // Every body is framed. node:http writes a GET's body bare, and the Gate
    // would read it as a second request, one with whatever Host the phone chose.
    const body = typeof message.body === 'string' ? Buffer.from(message.body, 'base64') : null;
    const outgoing = cleanHeaders(headers, mark);
    if (body) outgoing['content-length'] = String(body.length);
    else if (message.streaming === true) outgoing['transfer-encoding'] = 'chunked';
    const upstream = requestImpl({
      host: '127.0.0.1',
      port,
      method: String(method).toUpperCase(),
      path,
      headers: outgoing,
    });
    const stream = { upstream, response: null };
    streams.set(id, stream);

    upstream.on('response', (response) => {
      stream.response = response;
      sendSafe({ t: 'res', id, status: response.statusCode, headers: responseHeaders(response.headers) });
      response.on('data', (chunk) => {
        for (let offset = 0; offset < chunk.length; offset += CHUNK_BYTES) {
          sendSafe({ t: 'chunk', id, data: chunk.subarray(offset, offset + CHUNK_BYTES).toString('base64') });
        }
      });
      response.on('end', () => { sendSafe({ t: 'end', id }); finish(id); });
      response.on('error', (error) => { sendSafe({ t: 'error', id, message: error.message }); finish(id); });
    });
    upstream.on('error', (error) => {
      if (!streams.has(id)) return;
      sendSafe({ t: 'error', id, message: error.message });
      finish(id);
    });

    if (body) {
      upstream.end(body);
    } else if (message.streaming !== true) {
      upstream.end();
    }
  }

  return {
    get openStreams() { return streams.size; },
    get openSockets() { return sockets.size; },

    /** Handle one decrypted frame from the phone. */
    handle(message) {
      switch (message?.t) {
        case 'req':
          start(message);
          return;
        case 'ws':
          openSocket(message);
          return;
        case 'wsd':
          socketData(message);
          return;
        case 'wsx':
          closeSocket(message);
          return;
        case 'chunk': {
          const stream = streams.get(message.id);
          if (stream && typeof message.data === 'string') stream.upstream.write(Buffer.from(message.data, 'base64'));
          return;
        }
        case 'end':
          streams.get(message.id)?.upstream.end();
          return;
        case 'cancel': {
          const stream = streams.get(message.id);
          if (!stream) return;
          stream.upstream.destroy();
          stream.response?.destroy();
          finish(message.id);
          return;
        }
        default:
      }
    },

    /** The channel closed: drop every stream so nothing runs on for a phone that left. */
    closeAll() {
      // Terminated, not closed: the Gate reads a lost link and holds the call
      // for the phone to come back to.
      for (const [id, socket] of sockets) {
        sockets.delete(id);
        socket.terminate();
      }
      for (const [id, stream] of streams) {
        stream.upstream.destroy();
        stream.response?.destroy();
        streams.delete(id);
      }
    },
  };
}
