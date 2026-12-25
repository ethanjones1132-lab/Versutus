import { isPlanId, type PlanId } from '@/lib/usage/types';

/** What a Gate says about the plan a turn ran out of. Both can be missing. */
export type QuotaPlan = { planId?: PlanId; resetsAt?: string };

/** Kept on the reply that failed, so its line can offer another plan. */
export type OutOfPlan = QuotaPlan & {
  turnId: string;
  /** The model the turn was sent with, for a Gate that names no plan. */
  model?: string;
};

export function quotaPlanFrom(raw: unknown): QuotaPlan {
  if (!raw || typeof raw !== 'object') return {};
  const { planId, resetsAt } = raw as { planId?: unknown; resetsAt?: unknown };
  const at = typeof resetsAt === 'string' ? Date.parse(resetsAt) : Number.NaN;
  return {
    ...(isPlanId(planId) ? { planId } : {}),
    ...(Number.isFinite(at) ? { resetsAt: new Date(at).toISOString() } : {}),
  };
}

/** The plan a thrown turn failure names, or null when it is any other failure. */
export function quotaOfError(error: unknown): QuotaPlan | null {
  if (!error || typeof error !== 'object') return null;
  const { code, plan } = error as { code?: unknown; plan?: unknown };
  if (code !== 'backend_quota') return null;
  return quotaPlanFrom(plan);
}

/** An HTTP refusal for a spent plan keeps what its body says about the plan. */
export function withHttpQuota<T extends Error>(error: T, code: string | undefined, bodyText: string): T {
  if (code !== 'backend_quota') return error;
  let plan: QuotaPlan = {};
  try {
    plan = quotaPlanFrom((JSON.parse(bodyText) as { error?: unknown }).error);
  } catch {
    // Not JSON: the failure still says a plan is out.
  }
  return Object.assign(error, { code, plan });
}
