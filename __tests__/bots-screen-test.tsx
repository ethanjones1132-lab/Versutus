// The Bots tab holds the list Chat used to open on: every row still opens what
// it opened there, and Chat comes forward to show it.
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import BotsScreen from '@/app/(tabs)/bots';
import type { BotsPageProps } from '@/components/bots/bots-page';

const mockNavigate = jest.fn();
jest.mock('@/components/nav/tab-bar', () => ({ TabBar: () => null }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ navigate: mockNavigate, push: jest.fn() }),
  useIsFocused: () => true,
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
jest.mock('react-native-reanimated', () => ({}));
jest.mock('@/components/ui', () => ({ AppHeader: 'AppHeader', Screen: 'Screen' }));
jest.mock('@/constants/tokens', () => ({ Spacing: { four: 24 } }));
jest.mock('@/components/nav/drawer-menu-button', () => ({ DrawerMenuButton: 'DrawerMenuButton' }));
jest.mock('@/components/bots/bots-page', () => ({ BotsPage: 'BotsPage' }));
jest.mock('@/components/bots/add-sheet', () => ({ AddSheet: () => null }));
jest.mock('@/hooks/use-call-bot', () => ({ useCallBot: () => undefined }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockSheets = { detail: jest.fn(), newBot: jest.fn() };
jest.mock('@/components/bots/bot-sheets', () => ({
  BotSheets: ({ ref }: { ref: { current: unknown } }) => {
    require('react').useImperativeHandle(ref, () => mockSheets, []);
    return null;
  },
}));
const mockRoster = {
  bots: [],
  rows: [],
  loading: false,
  groups: { rooms: [], loaded: true, failed: false },
  refresh: jest.fn(async () => true),
  revalidate: jest.fn(),
};
jest.mock('@/context/bot-roster-provider', () => ({ useBotRoster: () => mockRoster }));
const mockGateway = {
  activeGateway: { id: 'g1', name: 'Studio' },
  settings: { pcName: 'Ethanspc' },
  status: 'connected',
  hasBotManagement: true,
  activityRunsForActiveGateway: [],
  pendingQuestions: [],
  pendingApprovals: [],
  hasGroupRooms: true,
  clearBot: jest.fn(),
  requestSurface: jest.fn(),
  selectSession: jest.fn(),
  openBot: jest.fn(),
};
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));

const bot = { id: 'writer', displayName: 'Writer', routable: true };
let renderer: ReactTestRenderer;
const list = () => renderer.root.findByType('BotsPage' as never).props as BotsPageProps;

beforeEach(async () => {
  jest.clearAllMocks();
  mockGateway.openBot.mockResolvedValue(true);
  await act(async () => {
    renderer = create(createElement(BotsScreen));
  });
});

test('the list names the connected PC, not a saved address', () => {
  expect(list().gatewayName).toBe('Studio');
});

test('coming to the tab reads what has grown old', () => {
  expect(mockRoster.revalidate).toHaveBeenCalledTimes(1);
});

test('a Bot opens its own conversation in Chat', async () => {
  await act(async () => list().onSelectBot(bot));
  expect(mockGateway.requestSurface).toHaveBeenCalledWith({ kind: 'bot', botId: 'writer' });
  expect(mockGateway.openBot).toHaveBeenCalledWith('writer');
  expect(mockNavigate).toHaveBeenCalledWith('/chat');
});

test('a Bot that will not open never leaves Chat on an empty thread', async () => {
  mockGateway.openBot.mockResolvedValue(false);
  await act(async () => list().onSelectBot(bot));
  expect(mockGateway.requestSurface).toHaveBeenLastCalledWith({ kind: 'opening' });
});

test('a room and a direct chat open in Chat too', async () => {
  await act(async () => list().onSelectGroup?.({ id: 'r1', name: 'Desk', memberIds: ['a', 'b'] }));
  expect(mockGateway.requestSurface).toHaveBeenLastCalledWith({ kind: 'group', groupId: 'r1' });
  await act(async () => list().onSelectConfigurable());
  expect(mockGateway.clearBot).toHaveBeenCalled();
  expect(mockGateway.requestSurface).toHaveBeenLastCalledWith({ kind: 'configurable' });
  expect(mockNavigate).toHaveBeenCalledTimes(2);
});

test('holding a Bot and New Bot open their sheets', () => {
  act(() => {
    list().onBotDetail?.(bot);
    list().onNewAgent?.();
  });
  expect(mockSheets.detail).toHaveBeenCalledWith(bot);
  expect(mockSheets.newBot).toHaveBeenCalled();
});
