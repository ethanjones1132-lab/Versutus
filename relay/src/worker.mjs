/* global WebSocketPair */
/**
 * Versutus relay: a Cloudflare Worker that joins a Gate and a phone that both
 * dialled out to it, so neither needs an open inbound port (plan doc, "Reaching
 * the PC without Tailscale").
 *
 * It never holds a key. Everything after the first byte is a Noise handshake
 * or Noise ciphertext made on the two ends; the relay passes binary frames
 * from one socket to the other and reads nothing in them. One Durable Object
 * per room keeps the two sockets together, and the WebSocket Hibernation API
 * keeps an idle room from being billed.
 *
 *   GET /v1/rooms/<room id>/gate   — the Gate's side (one at a time)
 *   GET /v1/rooms/<room id>/phone  — the phone's side (one at a time)
 *
 * A room id is 64 hex characters: the SHA-256 of the Gate's public key and a
 * random pairing id, both of which only the QR code carries.
 */

import { DEFAULT_DAILY_BYTES, DEFAULT_FRAMES_PER_SECOND, MAX_FRAME_BYTES, ROOM_TTL_MS, parseRoute } from './rules.mjs';

function plain(status, text) {
  return new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return plain(200, 'ok');
    const route = parseRoute(url.pathname);
    if (!route) return plain(404, 'not found');
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return plain(426, 'websocket required');
    const id = env.ROOMS.idFromName(route.roomId);
    return env.ROOMS.get(id).fetch(request);
  },
};

/** The UTC day a byte count belongs to. */
function dayOf(now) {
  return new Date(now).toISOString().slice(0, 10);
}

/** A socket's frames are written to storage after this many, this much or this long. */
const FLUSH_FRAMES = 500;
const FLUSH_BYTES = 1024 * 1024;
const FLUSH_MS = 30_000;

/** What a socket has counted today and not yet written. */
function pendingOf(socket, day) {
  const held = socket.deserializeAttachment?.();
  return held?.day === day ? held : { day, bytes: 0, frames: 0, since: 0 };
}

/**
 * One room: at most one Gate socket and one phone socket. A newer socket for a
 * role replaces the older one, so a phone that reconnects after losing signal
 * is not locked out by its own half-dead socket.
 */
export class Room {
  constructor(state, env = {}, { now = () => Date.now() } = {}) {
    this.state = state;
    this.env = env;
    this.now = now;
    this.dailyBytes = Number(env.DAILY_BYTES) > 0 ? Number(env.DAILY_BYTES) : DEFAULT_DAILY_BYTES;
    this.framesPerSecond = Number(env.FRAMES_PER_SECOND) > 0 ? Number(env.FRAMES_PER_SECOND) : DEFAULT_FRAMES_PER_SECOND;
    this.window = new Map();
  }

  async fetch(request) {
    const route = parseRoute(new URL(request.url).pathname);
    if (!route) return plain(404, 'not found');
    const usage = await this.usage();
    if (usage.bytes >= this.dailyBytes) return plain(429, 'daily limit reached for this room');

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const replaced = this.state.getWebSockets(route.role);
    for (const old of replaced) {
      await this.end(old, 4000, 'replaced by a newer connection');
      this.window.delete(old);
    }
    this.state.acceptWebSocket(server, [route.role]);
    await this.touch();
    this.announce();
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Tell each side whether the other one is connected. Control frames are text; data is binary. */
  announce(leaving = null) {
    const live = (role) => this.state.getWebSockets(role).some((socket) => socket !== leaving);
    const gate = live('gate');
    const phone = live('phone');
    this.sendControl('gate', { t: 'peer', present: phone });
    this.sendControl('phone', { t: 'peer', present: gate });
  }

  sendControl(role, message) {
    for (const socket of this.state.getWebSockets(role)) {
      try { socket.send(JSON.stringify(message)); } catch { /* closing */ }
    }
  }

  /** What storage holds for today. */
  async written() {
    const stored = (await this.state.storage.get('usage')) ?? { day: dayOf(this.now()), bytes: 0 };
    return stored.day === dayOf(this.now()) ? stored : { day: dayOf(this.now()), bytes: 0 };
  }

  /** Today's bytes: what was written, and what the open sockets still hold. */
  async usage() {
    const stored = await this.written();
    const pending = this.state.getWebSockets()
      .reduce((sum, socket) => sum + pendingOf(socket, stored.day).bytes, 0);
    return { day: stored.day, bytes: stored.bytes + pending };
  }

  /**
   * Count a frame against the room's day. A call sends about a hundred frames a
   * second and a storage write for each would spend the Free plan's daily
   * writes in minutes, so the count rides on the socket, which survives
   * hibernation, and is written now and then.
   */
  async count(socket, size) {
    const day = dayOf(this.now());
    const held = pendingOf(socket, day);
    const next = {
      day,
      bytes: held.bytes + size,
      frames: held.frames + 1,
      since: held.frames ? held.since : this.now(),
    };
    socket.serializeAttachment(next);
    if (next.frames >= FLUSH_FRAMES || next.bytes >= FLUSH_BYTES || this.now() - next.since >= FLUSH_MS) {
      await this.flush(socket);
    }
  }

  /** Write what a socket holds before closing it: its close may never be heard. */
  async end(socket, code, reason) {
    await this.flush(socket);
    try { socket.close(code, reason); } catch { /* already closed */ }
  }

  async flush(socket) {
    const stored = await this.written();
    const { bytes } = pendingOf(socket, stored.day);
    if (!bytes) return;
    socket.serializeAttachment({ day: stored.day, bytes: 0, frames: 0, since: 0 });
    await this.state.storage.put('usage', { day: stored.day, bytes: stored.bytes + bytes });
  }

  async touch() {
    await this.state.storage.put('lastSeen', this.now());
    await this.state.storage.setAlarm?.(this.now() + ROOM_TTL_MS);
  }

  /** Per-socket frame rate: a fixed one-second window, enough to stop a flood. */
  allowFrame(socket) {
    const second = Math.floor(this.now() / 1000);
    const entry = this.window.get(socket);
    if (!entry || entry.second !== second) {
      this.window.set(socket, { second, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= this.framesPerSecond;
  }

  async webSocketMessage(socket, message) {
    // Text frames from a client are not part of the protocol: only the relay
    // speaks in text, and only to say whether the peer is there.
    if (typeof message === 'string') {
      socket.close(4002, 'binary frames only');
      return;
    }
    const size = message.byteLength;
    if (size === 0 || size > MAX_FRAME_BYTES) {
      socket.close(4003, 'frame size out of range');
      return;
    }
    if (!this.allowFrame(socket)) {
      await this.end(socket, 4004, 'too many frames');
      return;
    }
    const usage = await this.usage();
    if (usage.bytes + size > this.dailyBytes) {
      await this.end(socket, 4005, 'daily limit reached for this room');
      return;
    }
    await this.count(socket, size);
    const [role] = this.state.getTags(socket);
    const peerRole = role === 'gate' ? 'phone' : 'gate';
    const peers = this.state.getWebSockets(peerRole);
    if (peers.length === 0) {
      // Nobody to hand it to. The sender learns from the control frame, and a
      // Noise frame cannot be replayed later anyway, so it is dropped.
      this.sendControl(role, { t: 'peer', present: false });
      return;
    }
    for (const peer of peers) {
      try { peer.send(message); } catch { /* the peer is closing */ }
    }
  }

  async webSocketClose(socket) {
    this.window.delete(socket);
    await this.flush(socket);
    try { socket.close(1000, 'closed'); } catch { /* already closed */ }
    // A replaced socket closing must not tell the other side its peer left.
    const [role] = this.state.getTags(socket);
    if (!this.state.getWebSockets(role).some((other) => other !== socket)) this.announce(socket);
    await this.touch();
  }

  async webSocketError(socket) {
    await this.webSocketClose(socket);
  }

  /** A room unused for the whole TTL forgets everything it stored. */
  async alarm() {
    const lastSeen = (await this.state.storage.get('lastSeen')) ?? 0;
    if (this.now() - lastSeen >= ROOM_TTL_MS && this.state.getWebSockets().length === 0) {
      await this.state.storage.deleteAll();
    } else {
      await this.state.storage.setAlarm?.(lastSeen + ROOM_TTL_MS);
    }
  }
}
