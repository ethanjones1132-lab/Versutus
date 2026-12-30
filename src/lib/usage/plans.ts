import type { PlanId, UsagePlan } from '@/lib/usage/types';

export type UsageModel = {
  providerId?: string;
  modelId?: string;
  id?: string;
};

/** The name a person sees. The id stays the wire value. */
export function planDisplayName(id: PlanId): string {
  switch (id) {
    case 'chatgpt':
      return 'ChatGPT';
    case 'claude':
      return 'Claude';
    case 'opencode-go':
      return 'OpenCode Go';
    case 'grok':
      return 'Grok';
    case 'antigravity':
      return 'Antigravity';
    default: {
      const neverId: never = id;
      return neverId;
    }
  }
}

/**
 * Which linked plan a model draws on.
 * Codex is ChatGPT. Claude Code is Claude. OpenCode Go is its own plan.
 * OpenAI on OpenCode is that app's ChatGPT sign-in. The same model on Hermes
 * is paid by use, so it is not one of these plans, unless Hermes holds the sign-in.
 */
export function planOfModel(model: UsageModel | string | null | undefined, backendId?: string | null): PlanId | null {
  const backend = (backendId ?? '').toLowerCase();
  let provider = '';
  let id = '';
  if (typeof model === 'string') {
    id = model.toLowerCase();
    const slash = id.indexOf('/');
    provider = slash >= 0 ? id.slice(0, slash) : '';
  } else if (model && typeof model === 'object') {
    provider = (model.providerId ?? '').toLowerCase();
    id = (model.modelId ?? model.id ?? '').toLowerCase();
  }
  const owner = provider || id.slice(0, Math.max(0, id.indexOf('/')));
  // Hermes can carry a plan under its own name: `opencode-go-session` is the
  // stand-in it uses for OpenCode Go, `openai-codex` its ChatGPT sign-in.
  if (owner === 'opencode-go' || owner.startsWith('opencode-go-')) return 'opencode-go';
  if (owner === 'openai-codex') return 'chatgpt';
  if (backend.includes('claude')) return 'claude';
  if (backend.includes('codex')) return 'chatgpt';
  if (backend.includes('opencode') && provider === 'openai') return 'chatgpt';
  return null;
}

/** The order the glasses always stand in: the order plans were added. */
export const PLAN_ORDER: readonly PlanId[] = ['chatgpt', 'claude', 'opencode-go', 'grok', 'antigravity'];

/**
 * Two shelves when four or five plans are linked, so every glass keeps its
 * size: up to three on one, 4 as 2 and 2, 5 as 3 and 2.
 */
export function shelves(plans: readonly UsagePlan[]): UsagePlan[][] {
  if (plans.length <= 3) return plans.length > 0 ? [[...plans]] : [];
  const ordered = PLAN_ORDER
    .map((id) => plans.find((plan) => plan.id === id))
    .filter((plan): plan is UsagePlan => Boolean(plan));
  const first = Math.min(3, ordered.length - 2);
  return [ordered.slice(0, first), ordered.slice(first)];
}

/**
 * Antigravity keeps one set of limits for Gemini and another for the rest, so
 * a figure shown beside a model is read from that model's set.
 */
export function limitsForModel<P extends Pick<UsagePlan, 'id' | 'limits'>>(plan: P, model: string | null | undefined): P {
  if (plan.id !== 'antigravity' || !model) return plan;
  const group = /gemini/i.test(model) ? 'Gemini models' : 'Claude and GPT models';
  const limits = plan.limits.filter((limit) => limit.group === group);
  return limits.length > 0 ? { ...plan, limits } : plan;
}
