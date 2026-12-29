import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import BriefPage from '@/app/brief';

const mockRouter = { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual('react');
    useEffect(effect, [effect]);
  },
}));
const mockRead = jest.fn();
let mockGateway: Record<string, unknown>;
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/components/material/wash', () => ({ Wash: 'Wash' }));
jest.mock('@/components/nav/header-icon', () => ({ BACK: {}, HeaderIcon: 'HeaderIcon' }));
jest.mock('@/components/brief/brief-view', () => ({ BriefView: 'BriefView' }));
jest.mock('@/components/routines/result-line', () => ({ resultRoute: (row: { id: string }) => ({ pathname: '/routines/run/[runId]', params: { runId: row.id } }) }));
jest.mock('@/components/ui', () => ({ AppHeader: 'AppHeader', Screen: 'Screen', Text: 'Text' }));
jest.mock('@/lib/routines/day-words', () => ({ deviceHour12: () => true }));

const brief = { at: new Date(2026, 11, 29, 7).getTime(), waiting: [] };
let renderer: ReactTestRenderer;
async function render() {
  await act(async () => { renderer = create(<BriefPage />); });
  return renderer.root;
}
const words = () => renderer.root.findAllByType('Text' as never).map((node) => [node.props.children].flat().join(''));
beforeEach(() => {
  jest.clearAllMocks();
  mockRead.mockResolvedValue(brief);
  mockGateway = { status: 'connected', activeGateway: { id: 'pc', name: 'EthansPC' }, pcAlerts: { readBrief: mockRead } };
});
afterEach(() => act(() => renderer.unmount()));

test('it reads the brief in the phone’s time zone and shows it', async () => {
  const root = await render();
  expect(mockRead).toHaveBeenCalledWith(Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(root.findByType('BriefView' as never).props.brief).toBe(brief);
});

test('each place it can open', async () => {
  const root = await render();
  const open = root.findByType('BriefView' as never).props.onOpen;
  act(() => open({ to: 'activity' }));
  expect(mockRouter.navigate).toHaveBeenLastCalledWith('/activity');
  act(() => open({ to: 'results' }));
  expect(mockRouter.push).toHaveBeenLastCalledWith('/routines/results');
  act(() => open({ to: 'routine', routine: 'gate:w' }));
  expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/routines/[id]', params: { id: 'gate:w' } });
  act(() => open({ to: 'result', row: { id: 'r1' } }));
  expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/routines/run/[runId]', params: { runId: 'r1' } });
});

test('a PC that cannot be read says why, and shows no blocks', async () => {
  mockRead.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }));
  const root = await render();
  expect(words()).toContain('The Gate on this PC is too old for the morning brief.');
  expect(root.findAllByType('BriefView' as never)).toHaveLength(0);
});

test('not connected is said, and nothing is asked', async () => {
  mockGateway = { ...mockGateway, status: 'disconnected' };
  await render();
  expect(mockRead).not.toHaveBeenCalled();
  expect(words()).toContain('Not connected to this PC.');
});
