import AsyncStorage from '@react-native-async-storage/async-storage';
import { createElement, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useChatTitle } from '@/hooks/use-chat-title';
import { useSessionLabels } from '@/hooks/use-session-labels';
import { allChatsStore } from '@/lib/gateway/all-chats-store';
import { sessionLabelKey } from '@/lib/gateway/session-labels';

// The name "This chat" and the header give the open chat.

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));

let mockGateway: Record<string, any>;
let title: string | undefined;
let update: ReturnType<typeof useSessionLabels>['update'];
let renderer: ReactTestRenderer;
let gate = 0;

type Read = { title: string | undefined; update: ReturnType<typeof useSessionLabels>['update'] };
const report = (read: Read) => {
  title = read.title;
  update = read.update;
};

function Probe({ listTitle, onRead }: { listTitle?: string; onRead: (read: Read) => void }) {
  const read = useChatTitle(listTitle);
  const { update: write } = useSessionLabels();
  useEffect(() => onRead({ title: read, update: write }));
  return null;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  gate += 1;
  mockGateway = {
    activeGateway: { id: `gate-${gate}` },
    currentSessionId: 's1',
    selectedBotId: 'forge',
    selectedBackendId: 'hermes',
  };
});
afterEach(async () => {
  await act(async () => renderer.unmount());
});

async function settle() {
  for (let index = 0; index < 8; index += 1) await act(async () => Promise.resolve());
}
async function mount(listTitle?: string) {
  await act(async () => {
    renderer = create(createElement(Probe, { listTitle, onRead: report }));
  });
  await settle();
}
async function known(rows: { id: string; title?: string }[], botId = 'forge', gatewayId = `gate-${gate}`) {
  await act(async () => {
    allChatsStore.load({
      gatewayId,
      scopes: [{ scope: { backendId: 'hermes', botId }, name: botId }],
      read: async () => rows as never,
    });
  });
  await settle();
}

test('the all-chats list names a chat the list in front has no row for', async () => {
  await known([{ id: 's1', title: 'Relay setup notes' }]);
  await mount(undefined);
  expect(title).toBe('Relay setup notes');
});

test('then the session list, then Untitled', async () => {
  await known([]);
  await mount('From the list');
  expect(title).toBe('From the list');
  await act(async () => renderer.update(createElement(Probe, { onRead: report })));
  expect(title).toBe('Untitled');
});

test('another Bot’s chat, or another PC’s, never names this one', async () => {
  await known([{ id: 's1', title: 'Muse’s own' }], 'muse');
  await mount(undefined);
  expect(title).toBe('Untitled');
  await known([{ id: 's1', title: 'Old PC' }], 'forge', 'some-other-pc');
  expect(title).toBe('Untitled');
});

test('a rename made anywhere shows at once', async () => {
  await known([{ id: 's1', title: 'Relay setup notes' }]);
  await mount(undefined);
  await act(async () => update(sessionLabelKey(`gate-${gate}`, 's1'), { label: 'Router' }));
  expect(title).toBe('Router');
});

test('no chat open, no name', async () => {
  mockGateway.currentSessionId = undefined;
  await mount(undefined);
  expect(title).toBeUndefined();
});
