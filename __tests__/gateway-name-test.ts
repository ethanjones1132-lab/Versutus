import { gatewayName, GENERATED_GATEWAY_NAMES, isGeneratedName } from '@/lib/gateway/gateway-name';
import { syncChildProfiles } from '@/lib/gateway/child-sync';
import { onboardingCompletionForAddedGateway } from '@/lib/onboarding/completion-from-add';
import { collapseDuplicateGateways, mergeIntoExistingGateway } from '@/lib/gateway/profile-dedupe';
import { loadGateways, renameGateway, saveGateways, upsertGateway } from '@/lib/gateway/storage';
import type { GatewayProfile } from '@/lib/gateway/types';

const mockStore = new Map<string, string>();
jest.mock('@/lib/storage/secure-key-value', () => ({
  secureKeyValueStorage: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => void mockStore.set(key, value),
    removeItem: async (key: string) => void mockStore.delete(key),
  },
}));

const profile = (patch: Partial<GatewayProfile> = {}): GatewayProfile => ({
  id: 'gw-1',
  name: 'Home PC (relay)',
  url: 'http://pc.test:8760',
  token: 'fixture-token',
  createdAt: 1,
  ...patch,
});

beforeEach(() => mockStore.clear());

describe('gatewayName', () => {
  test('the generated names', () => {
    expect(GENERATED_GATEWAY_NAMES).toEqual(['Home PC (relay)', 'Home PC', 'Gateway', 'My PC']);
    expect(isGeneratedName('Gateway')).toBe(true);
    expect(isGeneratedName('Studio')).toBe(false);
  });

  test('a typed name wins over the PC’s own', () => {
    expect(gatewayName({ name: 'Studio', hostName: 'ethanspc' })).toBe('Studio');
  });

  test('a generated name gives way to the PC’s own, capitalised', () => {
    for (const name of GENERATED_GATEWAY_NAMES) {
      expect(gatewayName({ name, hostName: 'ethanspc' })).toBe('Ethanspc');
    }
    expect(gatewayName({ name: 'Gateway', hostName: 'ethansPC' })).toBe('EthansPC');
  });

  test('without it the (relay) is left off', () => {
    expect(gatewayName({ name: 'Home PC (relay)' })).toBe('Home PC');
    expect(gatewayName({ name: 'Studio (relay)' })).toBe('Studio');
  });

  test('nothing to name gives the fallback', () => {
    expect(gatewayName(null, 'your Gate')).toBe('your Gate');
    expect(gatewayName(undefined, 'this PC')).toBe('this PC');
    expect(gatewayName({ name: '  ' }, 'this PC')).toBe('this PC');
  });
});

describe('renameGateway', () => {
  const saved = profile({ hostName: 'ethanspc', gateId: 'gate-id', backendId: 'codex' });

  test('trims, caps at 40 characters and keeps everything else', async () => {
    await saveGateways([saved]);
    await renameGateway('gw-1', '  Studio  ');
    expect(await loadGateways()).toEqual([{ ...saved, name: 'Studio' }]);
    const [capped] = await renameGateway('gw-1', 'x'.repeat(60));
    expect(capped.name).toBe('x'.repeat(40));
    expect(capped.token).toBe('fixture-token');
  });

  test('refuses an empty name', async () => {
    await saveGateways([saved]);
    await expect(renameGateway('gw-1', '   ')).rejects.toThrow('Enter a name.');
    expect(await loadGateways()).toEqual([saved]);
  });

  test('a later write from an older copy keeps the new name and what the PC reported', async () => {
    await saveGateways([saved]);
    await renameGateway('gw-1', 'Studio');
    await upsertGateway(profile({ backendId: 'hermes' }));
    expect(await loadGateways()).toEqual([
      { ...saved, name: 'Studio', backendId: 'hermes' },
    ]);
  });
});

describe('hostName and gateId are kept', () => {
  const known = { hostName: 'ethanspc', gateId: 'gate-id' };

  test('through load and save, and a profile saved before them has neither', async () => {
    await saveGateways([profile(known), profile({ id: 'gw-old' })]);
    const [first, old] = await loadGateways();
    expect(first).toMatchObject(known);
    expect(old).not.toHaveProperty('hostName');
    expect(old).not.toHaveProperty('gateId');
  });

  test('through a collapse of duplicates and a merge on add', () => {
    const collapsed = collapseDuplicateGateways([profile(), profile({ id: 'gw-2', token: undefined, ...known })], 'gw-1');
    expect(collapsed.gateways).toEqual([expect.objectContaining({ id: 'gw-1', ...known })]);
    const merged = mergeIntoExistingGateway([profile(known)], profile({ id: 'gw-new' }));
    expect(merged.profile).toMatchObject({ id: 'gw-1', ...known });
  });

  test('through the child sync', async () => {
    const parent = profile(known);
    await saveGateways([parent, profile({ id: 'gw-1::openai', parentId: 'gw-1' })]);
    const { gateways } = await syncChildProfiles(parent, []);
    expect(gateways).toEqual([parent]);
  });
});

test('a saved pcName only ever comes from the address the gateway is made from', () => {
  expect(onboardingCompletionForAddedGateway('http://studio.local:8760', { tailscaleHost: '' })).toMatchObject({
    pcName: 'Studio',
  });
});
