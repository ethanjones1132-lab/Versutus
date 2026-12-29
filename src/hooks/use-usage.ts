import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { shouldReadUsage, usageTimeLabel } from '@/lib/usage/forecast';
import { readUsageFor, restoreUsage, subscribeUsage, usageSlot, type UsageStatus } from '@/lib/usage/reading-store';
import type { UsageReading } from '@/lib/usage/types';

export type { UsageStatus } from '@/lib/usage/reading-store';

export type UsageView = {
  status: UsageStatus;
  reading: UsageReading | null;
  stale: boolean;
  /** A read is out now. */
  busy: boolean;
  label: string;
  refresh: () => Promise<void>;
};

/**
 * The Usage read for one PC, shared with every other place that shows it.
 * Opens when the answer is missing or over a minute old. A pull asks again.
 * A failure keeps the last numbers. Switching PC shows none of the old PC's.
 */
export function useUsage({
  gatewayId,
  active,
  read,
  now = () => new Date(),
  locale,
}: {
  gatewayId: string | undefined;
  active: boolean;
  read: (options?: { fresh?: boolean }) => Promise<UsageReading>;
  now?: () => Date;
  locale?: string;
}): UsageView {
  const snapshot = useCallback(() => usageSlot(gatewayId), [gatewayId]);
  const slot = useSyncExternalStore(subscribeUsage, snapshot, snapshot);
  const nowRef = useRef(now);
  const readRef = useRef(read);
  useEffect(() => {
    nowRef.current = now;
    readRef.current = read;
  });

  useEffect(() => {
    if (gatewayId) void restoreUsage(gatewayId, nowRef.current());
  }, [gatewayId]);

  useEffect(() => {
    if (!active || !gatewayId) return;
    // Checked when the page opens or the PC changes, not when the answer lands,
    // so a reading that is already old does not ask again in a loop.
    if (!shouldReadUsage(usageSlot(gatewayId).reading, nowRef.current())) return;
    void readUsageFor(gatewayId, (options) => readRef.current(options));
  }, [active, gatewayId]);

  const refresh = useCallback(
    () => (gatewayId ? readUsageFor(gatewayId, (options) => readRef.current(options), true) : Promise.resolve()),
    [gatewayId],
  );

  return {
    status: slot.status,
    reading: slot.reading,
    stale: slot.failed,
    busy: slot.busy,
    label: usageTimeLabel(slot.reading?.readAt, now(), locale, slot.failed),
    refresh,
  };
}
