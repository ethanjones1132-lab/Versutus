import { keyValueStorage } from '@/lib/storage/key-value';

/** The failed replies whose sheet already opened by itself, newest last. */
const KEY = 'versutus:usage-plan-out-opened:v1';
const KEEP = 50;

async function load(): Promise<string[]> {
  try {
    const raw = await keyValueStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export async function wasOpened(reply: string): Promise<boolean> {
  return (await load()).includes(reply);
}

export async function markOpened(reply: string): Promise<void> {
  try {
    const kept = (await load()).filter((item) => item !== reply);
    await keyValueStorage.setItem(KEY, JSON.stringify([...kept, reply].slice(-KEEP)));
  } catch {
    // Not remembered: the sheet may open once more after a reload.
  }
}
