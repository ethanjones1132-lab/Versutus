import { fullest, leftWords, likelyPhrase, runsOutAt, wholeLeft } from '@/lib/usage/forecast';
import { planDisplayName } from '@/lib/usage/plans';
import type { PlanId, UsagePlan, UsageReading } from '@/lib/usage/types';

export type PlanGlance = {
  planId: PlanId;
  /** The percent left. */
  left: number;
  /** "ChatGPT, 11 percent left this week". */
  said: string;
};

/** A plan at a glance; nothing for one that is signed out or has no numbers. */
export function glanceOf(plan: UsagePlan | undefined): PlanGlance | null {
  if (!plan || plan.state !== 'ok') return null;
  const limit = fullest(plan);
  if (!limit) return null;
  const left = wholeLeft(limit);
  return {
    planId: plan.id,
    left,
    said: `${planDisplayName(plan.id)}, ${left} percent ${leftWords(limit)}`,
  };
}

/** "ChatGPT likely runs out by morning", for the plan that runs out soonest. */
export function likelyLine(reading: UsageReading, now: Date, locale?: string): string {
  let soonest: { at: number; line: string } | undefined;
  for (const plan of reading.plans) {
    const limit = plan.state === 'ok' ? fullest(plan) : undefined;
    const at = limit ? runsOutAt(limit, now)?.getTime() : undefined;
    if (!limit || at == null || (soonest && soonest.at <= at)) continue;
    const when = likelyPhrase(limit, now, locale).replace(/^likely out /, '');
    const words = when.startsWith('by ') ? when : `on ${when}`;
    soonest = { at, line: `${planDisplayName(plan.id)} likely runs out ${words}` };
  }
  return soonest?.line ?? '';
}
