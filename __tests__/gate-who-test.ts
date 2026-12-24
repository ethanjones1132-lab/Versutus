import { gateWhoFrom, readGateWho } from '@/lib/gateway/gate-who';

const mockRelayIdentity = jest.fn();
jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('@/lib/relay/registry', () => ({ relayIdentityOf: (url: string) => mockRelayIdentity(url) }));

const ID = 'ab'.repeat(16);
const answer = (status: number, body: unknown) =>
  jest.fn(async () => ({ ok: status === 200, status, json: async () => body }) as unknown as Response);

beforeEach(() => mockRelayIdentity.mockReturnValue(null));

test('only a real name and id are taken', () => {
  expect(gateWhoFrom({ host: ' ethanspc ', gateId: ID })).toEqual({ hostName: 'ethanspc', gateId: ID });
  expect(gateWhoFrom({ host: 'ethanspc' })).toEqual({ hostName: 'ethanspc' });
  expect(gateWhoFrom({ host: 7, gateId: '' })).toBeNull();
  expect(gateWhoFrom(null)).toBeNull();
});

test('the Gate is asked with the authed route', async () => {
  const fetch = answer(200, { host: 'ethanspc', gateId: ID });
  await expect(readGateWho('http://pc:8760', fetch)).resolves.toEqual({ hostName: 'ethanspc', gateId: ID });
  expect(fetch).toHaveBeenCalledWith('/v1/gate');
});

test('an old Gate answers 404 and nothing comes of it', async () => {
  await expect(readGateWho('http://pc:8760', answer(404, {}))).resolves.toBeNull();
});

test('a failed read is quiet', async () => {
  await expect(readGateWho('http://pc:8760', jest.fn(async () => Promise.reject(new Error('gone'))))).resolves.toBeNull();
});

test('what the relay already told is used without another request', async () => {
  mockRelayIdentity.mockReturnValue({ host: 'ethanspc', gateId: ID });
  const fetch = answer(200, {});
  await expect(readGateWho('https://x.relay.versutus.invalid', fetch)).resolves.toEqual({ hostName: 'ethanspc', gateId: ID });
  expect(fetch).not.toHaveBeenCalled();
});
