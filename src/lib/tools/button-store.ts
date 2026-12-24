import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { keyValueStorage } from '@/lib/storage/key-value';
import { clearDeviceScopes, deviceScopePrefix } from './device-scope';
import type { ToolButton } from './buttons';

type Snapshot = { ready: boolean; unreadable: boolean; buttons: ToolButton[] };
// The generic web store tolerates quota errors. Sending a command requires
// proof that its ID was actually recorded, including in a locked-down browser.
const storage =
  Platform.OS === 'web'
    ? {
        async getItem(k: string) {
          return globalThis.localStorage.getItem(k);
        },
        async setItem(k: string, value: string) {
          globalThis.localStorage.setItem(k, value);
        },
        async removeItem(k: string) {
          globalThis.localStorage.removeItem(k);
        },
      }
    : keyValueStorage;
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
      typeof b.askFirst !== 'boolean' ||
      typeof b.showLastLine !== 'boolean' ||
      (b.kind === 'command' &&
        (typeof b.command !== 'string' ||
          typeof b.location?.environmentId !== 'string' ||
          !Number.isInteger(b.location.root) ||
          b.location.root < 0 ||
          typeof b.location.label !== 'string')) ||
      (b.kind === 'bot' && (typeof b.prompt !== 'string' || typeof b.botId !== 'string')) ||
      (b.kind === 'workflow' && typeof b.workflowId !== 'string') ||
      (b.last != null &&
        (typeof b.last.runId !== 'string' ||
          !Number.isFinite(b.last.startedAt) ||
          !['running', 'paused', 'done', 'failed', 'stopped', 'waiting', 'unknown'].includes(b.last.state) ||
          (b.last.line != null && typeof b.last.line !== 'string')))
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
/** Button settings only: what each one last did stays with the old key. */
export const carryToolButtons = (from: string, to: string) =>
  serial(async () => {
    if ((await storage.getItem(key(to))) !== null) return;
    const { buttons, future } = await load(from);
    const rows = [...buttons, ...(future as { last?: unknown }[])].map((row) => ({ ...row, last: undefined }));
    if (!rows.length) return;
    await storage.setItem(key(to), JSON.stringify(rows));
    publish(to, { ready: true, unreadable: false, buttons: (await load(to)).buttons });
  });
export const clearToolButtonsForGateway = (id: string) =>
  serial(async () => {
    await storage.removeItem(key(id));
    await storage.removeItem('versutus:workflows:' + id);
    await storage.removeItem('versutus:workflow-migration:' + id);
    publish(id, empty);
    for (const scope of saved.keys()) if (scope.startsWith(deviceScopePrefix(id))) publish(scope, empty);
    await clearDeviceScopes(id, [
      'versutus:tool-buttons:',
      'versutus:council-round:',
      'versutus:workflow-runs:',
      'versutus:workflows:',
      'versutus:recent-files:',
    ]);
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
