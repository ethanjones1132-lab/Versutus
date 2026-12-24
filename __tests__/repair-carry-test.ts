import { readFileSync } from 'node:fs';
import { carryDefinitions } from '@/lib/tools/carry-definitions';
import { deviceScope } from '@/lib/tools/device-scope';

const mockStore = new Map<string, string>();
jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => { mockStore.set(key, value); },
    removeItem: async (key: string) => { mockStore.delete(key); },
    getAllKeys: async () => [...mockStore.keys()],
  },
}));
jest.mock('@/lib/gateway/workflows', () => {
  const key = (scope: string) => 'versutus:workflows:' + scope;
  return {
    workflowsStorageKey: key,
    workflowStorage: { getItem: async (k: string) => mockStore.get(k) ?? null },
    readWorkflowsForWrite: async (scope: string) => {
      try { return { ok: true, workflows: JSON.parse(mockStore.get(key(scope)) ?? '[]') }; } catch { return { ok: false, error: 'bad' }; }
    },
    saveWorkflows: async (scope: string, rows: unknown) => { mockStore.set(key(scope), JSON.stringify(rows)); },
  };
});

const before = { id: 'gate', token: 'old' };
const after = { id: 'gate', token: 'new' };
const [from, to] = [deviceScope(before)!, deviceScope(after)!];
const button = { kind: 'bot', id: 'b', name: 'Morning', prompt: 'p', botId: 'x', askFirst: false, showLastLine: true,
  last: { runId: 'r', startedAt: 1, state: 'done', line: 'private' } };
const flows = [{ id: 'w', name: 'Ship', steps: [{ id: 's', prompt: 'p' }], runCount: 2 }];
const at = (kind: string, scope: string) => 'versutus:' + kind + ':' + scope;

beforeEach(() => {
  mockStore.clear();
  mockStore.set(at('tool-buttons', from), JSON.stringify([button]));
  mockStore.set(at('workflows', from), JSON.stringify(flows));
  mockStore.set(at('workflow-runs', from), '[1]');
  mockStore.set(at('council-round', from), '{}');
});

test('pairing the same phone again brings the definitions and nothing that happened', async () => {
  await carryDefinitions(before, after);
  const { last: _last, ...definition } = button;
  expect(JSON.parse(mockStore.get(at('tool-buttons', to))!)).toEqual([definition]);
  expect(JSON.parse(mockStore.get(at('workflows', to))!)).toEqual(flows);
  expect([...mockStore.keys()].filter((k) => k.endsWith(to)).sort()).toEqual([at('tool-buttons', to), at('workflows', to)]);
});

test('what the new key already has is never overwritten, and unreadable data is left alone', async () => {
  mockStore.set(at('tool-buttons', to), '[]');
  mockStore.set(at('workflows', from), 'not json');
  await carryDefinitions(before, after);
  expect(mockStore.get(at('tool-buttons', to))).toBe('[]');
  expect(mockStore.has(at('workflows', to))).toBe(false);
  expect(mockStore.get(at('workflows', from))).toBe('not json');
});

test('another saved gateway takes nothing', async () => {
  await carryDefinitions(before, { id: 'other', token: 'new' });
  await carryDefinitions(undefined, after);
  expect(mockStore.size).toBe(4);
});

test('each place a pairing saves a new key carries them first, and a typed key does not', () => {
  const source = readFileSync('src/context/gateway-provider.tsx', 'utf8');
  for (const call of [
    'await carryDefinitions(gateway, repaired)',
    'await carryDefinitions(pairingRecovery.gateway, repaired)',
    'await carryDefinitions(recovery.gateway, repaired)',
    'if (paired) await carryDefinitions(gateways.find((item) => item.id === gateway.id), gateway)',
  ]) expect(source).toContain(call);
  expect(source.match(/carryDefinitions\(/g)).toHaveLength(4);
});
