import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { HealthCard } from '@/components/tools/health-card';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockFetch = jest.fn();
const mockGate = { gatewayFetch: mockFetch, activeManifest: { endpoints: {} as Record<string, string> } };
const mockTools = { scope: 'gw-a', connected: true };
let mockForeground = true;
jest.mock('@/components/ui', () => ({
  Text: jest.requireActual<typeof import('react-native')>('react-native').Text,
}));
jest.mock('@/components/tools/section-head', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return { SectionHead: (props: { title: string }) => React.createElement(Native.Text, null, props.title) };
});
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ accent: '#6c5ce7' }) }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGate }));
jest.mock('@/context/tools-provider', () => ({ useTools: () => mockTools }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => mockForeground }));

const GB = 1024 ** 3;
const reading = {
  at: 1,
  processor: { percent: 23 },
  memory: { used: 41 * GB, total: 64 * GB },
  graphics: { name: 'Card', percent: 87, used: 14 * GB, total: 16 * GB },
  programs: [{ name: 'llama-server', bytes: 18.2 * GB }, { name: 'node', bytes: 300 * 1024 ** 2 }],
};
const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

let tree: ReactTestRenderer;
const said = () => JSON.stringify(tree.toJSON()).replaceAll('","', '');
const settle = async (ms = 0) => { await act(async () => { await jest.advanceTimersByTimeAsync(ms); }); };
const draw = async (active = true) => {
  await act(async () => { tree = create(createElement(HealthCard, { active })); });
  await settle();
};
const redraw = async (active = true) => {
  await act(async () => { tree.update(createElement(HealthCard, { active })); });
  await settle();
};

beforeEach(() => {
  jest.useFakeTimers();
  mockFetch.mockReset().mockResolvedValue(answer(reading));
  mockGate.activeManifest = { endpoints: { systemHealth: '/v1/system/health' } };
  Object.assign(mockTools, { scope: 'gw-a', connected: true });
  mockForeground = true;
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

test('a Gate that cannot say is not asked, and nothing is shown', async () => {
  mockGate.activeManifest = { endpoints: {} };
  await draw();
  expect(tree.toJSON()).toBeNull();
  expect(mockFetch).not.toHaveBeenCalled();
});

test('processor, memory, graphics and the biggest programs', async () => {
  await draw();
  expect(mockFetch).toHaveBeenCalledWith('/v1/system/health');
  for (const words of ['This PC', '23%', '41 of 64 GB', '87% · 14 of 16 GB', 'llama-server', '18.2 GB', '300 MB']) {
    expect(said()).toContain(words);
  }
});

test('a PC with no graphics card has no graphics row', async () => {
  mockFetch.mockResolvedValue(answer({ ...reading, graphics: null, processor: { percent: null }, programs: [] }));
  await draw();
  expect(said()).not.toContain('Graphics');
  expect(said()).not.toContain('Using the most memory');
  expect(said()).toContain('Not known');
});

test('it reads again every five seconds, only while the page is in front', async () => {
  await draw();
  await settle(5000);
  expect(mockFetch).toHaveBeenCalledTimes(2);
  await redraw(false);
  await settle(20_000);
  mockForeground = false;
  await redraw(true);
  await settle(20_000);
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

test('a slow PC is not asked again until it has answered', async () => {
  mockFetch.mockReturnValue(new Promise(() => {}));
  await draw();
  await settle(20_000);
  expect(mockFetch).toHaveBeenCalledTimes(1);
  expect(said()).toContain('Reading this PC…');
});

test('away, the last reading stays, marked with when the phone got it', async () => {
  jest.setSystemTime(new Date(2026, 11, 29, 16, 12));
  await draw();
  mockTools.connected = false;
  await redraw();
  await settle(60_000);
  expect(said()).toContain('41 of 64 GB');
  const at = new Date(2026, 11, 29, 16, 12).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  expect(said()).toContain('Read at ' + at);
});

test('a refusal is told in the Gate’s words, and another PC starts empty', async () => {
  mockFetch.mockResolvedValue(answer({ error: { message: 'This phone may not open a shell.' } }, 403));
  await draw();
  expect(said()).toContain('This phone may not open a shell.');
  mockFetch.mockResolvedValue(answer(reading));
  await settle(5000);
  expect(said()).not.toContain('may not open');
  mockTools.scope = 'gw-b';
  mockFetch.mockReturnValue(new Promise(() => {}));
  await redraw();
  expect(said()).not.toContain('41 of 64 GB');
});
