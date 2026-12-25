import { planOfModel } from '@/lib/usage/plans';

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
