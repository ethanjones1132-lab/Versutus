// What the picker calls a provider, and which match it puts first.
import { filterModels, groupByProvider, providerDisplayName } from '@/lib/gateway/model-selection';

const row = (providerId: string, id: string) => ({ id: `${providerId}/${id}`, modelId: id, providerId });
const catalogue = [
  row('anthropic', 'claude-sonnet-4.5'),
  row('github-copilot', 'gpt-5-mini'),
  row('github-copilot', 'my-opus-finetune'),
  row('openai', 'gpt-5'),
  row('openai', 'gpt-5-mini'),
  row('zed', 'opus'),
];
const ids = (query: string) => filterModels(catalogue, query).map((model) => model.id);

test('a technical provider id reads as a name', () => {
  expect(providerDisplayName('custom:home-rig')).toBe('Home Rig');
  expect(providerDisplayName('xai-oauth')).toBe('xAI');
  expect(providerDisplayName('github-copilot')).toBe('GitHub Copilot');
  expect(providerDisplayName('lmstudio')).toBe('LM Studio');
  expect(providerDisplayName('amazon-bedrock')).toBe('Amazon Bedrock');
  expect(providerDisplayName('kimi-coding')).toBe('Kimi Coding');
});

test('the closest name comes first', () => {
  expect(ids('gpt-5')).toEqual(['openai/gpt-5', 'github-copilot/gpt-5-mini', 'openai/gpt-5-mini']);
  expect(ids('opus')).toEqual(['zed/opus', 'github-copilot/my-opus-finetune']);
  expect(ids('mini')).toEqual(['github-copilot/gpt-5-mini', 'openai/gpt-5-mini']);
});

test('words may be typed apart, and a provider by its shown name', () => {
  expect(ids('claude 4.5')).toEqual(['anthropic/claude-sonnet-4.5']);
  expect(ids('copilot mini')).toEqual(['github-copilot/gpt-5-mini']);
  expect(ids('github copilot')).toHaveLength(2);
  expect(ids('claude gpt')).toEqual([]);
});

test('while searching, the group with the closest match leads', () => {
  expect(groupByProvider(filterModels(catalogue, 'opus'), true).map((section) => section.key)).toEqual(['zed', 'github-copilot']);
  expect(groupByProvider(filterModels(catalogue, 'opus')).map((section) => section.key)).toEqual(['github-copilot', 'zed']);
});
