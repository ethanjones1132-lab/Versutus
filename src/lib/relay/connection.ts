import { base64ToBytes, base64UrlToBytes, bytesToBase64 } from '@/lib/encoding';

import { createInitiatorChannel, type InitiatorChannel, type RelayFrameMessage } from './channel';
import { keyPairFromSecret, shortAuthenticationCode, type KeyPair } from './noise';

/**
 * The phone's connection to its Gate through the Versutus relay.
 *
 * Both ends dial out to the relay and meet in one room; this side runs the
 * Noise initiator and then carries HTTP over the encrypted channel, so the
 * rest of the app keeps calling `fetch` on an ordinary-looking base URL
 * (`https://<room>.relay.versutus.invalid`) and never sees the relay. The
 * Gate replays each request to itself, so every route still checks this
 * phone's device token.
 *
 * States, as the pairing screen and connection status read them:
 *   connecting  — the socket to the relay is opening
 *   waiting     — in the room, but the PC is not (asleep, Gate stopped)
 *   handshaking — the encrypted channel is being set up
 *   confirm     — first pairing: the PC wants the 6-digit code typed in
 *   ready       — requests flow
 *   refused     — the PC did not accept this phone (revoked, or never paired)
 *   closed      — closed by the app
 */
export type RelayState = 'connecting' | 'waiting' | 'handshaking' | 'confirm' | 'ready' | 'refused' | 'closed';

export type RelayProfile = {
  /** wss:// address of the relay. */
  relayUrl: string;
  /** The Gate's relay public key, base64url, from the QR code. */
  gatePublicKey: string;
  /** The room both ends meet in (sha256 hex). */
  roomId: string;
  /** This phone's own X25519 secret for this Gate, base64url. Never leaves the device. */
  phoneSecretKey: string;
  /** The name the PC's pairing page shows. */
  phoneName?: string;
};

/** Why the PC ended a pairing. */
export type RelayEnd = 'codes' | 'cancelled' | 'expired';

export type RelaySnapshot = {
  state: RelayState;
  code: string | null;
  /** Set once, on the `closed` that follows the PC ending a pairing. */
  ended?: RelayEnd;
  /**
   * How long it has been that way, for the words on screen. `connecting`: when
   * the socket was lost, or first began opening; redials do not restart it.
   * `waiting` and `handshaking`: the later of the socket opening and the PC
   * last being ready. Any other state: when it was entered.
   */
  sinceMs: number;
};

type WebSocketLike = {
  binaryType: string;
  readyState: number;
  send(data: Uint8Array | ArrayBuffer | string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
};

export type RelayClientOptions = {
  WebSocketImpl?: new (url: string) => WebSocketLike;
  /** How long a request waits for the channel before failing. */
  readyTimeoutMs?: number;
  /** How long after the handshake the phone waits to hear it was accepted. */
  acceptTimeoutMs?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
};

export const RELAY_HOST_SUFFIX = '.relay.versutus.invalid';

/** The base URL the rest of the app uses for a Gate reached through the relay. */
export function relayBaseUrl(roomId: string): string {
  return `https://${roomId.slice(0, 32)}${RELAY_HOST_SUFFIX}`;
}

/** The room prefix a relay base URL names, or null for any other URL. */
export function relayHostKey(url: string): string | null {
  const match = /^https:\/\/([0-9a-f]{32})\.relay\.versutus\.invalid(?:[/?#:]|$)/i.exec(url);
  return match ? match[1].toLowerCase() : null;
}

const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

/** Raw bytes in one frame: 32 KiB is about 43 KiB of base64, inside one Noise message. The Gate's tunnel cuts its answers the same way. */
const CHUNK_BYTES = 32 * 1024;
/** The relay closes a phone that sends over 400 frames in a second, so a long body goes in bursts. */
const BURST_FRAMES = 40;
const BURST_PAUSE_MS = 200;

type Stream = {
  resolve: (response: RelayResponse) => void;
  reject: (error: Error) => void;
  controller: ReadableStreamDefaultController<Uint8Array> | null;
  started: boolean;
  url: string;
};

/** What a socket carried through the relay tells its owner. Audio is base64, as it arrived. */
export type RelaySocketHandlers = {
  onOpen: () => void;
  onText: (text: string) => void;
  onData: (data: string) => void;
  onClose: (code: number, reason: string) => void;
};

export type RelaySocket = {
  send: (frame: { text: string } | { data: string }) => void;
  close: (code?: number, reason?: string) => void;
};

/**
 * Enough of `Response` for every reader in the app: status, headers, a
 * streaming body, and the text/json/arrayBuffer readers. React Native's own
 * Response has no streaming body, so this is built by hand.
 */
export class RelayResponse {
  readonly ok: boolean;
  readonly statusText = '';
  readonly type = 'basic';
  readonly redirected = false;
  bodyUsed = false;

  constructor(
    readonly status: number,
    readonly headers: Headers,
    readonly body: ReadableStream<Uint8Array>,
    readonly url: string,
  ) {
    this.ok = status >= 200 && status < 300;
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    if (this.bodyUsed) throw new TypeError('Body has already been consumed.');
    this.bodyUsed = true;
    const reader = this.body.getReader();
    const parts: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) parts.push(value);
    }
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out.buffer;
  }

  async text(): Promise<string> {
    return new TextDecoder().decode(await this.arrayBuffer());
  }

  async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }
}

function headersObject(init: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!init) return out;
  if (typeof Headers !== 'undefined' && init instanceof Headers) {
    init.forEach((value, key) => { out[key.toLowerCase()] = value; });
    return out;
  }
  if (Array.isArray(init)) {
    for (const [key, value] of init) out[String(key).toLowerCase()] = String(value);
    return out;
  }
  for (const [key, value] of Object.entries(init as Record<string, string>)) out[key.toLowerCase()] = String(value);
  return out;
}

function bodyBytes(body: unknown): Uint8Array | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return new TextEncoder().encode(body.toString());
  }
  throw new TypeError('This request body cannot go through the relay yet.');
}

function networkError(message: string): TypeError {
  return new TypeError(`Network request failed: ${message}`);
}

function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

export class RelayClient {
  private socket: WebSocketLike | null = null;
  private channel: InitiatorChannel | null = null;
  private readonly keyPair: KeyPair;
  private readonly gateKey: Uint8Array;
  private snapshot: RelaySnapshot;
  /** When the relay socket was last lost, or first began opening. */
  private offlineSince: number;
  /** When the PC was last there to be missed; see `RelaySnapshot.sinceMs`. */
  private pcSince = 0;
  private socketOpen = false;
  private readonly now: () => number;
  private readonly listeners = new Set<(snapshot: RelaySnapshot) => void>();
  private readonly streams = new Map<string, Stream>();
  private readonly sockets = new Map<string, RelaySocketHandlers>();
  private nextId = 1;
  private delay = RECONNECT_MIN_MS;
  private reconnectTimer: unknown = null;
  private acceptTimer: unknown = null;
  private closed = false;
  private readonly WebSocketImpl: new (url: string) => WebSocketLike;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(readonly profile: RelayProfile, private readonly options: RelayClientOptions = {}) {
    this.keyPair = keyPairFromSecret(base64UrlToBytes(profile.phoneSecretKey));
    this.gateKey = base64UrlToBytes(profile.gatePublicKey);
    this.WebSocketImpl = options.WebSocketImpl ?? (globalThis.WebSocket as unknown as new (url: string) => WebSocketLike);
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.now = options.now ?? (() => Date.now());
    this.offlineSince = this.now();
    this.snapshot = { state: 'connecting', code: null, sinceMs: this.offlineSince };
  }

  get state(): RelayState { return this.snapshot.state; }
  get code(): string | null { return this.snapshot.code; }

  subscribe(listener: (snapshot: RelaySnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => { this.listeners.delete(listener); };
  }

  private set(state: RelayState, code: string | null = null) {
    if (this.snapshot.state === state && this.snapshot.code === code) return;
    if (this.snapshot.state === 'ready') this.pcSince = this.now();
    const sinceMs = state === 'connecting'
      ? this.offlineSince
      : state === 'waiting' || state === 'handshaking'
        ? this.pcSince
        : this.now();
    this.snapshot = { state, code, sinceMs, ...(this.ended ? { ended: this.ended } : {}) };
    for (const listener of [...this.listeners]) listener(this.snapshot);
  }

  connect(): void {
    if (this.closed || this.socket) return;
    this.set('connecting');
    let socket: WebSocketLike;
    try {
      socket = new this.WebSocketImpl(`${this.profile.relayUrl}/v1/rooms/${this.profile.roomId}/phone`);
    } catch {
      this.scheduleReconnect();
      return;
    }
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.socketOpen = true;
      this.pcSince = this.now();
      this.delay = RECONNECT_MIN_MS;
      if (this.snapshot.state === 'connecting') this.set('waiting');
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      if (typeof event.data === 'string') {
        this.control(event.data);
        return;
      }
      const bytes = event.data instanceof ArrayBuffer
        ? new Uint8Array(event.data)
        : ArrayBuffer.isView(event.data)
          ? new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)
          : null;
      if (bytes) this.channel?.receive(bytes);
    };
    socket.onclose = () => {
      // A socket this client already let go of has nothing left to take down.
      if (this.socket !== socket) return;
      this.socket = null;
      this.noteSocketLost();
      this.dropChannel('the relay connection closed');
      if (!this.closed && this.snapshot.state !== 'refused') this.scheduleReconnect();
    };
    socket.onerror = () => { /* onclose follows */ };
  }

  close(): void {
    this.closed = true;
    this.clearTimer(this.reconnectTimer);
    this.dropChannel('the relay connection was closed');
    try { this.socket?.close(1000, 'closed by the app'); } catch { /* already closed */ }
    this.socket = null;
    this.set('closed');
  }

  /**
   * "Try again": dial now instead of waiting out the backoff. A channel that is
   * up or being set up is left alone.
   */
  retryNow(): void {
    const { state } = this.snapshot;
    if (state === 'ready' || state === 'handshaking' || state === 'confirm') return;
    this.redial();
  }

  /**
   * Throw the socket away and dial again, whatever it claims. A phone that slept
   * can hold a half-open socket that still reads as `ready`.
   */
  replaceSocket(): void {
    this.redial();
  }

  private redial() {
    if (this.closed) return;
    this.clearTimer(this.reconnectTimer);
    this.reconnectTimer = null;
    this.delay = RECONNECT_MIN_MS;
    const old = this.socket;
    this.socket = null;
    this.noteSocketLost();
    this.dropChannel('the relay connection was restarted');
    this.set('connecting');
    try { old?.close(1000, 'dialling again'); } catch { /* already closed */ }
    this.connect();
  }

  private noteSocketLost() {
    if (!this.socketOpen) return;
    this.socketOpen = false;
    this.offlineSince = this.now();
  }

  private scheduleReconnect() {
    if (this.closed) return;
    this.clearTimer(this.reconnectTimer);
    this.set('connecting');
    this.reconnectTimer = this.setTimer(() => {
      this.reconnectTimer = null;
      this.connect();
    }, this.delay);
    this.delay = Math.min(this.delay * 2, RECONNECT_MAX_MS);
  }

  /** The relay's own word on whether the PC is in the room. */
  private control(text: string) {
    let message: { t?: string; present?: boolean };
    try { message = JSON.parse(text); } catch { return; }
    if (message.t !== 'peer') return;
    if (message.present) {
      // With a channel already up, this is the PC on a new socket that took the
      // old one's place. The old channel's keys mean nothing to it.
      if (this.channel) this.dropChannel('your PC reconnected');
      if (this.snapshot.state !== 'refused') this.startHandshake();
    } else {
      this.dropChannel('your PC left the relay');
      if (this.snapshot.state !== 'refused' && this.socket) this.set('waiting');
    }
  }

  private startHandshake() {
    const socket = this.socket;
    if (!socket) return;
    this.set('handshaking');
    const channel = createInitiatorChannel({
      send: (frame) => { if (socket.readyState === 1) socket.send(frame); },
      staticKeyPair: this.keyPair,
      gatePublicKey: this.gateKey,
      hello: this.profile.phoneName ? { name: this.profile.phoneName } : {},
      onEstablished: ({ handshakeHash }) => {
        const code = shortAuthenticationCode(handshakeHash);
        this.clearTimer(this.acceptTimer);
        // A Gate that does not know this phone drops it without a word; after
        // this long with neither "ready" nor a pairing prompt, say so.
        this.acceptTimer = this.setTimer(() => {
          if (this.channel === channel && this.snapshot.state === 'handshaking') {
            this.dropChannel('your PC did not accept this phone');
            this.set('refused');
          }
        }, this.options.acceptTimeoutMs ?? 10_000);
        this.pendingCode = code;
      },
      onMessage: (message) => this.received(message),
      onFailure: () => {
        if (this.channel === channel) this.dropChannel('the encrypted channel failed');
      },
    });
    this.channel = channel;
    channel.start();
  }

  private pendingCode: string | null = null;
  private ended: RelayEnd | null = null;

  /** The PC's name and Gate id, once it has told them; an old Gate never does. */
  identity: { host?: string; gateId?: string } | null = null;

  private told(message: RelayFrameMessage) {
    const { host, gateId } = message;
    if (typeof host !== 'string' && typeof gateId !== 'string') return;
    this.identity = {
      ...(typeof host === 'string' ? { host } : {}),
      ...(typeof gateId === 'string' ? { gateId } : {}),
    };
  }

  private received(message: RelayFrameMessage) {
    switch (message.t) {
      case 'wso':
        this.sockets.get(String(message.id))?.onOpen();
        return;
      case 'wsd': {
        const socket = this.sockets.get(String(message.id));
        if (typeof message.text === 'string') socket?.onText(message.text);
        else if (typeof message.data === 'string') socket?.onData(message.data);
        return;
      }
      case 'wsx':
        this.socketClosed(String(message.id), Number(message.code) || 1006, String(message.reason ?? ''));
        return;
      case 'ready':
        this.clearTimer(this.acceptTimer);
        this.told(message);
        this.set('ready');
        this.flushWaiters();
        return;
      case 'pair':
        this.clearTimer(this.acceptTimer);
        if (message.state === 'confirm') this.set('confirm', this.pendingCode);
        if (message.state === 'paired') {
          this.told(message);
          this.set('ready');
          this.flushWaiters();
        }
        // Removed on the PC: the same as never having been accepted.
        if (message.state === 'revoked') {
          this.set('refused');
          this.dropChannel('your PC removed this phone');
        }
        // The pairing window closed under this phone; there is nothing to wait for.
        if (message.state === 'ended' && (message.reason === 'codes' || message.reason === 'cancelled' || message.reason === 'expired')) {
          this.ended = message.reason;
          this.close();
        }
        return;
      case 'res': {
        const stream = this.streams.get(String(message.id));
        if (!stream || stream.started) return;
        stream.started = true;
        const headers = new Headers();
        for (const [key, value] of Object.entries((message.headers as Record<string, string>) ?? {})) {
          try { headers.append(key, String(value)); } catch { /* a header RN refuses */ }
        }
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => { stream.controller = controller; },
          cancel: () => this.cancel(String(message.id)),
        });
        stream.resolve(new RelayResponse(Number(message.status) || 502, headers, body, stream.url));
        return;
      }
      case 'chunk': {
        const stream = this.streams.get(String(message.id));
        if (stream?.controller && typeof message.data === 'string') stream.controller.enqueue(base64ToBytes(message.data));
        return;
      }
      case 'end': {
        const stream = this.streams.get(String(message.id));
        if (!stream) return;
        this.streams.delete(String(message.id));
        try { stream.controller?.close(); } catch { /* reader cancelled */ }
        if (!stream.started) stream.reject(networkError('the PC closed the request'));
        return;
      }
      case 'error': {
        const stream = this.streams.get(String(message.id));
        if (!stream) return;
        this.streams.delete(String(message.id));
        const error = networkError(String(message.message ?? 'the PC could not answer'));
        if (stream.started) {
          try { stream.controller?.error(error); } catch { /* reader cancelled */ }
        } else {
          stream.reject(error);
        }
        return;
      }
      default:
    }
  }

  private dropChannel(reason: string) {
    this.clearTimer(this.acceptTimer);
    this.channel = null;
    this.pendingCode = null;
    for (const id of [...this.sockets.keys()]) this.socketClosed(id, 1006, reason);
    for (const [id, stream] of this.streams) {
      this.streams.delete(id);
      const error = networkError(reason);
      if (stream.started) {
        try { stream.controller?.error(error); } catch { /* reader cancelled */ }
      } else {
        stream.reject(error);
      }
    }
    if (this.snapshot.state === 'ready' || this.snapshot.state === 'handshaking' || this.snapshot.state === 'confirm') {
      this.set(this.socket ? 'waiting' : 'connecting');
    }
  }

  private waiters: (() => void)[] = [];

  private flushWaiters() {
    const waiting = this.waiters;
    this.waiters = [];
    for (const wake of waiting) wake();
  }

  private whenReady(signal?: AbortSignal | null): Promise<void> {
    if (this.snapshot.state === 'ready') return Promise.resolve();
    if (this.snapshot.state === 'refused') return Promise.reject(networkError('your PC did not accept this phone; pair it again'));
    if (this.closed) return Promise.reject(networkError('the relay connection was closed'));
    this.connect();
    return new Promise<void>((resolve, reject) => {
      let timer: unknown = null;
      const wake = () => {
        this.clearTimer(timer);
        signal?.removeEventListener?.('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        this.waiters = this.waiters.filter((entry) => entry !== wake);
        this.clearTimer(timer);
        reject(abortError());
      };
      timer = this.setTimer(() => {
        this.waiters = this.waiters.filter((entry) => entry !== wake);
        signal?.removeEventListener?.('abort', onAbort);
        reject(networkError(this.snapshot.state === 'waiting' ? 'your PC is not connected to the relay' : 'the relay did not answer'));
      }, this.options.readyTimeoutMs ?? 15_000);
      signal?.addEventListener?.('abort', onAbort, { once: true });
      this.waiters.push(wake);
    });
  }

  private cancel(id: string) {
    if (!this.streams.delete(id)) return;
    try { this.channel?.sendMessage({ t: 'cancel', id }); } catch { /* channel gone */ }
  }

  private socketClosed(id: string, code: number, reason: string) {
    const socket = this.sockets.get(id);
    if (!socket) return;
    this.sockets.delete(id);
    socket.onClose(code, reason);
  }

  /**
   * A WebSocket to this Gate, carried frame for frame through the channel. The
   * PC opens one for a call's audio and nothing else. Closing it here tells the
   * PC and says nothing back to the handlers.
   */
  openSocket(url: string, headers: Record<string, string>, handlers: RelaySocketHandlers): RelaySocket {
    const id = `s${this.nextId++}`;
    const parsed = new URL(url);
    const say = (message: RelayFrameMessage) => {
      try {
        this.channel?.sendMessage(message);
      } catch (error) {
        this.socketClosed(id, 1006, error instanceof Error ? error.message : 'the frame could not be sent');
      }
    };
    this.sockets.set(id, handlers);
    void this.whenReady().then(
      () => {
        if (this.sockets.has(id)) say({ t: 'ws', id, path: `${parsed.pathname}${parsed.search}`, headers: headersObject(headers) });
      },
      (error: unknown) => this.socketClosed(id, 1006, error instanceof Error ? error.message : 'the relay did not answer'),
    );
    return {
      send: (frame) => {
        if (this.sockets.has(id)) say({ t: 'wsd', id, ...frame });
      },
      close: (code = 1000, reason = '') => {
        if (this.sockets.delete(id)) say({ t: 'wsx', id, code, reason });
      },
    };
  }

  private sending: Promise<void> = Promise.resolve();

  /**
   * A body too big for one message, in pieces. One body at a time, so two
   * bursts never add up to more than the relay allows; short requests go
   * between the pieces. Stops when the request is over: aborted, answered and
   * closed, or the channel gone.
   */
  private sendInPieces(id: string, stream: Stream, channel: InitiatorChannel, bytes: Uint8Array) {
    const wanted = () => this.streams.get(id) === stream && this.channel === channel;
    this.sending = this.sending.then(async () => {
      for (let offset = 0, sent = 1; offset < bytes.length && wanted(); offset += CHUNK_BYTES, sent += 1) {
        channel.sendMessage({ t: 'chunk', id, data: bytesToBase64(bytes.subarray(offset, offset + CHUNK_BYTES)) });
        if (sent % BURST_FRAMES === 0) await new Promise<void>((resume) => { this.setTimer(resume, BURST_PAUSE_MS); });
      }
      if (wanted()) channel.sendMessage({ t: 'end', id });
    }).catch((error: unknown) => {
      if (this.streams.delete(id)) stream.reject(networkError(error instanceof Error ? error.message : 'the request could not be sent'));
    });
  }

  /** `fetch` for a URL under this Gate's relay base URL. */
  async fetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<RelayResponse> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const signal = init.signal ?? null;
    if (signal?.aborted) throw abortError();
    const parsed = new URL(url);
    const body = bodyBytes(init.body);
    const long = body !== undefined && body.length > CHUNK_BYTES;
    await this.whenReady(signal);
    const channel = this.channel;
    if (!channel?.established) throw networkError('the relay channel is not open');
    const id = `r${this.nextId++}`;
    return new Promise<RelayResponse>((resolve, reject) => {
      const stream: Stream = { resolve, reject, controller: null, started: false, url };
      this.streams.set(id, stream);
      signal?.addEventListener?.('abort', () => {
        if (!this.streams.has(id)) return;
        this.cancel(id);
        if (stream.started) {
          try { stream.controller?.error(abortError()); } catch { /* reader cancelled */ }
        } else {
          reject(abortError());
        }
      }, { once: true });
      try {
        channel.sendMessage({
          t: 'req',
          id,
          method: (init.method ?? 'GET').toUpperCase(),
          path: `${parsed.pathname}${parsed.search}`,
          headers: headersObject(init.headers),
          ...(long ? { streaming: true } : body !== undefined ? { body: bytesToBase64(body) } : {}),
        });
        if (long) this.sendInPieces(id, stream, channel, body);
      } catch (error) {
        this.streams.delete(id);
        reject(networkError(error instanceof Error ? error.message : 'the request could not be sent'));
      }
    });
  }
}
