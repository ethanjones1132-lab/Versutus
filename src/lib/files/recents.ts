import { useEffect, useState } from 'react';
import { keyValueStorage as storage } from '@/lib/storage/key-value';
import type { FileLocation } from './client';
export type RecentFile = { location: FileLocation; name: string; folder: string; at: number };
const key = (id: string) => 'versutus:recent-files:' + id;
const same = (a: FileLocation, b: FileLocation) =>
  a.environmentId === b.environmentId && a.root === b.root && a.path === b.path;
const listeners = new Set<(id: string) => void>();
export async function readRecentFiles(id: string): Promise<RecentFile[]> {
  const data = JSON.parse((await storage.getItem(key(id))) ?? '[]');
  if (
    !Array.isArray(data) ||
    data.some(
      (item) => !item?.location || typeof item.location.path !== 'string' || typeof item.at !== 'number',
    )
  )
    throw Error('Couldn’t read recent files.');
  return data;
}
let work = Promise.resolve();
function change(id: string, location: FileLocation, item?: RecentFile) {
  work = work
    .then(async () => {
      const rows = (await readRecentFiles(id)).filter((f) => !same(f.location, location));
      if (item) rows.unshift(item);
      await storage.setItem(key(id), JSON.stringify(rows.slice(0, 10)));
    })
    .catch(() => {})
    .then(() => {
      for (const fn of listeners) fn(id);
    });
  return work;
}
export const noteRecentFile = (id: string, item: RecentFile) => change(id, item.location, item);
export const forgetRecentFile = (id: string, location: FileLocation) => change(id, location);
export function useRecentFiles(id?: string) {
  const [snapshot, set] = useState<{ id: string; rows: RecentFile[]; error?: boolean }>();
  useEffect(() => {
    if (!id) return;
    let version = 0;
    const read = (scope: string) => {
      if (scope !== id) return;
      const mine = ++version;
      void readRecentFiles(id).then(
        (rows) => {
          if (mine === version) set({ id, rows });
        },
        () => {
          if (mine === version) set({ id, rows: [], error: true });
        },
      );
    };
    read(id);
    listeners.add(read);
    return () => {
      version++;
      listeners.delete(read);
    };
  }, [id]);
  return snapshot && snapshot.id === id ? snapshot : { rows: [], error: false };
}
export function visibleEntries<T extends { name: string }>(rows: T[], filter: string) {
  return rows
    .filter((r) => r.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => Number(a.name.startsWith('.')) - Number(b.name.startsWith('.')));
}
