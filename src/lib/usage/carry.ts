import type { ChatMessage } from '@/lib/gateway/types';
import { isReplyMessage } from '@/lib/chat/reply-blocks';
import { retryableUserMessage } from '@/lib/chat/retry';
import { fullest, wholeLeft, windowWords } from '@/lib/usage/forecast';
import { planDisplayName, planOfModel } from '@/lib/usage/plans';
import type { OutOfPlan } from '@/lib/usage/quota';
import type { PlanId, UsageLimit, UsageReading } from '@/lib/usage/types';

export type CarryRow = {
  id: string;
  modelId?: string;
  providerId?: string;
  backendId?: string;
  available?: boolean;
  modelLock?: unknown;
  efforts?: readonly string[];
  defaultEffort?: string;
  description?: string;
};

export type OfferedPlan<T extends CarryRow = CarryRow> = {
  id: PlanId;
  /** "62% of the week left". */
  room: string;
  left: number;
  models: T[];
};

/** "62% of the week left", from the plan's fullest limit. */
export function roomWords(limit: UsageLimit): string {
  const words = windowWords(limit).replace(/^this (?!limit)/, 'the ');
  const of = words === 'today' ? 'the day' : words;
  return `${wholeLeft(limit)}% of ${of} left`;
}

/**
 * The plans this Bot's own models reach, which can be read, are not out, and
 * are not the one that ran out. Most room left first.
 */
export function offeredPlans<T extends CarryRow>({
  rows,
  backendId,
  reading,
  outPlan,
}: {
  rows: readonly T[];
  backendId: string | undefined;
  reading: UsageReading | null;
  outPlan: PlanId;
}): OfferedPlan<T>[] {
  const offered: OfferedPlan<T>[] = [];
  for (const plan of reading?.plans ?? []) {
    if (plan.id === outPlan || plan.state !== 'ok') continue;
    const limit = fullest(plan);
    if (!limit || limit.out || limit.percent >= 100) continue;
    const models = rows.filter(
      (row) => row.available !== false && !row.modelLock && planOfModel(row, row.backendId ?? backendId) === plan.id,
    );
    if (models.length === 0) continue;
    offered.push({ id: plan.id, room: roomWords(limit), left: 100 - limit.percent, models });
  }
  return offered.sort((a, b) => b.left - a.left);
}

export type PlanElsewhere = {
  id: PlanId;
  room: string;
  left: number;
  /** The tools whose models reach it, by id. */
  tools: string[];
};

/**
 * Plans with room that this tool's models cannot reach and another tool's can.
 * A chat does not move between tools, so these are named, not offered.
 */
export function plansElsewhere<T extends CarryRow>({
  rows,
  backendId,
  reading,
  outPlan,
}: {
  rows: readonly T[];
  backendId: string | undefined;
  reading: UsageReading | null;
  outPlan: PlanId;
}): PlanElsewhere[] {
  if (!backendId) return [];
  const here = rows.filter((row) => !row.backendId || row.backendId === backendId);
  const offeredHere = new Set(offeredPlans({ rows: here, backendId, reading, outPlan }).map((plan) => plan.id));
  const there = rows.filter((row) => row.backendId && row.backendId !== backendId);
  return offeredPlans({ rows: there, backendId: undefined, reading, outPlan })
    .filter((plan) => !offeredHere.has(plan.id))
    .map(({ id, room, left, models }) => ({ id, room, left, tools: [...new Set(models.map((row) => row.backendId!))] }));
}

function refillOf(planId: PlanId, reading: UsageReading | null): string | undefined {
  const plan = reading?.plans.find((item) => item.id === planId);
  if (!plan) return undefined;
  const out = plan.limits.find((limit) => limit.out && limit.resetsAt);
  return (out ?? fullest(plan))?.resetsAt;
}

/** "ChatGPT is out until Saturday". The failure's own time first, then the reading's. */
export function outTitle(
  planId: PlanId,
  resetsAt: string | undefined,
  reading: UsageReading | null,
  now: Date,
  locale?: string,
): string {
  const name = planDisplayName(planId);
  const at = Date.parse(resetsAt ?? refillOf(planId, reading) ?? '');
  if (!Number.isFinite(at) || at <= now.getTime()) return `${name} is out for now`;
  const when = new Date(at);
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  const days = day(when) - day(now);
  if (days === 0) {
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
      .format(when)
      .replace(/[\u202f\u00a0]/g, ' ');
    return `${name} is out until ${time}`;
  }
  if (days < 7) return `${name} is out until ${new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(when)}`;
  const month = new Intl.DateTimeFormat(locale, { month: 'short' }).format(when);
  return `${name} is out until ${month} ${when.getDate()}`;
}

/**
 * The failed reply that can still be carried on: the newest one, not yet sent
 * again and not left behind by anything newer.
 */
export function latestOutage(messages: readonly ChatMessage[]): { message: ChatMessage; outage: OutOfPlan } | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.outOfPlan) {
      return retryableUserMessage(messages.slice(0, index)) ? { message, outage: message.outOfPlan } : null;
    }
    if (message.role === 'user' || isReplyMessage(message) || message.streaming) return null;
  }
  return null;
}
