import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import WebSocket from 'ws';

import { writeFileAtomic } from '../atomic-file.mjs';
import { loadGateIdentity } from '../gate-identity.mjs';
import { createResponderChannel } from './channel.mjs';
import { generateKeyPair, keyPairFromSecret, roomIdFor, shortAuthenticationCode } from './noise.mjs';
import { createTunnel } from './tunnel.mjs';

/**
 * Reach this Gate from anywhere through the Versutus relay, without opening a
 * port (plan doc, "Reaching the PC without Tailscale").
 *
 * The Gate dials out to one relay room per paired phone and waits there. The
 * phone dials into the same room and opens a Noise XK channel to the Gate's
 * long-term key, which it learned from the pairing QR code. A room the Gate
 * has paired only answers the one phone key it pinned at pairing; a room in
 * its five-minute pairing window answers a new phone only after the operator
 * confirms, on the PC, that both screens show the same six-digit code.
 *
 * A phone is told how that ended: paired, ended (wrong codes, cancelled,
 * expired) or, for 30 days after it was removed, revoked.
 *
 * Tailscale and same-Wi-Fi access are untouched: this is one more way in,
 * off unless VERSUTUS_RELAY_URL names a relay.
 */

export const PAIRING_WINDOW_MS = 5 * 60 * 1000;
const REVOKED_MEMORY_MS = 30 * 24 * 60 * 60 * 1000;
// Each join shows a new six-digit code, so whoever holds the QR could keep
// joining until one matches. Ten is room enough for a flaky connection.
const MAX_JOINS = 10;
// How long a confirmed phone has, at least, to spend the code from the link.
const CONFIRMED_CODE_MS = 60_000;
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 60_000;
// How often each relay link is asked whether it is still there. An unanswered
// ping at the next one drops the link, so a dead one lasts under two of these.
const HEARTBEAT_MS = 20_000;

const b64u = (buffer) => Buffer.from(buffer).toString('base64url');
const fromB64u = (text) => Buffer.from(String(text ?? ''), 'base64url');

/** The relay base as an https/wss origin, or null when it is not one. */
export function normalizeRelayUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  // Plain ws/http would hand the relay's metadata to anyone on the path; the
  // payload is encrypted either way, but there is no reason to allow it
  // outside a local test relay.
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol === 'https:' || url.protocol === 'wss:') url.protocol = 'wss:';
  else if (local && (url.protocol === 'http:' || url.protocol === 'ws:')) url.protocol = 'ws:';
  else return null;
  url.pathname = url.pathname.replace(/\/+$/, '');
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

/**
 * The link the pairing QR code carries. The phone's camera opens it in
 * Versutus. `c` is a single-use code the phone spends through the channel to
 * get its device grant. It counts nowhere else (PairingStore's `relayOnly`).
 */
export function pairingLink({ relayUrl, gatePublicKey, pairingId, pairingCode }) {
  const params = new URLSearchParams({ r: relayUrl, k: b64u(gatePublicKey), p: b64u(pairingId) });
  if (pairingCode) params.set('c', pairingCode);
  return `versutus://relay?${params.toString()}`;
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback;
    throw error;
  }
}

/**
 * @param {object} options
 * @param {string} options.home            the Gate's home directory
 * @param {string} options.relayUrl        the relay's base URL (VERSUTUS_RELAY_URL)
 * @param {Function} options.getPort       the Gate's own listening port, once it listens
 * @param {object} [options.pairing]       the Gate's PairingStore, for the single-use code
 * @param {Function} [options.WebSocketImpl] the `ws` client, or one shaped like it: a WHATWG
 *   socket with `ping`, `terminate` and `on('pong')`, which Node's global one lacks
 * @param {number} [options.heartbeatMs]   how often each link is pinged
 */
export function createRelayService({
  home,
  relayUrl,
  getPort,
  pairing = null,
  WebSocketImpl = WebSocket,
  now = () => Date.now(),
  log = (line) => console.log(line),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  codeFor = shortAuthenticationCode,
  heartbeatMs = HEARTBEAT_MS,
} = {}) {
  const base = normalizeRelayUrl(relayUrl);
  if (!base) throw new Error('VERSUTUS_RELAY_URL must be an https:// or wss:// relay address');
  const directory = join(home, 'relay');
  const identityPath = join(directory, 'identity.json');
  const pairingsPath = join(directory, 'pairings.json');

  let identity = null;
  let pairings = [];
  /** Removed phones, kept a while so each can be told: { roomId, phoneKey, revokedAt } */
  let revoked = [];
  /** { host, gateId }, told to a phone this Gate accepts. */
  let gate = null;
  /** { pairingId, roomId, expiresAt, link, codes, phone: { remoteStatic, code, name } | null } */
  let pending = null;
  /** For the pairing page: 'codes' | 'expired' | 'left', until a new code or a new phone. */
  let outcome = null;
  const rooms = new Map();
  let stopped = true;

  async function loadIdentity() {
    await mkdir(directory, { recursive: true });
    const stored = await readJson(identityPath, null);
    if (stored?.secretKey) {
      identity = keyPairFromSecret(fromB64u(stored.secretKey));
      return;
    }
    identity = generateKeyPair();
    await writeFileAtomic(identityPath, JSON.stringify({
      secretKey: b64u(identity.secretKey),
      publicKey: b64u(identity.publicKey),
      createdAt: new Date(now()).toISOString(),
    }, null, 2), { encoding: 'utf8', mode: 0o600 });
  }

  // One write at a time, each of the lists as they are when it starts: an older
  // save landing last would bring a removed phone back.
  let saving = Promise.resolve();
  function savePairings() {
    const write = () => writeFileAtomic(pairingsPath, JSON.stringify({ pairings, revoked }, null, 2), { encoding: 'utf8', mode: 0o600 });
    const run = saving.then(write, write);
    saving = run.catch(() => undefined);
    return run;
  }

  function sameKey(left, right) {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  const remembered = (entry) => now() - Date.parse(entry.revokedAt) < REVOKED_MEMORY_MS;

  /** Say one last thing to the phone in this room, then drop it. */
  function dismiss(room, message) {
    room.tunnel?.closeAll();
    room.tunnel = null;
    if (!room.channel?.established) return;
    try { room.channel.sendMessage(message); } catch { /* the phone left */ }
    room.channel.reset();
  }

  /**
   * A removed phone proved its key again: accept the handshake only to say it
   * was removed. Any other key hears nothing, as in a room that never paired.
   */
  function answerRevoked(room, entry, remoteStatic) {
    if (!remembered(entry) || !sameKey(fromB64u(entry.phoneKey), remoteStatic)) return false;
    // After this returns the channel switches to transport.
    setImmediate(() => dismiss(room, { t: 'pair', state: 'revoked' }));
    return true;
  }

  /** Close the pairing window, telling a joined phone why. */
  async function endPairing(reason) {
    if (!pending) return;
    const { roomId, pairingCode, timer } = pending;
    pending = null;
    // Whoever cancelled knows why it stopped.
    outcome = reason === 'cancelled' ? null : reason;
    clearTimer(timer);
    const room = rooms.get(roomId);
    if (room) {
      dismiss(room, { t: 'pair', state: 'ended', reason });
      room.close();
    }
    try {
      await pairing?.closeWindow?.(pairingCode);
    } catch (error) {
      log(`relay: could not close the pairing window: ${error?.message ?? error}`);
    }
  }

  /** End the window from a join, pairing nobody. Always true: the phone is let in to be told. */
  function giveUpWindow() {
    const window = pending;
    window.phone = null;
    // Ended once the channel is in transport, so this phone hears it too.
    setImmediate(() => { if (pending === window) void endPairing('expired'); });
    return true;
  }

  /** A paired phone's connection ended: that is when it was last here. */
  function departed(room) {
    const paired = room.tunnel && pairings.find((entry) => entry.roomId === room.roomId);
    if (!paired) return;
    paired.lastSeenAt = new Date(now()).toISOString();
    void savePairings().catch(() => undefined);
  }

  /** Keep one outbound socket open to a room, reconnecting with backoff. */
  function connectRoom(roomId) {
    if (stopped || rooms.has(roomId)) return;
    const room = { roomId, socket: null, channel: null, tunnel: null, delay: RECONNECT_MIN_MS, timer: null, closed: false };
    rooms.set(roomId, room);

    const resetChannel = () => {
      room.tunnel?.closeAll();
      room.tunnel = null;
      room.channel?.reset();
    };

    const open = () => {
      if (room.closed) return;
      let socket;
      try {
        // Frames are ciphertext: compressing them would only add delay.
        socket = new WebSocketImpl(`${base}/v1/rooms/${roomId}/gate`, [], { perMessageDeflate: false });
      } catch (error) {
        log(`relay: could not open room ${roomId.slice(0, 8)}: ${error.message}`);
        schedule();
        return;
      }
      socket.binaryType = 'arraybuffer';
      room.socket = socket;
      room.channel = createResponderChannel({
        send: (frame) => { if (socket.readyState === 1) socket.send(frame); },
        staticKeyPair: identity,
        onEstablished: (handshake) => established(room, handshake),
        onMessage: (message) => received(room, message),
        onFailure: () => { room.tunnel?.closeAll(); room.tunnel = null; },
      });
      // A link can die with neither end being told: the PC slept, the network
      // changed. So ask, and dial again when the last question went unanswered.
      // Cloudflare answers a ping itself, without waking the room or billing it.
      // A dial that never finishes is given up the same way.
      let answered = true;
      let beat = null;
      const check = () => {
        if (!answered) {
          log(`relay: room ${roomId.slice(0, 8)} stopped answering, dialling again`);
          socket.terminate();
          return;
        }
        answered = false;
        if (socket.readyState === 1) socket.ping();
        beat = setTimer(check, heartbeatMs);
        beat?.unref?.();
      };
      beat = setTimer(check, heartbeatMs);
      beat?.unref?.();
      socket.on('pong', () => { answered = true; });
      socket.addEventListener('open', () => {
        answered = true;
        room.delay = RECONNECT_MIN_MS;
      });
      socket.addEventListener('message', (event) => {
        if (typeof event.data === 'string') {
          // The relay's own word on whether the phone is there.
          let control;
          try { control = JSON.parse(event.data); } catch { return; }
          if (control?.t === 'peer' && control.present === false) {
            departed(room);
            resetChannel();
            // A phone that left before it was confirmed gives up the window:
            // the same link takes the next one, with the wrong codes still counted.
            if (pending?.roomId === room.roomId && pending.phone) {
              pending.phone = null;
              outcome = 'left';
            }
          }
          return;
        }
        void room.channel.receive(Buffer.from(event.data));
      });
      socket.addEventListener('close', () => {
        clearTimer(beat);
        departed(room);
        resetChannel();
        if (room.socket === socket) room.socket = null;
        schedule();
      });
      socket.addEventListener('error', () => { /* close follows */ });
    };

    const schedule = () => {
      if (room.closed || stopped) return;
      clearTimer(room.timer);
      room.timer = setTimer(open, room.delay);
      room.timer?.unref?.();
      room.delay = Math.min(room.delay * 2, RECONNECT_MAX_MS);
    };

    room.close = () => {
      room.closed = true;
      clearTimer(room.timer);
      resetChannel();
      try { room.socket?.close(1000, 'closed by the Gate'); } catch { /* already closed */ }
      rooms.delete(roomId);
    };
    open();
  }

  /** A phone finished the handshake. Decide whether this room may talk to it. */
  async function established(room, { remoteStatic, handshakeHash, hello }) {
    const gone = revoked.find((entry) => entry.roomId === room.roomId);
    if (gone) return answerRevoked(room, gone, remoteStatic);
    const paired = pairings.find((entry) => entry.roomId === room.roomId);
    if (paired) {
      if (!sameKey(fromB64u(paired.phoneKey), remoteStatic)) {
        log(`relay: refused an unknown phone key in room ${room.roomId.slice(0, 8)}`);
        return false;
      }
      paired.lastSeenAt = new Date(now()).toISOString();
      await savePairings().catch(() => undefined);
      // Removed while that was being written.
      const removed = revoked.find((entry) => entry.roomId === room.roomId);
      if (removed) return answerRevoked(room, removed, remoteStatic);
      // A reconnect over a half-open socket: the old streams must not answer
      // into the new channel.
      room.tunnel?.closeAll();
      room.tunnel = createTunnel({ port: getPort(), roomId: room.roomId, send: (message) => room.channel.sendMessage(message) });
      // Tell the phone it may send: without this it cannot tell a Gate that
      // accepted it from one that silently dropped an unknown key.
      setImmediate(() => {
        if (!pairings.includes(paired)) {
          dismiss(room, { t: 'pair', state: 'revoked' });
          return;
        }
        try { room.channel?.sendMessage({ t: 'ready', ...gate }); } catch { /* the phone left */ }
      });
      return true;
    }
    if (pending?.roomId === room.roomId && now() < pending.expiresAt) {
      pending.joins = (pending.joins ?? 0) + 1;
      if (pending.joins > MAX_JOINS) return giveUpWindow();
      // The first phone to join holds the window. The same phone may reconnect;
      // a different key waits until the operator cancels.
      if (pending.phone && !sameKey(pending.phone.remoteStatic, remoteStatic)) {
        log(`relay: a second phone tried to join the pairing in room ${room.roomId.slice(0, 8)}`);
        return false;
      }
      const name = typeof hello?.name === 'string' ? hello.name.replace(/[\u0000-\u001f]/g, '').slice(0, 60) : '';
      // A dishonest relay could join its own key after this phone and vary its
      // last handshake payload until its digits matched the ones still on the
      // first screen. A phone shows digits only after the Gate's encrypted
      // 'confirm', so every code on any screen has been given here: a repeat
      // ends the window. Recorded before anything is sent to the phone.
      const code = codeFor(handshakeHash);
      if (pending.codes.has(code)) return giveUpWindow();
      pending.codes.add(code);
      // `turn` changes with every code a phone is given to show.
      pending.phone = { remoteStatic: Buffer.from(remoteStatic), code, name, turn: pending.joins };
      outcome = null;
      // Nothing passes through until the operator confirms the code on the PC.
      // After this returns the channel switches to transport, so the prompt
      // goes out on the next turn of the event loop.
      setImmediate(() => {
        try { room.channel?.sendMessage({ t: 'pair', state: 'confirm' }); } catch { /* the phone left */ }
      });
      return true;
    }
    return false;
  }

  function received(room, message) {
    if (room.tunnel) {
      room.tunnel.handle(message);
      return;
    }
    if (revoked.some((entry) => entry.roomId === room.roomId)) return;
    // Not paired yet: only the pairing conversation is allowed.
    if (message?.t === 'req') {
      try {
        room.channel.sendMessage({ t: 'error', id: message.id, message: 'confirm the pairing code on the PC first' });
      } catch { /* the phone left */ }
    }
  }

  const service = {
    get enabled() { return true; },
    get relayUrl() { return base; },
    get publicKey() { return identity ? Buffer.from(identity.publicKey) : null; },

    async start() {
      if (!stopped) return;
      stopped = false;
      await loadIdentity();
      gate = await loadGateIdentity(home);
      const stored = await readJson(pairingsPath, { pairings: [] });
      pairings = Array.isArray(stored?.pairings) ? stored.pairings : [];
      const kept = Array.isArray(stored?.revoked) ? stored.revoked : [];
      revoked = kept.filter(remembered);
      if (revoked.length !== kept.length) await savePairings().catch(() => undefined);
      for (const entry of [...pairings, ...revoked]) connectRoom(entry.roomId);
      log(`relay: on, ${pairings.length} paired phone${pairings.length === 1 ? '' : 's'} via ${new URL(base).host}`);
    },

    async stop() {
      stopped = true;
      for (const room of [...rooms.values()]) room.close();
      clearTimer(pending?.timer);
      pending = null;
      outcome = null;
    },

    /** Start a five-minute pairing window; returns the link the QR code carries. */
    async openPairing() {
      if (stopped) throw new Error('the relay is not running');
      if (pending) await service.cancelPairing();
      const pairingId = randomBytes(16);
      const roomId = roomIdFor(identity.publicKey, pairingId);
      const pairingCode = pairing ? await pairing.openWindow(PAIRING_WINDOW_MS, { relayOnly: true }) : null;
      // A second Open may have got here first; only one window can be live.
      void endPairing('cancelled');
      const opened = {
        pairingId: b64u(pairingId),
        roomId,
        pairingCode,
        expiresAt: now() + PAIRING_WINDOW_MS,
        link: pairingLink({ relayUrl: base, gatePublicKey: identity.publicKey, pairingId, pairingCode }),
        codes: new Set(),
        phone: null,
      };
      pending = opened;
      outcome = null;
      opened.timer = setTimer(() => { if (pending === opened) void endPairing('expired'); }, PAIRING_WINDOW_MS);
      opened.timer?.unref?.();
      connectRoom(roomId);
      return { link: opened.link, expiresAt: opened.expiresAt };
    },

    /** What the pairing page shows: the open window, and the code once a phone has joined. */
    pairingStatus() {
      if (pending && now() >= pending.expiresAt) void endPairing('expired');
      if (!pending) return null;
      return {
        link: pending.link,
        expiresAt: pending.expiresAt,
        // The code itself stays out: the operator types it from the phone.
        phone: pending.phone ? { name: pending.phone.name } : null,
        turn: pending.phone?.turn ?? 0,
        triesLeft: 3 - (pending.misses ?? 0),
      };
    },

    /** Why the window stopped by itself, or that its phone left: 'codes' | 'expired' | 'left' | null. */
    pairingOutcome() {
      return outcome;
    },

    /**
     * The operator typed the code the phone shows. The page never displays the
     * Gate's own copy: typing it is what makes the operator compare the two, and
     * a photographed QR code on someone else's phone produces a different code.
     * Three wrong codes end the pairing window.
     */
    async confirmPairing(code) {
      if (pending && now() >= pending.expiresAt) await endPairing('expired');
      if (!pending?.phone) return false;
      const expected = Buffer.from(pending.phone.code);
      const typed = String(code ?? '').replace(/\s+/g, '');
      const supplied = Buffer.from(typed.padEnd(expected.length).slice(0, expected.length));
      if (typed.length !== expected.length || !timingSafeEqual(expected, supplied)) {
        pending.misses = (pending.misses ?? 0) + 1;
        if (pending.misses >= 3) await endPairing('codes');
        return false;
      }
      // Taken before the first await, so a second Confirm, Cancel or the
      // expiry cannot act on a window that is already decided.
      const window = pending;
      pending = null;
      clearTimer(window.timer);
      // The phone spends its code only once it has heard 'paired'. Asked for
      // before anything else can, so Show the code cannot replace it first.
      const held = Promise.resolve(pairing?.holdRelayCode?.(window.pairingCode, CONFIRMED_CODE_MS))
        .catch((error) => log(`relay: could not keep the pairing code: ${error?.message ?? error}`));
      const entry = {
        roomId: window.roomId,
        phoneKey: b64u(window.phone.remoteStatic),
        name: window.phone.name || 'Phone',
        pairedAt: new Date(now()).toISOString(),
        lastSeenAt: new Date(now()).toISOString(),
      };
      pairings = [...pairings.filter((existing) => existing.roomId !== entry.roomId), entry];
      await savePairings();
      await held;
      const room = rooms.get(entry.roomId);
      if (room?.channel?.established) {
        room.tunnel?.closeAll();
        room.tunnel = createTunnel({ port: getPort(), roomId: entry.roomId, send: (message) => room.channel.sendMessage(message) });
        try { room.channel.sendMessage({ t: 'pair', state: 'paired', ...gate }); } catch { /* the phone left; it pairs on reconnect */ }
      }
      return true;
    },

    /** The operator ended the window. The code in the link ends with it. */
    async cancelPairing() {
      await endPairing('cancelled');
    },

    listPairings() {
      // A tunnel exists only while the phone is connected and accepted.
      // `known` is whether Remove can take this phone's device key too.
      return pairings.map(({ roomId, name, pairedAt, lastSeenAt, deviceId }) => (
        { roomId, name, pairedAt, lastSeenAt, here: Boolean(rooms.get(roomId)?.tunnel), known: Boolean(deviceId) }
      ));
    },

    /**
     * The Gate saw this device authenticate through this room. Written only
     * when it is news.
     */
    async noteDevice(roomId, deviceId) {
      const entry = pairings.find((existing) => existing.roomId === roomId);
      if (!entry || entry.deviceId === deviceId) return;
      entry.deviceId = deviceId;
      await savePairings();
    },

    /**
     * The device whose key goes when this pairing is removed. None when it is
     * not known, or when the same device has paired again since: removing the
     * old row must not cut the new one.
     */
    deviceFor(roomId) {
      const entry = pairings.find((existing) => existing.roomId === roomId);
      if (!entry?.deviceId) return null;
      const newer = pairings.some((other) => other.deviceId === entry.deviceId
        && Date.parse(other.pairedAt) > Date.parse(entry.pairedAt));
      return newer ? null : entry.deviceId;
    },

    /**
     * Forget a phone: nothing it sends passes again. The Gate stays in its room
     * for 30 days to tell it so, now if it is connected, otherwise when it is.
     */
    async revoke(roomId) {
      const entry = pairings.find((existing) => existing.roomId === roomId);
      if (!entry) return false;
      pairings = pairings.filter((existing) => existing !== entry);
      revoked = [...revoked, { roomId, phoneKey: entry.phoneKey, revokedAt: new Date(now()).toISOString() }];
      const room = rooms.get(roomId);
      if (room) dismiss(room, { t: 'pair', state: 'revoked' });
      await savePairings();
      return true;
    },
  };
  return service;
}
