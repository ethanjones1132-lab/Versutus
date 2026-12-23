/** Choosing the default Bot and the pinned Bots from a Bot's details. */
import { createElement, createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BotSheets, type BotSheetsHandle } from '@/components/bots/bot-sheets';
import type { BotDetailSheetProps } from '@/components/chat/bot-detail-sheet';
import type { PublicBot } from '@/lib/gateway/bots';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/components/avatar/look-studio-sheet', () => ({ LookStudioSheet: () => null }));
jest.mock('@/components/chat/bot-detail-sheet', () => ({ BotDetailSheet: 'BotDetailSheet' }));
jest.mock('@/components/chat/create-group-sheet', () => ({ CreateGroupSheet: () => null }));
jest.mock('@/components/chat/group-room-action-sheet', () => ({ GroupRoomActionSheet: () => null }));
jest.mock('@/components/chat/new-agent-sheet', () => ({ NewAgentSheet: () => null }));
jest.mock('@/lib/gateway/handoff-share', () => ({ handoffShareAvailable: async () => false, shareBotHandoff: jest.fn() }));
jest.mock('@/lib/gateway/transcript-export', () => ({ shareRefusalCopy: () => '' }));

const mockTeam: PublicBot[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, displayName: id.toUpperCase(), routable: true }));
let mockGateway: Record<string, unknown>;
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock('@/context/bot-roster-provider', () => ({
  useBotRoster: () => ({ bots: mockTeam, inventoryLoaded: true, refresh: jest.fn(), refreshGroups: jest.fn(), applyRoom: jest.fn() }),
}));

let renderer: ReactTestRenderer;
const sheets = createRef<BotSheetsHandle>();
const sheet = () => renderer.root.findByType('BotDetailSheet' as never).props as BotDetailSheetProps;
const tree = () => createElement(BotSheets, { ref: sheets, onOpenBot: jest.fn(), onOpenGroup: jest.fn() });
const open = (bot: PublicBot) => act(async () => sheets.current!.detail(bot));

async function on(gatewayId: string, routineRead: unknown = { jobs: [], status: 'unreported' }) {
  mockGateway = {
    activeGateway: { id: gatewayId },
    status: 'connected',
    gatewayRequest: jest.fn().mockResolvedValue({}),
    backends: [],
    modelCatalog: [],
    hasBotManagement: true,
    routineRead,
  };
  await act(async () => {
    renderer = create(tree());
  });
}
afterEach(() => act(() => renderer.unmount()));

test('the Bot made default opens first here, and not on another Gate', async () => {
  await on('gate-1');
  await open(mockTeam[1]);
  expect(sheet().isDefault).toBe(false);
  await act(async () => sheet().onMakeDefault!());
  expect(sheet().isDefault).toBe(true);
  await act(async () => renderer.unmount());
  await on('gate-2');
  await open(mockTeam[1]);
  expect(sheet().isDefault).toBe(false);
});

test('a fifth pin is refused in words, and the words stay with that Bot', async () => {
  await on('gate-3');
  for (const bot of mockTeam.slice(0, 4)) {
    await open(bot);
    await act(async () => sheet().onTogglePin!());
    expect(sheet().pinned).toBe(true);
  }
  await open(mockTeam[4]);
  await act(async () => sheet().onTogglePin!());
  expect(sheet().pinned).toBe(false);
  expect(sheet().choiceNotice).toBe('You can pin four Bots. Unpin one first.');
  await open(mockTeam[0]);
  expect(sheet().choiceNotice).toBeUndefined();
});

test("only this Gate's routines say what is next", async () => {
  const jobs = [{ id: 'j', title: 'Inbox sweep', botId: 'a', nextRunAt: new Date(Date.now() + 3 * 3_600_000 + 5_000).toISOString() }];
  await on('gate-4', { gatewayId: 'gate-4', jobs, status: 'ready' });
  await open(mockTeam[0]);
  expect(sheet().next).toBe('Inbox sweep, in 3 h');
  await act(async () => renderer.unmount());
  await on('gate-4', { gatewayId: 'gate-9', jobs, status: 'ready' });
  await open(mockTeam[0]);
  expect(sheet().next).toBeUndefined();
});
