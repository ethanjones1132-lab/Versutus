/**
 * The default Bot and the pinned Bots, kept on this device for each Gate.
 *
 * A Bot belongs to one Gate, so a choice made on one never shows on another.
 * Like a Bot's look (`avatar/look-store.ts`), a change is drawn at once and
 * written behind, and the caller is told whether the device kept it.
 */
import { useEffect, useSyncExternalStore } from 'react';

import { keyValueStorage } from '@/lib/storage/key-value';

import { MAX_PINS } from './bot-home';

export const BOT_HOME_KEY = 'versutus:bot-home';
/** Set once any Bot has been pinned here; it outlives unpinning and removed Gates. */
export const BOT_HOME_PINNED_ONCE_KEY = 'versutus:bot-home-pinned-once';

export type BotHome = { defaultId?: string; pins: string[] };
type Homes = Record<string, BotHome>;

const EMPTY: BotHome = Object.freeze({ defaultId: undefined, pins: [] }) as BotHome;

function readHome(value: unknown): BotHome | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as { defaultId?: unknown; pins?: unknown };
  const defaultId = typeof raw.defaultId === 'string' && raw.defaultId ? raw.defaultId : undefined;
  const pins = Array.isArray(raw.pins)
    ? [...new Set(raw.pins.filter((id): id is string => typeof id === 'string' && id !== ''))]
    : [];
  return { defaultId, pins };
}

/** The stored map, keeping only what this build understands; never a throw. */
export function parseBotHome(raw: string | null): Homes {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const homes: Homes = {};
    for (const [gatewayId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const home = readHome(value);
      if (gatewayId && home) homes[gatewayId] = home;
    }
    return homes;
  } catch {
    // A corrupt entry costs the choices, not the app.
    return {};
  }
}

let homes: Homes = {};
let loading: Promise<boolean> | null = null;
let asked = false;
let pinnedOnce = false;
let work: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function draw(next: Homes): void {
  homes = next;
  for (const listener of listeners) listener();
}

/** Read the stored choices once. A refused read is tried again by the next caller. */
export function ensureBotHomeLoaded(): Promise<boolean> {
  loading ??= Promise.all([
    keyValueStorage.getItem(BOT_HOME_KEY),
    // Losing this one only shows the pin hint again.
    keyValueStorage.getItem(BOT_HOME_PINNED_ONCE_KEY).catch(() => null),
  ]).then(
    ([raw, once]) => {
      asked = true;
      pinnedOnce ||= once === '1';
      draw({ ...parseBotHome(raw), ...homes });
      return true;
    },
    () => {
      loading = null;
      asked = true;
      draw(homes);
      return false;
    },
  );
  return loading;
}

/** One change at a time, so two quick taps cannot each write over the other. */
function change<T>(edit: () => T | undefined): Promise<{ result: T | undefined; kept: boolean }> {
  const run = async () => {
    const read = await ensureBotHomeLoaded();
    const result = edit();
    if (result === undefined) return { result, kept: true };
    // Writing over a store that could not be read would erase the other Gates' choices.
    if (!read) return { result, kept: false };
    try {
      await keyValueStorage.setItem(BOT_HOME_KEY, JSON.stringify(homes));
      return { result, kept: true };
    } catch {
      return { result, kept: false };
    }
  };
  const next = work.then(run, run);
  work = next.catch(() => undefined);
  return next;
}

export function readBotHome(gatewayId: string | null | undefined): BotHome {
  return (gatewayId && homes[gatewayId]) || EMPTY;
}

/** `false` means the choice shows for this run but the device did not keep it. */
export async function saveDefaultBot(gatewayId: string, botId: string): Promise<boolean> {
  const { kept } = await change(() => {
    draw({ ...homes, [gatewayId]: { ...readBotHome(gatewayId), defaultId: botId } });
    return true;
  });
  return kept;
}

/**
 * Pin a Bot, or unpin it. `present` is the roster, when the caller has it: a
 * pin whose Bot is gone gives up its place instead of blocking a new one.
 */
export async function togglePin(
  gatewayId: string,
  botId: string,
  present?: readonly string[],
): Promise<'pinned' | 'unpinned' | 'full' | 'failed'> {
  let full = false;
  const { result, kept } = await change<'pinned' | 'unpinned'>(() => {
    const home = readBotHome(gatewayId);
    if (home.pins.includes(botId)) {
      draw({ ...homes, [gatewayId]: { ...home, pins: home.pins.filter((id) => id !== botId) } });
      return 'unpinned';
    }
    let pins = home.pins;
    if (pins.length >= MAX_PINS && present) pins = pins.filter((id) => present.includes(id));
    if (pins.length >= MAX_PINS) {
      full = true;
      return undefined;
    }
    draw({ ...homes, [gatewayId]: { ...home, pins: [...pins, botId] } });
    return 'pinned';
  });
  if (full) return 'full';
  // An unpin proves a pin too, one made before this was kept.
  if (result && !pinnedOnce) {
    pinnedOnce = true;
    draw({ ...homes });
    void keyValueStorage.setItem(BOT_HOME_PINNED_ONCE_KEY, '1').catch(() => undefined);
  }
  return kept && result ? result : 'failed';
}

/** Forget a removed Gate's choices. */
export async function clearBotHomeForGateway(gatewayId: string): Promise<void> {
  await change(() => {
    if (!homes[gatewayId]) return undefined;
    const { [gatewayId]: _removed, ...rest } = homes;
    draw(rest);
    return true;
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** This Gate's default and pins, live. */
export function useBotHome(gatewayId: string | null | undefined): BotHome {
  useEffect(() => {
    void ensureBotHomeLoaded();
  }, []);
  const read = () => readBotHome(gatewayId);
  return useSyncExternalStore(subscribe, read, read);
}

/** Whether this device has answered yet; until then a Gate with a choice looks like one without. */
export function useBotHomeAsked(): boolean {
  const read = () => asked;
  return useSyncExternalStore(subscribe, read, read);
}

export function everPinned(): boolean {
  return pinnedOnce;
}

export function useEverPinned(): boolean {
  return useSyncExternalStore(subscribe, everPinned, everPinned);
}

/** Tests only: start from nothing read. */
export function resetBotHomeForTests(): void {
  homes = {};
  asked = false;
  pinnedOnce = false;
  loading = null;
  work = Promise.resolve();
}
