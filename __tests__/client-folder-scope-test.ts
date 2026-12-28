jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import { ManifestClient } from '@/lib/gateway/manifest-client';

function client(folderOf: Record<string, string> = { s1: 'orchard' }) {
  const request = jest.fn(async (..._args: unknown[]) => ({ id: 'new', data: [], result: {} }));
  const created = jest.fn();
  const made = Object.assign(Object.create(ManifestClient.prototype), {
    rootTransport: { request },
    requireEndpoint: () => '/v1/sessions',
    identity: { kindLabel: 'Gate', manifest: {} },
    selectedBotId: 'claude',
    folders: {
      ofChat: (id: string) => folderOf[id],
      forNew: (botId?: string) => (botId === 'claude' ? 'garden' : undefined),
      created,
      anyway: () => false,
    },
  }) as ManifestClient;
  Object.defineProperty(made, 'endpoints', { value: { sessions: '/v1/sessions', capabilitiesRpc: '/rpc' } });
  return { made, request, created };
}

test('history, changes and delete of a chat go to the folder it is in', async () => {
  const { made, request } = client();
  await made.getSessionMessagePage('s1', 40);
  expect(request).toHaveBeenLastCalledWith('GET', '/v1/sessions/s1/messages?limit=40&bot=claude&folderId=orchard');
  await made.deleteSession('s1');
  expect(request).toHaveBeenLastCalledWith('DELETE', '/v1/sessions/s1?bot=claude&folderId=orchard');
  await made.getSessionMessagePage('s2', 40);
  expect(request).toHaveBeenLastCalledWith('GET', '/v1/sessions/s2/messages?limit=40&bot=claude');
  await made.deleteSession('s1', { backendId: 'cx' });
  expect(request).toHaveBeenLastCalledWith('DELETE', '/v1/sessions/s1?backendId=cx&folderId=orchard');
});

test('the existence check of a chat carries its folder', async () => {
  const { made, request } = client();
  await made.rpcRequest('session.restore', { sessionId: 's1' });
  expect(request.mock.calls[0][2]).toEqual({
    method: 'session.restore',
    params: { sessionId: 's1', bot: 'claude', folderId: 'orchard' },
  });
});

test('a new chat starts in the chosen folder and is remembered there', async () => {
  const { made, request, created } = client();
  await made.createSession();
  expect(request).toHaveBeenLastCalledWith('POST', '/v1/sessions', { bot: 'claude', folderId: 'garden' });
  expect(created).toHaveBeenCalledWith('new', 'garden');
});

test('a copy stays in the folder of the chat it came from', async () => {
  const { made, request, created } = client();
  await made.copySession('s1', { backendId: 'cl', botId: 'claude' });
  expect(request).toHaveBeenLastCalledWith('POST', '/v1/sessions/s1/copy', {
    backendId: 'cl', botId: 'claude', folderId: 'orchard',
  });
  expect(created).toHaveBeenCalledWith('new', 'orchard');
});
