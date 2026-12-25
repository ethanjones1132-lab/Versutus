import { useSyncExternalStore } from 'react';

import { subscribeUsage, usageSlot } from '@/lib/usage/reading-store';

/** Whether this PC has said how much of each plan is left. */
export function usePlansRead(gatewayId: string | undefined): boolean {
  const known = () => usageSlot(gatewayId).reading !== null;
  return useSyncExternalStore(subscribeUsage, known, known);
}
