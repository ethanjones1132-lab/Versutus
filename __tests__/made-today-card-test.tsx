import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MadeToday } from '@/components/tools/made-today';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockFetch = jest.fn();
const mockGate = { gatewayFetch: mockFetch, activeManifest: { endpoints: {} as Record<string, string> } };
const mockTools = { scope: 'gw-a', connected: true };
let mockForeground = true;
let mockCanShare = true;
const mockShare = jest.fn(async (..._args: unknown[]) => true);

jest.mock('@/components/ui', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Text: Native.Text,
    Icon: () => null,
    Button: (props: { label: string; onPress: () => void }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: props.label, onPress: props.onPress },
        React.createElement(Native.Text, null, props.label)),
    BaseSheet: (props: { title: string; children: import('react').ReactNode }) =>
      React.createElement(Native.View, null, React.createElement(Native.Text, null, props.title), props.children),
  };
});
jest.mock('@/components/tools/section-head', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return { SectionHead: (props: { title: string }) => React.createElement(Native.Text, null, props.title) };
});
jest.mock('@/components/chat/markdown/code-block', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return { CodeBlock: (props: { code: string }) => React.createElement(Native.Text, null, props.code) };
});
jest.mock('expo-image', () => ({ Image: 'ShownPicture' }));
jest.mock('@/components/tools/tool-controls', () => ({ SHEET_PAD: 20 }));
jest.mock('@/lib/files/share', () => ({
  canShare: async () => mockCanShare,
  shareFile: (...args: unknown[]) => mockShare(...args),
}));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGate }));
jest.mock('@/context/tools-provider', () => ({ useTools: () => mockTools }));
jest.mock('@/context/bot-roster-provider', () => ({ useBotRoster: () => ({ bots: [{ id: 'scout', displayName: 'Scout' }] }) }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => mockForeground }));

const now = new Date(2026, 11, 29, 16, 0);
const at = (day: number, hour: number, minute: number) => new Date(2026, 11, day, hour, minute).getTime();
const made = (name: string, who: string, when: number) => ({ environmentId: 'tool', root: 0, path: `out/${name}`, name, who, at: when, size: 10 });
const files = [
  made('banner.png', 'scout', at(29, 15, 40)),
  made('summary.md', 'Claude Code', at(29, 13, 5)),
  made('old.csv', 'Codex', at(27, 9, 18)),
];
const answer = (body: unknown, status = 200) => ({
  ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body),
});

let tree: ReactTestRenderer;
const said = () => JSON.stringify(tree.toJSON()).replaceAll('","', '');
const settle = async () => { await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const element = (active: boolean) => createElement(MadeToday, { active });
const draw = async () => { await act(async () => { tree = create(element(true)); }); await settle(); };
const redraw = async (active = true) => { await act(async () => { tree.update(element(active)); }); await settle(); };
const press = async (start: string) => {
  const [target] = tree.root.findAll((node) => typeof node.props.onPress === 'function'
    && String(node.props.accessibilityLabel ?? '').startsWith(start));
  await act(async () => { target.props.onPress(); });
  await settle();
};
const clock = (when: number) => new Date(when).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

beforeEach(() => {
  jest.useFakeTimers({ now, doNotFake: ['setTimeout', 'clearTimeout', 'nextTick', 'queueMicrotask', 'setImmediate'] });
  mockFetch.mockReset().mockResolvedValue(answer({ files }));
  mockShare.mockReset().mockResolvedValue(true);
  mockGate.activeManifest = { endpoints: { filesRecent: '/v1/files/recent' } };
  Object.assign(mockTools, { scope: 'gw-a', connected: true });
  mockForeground = true;
  mockCanShare = true;
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

test('a Gate that cannot list them is not asked, and nothing is shown', async () => {
  mockGate.activeManifest = { endpoints: {} };
  await draw();
  expect(tree.toJSON()).toBeNull();
  expect(mockFetch).not.toHaveBeenCalled();
});

test('today’s files, with who was working and when; the rest of the week on asking', async () => {
  await draw();
  expect(mockFetch).toHaveBeenCalledWith('/v1/files/recent');
  expect(said()).toContain('Made today');
  expect(said()).toContain('banner.png');
  expect(said()).toContain(`While Scout was working · ${clock(files[0].at)}`);
  expect(said()).toContain(`While Claude Code was working · ${clock(files[1].at)}`);
  expect(said()).not.toContain('old.csv');
  await press('Show all');
  expect(said()).toContain('old.csv');
  expect(said()).toContain(new Date(files[2].at).toLocaleDateString([], { weekday: 'short' }));
});

test('nothing today, and nothing at all, are each said', async () => {
  mockFetch.mockResolvedValue(answer({ files: [files[2]] }));
  await draw();
  expect(said()).toContain('Nothing changed today.');
  mockFetch.mockResolvedValue(answer({ files: [] }));
  await redraw(false);
  await redraw(true);
  expect(said()).toContain('What changes while a Bot or tool works shows up here.');
});

test('it reads again each time the page comes to the front, never behind it', async () => {
  await draw();
  await redraw(false);
  expect(mockFetch).toHaveBeenCalledTimes(1);
  await redraw(true);
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

test('a picture opens and can be shared', async () => {
  await draw();
  mockFetch.mockResolvedValue(answer({ kind: 'image', mime: 'image/png', data: 'AAAA', path: 'out/banner.png', size: 3 }));
  await press('banner.png');
  expect(mockFetch).toHaveBeenLastCalledWith('/v1/files/read?environmentId=tool&root=0&path=out%2Fbanner.png&image=1');
  expect(tree.root.findByType('ShownPicture' as never).props.source).toEqual({ uri: 'data:image/png;base64,AAAA' });
  await press('Share');
  expect(mockShare).toHaveBeenCalledWith('banner.png', expect.objectContaining({ kind: 'image', data: 'AAAA' }));
});

test('what cannot be opened says why, with nothing to share; a browser has no Share', async () => {
  await draw();
  mockFetch.mockResolvedValue(answer({ kind: 'binary', path: 'out/banner.png', size: 3 }));
  await press('banner.png');
  expect(said()).toContain('This kind of file can’t be opened on the phone.');
  expect(said()).not.toContain('Share');
  mockCanShare = false;
  mockFetch.mockResolvedValue(answer({ kind: 'text', text: 'hello', path: 'out/summary.md', size: 5 }));
  await press('summary.md');
  expect(said()).toContain('hello');
  expect(said()).not.toContain('Share');
});

test('a refusal is told in the Gate’s words, and another PC starts empty', async () => {
  mockFetch.mockResolvedValue(answer({ error: { message: 'This phone may not open a shell.' } }, 403));
  await draw();
  expect(said()).toContain('This phone may not open a shell.');
  mockTools.scope = 'gw-b';
  mockFetch.mockReturnValue(new Promise(() => {}));
  await redraw();
  expect(said()).not.toContain('may not open');
});
