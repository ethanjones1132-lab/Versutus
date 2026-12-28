/** The PC’s work, read every 15 s (sooner for a held chat) while a screen that shows it is in front. */
import { useEffect, useState } from 'react';

import { useGateway } from '@/context/gateway-provider';
import type { Work } from '@/lib/work/work';

export function useDeskWork(active: boolean, everyMs = 15_000): Work | null {
  const { activeGateway, status, readWork } = useGateway();
  const gatewayId = activeGateway?.id;
  const [work, setWork] = useState<{ gatewayId: string; value: Work } | null>(null);
  useEffect(() => {
    if (!active || !gatewayId || status !== 'connected' || typeof readWork !== 'function') return;
    let alive = true;
    const refresh = () => {
      void readWork(gatewayId)
        .then((value) => { if (alive && value) setWork({ gatewayId, value }); })
        .catch(() => undefined);
    };
    refresh();
    const timer = setInterval(refresh, everyMs);
    return () => { alive = false; clearInterval(timer); };
  }, [active, gatewayId, status, readWork, everyMs]);
  return work && work.gatewayId === gatewayId ? work.value : null;
}
