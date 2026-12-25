import type { PlanId } from '@/lib/usage/types';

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
