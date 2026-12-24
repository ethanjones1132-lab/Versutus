jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import { ManifestClient } from '@/lib/gateway/manifest-client';

function client() {
  const request = jest.fn(async () => ({ data: [{ id: 's' }] }));
  const made = Object.assign(Object.create(ManifestClient.prototype), {
    rootTransport: { request },
    requireEndpoint: () => '/v1/sessions',
    // The scope on screen, which a scoped call must neither use nor move.
    selectedBotId: 'onscreen',
  }) as ManifestClient;
  return { made, request };
}

test.each([
  [{ backendId: 'h', botId: 'forge bot' }, 'bot=forge%20bot'],
  [{ backendId: 'cx' }, 'backendId=cx'],
])('a chat’s own scope travels with its read and its delete: %p', async (scope, query) => {
  const { made, request } = client();
  await expect(made.listScopedSessions(scope, 20, 10_000)).resolves.toEqual([{ id: 's' }]);
  expect(request).toHaveBeenLastCalledWith('GET', `/v1/sessions?limit=20&${query}`, undefined, 10_000);
  await made.deleteSession('a/b', scope);
  expect(request).toHaveBeenLastCalledWith('DELETE', `/v1/sessions/a%2Fb?${query}`);
  expect(made.botId).toBe('onscreen');
});
