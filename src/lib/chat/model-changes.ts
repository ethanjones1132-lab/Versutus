// ─── Where each chat changed model ──────────────────────────────────
// Kept on the phone, keyed by PC and chat. A change is recorded when a
// message is SENT on a different model than the last one sent in that chat —
// picks alone record nothing, so three picks and one message make one line,
// and picking back before sending makes none. The line itself is drawn from
// this record every time the thread is painted; it is never written into the
// chat's history on the host.

import { modelPickerName, sameModelId } from '@/lib/gateway/model-selection';
import type { ChatMessage } from '@/lib/gateway/types';
import { keyValueStorage } from '@/lib/storage/key-value';

export type ModelChange = { at: number; model: string };
/** The chat a change record belongs to: one PC, one chat on it. */
export type ChatKey = { gatewayId: string; sessionId: string };

const STORE_KEY = 'model-changes:v1';
/** Changes kept per chat; older ones age out first. */
export const MODEL_CHANGES_PER_CHAT = 20;
/** Chats kept at all; the least recently written chat ages out first. */
export const MODEL_CHANGES_CHATS = 50;

type StoredChat = { last?: string; changes: ModelChange[] };
type Stored = Record<string, StoredChat>;

export function modelChangeChatKey(chat: ChatKey): string {
  return `${encodeURIComponent(chat.gatewayId)}:${encodeURIComponent(chat.sessionId)}`;
}

function asChange(value: unknown): ModelChange | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  if (typeof entry.at !== 'number' || !Number.isFinite(entry.at)) return null;
  if (typeof entry.model !== 'string' || !entry.model.trim()) return null;
  return { at: entry.at, model: entry.model };
}

function asStoredChat(value: unknown): StoredChat | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  const changes = Array.isArray(entry.changes)
    ? entry.changes.flatMap((one) => {
        const change = asChange(one);
        return change ? [change] : [];
      })
    : [];
  return {
    ...(typeof entry.last === 'string' && entry.last.trim() ? { last: entry.last } : {}),
    changes,
  };
}

/** The record as last read or written, for a paint that cannot wait on storage. */
let latest: Stored = {};

/** The whole record as stored, or empty when it is absent or unreadable. */
async function readStore(): Promise<Stored> {
  latest = await readStored();
  return latest;
}

async function readStored(): Promise<Stored> {
  let raw: string | null = null;
  try {
    raw = await keyValueStorage.getItem(STORE_KEY);
  } catch {
    return {};
  }
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const store: Stored = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const chat = asStoredChat(value);
      if (chat) store[key] = chat;
    }
    return store;
  } catch {
    return {};
  }
}

// Sends overlap (a flush behind a live turn), and a read-modify-write race
// would lose a change to whichever write landed second. Every operation
// here runs on this chain, in the order it was asked.
let chain: Promise<unknown> = Promise.resolve();
function serialized<T>(run: () => Promise<T>): Promise<T> {
  const result = chain.then(run, run);
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function writeStore(store: Stored): Promise<void> {
  latest = store;
  try {
    await keyValueStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    // A refused write loses the record, never the send that asked for it.
  }
}

/** Write one chat's record as the newest, dropping the chats written longest ago past the cap. */
async function keepChat(store: Stored, key: string, entry: StoredChat): Promise<void> {
  const others = Object.entries(store).filter(([other]) => other !== key);
  await writeStore(Object.fromEntries([...others, [key, entry] as const].slice(-MODEL_CHANGES_CHATS)));
}

/**
 * Record a message going out on `model`, and return the change it makes —
 * only when both the last model sent and this one are known and differ.
 * The first message of a chat, and a send after an unknown-model send, make
 * no change. A resend of the same words on the same model makes none either:
 * the line is recorded once.
 */
export function noteSend(chat: ChatKey, model: string | undefined, at: number): Promise<ModelChange | null> {
  return serialized(async () => {
    const store = await readStore();
    const key = modelChangeChatKey(chat);
    const entry: StoredChat = store[key] ?? { changes: [] };
    let change: ModelChange | null = null;
    const sent = model?.trim();
    if (sent) {
      if (entry.last && !sameModelId(entry.last, sent)) {
        change = { at, model: sent };
        entry.changes = [...entry.changes, change].slice(-MODEL_CHANGES_PER_CHAT);
      }
      entry.last = sent;
    }
    if (!entry.last && entry.changes.length === 0) return change;
    await keepChat(store, key, entry);
    return change;
  });
}

/**
 * Seed the last model of a chat opened from history, so its next send can
 * report a change when the operator has picked another model. Only fills an
 * unknown `last`: once messages have been sent from this device, their own
 * record is authoritative.
 */
export function seedModelChangeLast(chat: ChatKey, model: string | undefined): Promise<void> {
  return serialized(async () => {
    const trimmed = model?.trim();
    if (!trimmed) return;
    const store = await readStore();
    const key = modelChangeChatKey(chat);
    const entry: StoredChat = store[key] ?? { changes: [] };
    if (entry.last) return;
    entry.last = trimmed;
    await keepChat(store, key, entry);
  });
}

/** The recorded changes for one chat, as this phone last knew them. */
export function knownModelChanges(chat: ChatKey): ModelChange[] {
  return latest[modelChangeChatKey(chat)]?.changes ?? [];
}

/** The recorded changes for one chat, read from storage. */
export function loadModelChanges(chat: ChatKey): Promise<ModelChange[]> {
  return serialized(async () => {
    await readStore();
    return knownModelChanges(chat);
  });
}

/** Forget one chat's changes — the chat was deleted in the app. */
export function forgetModelChanges(chat: ChatKey): Promise<void> {
  return serialized(async () => {
    const store = await readStore();
    const key = modelChangeChatKey(chat);
    if (!(key in store)) return;
    delete store[key];
    await writeStore(store);
  });
}

/**
 * Place one change's line directly above the message that used the new model,
 * for a message just sent from this phone. `withModelChanges` covers history
 * paints, where the host has given the message an id of its own.
 */
export function insertModelChangeBefore(
  messages: ChatMessage[],
  change: ModelChange,
  targetId: string,
): ChatMessage[] {
  const index = messages.findIndex((m) => m.id === targetId);
  if (index < 0) return withModelChanges(messages, [change]);
  if (messages.some((m) => m.modelChange === change.model && m.timestamp === change.at)) return messages;
  return [...messages.slice(0, index), lineFor(change), ...messages.slice(index)];
}

/** The line a change draws: a system message of the app's own. */
function lineFor(change: ModelChange): ChatMessage {
  return {
    id: `model-change-${change.at}`,
    role: 'system',
    text: `${modelPickerName({ id: change.model })} from here`,
    timestamp: change.at,
    modelChange: change.model,
  };
}

/** How far apart the phone's clock and the PC's may be before a line loses its message. */
const CLOCK_SLACK_MS = 30_000;

/** A message's moment in milliseconds; a direct Hermes counts in seconds. */
function moment(timestamp: number | undefined): number | undefined {
  if (!timestamp) return undefined;
  return timestamp < 1e12 ? timestamp * 1000 : timestamp;
}

/**
 * Fold recorded changes into a message list, each above the message sent on the
 * new model. The change was timed by this phone and the messages by the PC, so
 * the line goes above the nearest message the operator sent, never above a
 * reply. A change older than this page is not drawn: its message has not been
 * loaded, and the paint that holds it places it. Lines already in the list
 * stay where they are, and a list nothing is added to is returned as it is.
 */
export function withModelChanges(messages: ChatMessage[], changes: ModelChange[]): ChatMessage[] {
  const drawn = new Set(messages.flatMap((m) => (m.modelChange ? [`${m.timestamp}:${m.modelChange}`] : [])));
  const turns = messages.filter((m) => !m.modelChange && moment(m.timestamp) !== undefined);
  const opening = turns[0];
  if (!opening) return messages;
  // A page that opens on a reply has left that reply's message behind.
  const from = moment(opening.timestamp)! - (opening.role === 'user' ? CLOCK_SLACK_MS : 0);
  const sent = turns.filter((m) => m.role === 'user');
  const above = new Map<string, ChatMessage[]>();
  for (const change of [...changes].sort((a, b) => a.at - b.at)) {
    const at = moment(change.at)!;
    if (drawn.has(`${change.at}:${change.model}`) || at < from) continue;
    let target: ChatMessage | undefined;
    let nearest = Infinity;
    for (const message of sent) {
      const after = moment(message.timestamp)! - at;
      if (after < -CLOCK_SLACK_MS || Math.abs(after) >= nearest) continue;
      nearest = Math.abs(after);
      target = message;
    }
    if (target) above.set(target.id, [...(above.get(target.id) ?? []), lineFor(change)]);
  }
  if (above.size === 0) return messages;
  return messages.flatMap((message) => [...(above.get(message.id) ?? []), message]);
}
