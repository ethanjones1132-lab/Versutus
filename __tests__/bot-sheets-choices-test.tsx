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
jest.mock('@/components/chat/new-agent-sheet', () => ({ NewAgentSheet: 'NewAgentSheet' }));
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

describe('time spent today', () => {
  const MIN = 60_000;
  // Noon, so no test turn crosses midnight.
  beforeEach(() => jest.useFakeTimers({ now: new Date(2026, 11, 23, 12).getTime() }));
  afterEach(() => jest.useRealTimers());
  const turn = (botId: string, ago: number, minutes: number) => ({
    turnId: `${botId}-${ago}`,
    botId,
    status: 'done',
    startedAt: Date.now() - ago * MIN,
    finishedAt: Date.now() - (ago - minutes) * MIN,
  });
  async function withFeed(gatewayId: string, readTurns: jest.Mock) {
    await on(gatewayId);
    mockGateway.activityFeed = { readTurns };
    mockGateway.activityRunsForActiveGateway = [];
    await act(async () => renderer.update(tree()));
  }

  test('reads turns once when the sheet opens and counts back to midnight', async () => {
    // Ten hours ago is outside the timeline's window, and still today.
    const readTurns = jest.fn().mockResolvedValue([turn('a', 30, 12), turn('a', 600, 5), turn('b', 90, 40)]);
    await withFeed('day-1', readTurns);
    await open(mockTeam[0]);
    expect(sheet().today).toBe('17 min from this phone');
    await act(async () => renderer.update(tree()));
    expect(readTurns).toHaveBeenCalledTimes(1);
  });

  test('no journal, a failed read or no time leaves the row out', async () => {
    const readTurns = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('slow'))
      .mockResolvedValueOnce([]);
    await withFeed('day-2', readTurns);
    for (const bot of mockTeam.slice(0, 3)) {
      await open(bot);
      expect(sheet().today).toBeUndefined();
    }
    expect(readTurns).toHaveBeenCalledTimes(3);
  });

  test('an answer for another Bot or Gate is dropped', async () => {
    let release: (turns: unknown[]) => void = () => undefined;
    const readTurns = jest
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockResolvedValue([turn('a', 30, 12)]);
    await withFeed('day-3', readTurns);
    await open(mockTeam[0]);
    const late = release;
    await open(mockTeam[1]);
    await act(async () => late([turn('a', 30, 12), turn('b', 30, 3)]));
    expect(sheet().today).toBeUndefined();

    await open(mockTeam[0]);
    expect(sheet().today).toBe('12 min from this phone');
    mockGateway = { ...mockGateway, activeGateway: { id: 'day-4' } };
    await act(async () => renderer.update(tree()));
    expect(sheet().today).toBeUndefined();
  });
});

test('a sheet opened for one Gate closes when the Gate in use changes', async () => {
  await on('gate-5');
  await open(mockTeam[1]);
  await act(async () => sheets.current!.newBot());
  const form = () => renderer.root.findByType('NewAgentSheet' as never).props as { visible: boolean };
  expect(form().visible).toBe(true);
  mockGateway = { ...mockGateway, activeGateway: { id: 'gate-6' } };
  await act(async () => renderer.update(tree()));
  expect(form().visible).toBe(false);
  expect(sheet().bot).toBeNull();
  expect(sheet().onMakeDefault).toBeUndefined();
  expect(sheet().onTogglePin).toBeUndefined();
});
