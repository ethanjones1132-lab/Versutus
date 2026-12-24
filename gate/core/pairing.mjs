import { randomInt, randomUUID } from 'node:crypto';
import { copyFile } from 'node:fs/promises';

import { readJsonFile, writeFileAtomic } from './atomic-file.mjs';

// A pending list without a cap grows one entry per access request from any
// device that can reach the port; the oldest requests are the least likely
// to still be waiting on the phone, so they are the ones dropped.
const MAX_PENDING = 50;

// A read that lands while another process is mid-write can catch a truncated
// file; one short retry rides out that window before the file is called corrupt.
const CORRUPT_RETRY_MS = 25;
const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function mintPairingCode() {
  return Array.from({ length: 8 }, () => PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)]).join('');
}

function normalizePairingCode(code) {
  return typeof code === 'string'
    ? code.replace(/[ -]/g, '').toUpperCase()
    : '';
}

/**
 * Pending access requests and the operator-controlled pairing window.
 * Persisted to disk: `cli.mjs pair open|approve` runs as a separate,
 * short-lived process from the long-lived Gate server.
 *
 * Writes are atomic (tmp file + rename) and serialized through an in-process
 * promise chain, so concurrent addPending/takePending calls can no longer
 * interleave read-read-write-write and lose a request. A corrupt file is
 * moved aside as the recovery path, never overwritten in place — but only by
 * a mutating operation: the read-only paths treat it as empty, so a flood of
 * requests cannot multiply backup copies or log lines.
 */
export class PairingStore {
  #chain = Promise.resolve();

  constructor(path) {
    this.path = path;
  }

  #serialize(mutation) {
    const run = this.#chain.then(mutation, mutation);
    // Keep the chain alive when a mutation rejects; the caller still sees it.
    this.#chain = run.catch(() => {});
    return run;
  }

  // Read-only paths (isWindowOpen on the unauthenticated access route,
  // listPending) treat a corrupt file as empty with NO side effects: a flood
  // of requests against a corrupt file must not write unbounded backup
  // copies or log lines. Only a mutation may quarantine, and the write that
  // follows replaces the file, so the corrupt state clears itself.
  async #read() {
    const first = await readJsonFile(this.path);
    if (first.state === 'missing') return this.#shape(null);
    if (first.state === 'corrupt') {
      await new Promise((resolve) => setTimeout(resolve, CORRUPT_RETRY_MS));
      const second = await readJsonFile(this.path);
      if (second.state === 'corrupt') {
        return { ...this.#shape(null), corrupt: second.error };
      }
      return this.#shape(second.value);
    }
    return this.#shape(first.value);
  }

  async #readForMutation() {
    const state = await this.#read();
    if (state.corrupt) await this.#quarantineCorrupt(state.corrupt);
    return state;
  }

  #shape(parsed) {
    return {
      pending: Array.isArray(parsed?.pending) ? parsed.pending : [],
      windowOpenUntilMs: typeof parsed?.windowOpenUntilMs === 'number' ? parsed.windowOpenUntilMs : 0,
      pairingCode: typeof parsed?.pairingCode === 'string' ? parsed.pairingCode : null,
      relayWindowUntilMs: typeof parsed?.relayWindowUntilMs === 'number' ? parsed.relayWindowUntilMs : 0,
      relayCode: typeof parsed?.relayCode === 'string' ? parsed.relayCode : null,
      relayHeld: Array.isArray(parsed?.relayHeld)
        ? parsed.relayHeld.filter((held) => Date.now() < held?.untilMs)
        : [],
    };
  }

  // A corrupt file must not be overwritten in place — the copy is the only
  // recovery path — so it is moved aside and the failure is logged loudly
  // before the store proceeds from empty.
  async #quarantineCorrupt(error) {
    const backup = `${this.path}.corrupt-${Date.now()}`;
    let copied = false;
    try {
      await copyFile(this.path, backup);
      copied = true;
    } catch {
      // Best effort: the loud log below is the real signal.
    }
    console.error(
      `Pairing store ${this.path} is unreadable (${error?.message ?? error}); `
      + `${copied ? `a copy was left at ${backup}` : 'it could not be copied'}. `
      + 'Proceeding from an empty pairing state — pending requests must be re-submitted.'
    );
  }

  async #write(state) {
    await writeFileAtomic(this.path, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  }

  async isWindowOpen() {
    return Date.now() < (await this.#read()).windowOpenUntilMs;
  }

  /** Return the current live code without consuming or rotating it. */
  async activeCode() {
    const state = await this.#read();
    return Date.now() < state.windowOpenUntilMs ? state.pairingCode : null;
  }

  /**
   * Spend a code. The one in the relay's QR counts only for a request that
   * came through this Gate's relay tunnel; anywhere else it is a wrong code,
   * and is not used up.
   */
  verifyCode(code, { viaRelay = false } = {}) {
    return this.#serialize(async () => {
      const state = await this.#readForMutation();
      const supplied = normalizePairingCode(code);
      if (viaRelay && state.relayCode && supplied === state.relayCode && Date.now() < state.relayWindowUntilMs) {
        state.relayCode = null;
        await this.#write(state);
        return true;
      }
      const held = viaRelay ? state.relayHeld.findIndex((entry) => entry.code === supplied) : -1;
      if (held !== -1) {
        state.relayHeld.splice(held, 1);
        await this.#write(state);
        return true;
      }
      if (
        Date.now() >= state.windowOpenUntilMs
        || !state.pairingCode
        || supplied !== state.pairingCode
      ) return false;
      state.pairingCode = null;
      await this.#write(state);
      return true;
    });
  }

  /**
   * `relayOnly` mints the relay QR's code. It is kept apart from the Wi-Fi
   * window: it opens nothing for a phone on the network, so `isWindowOpen` and
   * `activeCode` do not see it, and neither window replaces the other.
   */
  openWindow(durationMs, { relayOnly = false } = {}) {
    return this.#serialize(async () => {
      const state = await this.#readForMutation();
      if (relayOnly) {
        state.relayWindowUntilMs = Date.now() + durationMs;
        state.relayCode = mintPairingCode();
        await this.#write(state);
        return state.relayCode;
      }
      state.windowOpenUntilMs = Date.now() + durationMs;
      state.pairingCode = mintPairingCode();
      await this.#write(state);
      return state.pairingCode;
    });
  }

  /**
   * The operator confirmed the phone holding this relay code. It gets at least
   * `ms` more to spend it, out of reach of the next window.
   */
  holdRelayCode(code, ms) {
    return this.#serialize(async () => {
      const state = await this.#readForMutation();
      if (!code || state.relayCode !== normalizePairingCode(code)) return false;
      state.relayHeld.push({ code: state.relayCode, untilMs: Math.max(state.relayWindowUntilMs, Date.now() + ms) });
      state.relayWindowUntilMs = 0;
      state.relayCode = null;
      await this.#write(state);
      return true;
    });
  }

  /** End the window that minted `code`. A newer or already used code is left alone. */
  closeWindow(code) {
    return this.#serialize(async () => {
      const state = await this.#readForMutation();
      if (!code) return false;
      if (state.relayCode === normalizePairingCode(code)) {
        state.relayWindowUntilMs = 0;
        state.relayCode = null;
      } else if (state.pairingCode === normalizePairingCode(code)) {
        state.windowOpenUntilMs = 0;
        state.pairingCode = null;
      } else return false;
      await this.#write(state);
      return true;
    });
  }

  /**
   * Record a pending request. A second post from the same device updates the
   * fields in place and keeps the requestId the operator may already have
   * copied from `pair list`.
   */
  addPending({ deviceId, publicKeyB64Url, clientId, role, scopes, name, model, code }) {
    return this.#serialize(async () => {
      const state = await this.#readForMutation();
      if (
        Date.now() < state.windowOpenUntilMs
        && state.pairingCode
        && normalizePairingCode(code) !== state.pairingCode
      ) {
        throw new Error('pairing code required');
      }
      const existing = state.pending.find((entry) => entry.deviceId === deviceId);
      if (existing) {
        existing.publicKeyB64Url = publicKeyB64Url;
        existing.clientId = clientId;
        if (typeof name === 'string') existing.name = name;
        if (typeof model === 'string') existing.model = model;
        existing.role = role;
        existing.scopes = scopes;
        existing.requestedAtMs = Date.now();
        await this.#write(state);
        return existing.requestId;
      }
      const requestId = randomUUID();
      state.pending.push({
        requestId,
        deviceId,
        publicKeyB64Url,
        clientId,
        role,
        scopes,
        ...(typeof name === 'string' ? { name } : {}),
        ...(typeof model === 'string' ? { model } : {}),
        requestedAtMs: Date.now(),
      });
      if (state.pending.length > MAX_PENDING) {
        state.pending.splice(0, state.pending.length - MAX_PENDING);
      }
      await this.#write(state);
      return requestId;
    });
  }

  async listPending() {
    return (await this.#read()).pending;
  }

  /** Public, non-secret pairing state for a device id; the signed access
   * endpoint remains the only path that can deliver an issued device token. */
  async statusForDevice(deviceId) {
    const entry = (await this.#read()).pending.find((item) => item.deviceId === deviceId);
    return entry
      ? { status: 'pending', requestId: entry.requestId }
      : { status: 'not-pending' };
  }

  /** Remove and return a pending request by id, or null if it isn't there. */
  takePending(requestId) {
    return this.#serialize(async () => {
      const state = await this.#readForMutation();
      const index = state.pending.findIndex((entry) => entry.requestId === requestId);
      if (index === -1) return null;
      const [entry] = state.pending.splice(index, 1);
      await this.#write(state);
      return entry;
    });
  }
}
