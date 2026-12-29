// ─── The plans on the home screen ─────────────────────────────────
// FUTURE-ITEMS item 6, the usage widget: what is left on each AI plan, from the
// same reading the Usage pages show. Only a plan the PC read in full is drawn,
// and only its tightest number, the one the drawer's glass shows. The refill
// travels as a time, not as words, so the card can say "tomorrow" correctly
// however long it stands on the home screen.

import { fullest, wholeLeft } from '@/lib/usage/forecast';
import { PLAN_ORDER, planDisplayName } from '@/lib/usage/plans';
import type { PlanId, UsageReading } from '@/lib/usage/types';

/** One plan as the widget draws it. */
export type GlanceablePlan = {
  id: PlanId;
  /** "Claude", "ChatGPT": the app's own name for the plan. */
  name: string;
  /** The whole percent left, 0 only when it is out. */
  left: number;
  /** The plan has hit its limit. */
  out: boolean;
  /** When that limit refills, epoch milliseconds. Absent when the PC did not say. */
  resetsAt?: number;
};

/** The plans of one reading, in the app's own order, and when the PC read them. */
export function widgetPlans(reading: UsageReading | null | undefined): { plans: GlanceablePlan[]; plansAt?: number } {
  if (!reading) return { plans: [] };
  const plans: GlanceablePlan[] = [];
  for (const id of PLAN_ORDER) {
    const plan = reading.plans.find((entry) => entry.id === id);
    if (!plan || plan.state !== 'ok') continue;
    const limit = fullest(plan);
    if (!limit) continue;
    const reset = limit.resetsAt ? Date.parse(limit.resetsAt) : Number.NaN;
    plans.push({
      id,
      name: planDisplayName(id),
      left: wholeLeft(limit),
      out: limit.out === true || wholeLeft(limit) === 0,
      ...(Number.isFinite(reset) && reset > 0 ? { resetsAt: reset } : {}),
    });
  }
  const at = Date.parse(reading.readAt);
  return { plans, ...(plans.length > 0 && Number.isFinite(at) && at > 0 ? { plansAt: at } : {}) };
}
