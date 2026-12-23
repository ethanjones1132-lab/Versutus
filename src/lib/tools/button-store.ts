import { useEffect, useSyncExternalStore } from 'react';
import { keyValueStorage as storage } from '@/lib/storage/key-value';
import type { ToolButton } from './buttons';

type Snapshot = { ready: boolean; unreadable: boolean; buttons: ToolButton[] };
const empty: Snapshot = { ready: false, unreadable: false, buttons: [] };
const listeners = new Set<() => void>();
const saved = new Map<string, Snapshot>();
const key = (id: string) => 'versutus:tool-buttons:' + id;
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
function publish(id: string, state: Snapshot) {
  saved.set(id, state);
  for (const fn of listeners) fn();
  return state;
}
let tail = Promise.resolve();
function serial<T>(work: () => Promise<T>) {
  const next = tail.then(work);
  tail = next.then(
    () => {},
    () => {},
  );
  return next;
}
async function load(id: string) {
  const raw = await storage.getItem(key(id));
  const items: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(items)) throw new Error('Unreadable buttons');
  const buttons: ToolButton[] = [],
    future: unknown[] = [];
  for (const b of items) {
    if (!b || typeof b.kind !== 'string' || typeof b.id !== 'string') throw new Error('Unreadable button');
    if (!['command', 'bot', 'workflow'].includes(b.kind)) {
      future.push(b);
      continue;
    }
    if (
      typeof b.name !== 'string' ||
      (b.kind === 'command' && (!b.location || typeof b.command !== 'string')) ||
      (b.kind === 'bot' && typeof b.prompt !== 'string') ||
      (b.last && typeof b.last.runId !== 'string')
    )
      throw new Error('Unreadable button');
    buttons.push(b);
  }
  return { buttons, future };
}
function fail(id: string) {
  return publish(id, { ...(saved.get(id) ?? empty), ready: true, unreadable: true });
}
export const readToolButtons = (id: string) =>
  serial(async () => {
    try {
      return publish(id, { ready: true, unreadable: false, buttons: (await load(id)).buttons });
    } catch {
      return fail(id);
    }
  });
export const updateToolButtons = (id: string, change: (buttons: ToolButton[]) => ToolButton[]) =>
  serial(async () => {
    let data;
    try {
      data = await load(id);
    } catch {
      fail(id);
      return false;
    }
    try {
      const buttons = change(data.buttons);
      await storage.setItem(key(id), JSON.stringify([...buttons, ...data.future]));
      publish(id, { ready: true, unreadable: false, buttons });
      return true;
    } catch {
      return false;
    }
  });
export const clearToolButtonsForGateway = (id: string) =>
  serial(async () => {
    await storage.removeItem(key(id));
    publish(id, empty);
  });
export function useToolButtons(id?: string) {
  useEffect(() => {
    if (id) void readToolButtons(id);
  }, [id]);
  return useSyncExternalStore(
    subscribe,
    () => (id ? (saved.get(id) ?? empty) : empty),
    () => empty,
  );
}
