import { readCached, writeCached } from '@/lib/cache/swr-store';
import { readFailureKind } from '@/lib/gateway/activity-feed';
import { parseUsageReading, type UsageReading } from '@/lib/usage/types';

export type UsageStatus = 'idle' | 'reading' | 'ready' | 'unsupported' | 'unauthorized' | 'offline' | 'failed';

export type UsageSlot = {
  reading: UsageReading | null;
  status: UsageStatus;
  /** The last read failed, so the numbers on screen are old. */
  failed: boolean;
  /** A read is out now. */
  busy: boolean;
  /** Saved by an earlier run of the app; this run has not read yet. */
  kept?: boolean;
};

export type UsageRead = (options?: { fresh?: boolean }) => Promise<UsageReading>;

/**
 * The last Usage reading of each PC, kept in one place for the pages, Tools,
 * the chat and the drawer. Nothing here starts a read by itself. Each answer is
 * also saved on the phone, for the next start.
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
    (reading) => {
      settle({ reading, status: 'ready', failed: false, busy: false });
      if (asks.get(gatewayId) === ask) void writeCached('usage', gatewayId, 'reading', reading);
    },
    (error: unknown) => {
      const kept = usageSlot(gatewayId).reading;
      settle({ reading: kept, status: kept ? 'ready' : readFailureKind(error), failed: true, busy: false });
    },
  );
  running.set(gatewayId, request);
  return request;
}

/**
 * The saved numbers that are still true: a limit past its refill no longer
 * holds, and a plan with no number left says nothing.
 */
function stillTrue(reading: UsageReading, now: Date): UsageReading {
  const plans = reading.plans.flatMap((plan) => {
    const limits = plan.limits.filter((limit) => !limit.resetsAt || Date.parse(limit.resetsAt) > now.getTime());
    return plan.state === 'ok' && limits.length > 0 ? [{ ...plan, limits }] : [];
  });
  return { ...reading, plans };
}

/** Paint the reading saved last time. A reading already here always wins. */
export async function restoreUsage(gatewayId: string, now: Date = new Date()): Promise<void> {
  if (usageSlot(gatewayId).reading) return;
  const saved = await readCached<unknown>('usage', gatewayId, 'reading');
  if (!saved) return;
  let reading: UsageReading;
  try {
    reading = stillTrue(parseUsageReading(saved.value), now);
  } catch {
    return;
  }
  const slot = usageSlot(gatewayId);
  // A PC with no usage page, or one that will not show it, gets no old numbers.
  if (reading.plans.length === 0 || slot.reading || slot.status === 'unsupported' || slot.status === 'unauthorized') return;
  const failed = slot.status === 'offline' || slot.status === 'failed';
  put(gatewayId, { ...slot, reading, status: 'ready', failed, kept: true });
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
