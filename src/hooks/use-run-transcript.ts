import { useEffect, useRef, useState } from 'react';

import { useGateway } from '@/context/gateway-provider';
import type { RoutineScope } from '@/lib/gateway/activity-feed';
import type { CronTurn } from '@/lib/gateway/cron';

/** The wait before the next read, by how many in a row have failed. */
const WAITS = [3_000, 6_000, 12_000, 30_000] as const;

/**
 * The turns of one run a Bot keeps itself. Read once, and again and again while
 * it is still going; a read that fails leaves the last good one standing.
 */
export function useRunTranscript(runId: string, scope: RoutineScope | undefined, active: boolean, going: boolean) {
  const { activeGateway, cron } = useGateway();
  const key = JSON.stringify([activeGateway?.id, scope?.backendId, scope?.botId, runId]);
  const [held, setHeld] = useState<{ key: string; turns: CronTurn[] | null; error: string | null }>({ key, turns: null, error: null });
  const wanted = useRef(scope);
  useEffect(() => {
    wanted.current = scope;
  });

  const ready = active && Boolean(runId) && scope !== undefined;
  useEffect(() => {
    if (!ready) return undefined;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failed = 0;
    const read = async () => {
      try {
        const turns = await cron.transcript(runId, undefined, wanted.current);
        if (!alive) return;
        failed = 0;
        setHeld({ key, turns, error: null });
      } catch (caught) {
        if (!alive) return;
        failed += 1;
        const error = caught instanceof Error && caught.message ? caught.message : 'Can’t read this result.';
        setHeld((prev) => ({ key, turns: prev.key === key ? prev.turns : null, error }));
      }
      if (going || failed) timer = setTimeout(() => void read(), WAITS[Math.min(failed, WAITS.length - 1)]);
    };
    timer = setTimeout(() => void read(), 0);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [cron, going, key, ready, runId]);

  return held.key === key ? held : { key, turns: null, error: null };
}
