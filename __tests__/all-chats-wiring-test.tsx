jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
let mockGateway: Record<string, unknown>;
let mockRoster: Record<string, unknown>;
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock('@/context/bot-roster-provider', () => ({ useBotRoster: () => mockRoster }));

import { createElement, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useAllChats } from '@/hooks/use-all-chats';
import type { HermesSession } from '@/lib/gateway/types';

let hook: ReturnType<typeof useAllChats>;
function Probe({ open }: { open: boolean }) {
  const value = useAllChats(open);
  useEffect(() => {
    hook = value;
  });
  return null;
}
let view: ReactTestRenderer;
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const pc = (id: string) => {
  mockGateway = {
    activeGateway: { id, name: id },
    backends: [],
    status: 'connected',
    readScopedSessions: jest.fn(async () => [{ id: `${id}-chat`, title: 't' } as HermesSession]),
    rememberedSessions: async () => undefined,
    deleteSessionById: jest.fn(async () => ({ ok: true })),
  };
  mockRoster = { gatewayId: id, loading: false, bots: [{ id: 'forge', displayName: 'Forge', backendId: 'h' }] };
};
const render = (open: boolean) => act(async () => void view.update(createElement(Probe, { open })));
beforeEach(async () => {
  pc('a');
  await act(async () => {
    view = create(createElement(Probe, { open: false }));
  });
});
afterEach(() => act(() => view.unmount()));

test('reads when opened, deletes in the chat’s own scope, and refuses a chat from another PC', async () => {
  expect(mockGateway.readScopedSessions).not.toHaveBeenCalled();
  await render(true);
  await flush();
  const [chat] = hook.chats;
  expect(chat.id).toBe('a-chat');
  const send = mockGateway.deleteSessionById as jest.Mock;
  await act(async () => void (await hook.remove(chat)));
  expect(send).toHaveBeenCalledWith('a-chat', { backendId: 'h', botId: 'forge', gatewayId: 'a' });

  pc('b');
  await render(true);
  expect(hook.chats.map((item) => item.id)).not.toContain('a-chat');
  // A sheet still holding PC A's chat: the request names PC A, so the provider refuses it.
  await act(async () => void (await hook.remove(chat)));
  expect(mockGateway.deleteSessionById as jest.Mock).toHaveBeenCalledWith('a-chat', expect.objectContaining({ gatewayId: 'a' }));
});
