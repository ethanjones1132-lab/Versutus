import { limitsForModel, planOfModel } from '@/lib/usage/plans';

describe('which plan a model draws on', () => {
  test('Codex and OpenCode’s signed-in OpenAI models are ChatGPT', () => {
    expect(planOfModel({ providerId: 'openai', modelId: 'gpt-5.4' }, 'codex-local')).toBe('chatgpt');
    expect(planOfModel({ providerId: 'openai', modelId: 'gpt-5.4' }, 'opencode-local')).toBe('chatgpt');
    expect(planOfModel('openai/gpt-5.4', 'opencode')).toBe('chatgpt');
  });

  test('Claude Code is Claude, and OpenCode Go is its own plan', () => {
    expect(planOfModel({ providerId: 'anthropic', modelId: 'claude-opus' }, 'claude-code')).toBe('claude');
    expect(planOfModel({ providerId: 'opencode-go', modelId: 'kimi' }, 'opencode-local')).toBe('opencode-go');
    expect(planOfModel('opencode-go/deepseek', 'hermes-local')).toBe('opencode-go');
    // Hermes's own stand-in for the same plan, and its ChatGPT sign-in.
    expect(planOfModel({ providerId: 'opencode-go-session', modelId: 'deepseek' }, 'hermes-local')).toBe('opencode-go');
    expect(planOfModel('opencode-go-session/deepseek', 'hermes-local')).toBe('opencode-go');
    expect(planOfModel('openai-codex/gpt-6.1-sol', 'hermes-local')).toBe('chatgpt');
    expect(planOfModel('opencode-gold/x', 'hermes-local')).toBeNull();
  });

  test('a paid-by-use model on Hermes is not one of these plans', () => {
    expect(planOfModel({ providerId: 'openai', modelId: 'gpt-5.4' }, 'hermes-local')).toBeNull();
    expect(planOfModel({ providerId: 'anthropic', modelId: 'claude-sonnet' }, 'hermes-local')).toBeNull();
    expect(planOfModel(undefined, 'opencode-local')).toBeNull();
  });
});

test('Antigravity’s plan is read for the group of the model in use', () => {
  const limit = (group: string, percent: number) => ({ id: group, name: 'Week', percent, minutes: 10080, out: false, group });
  const plan = { id: 'antigravity' as const, state: 'ok' as const, limits: [limit('Gemini models', 21), limit('Claude and GPT models', 48)] };
  const groups = (model: string | undefined) => limitsForModel(plan, model).limits.map((row) => row.group);
  expect(groups('gemini-3-pro')).toEqual(['Gemini models']);
  expect(groups('claude-sonnet-5')).toEqual(['Claude and GPT models']);
  expect(groups('gpt-oss-120b')).toEqual(['Claude and GPT models']);
  // With no model known, every limit counts and the tightest is shown.
  expect(groups(undefined)).toEqual(['Gemini models', 'Claude and GPT models']);
  const grok = { id: 'grok' as const, state: 'ok' as const, limits: [limit('any', 1)] };
  expect(limitsForModel(grok, 'gemini').limits).toHaveLength(1);
});
