/** Which Gate a saved relay address belongs to: the public key, and no more. */
import { beginRelayPairing, relayGateKeyOf, resetRelayRegistryForTests } from '@/lib/relay/registry';

const gatePublicKey = Buffer.alloc(32, 1).toString('base64url');
const link = { relayUrl: 'ws://127.0.0.1:1', gatePublicKey, pairingId: Buffer.alloc(16, 2).toString('base64url') };
const memory = () => {
  const items = new Map<string, string>();
  return {
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: string) => void items.set(key, value),
  };
};
class Socket {
  send() {}
  close() {}
}

afterEach(() => resetRelayRegistryForTests());

test('a paired address answers with the Gate’s public key only', async () => {
  resetRelayRegistryForTests({ storage: memory(), clientOptions: { WebSocketImpl: Socket as never } });
  const { baseUrl } = await beginRelayPairing(link);
  expect(await relayGateKeyOf(baseUrl)).toBe(gatePublicKey);
});

test('an unknown address, a plain one and an unreadable store answer null', async () => {
  resetRelayRegistryForTests({
    storage: {
      getItem: async () => {
        throw new Error('locked');
      },
      setItem: async () => undefined,
    },
  });
  expect(await relayGateKeyOf(`https://${'a'.repeat(32)}.relay.versutus.invalid`)).toBeNull();
  expect(await relayGateKeyOf('http://100.82.1.5:8760')).toBeNull();
});
