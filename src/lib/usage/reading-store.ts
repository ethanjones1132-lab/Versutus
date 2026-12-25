import { readFailureKind } from '@/lib/gateway/activity-feed';
import type { UsageReading } from '@/lib/usage/types';

export type UsageStatus = 'idle' | 'reading' | 'ready' | 'unsupported' | 'unauthorized' | 'offline' | 'failed';

export type UsageSlot = {
  reading: UsageReading | null;
  status: UsageStatus;
  /** The last read failed, so the numbers on screen are old. */
  failed: boolean;
  /** A read is out now. */
  busy: boolean;
};

export type UsageRead = (options?: { fresh?: boolean }) => Promise<UsageReading>;

/**
 * The last Usage reading of each PC, kept in one place for the pages, Tools,
 * the chat and the drawer. Nothing here starts a read by itself.
 */
export const EMPTY_SLOT: UsageSlot = { reading: null, status: 'idle', failed: false, busy: false };

const slots = new Map<string, UsageSlot>();
const running = new Map<string, Promise<void>>();
const asks = new Map<string, number>();
const written = new Map<string, string>();
const listeners = new Set<() => void>();

function tell() {
  for (const listener of listeners) listener();
}

export function subscribeUsage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usageSlot(gatewayId: string | undefined): UsageSlot {
  return (gatewayId ? slots.get(gatewayId) : undefined) ?? EMPTY_SLOT;
}

function put(gatewayId: string, slot: UsageSlot) {
  slots.set(gatewayId, slot);
  tell();
}

/** One read at a time per PC. A pull asks again; the newest ask's answer wins. */
export function readUsageFor(gatewayId: string, read: UsageRead, fresh = false): Promise<void> {
  const out = running.get(gatewayId);
  if (out && !fresh) return out;
  const ask = (asks.get(gatewayId) ?? 0) + 1;
  asks.set(gatewayId, ask);
  const before = usageSlot(gatewayId);
  put(gatewayId, { ...before, status: before.reading ? before.status : 'reading', failed: false, busy: true });
  const settle = (slot: UsageSlot) => {
    if (asks.get(gatewayId) !== ask) return;
    running.delete(gatewayId);
    put(gatewayId, slot);
  };
  const request = (fresh ? read({ fresh: true }) : read()).then(
    (reading) => settle({ reading, status: 'ready', failed: false, busy: false }),
    (error: unknown) => {
      const kept = usageSlot(gatewayId).reading;
      settle({ reading: kept, status: kept ? 'ready' : readFailureKind(error), failed: true, busy: false });
    },
  );
  running.set(gatewayId, request);
  return request;
}

/** The Bot last written to on this PC, or undefined when none is known. */
export function lastWrittenBot(gatewayId: string | undefined): string | undefined {
  return gatewayId ? written.get(gatewayId) : undefined;
}

export function noteBotWritten(gatewayId: string, botId: string) {
  if (written.get(gatewayId) === botId) return;
  written.set(gatewayId, botId);
  tell();
}

/** For tests: forget every PC. */
export function resetUsageStore() {
  slots.clear();
  running.clear();
  asks.clear();
  written.clear();
  tell();
}
