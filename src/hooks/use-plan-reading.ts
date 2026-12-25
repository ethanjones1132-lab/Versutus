import { useCallback } from 'react';

import { useGateway } from '@/context/gateway-provider';
import { useUsage, type UsageView } from '@/hooks/use-usage';
import { GatewayHttpError } from '@/lib/gateway/errors';
import type { UsageReading } from '@/lib/usage/types';

/** The shared reading of the PC on screen. A Gate with no route reads as unsupported. */
export function usePlanReading(active: boolean): UsageView {
  const { activeGateway, status, activityFeed } = useGateway();
  const feed = activityFeed as { readUsage?: (options?: { fresh?: boolean }) => Promise<UsageReading> } | undefined;
  const read = useCallback(
    (options?: { fresh?: boolean }) =>
      feed?.readUsage ? feed.readUsage(options) : Promise.reject(new GatewayHttpError('Not Found', 404)),
    [feed],
  );
  return useUsage({ gatewayId: activeGateway?.id, active: active && status === 'connected', read });
}
