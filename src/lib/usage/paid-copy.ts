import { formatCost } from '@/lib/format';
import { SESSION_SPEND_LIST_LIMIT } from '@/lib/gateway/session-analytics';
import type { SpendCostBasis } from '@/lib/gateway/spend-report';

/**
 * The amount a person reads. An estimate says "About". A read with no cost
 * says so, instead of a dash.
 */
export function paidAmount(costUsd: number | null, basis: SpendCostBasis): string {
  if (costUsd == null || basis === 'none') return 'Cost not reported';
  const amount = formatCost(costUsd);
  return basis === 'estimated' ? `About ${amount}` : amount;
}

/** The newest-200 bound, in plain words. A shorter read needs no bound line. */
export function paidBound(rowCount: number): string | null {
  if (Number.isFinite(rowCount) && rowCount >= SESSION_SPEND_LIST_LIMIT) {
    return `The newest ${SESSION_SPEND_LIST_LIMIT}. Older work is not in this number.`;
  }
  return null;
}
