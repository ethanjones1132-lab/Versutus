import { useCallback, useEffect, useRef, useState } from 'react';

import { readFailureKind } from '@/lib/gateway/activity-feed';
import { shouldReadUsage, usageTimeLabel } from '@/lib/usage/forecast';
import type { UsageReading } from '@/lib/usage/types';

export type UsageStatus = 'idle' | 'reading' | 'ready' | 'unsupported' | 'unauthorized' | 'offline' | 'failed';

export type UsageView = {
  status: UsageStatus;
  reading: UsageReading | null;
  stale: boolean;
  label: string;
  refresh: () => Promise<void>;
};

type Slot = {
  gatewayId?: string;
  reading: UsageReading | null;
  status: UsageStatus;
  failed: boolean;
};

/**
 * The Usage read for one PC.
 * Opens when the answer is missing or over a minute old. A pull asks again.
 * A failure keeps the last numbers. Switching PC drops them at once.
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
  const [slot, setSlot] = useState<Slot>({ gatewayId, reading: null, status: 'idle', failed: false });
  const nowRef = useRef(now);
  const readRef = useRef(read);
  const readingRef = useRef<UsageReading | null>(null);

  if (slot.gatewayId !== gatewayId) {
    setSlot({ gatewayId, reading: null, status: 'idle', failed: false });
  }

  const shown: Slot = slot.gatewayId === gatewayId
    ? slot
    : { gatewayId, reading: null, status: 'idle', failed: false };

  useEffect(() => {
    nowRef.current = now;
    readRef.current = read;
    readingRef.current = shown.reading;
  });

  const load = useCallback((reason: 'open' | 'pull') => {
    const asked = gatewayId;
    if (!asked) return Promise.resolve();
    setSlot((prev) => ({
      gatewayId: asked,
      reading: prev.gatewayId === asked ? prev.reading : null,
      status: prev.gatewayId === asked && prev.reading ? prev.status : 'reading',
      failed: false,
    }));
    const request = reason === 'pull' ? readRef.current({ fresh: true }) : readRef.current();
    return request.then(
      (next) => {
        setSlot((prev) => (
          prev.gatewayId === asked
            ? { gatewayId: asked, reading: next, status: 'ready', failed: false }
            : prev
        ));
      },
      (error: unknown) => {
        setSlot((prev) => {
          if (prev.gatewayId !== asked) return prev;
          if (prev.reading) return { gatewayId: asked, reading: prev.reading, status: 'ready', failed: true };
          return { gatewayId: asked, reading: null, status: readFailureKind(error), failed: true };
        });
      },
    );
  }, [gatewayId]);

  useEffect(() => {
    if (!active || !gatewayId) return undefined;
    // Checked when the page opens or the PC changes, not when the answer lands,
    // so a reading that is already old does not ask again in a loop.
    if (!shouldReadUsage(readingRef.current, nowRef.current())) return undefined;
    void load('open');
    return undefined;
  }, [active, gatewayId, load]);

  const refresh = useCallback(() => load('pull'), [load]);

  return {
    status: shown.status,
    reading: shown.reading,
    stale: shown.failed,
    label: usageTimeLabel(shown.reading?.readAt, now(), locale, shown.failed),
    refresh,
  };
}
