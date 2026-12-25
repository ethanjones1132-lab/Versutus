import { createClientForKind } from '@/lib/portal/adapters';
import { ManifestClient } from '@/lib/gateway/manifest-client';
import { readFailureKind } from '@/lib/gateway/activity-feed';
import type { GatewayIdentity } from '@/lib/portal/identify';
import type { GatewayProfile } from '@/lib/gateway/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  // The package's Jest double is CommonJS. The activity client test loads it the same way.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

const PROFILE: GatewayProfile = {
  id: 'pc-a',
  name: 'PC A',
  url: 'http://100.100.1.2:8760',
  kind: 'custom',
  token: 'k',
  createdAt: 0,
};

const IDENTITY: GatewayIdentity = {
  kind: 'custom',
  kindLabel: 'Custom — versutus-gate',
  auth: { schemes: ['bearer'], requiresToken: true },
  manifest: {
    manifest: 'versutus-gateway/v1',
    kind: 'versutus-gate',
    name: 'PC A',
    auth: { schemes: ['bearer'] },
    transport: { primary: 'http' },
    endpoints: { health: '/health', models: '/v1/models' },
    capabilities: { chat: true, models: true },
  },
  source: 'manifest',
  identifiedAt: 0,
};

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(body)),
  } as unknown as Response;
}

function realClient() {
  const client = createClientForKind('custom', PROFILE, {}, IDENTITY);
  expect(client).toBeInstanceOf(ManifestClient);
  return client as ManifestClient;
}

const BODY = {
  readAt: '2026-12-24T18:46:00.000Z',
  plans: [{
    id: 'chatgpt',
    state: 'ok',
    plan: 'Plus',
    readAt: '2026-12-24T18:46:00.000Z',
    accountId: 'acct_secret',
    token: 'sk-live-secret',
    limits: [{
      id: 'secondary',
      name: 'Week',
      percent: 89,
      minutes: 10080,
      resetsAt: '2026-12-26T21:58:00.000Z',
      out: false,
    }],
  }],
};

describe('ManifestClient.readUsage', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    (globalThis as { fetch: unknown }).fetch = realFetch;
  });

  test('GET /v1/usage, and fresh=1 only when asked', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse(BODY));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const client = realClient();

    const reading = await client.readUsage();
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v1/usage');
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('fresh=1');
    expect(reading.plans[0]?.id).toBe('chatgpt');
    expect(reading.plans[0]?.plan).toBe('Plus');
    expect(reading.plans[0]?.limits[0]?.percent).toBe(89);

    await client.readUsage({ fresh: true });
    expect(String(fetchMock.mock.calls[1][0])).toContain('/v1/usage?fresh=1');
  });

  test('a key, a token, or an account id never survives the parse', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValue(jsonResponse(BODY));
    const reading = await realClient().readUsage();
    const text = JSON.stringify(reading);
    expect(text).not.toContain('acct_secret');
    expect(text).not.toContain('sk-live');
    expect(text).not.toContain('accountId');
  });

  test('an older Gate’s 404 is unsupported', async () => {
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValue(
      jsonResponse({ error: { message: 'Not Found' } }, 404),
    );
    const error = await realClient().readUsage().catch((caught: unknown) => caught);
    expect(readFailureKind(error)).toBe('unsupported');
  });
});
