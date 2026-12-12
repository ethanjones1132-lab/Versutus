jest.mock('@/lib/gateway/openclaw-client', () => ({ OpenClawGatewayClient: jest.fn() }));

jest.mock('@/lib/gateway/device-identity', () => ({
  loadOrCreateDeviceIdentity: jest.fn(async () => ({
    deviceId: 'device-1',
    publicKeyB64Url: 'public-key',
  })),
  signDevicePayload: jest.fn(async () => 'signature'),
}));

import { requestGatewayAccess } from '@/lib/portal/access';
import type { GatewayIdentity } from '@/lib/portal/identify';

const identity = {
  kind: 'custom' as const,
  kindLabel: 'Gate',
  auth: { schemes: ['signed-request'], requiresToken: false, grantPath: '/access' },
  manifest: { transport: { ipv4: [] }, auth: { grantPath: '/access' } },
  source: 'manifest' as const,
  identifiedAt: 0,
} as unknown as GatewayIdentity;

describe('signed access pairing code', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('includes a supplied code, while omitting it preserves the prior body shape', async () => {
    const bodies: string[] = [];
    const now = jest.spyOn(Date, 'now').mockReturnValue(123);
    global.fetch = jest.fn(async (_url, init) => {
      bodies.push(String(init?.body));
      return new Response(JSON.stringify({ status: 'pending' }), { status: 202 });
    }) as typeof fetch;

    await requestGatewayAccess({ baseUrl: 'http://127.0.0.1:9', identity, code: 'ABCD2345' });
    await requestGatewayAccess({ baseUrl: 'http://127.0.0.1:9', identity });

    expect(JSON.parse(bodies[0])).toHaveProperty('code', 'ABCD2345');
    expect(JSON.parse(bodies[1])).not.toHaveProperty('code');
    expect(bodies[1]).toBe(JSON.stringify({
      manifest: 'versutus-gateway/v1',
      device: { id: 'device-1', publicKey: 'public-key', clientId: 'versutus-mobile', clientMode: 'ui' },
      role: 'operator',
      scopes: [
        'chat:send', 'chat:read', 'runs:start', 'runs:read', 'terminal:use', 'sessions:manage',
        'providers:manage', 'environments:manage', 'routines:manage', 'capabilities:manage',
        'devices:manage', 'voice:manage', 'bots:manage',
      ],
      signedAtMs: 123,
      signature: 'signature',
      client: { name: 'Versutus', version: '1.0.0', platform: 'mobile' },
    }));
    now.mockRestore();
  });

  test('maps the Gate pairing-code 403 to a distinct result', async () => {
    global.fetch = jest.fn(async () => new Response(
      JSON.stringify({ status: 'denied', reason: 'pairing code required' }),
      { status: 403 },
    )) as typeof fetch;

    await expect(requestGatewayAccess({ baseUrl: 'http://127.0.0.1:9', identity, code: 'BAD' }))
      .resolves.toMatchObject({ status: 'code-rejected' });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
