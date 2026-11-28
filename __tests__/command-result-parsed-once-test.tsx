/**
 * VS-016 quality scan (2026-10-11): "Each command log is parsed twice"
 * (command-log-sheet.tsx:38 and command-result-view.tsx:19 both memoize
 * describeCommandResult on the same log).
 *
 * The sheet needs the parsed kind to pick its scroll host, so it now hands
 * that one parse down as the view's `model` prop. These tests pin both halves:
 * the live sheet forwards it, and CommandResultView skips parsing when it is
 * given one — a revert to two independent parses fails here.
 */

jest.mock('react-native-reanimated', () => ({
  Easing: {
    bezier: () => (value: number) => value,
    elastic: () => (value: number) => value,
  },
}));

import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

jest.mock('@/lib/terminal/json-tree', () => {
  const actual = jest.requireActual('@/lib/terminal/json-tree');
  return { ...actual, describeCommandResult: jest.fn(actual.describeCommandResult) };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => undefined) }));
jest.mock('@/lib/haptics', () => ({
  haptics: { light: jest.fn(async () => undefined), success: jest.fn(async () => undefined) },
}));
jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({
    accent: '#0af',
    accentWarm: '#fa0',
    textPrimary: '#fff',
    textSecondary: '#ccc',
    textTertiary: '#999',
    statusDisconnected: '#f66',
    statusDisconnectedMuted: '#511',
  }),
}));
jest.mock('@/components/ui', () => ({ Text: 'Text' }));

import { CommandResultView } from '@/components/terminal/command-result-view';

declare const __dirname: string;

const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

type JsonTreeModule = typeof import('@/lib/terminal/json-tree');

const jsonTree = jest.requireMock('@/lib/terminal/json-tree') as JsonTreeModule;
const actualJsonTree = jest.requireActual('@/lib/terminal/json-tree') as JsonTreeModule;
const describeSpy = jsonTree.describeCommandResult as unknown as jest.Mock;

const LOG = JSON.stringify({ sessions: [{ id: 'a' }, { id: 'b' }], total: 2 });

const mounted: ReactTestRenderer[] = [];

type CommandResultModel = ReturnType<JsonTreeModule['describeCommandResult']>;

function mountView(model?: CommandResultModel): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(CommandResultView, { log: LOG, model }));
  });
  mounted.push(renderer);
  return renderer;
}

afterEach(() => {
  for (const renderer of mounted.splice(0)) {
    act(() => renderer.unmount());
  }
  describeSpy.mockClear();
});

test('a host-supplied model means the view does not parse the log again', () => {
  const model = actualJsonTree.describeCommandResult(LOG);
  expect(model.kind).toBe('json');

  const renderer = mountView(model);
  expect(describeSpy).not.toHaveBeenCalled();
  expect(renderer.toJSON()).not.toBeNull();
});

test('without a model the view still parses once, so the sheet and the view share one shape', () => {
  mountView();
  expect(describeSpy).toHaveBeenCalledTimes(1);
});

test('the live output sheet parses once and forwards that model to the view', () => {
  const SEP = __dirname.includes('\\') ? '\\' : '/';
  const source = nodeFs
    .readFileSync(
      [__dirname, '..', 'src', 'components', 'terminal', 'command-log-sheet.tsx'].join(SEP),
      'utf8',
    )
    .replace(/\r\n/g, '\n');

  // One parse for the branch decision ...
  expect(source.match(/describeCommandResult\(log\)/g)?.length ?? 0).toBe(1);
  // ... handed to both CommandResultView renders, so neither parses again.
  expect(source.match(/<CommandResultView log=\{log\} model=\{model\} \/>/g)?.length ?? 0).toBe(2);
});
