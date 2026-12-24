import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { RunOutputSheet } from '@/components/tools/run-output-sheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mockFetch = jest.fn();
const mockButtons = [{ kind: 'command', name: 'Count', last: { runId: 'id', state: 'running' } }];
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => ({ gatewayFetch: mockFetch }) }));
jest.mock('@/context/tools-provider', () => ({
  useTools: () => ({ connected: true, buttons: mockButtons }),
}));
jest.mock('@/context/bot-roster-provider', () => ({ useBotRoster: () => ({ bots: [] }) }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => true }));
jest.mock('expo-router', () => ({ useRouter: () => ({}) }));
jest.mock('@/constants/tokens', () => ({ FontFamily: { mono: 'monospace' } }));
jest.mock('@/components/ui', () => ({ Text: 'Text', Button: 'Button', BaseSheet: 'BaseSheet' }));

let view: ReactTestRenderer;
const reply = (status: number, body: unknown) => ({ status, ok: status === 200, json: async () => body });
const page = (output: string, next: number, done = true) =>
  reply(200, {
    output,
    next,
    dropped: false,
    run: { runId: 'id', status: done ? 'done' : 'running', exitCode: done ? 0 : null },
  });
async function open() {
  await act(async () => {
    view = create(<RunOutputSheet runId="id" onClose={() => {}} />);
  });
}
beforeEach(() => {
  jest.useFakeTimers();
  mockFetch.mockReset();
});
afterEach(() => {
  act(() => view?.unmount());
  jest.useRealTimers();
});

test('opening output before the Gate receives the start request recovers by reading the same id', async () => {
  mockFetch.mockResolvedValueOnce(reply(404, {})).mockResolvedValueOnce(page('37', 2));
  await open();
  await act(async () => jest.advanceTimersByTimeAsync(1000));
  expect(mockFetch.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
    ['/v1/commands/runs/id?after=0', 'GET'],
    ['/v1/commands/runs/id?after=0', 'GET'],
  ]);
  expect(JSON.stringify(view.toJSON())).toContain('37');
});

test('trimming an accumulated stream on the phone warns even when both pages arrived intact', async () => {
  const size = 256 * 1024;
  mockFetch
    .mockResolvedValueOnce(page('a'.repeat(size), size, false))
    .mockResolvedValueOnce(page('b', size + 1));
  await open();
  await act(async () => jest.advanceTimersByTimeAsync(1000));
  expect(JSON.stringify(view.toJSON()).includes('Earlier output is no longer available.')).toBe(true);
  expect(mockFetch.mock.calls[1][0]).toBe(`/v1/commands/runs/id?after=${size}`);
});

test('a gap in the Gate buffer discards the disconnected prefix', async () => {
  mockFetch
    .mockResolvedValueOnce(page('old prefix', 10, false))
    .mockResolvedValueOnce(
      reply(200, { output: 'new suffix', next: 500000, dropped: true, run: { status: 'done', exitCode: 0 } }),
    );
  await open();
  await act(async () => jest.advanceTimersByTimeAsync(1000));
  const rendered = JSON.stringify(view.toJSON());
  expect(rendered).not.toContain('old prefix');
  expect(rendered).toContain('new suffix');
  expect(rendered).toContain('Earlier output is no longer available.');
});

test('a large stream renders only its latest lines and says some output is hidden', async () => {
  const text = Array.from({ length: 1200 }, (_, index) => `line-${index}`).join('\n') + '\nlast-line';
  mockFetch.mockResolvedValueOnce(page(text, text.length));
  await open();
  const rendered = JSON.stringify(view.toJSON());
  expect(rendered).toContain('last-line');
  expect(rendered).not.toContain('line-0\\n');
  expect(rendered).toContain('Showing the latest output only.');
});

test('a single huge line is capped by characters without cutting the end', async () => {
  const text = 'old-start-' + 'x'.repeat(40000) + '-tail';
  mockFetch.mockResolvedValueOnce(page(text, text.length));
  await open();
  const rendered = JSON.stringify(view.toJSON());
  expect(rendered).not.toContain('old-start-');
  expect(rendered).toContain('-tail');
  expect(rendered).toContain('Showing the latest output only.');
});
