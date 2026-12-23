import { createGatewayProfile } from '@/lib/gateway/storage';
import { createClientForKind } from '@/lib/portal/adapters';
import { createManifestReread } from '@/lib/portal/attach-manifest';
import type { GatewayIdentity } from '@/lib/portal/identify';
import type { GatewayManifest } from '@/lib/portal/manifest';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

// A saved Gate connects on the manifest this device cached, so that a slow Gate
// does not hold the connect up. When the Gate has been updated since, the cached
// copy is missing its new methods: the phone never asked for an agent's open
// questions, and the card did not appear until the app had been restarted twice.

const CACHED = {
  manifest: 'versutus-gateway/v1',
  kind: 'versutus-gate',
  name: 'Versutus Gate',
  endpoints: { health: '/health', models: '/v1/models' },
  auth: { schemes: ['bearer'] },
  rpcMethods: ['providers.list'],
} as unknown as GatewayManifest;

const UPDATED = { ...CACHED, rpcMethods: ['providers.list', 'questions.pending'] } as GatewayManifest;

const gate = createGatewayProfile({ name: 'Atlas', url: 'http://100.101.102.103:8760', token: 't', kind: 'custom' });

const identity: GatewayIdentity = {
  kind: 'custom',
  kindLabel: 'Versutus Gate',
  manifest: CACHED,
  auth: { schemes: ['bearer'], requiresToken: true },
  source: 'manifest',
  identifiedAt: 0,
};

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('a manifest newer than the one the client was built from', () => {
  const realFetch = global.fetch;
  const built: ReturnType<typeof createClientForKind>[] = [];
  afterEach(() => {
    // A failed expectation must not leave the connection monitor running.
    built.splice(0).forEach((client) => client.disconnect());
    global.fetch = realFetch;
  });

  function build() {
    const published: (string[] | undefined)[] = [];
    const client = createClientForKind(
      'custom',
      gate,
      { onCapabilities: (capabilities) => published.push((capabilities as { rpcMethods?: string[] }).rpcMethods) },
      identity,
    );
    built.push(client);
    return { client, published };
  }

  test('is adopted by the live client and its methods are published', async () => {
    global.fetch = jest.fn(async () => ok({ status: 'ok' })) as unknown as typeof fetch;
    const { client, published } = build();
    await client.connect();
    expect(published.at(-1)).toEqual(['providers.list']);

    await client.adoptManifest?.(UPDATED);

    expect(published.at(-1)).toEqual(['providers.list', 'questions.pending']);
    client.disconnect();
  });

  test('adopted while the connect is still in flight is not overwritten by the old one', async () => {
    let releaseProbe!: () => void;
    const probe = new Promise<void>((resolve) => {
      releaseProbe = resolve;
    });
    global.fetch = jest.fn(async (input: unknown) => {
      if (String(input).includes('/v1/models')) await probe;
      return ok({ status: 'ok', data: [] });
    }) as unknown as typeof fetch;
    const { client, published } = build();
    const connecting = client.connect();
    await new Promise((resolve) => setTimeout(resolve, 0));

    await client.adoptManifest?.(UPDATED);
    releaseProbe();
    await connecting;

    expect(published.at(-1)).toEqual(['providers.list', 'questions.pending']);
    client.disconnect();
  });
});

describe('when the manifest is read again', () => {
  test('not on the first clean connect, which already has a read of its own', () => {
    const reread = createManifestReread();
    expect(reread('connecting')).toBe(false);
    expect(reread('connected')).toBe(false);
  });

  test('once after a link that dropped comes back, the Gate having possibly restarted', () => {
    const reread = createManifestReread();
    reread('connected');
    expect(reread('reconnecting')).toBe(false);
    expect(reread('connected')).toBe(true);
    expect(reread('connected')).toBe(false);
  });

  test('when the first connect only succeeds after a failed one', () => {
    const reread = createManifestReread();
    reread('connecting');
    reread('disconnected');
    reread('connecting');
    expect(reread('connected')).toBe(true);
  });
});
