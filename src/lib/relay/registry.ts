import { base64UrlToBytes, bytesToBase64Url } from '@/lib/encoding';

import { RelayClient, relayBaseUrl, relayHostKey, type RelayClientOptions, type RelayProfile } from './connection';
import { generateKeyPair, roomIdFor } from './noise';

/**
 * Every Gate this phone reaches through the relay, and the `fetch` that sends
 * their requests through it.
 *
 * A Gate paired through the relay is saved like any other, with a base URL of
 * `https://<room>.relay.versutus.invalid`. `.invalid` is reserved and never
 * resolves, so a request that somehow skipped this wrapper fails at once
 * instead of going anywhere. The relay profile (relay address, the Gate's
 * key, and this phone's own key for that Gate) lives in the secure store.
 */

const STORE_KEY = 'versutus:relay-profiles';

type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

// Loaded on first use: the secure store pulls in native modules, and the root
// layout imports this file at startup, before any relay Gate is needed.
let storage: Storage | null = null;

async function store(): Promise<Storage> {
  storage ??= (await import('@/lib/storage/secure-key-value')).secureKeyValueStorage as unknown as Storage;
  return storage;
}
let clientOptions: RelayClientOptions = {};
const profiles = new Map<string, RelayProfile>();
const clients = new Map<string, RelayClient>();
let loaded: Promise<void> | null = null;

export type RelayLink = { relayUrl: string; gatePublicKey: string; pairingId: string; pairingCode?: string };

/** Read a `versutus://relay?r=&k=&p=&c=` link's query; null when it is not a usable one. */
export function parseRelayLink(params: Record<string, string | undefined>): RelayLink | null {
  const relayUrl = normalizeRelayUrl(params.r);
  const gatePublicKey = params.k ?? '';
  const pairingId = params.p ?? '';
  try {
    if (!relayUrl || base64UrlToBytes(gatePublicKey).length !== 32 || base64UrlToBytes(pairingId).length !== 16) return null;
  } catch {
    return null;
  }
  const code = (params.c ?? '').trim();
  return { relayUrl, gatePublicKey, pairingId, ...(code ? { pairingCode: code } : {}) };
}

/** wss for anything but a local test relay, the same rule the Gate keeps. */
export function normalizeRelayUrl(value: string | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  let scheme: string;
  if (url.protocol === 'wss:' || url.protocol === 'https:') scheme = 'wss:';
  else if (local && (url.protocol === 'ws:' || url.protocol === 'http:')) scheme = 'ws:';
  else return null;
  const path = url.pathname.replace(/\/+$/, '');
  return `${scheme}//${url.host}${path}`;
}

async function load(): Promise<void> {
  loaded ??= (async () => {
    try {
      const raw = await (await store()).getItem(STORE_KEY);
      const stored = raw ? (JSON.parse(raw) as RelayProfile[]) : [];
      for (const profile of Array.isArray(stored) ? stored : []) {
        if (profile?.roomId) profiles.set(profile.roomId.slice(0, 32), profile);
      }
    } catch {
      // A store we cannot read leaves no relay Gates rather than breaking fetch.
    }
  })();
  return loaded;
}

async function save(): Promise<void> {
  await (await store()).setItem(STORE_KEY, JSON.stringify([...profiles.values()]));
}

function clientFor(key: string): RelayClient | null {
  const existing = clients.get(key);
  if (existing) return existing;
  const profile = profiles.get(key);
  if (!profile) return null;
  const client = new RelayClient(profile, clientOptions);
  clients.set(key, client);
  client.connect();
  return client;
}

/**
 * Start pairing from a scanned link: a fresh key for this phone, a client
 * dialling the room, and the base URL the add-gateway flow should use.
 */
export async function beginRelayPairing(link: RelayLink, phoneName?: string): Promise<{ baseUrl: string; client: RelayClient }> {
  await load();
  const gateKey = base64UrlToBytes(link.gatePublicKey);
  const roomId = roomIdFor(gateKey, base64UrlToBytes(link.pairingId));
  const key = roomId.slice(0, 32);
  clients.get(key)?.close();
  clients.delete(key);
  const profile: RelayProfile = {
    relayUrl: link.relayUrl,
    gatePublicKey: link.gatePublicKey,
    roomId,
    phoneSecretKey: bytesToBase64Url(generateKeyPair().secretKey),
    ...(phoneName ? { phoneName: phoneName.slice(0, 60) } : {}),
  };
  profiles.set(key, profile);
  await save();
  const client = clientFor(key) as RelayClient;
  return { baseUrl: relayBaseUrl(roomId), client };
}

/** The live client for a relay base URL, if this phone has one. */
export async function relayClientFor(url: string): Promise<RelayClient | null> {
  const key = relayHostKey(url);
  if (!key) return null;
  await load();
  return clientFor(key);
}

/** Forget a relay Gate: close its connection and delete this phone's key for it. */
export async function forgetRelayGate(url: string): Promise<void> {
  const key = relayHostKey(url);
  if (!key) return;
  await load();
  clients.get(key)?.close();
  clients.delete(key);
  if (profiles.delete(key)) await save();
}

export function isRelayUrl(url: string): boolean {
  return relayHostKey(url) !== null;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** Wrap a `fetch` so relay base URLs go through the relay and everything else is untouched. */
export function withRelay(base: typeof globalThis.fetch): typeof globalThis.fetch {
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    if (!isRelayUrl(url)) return base(input, init);
    const client = await relayClientFor(url);
    if (!client) throw new TypeError('Network request failed: this phone has no relay pairing for that Gate; pair it again');
    return client.fetch(input, init) as unknown as Response;
  }) as typeof globalThis.fetch;
  return wrapped;
}

/** Tests only. */
export function resetRelayRegistryForTests(options: { storage?: Storage; clientOptions?: RelayClientOptions } = {}): void {
  for (const client of clients.values()) client.close();
  clients.clear();
  profiles.clear();
  loaded = null;
  storage = options.storage ?? null;
  clientOptions = options.clientOptions ?? {};
}
