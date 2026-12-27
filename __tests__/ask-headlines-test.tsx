/**
 * Task 8: the ask-for-a-headline card and its sheet.
 * Invented routine names only.
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { HEADLINE_ASK, AskHeadlinesCard, askNotNowKey } from '@/components/routines/ask-headlines';
import { keyValueStorage } from '@/lib/storage/key-value';
import type { RoutineItem } from '@/lib/routines/routine-list';

let mockRoutinesValue: Record<string, unknown> = {};
let mockGateway: Record<string, unknown> = {};

jest.mock('@/context/routines-provider', () => ({ useRoutines: () => mockRoutinesValue }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({
    background: '#0A0A0B',
    backgroundElevated: '#18181C',
    textPrimary: '#F5F7FA',
    textSecondary: '#9CA3AF',
    textTertiary: '#8A8F98',
    textInverse: '#0A0A0B',
    border: 'rgba(245, 247, 250, 0.08)',
    accent: '#8B7CFF',
    accentDeep: '#5A4BD1',
  }),
}));
jest.mock('@/constants/tokens', () => ({
  FontFamily: { serif: 'serif', serifItalic: 'serif-italic', sans: 'sans', sansSemiBold: 'sans-bold', mono: 'mono' },
}));
jest.mock('@/components/ui', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  return {
    BaseSheet: (props: Record<string, unknown>) => (props.visible
      ? React.createElement('BaseSheet', { title: props.title, note: props.note }, props.children, props.footer)
      : null),
    Button: (props: Record<string, unknown>) => React.createElement('Button', props),
    PressableScale: (props: Record<string, unknown>) => React.createElement('PressableScale', props, props.children),
    Text: (props: Record<string, unknown>) => React.createElement('Text', props, props.children),
  };
});
jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

const getItem = keyValueStorage.getItem as jest.Mock;
const setItem = keyValueStorage.setItem as jest.Mock;
let store: Record<string, string> = {};

function routine(id: string, name: string, overrides: Partial<RoutineItem> = {}): RoutineItem {
  return {
    key: `backend:hermes:${id}`,
    source: 'backend',
    id,
    name,
    paused: false,
    can: { run: true, pause: true, edit: true, addSteps: true, remove: true },
    when: { kind: 'cron', cron: '0 8 * * *' },
    backendId: 'hermes',
    scopeBotId: null,
    asks: false,
    ...overrides,
  };
}

function routines(): RoutineItem[] {
  return [
    routine('a', 'Harbor inventory check'),
    routine('b', 'Ledger pass'),
    routine('c', 'Garden report'),
    routine('d', 'Cellar count'),
    routine('paused', 'Paused one', { paused: true }),
    routine('already', 'Already asked', { asks: true }),
    routine('unknown', 'No declared answer', { asks: undefined }),
    {
      key: 'gate:workflow-1',
      source: 'gate',
      id: 'workflow-1',
      name: 'Lantern market pass',
      paused: false,
      can: { run: true, pause: true, edit: true, addSteps: true, remove: true },
      when: { kind: 'cron', cron: '0 9 * * *' },
      headline: true,
    },
  ];
}

function setup(extra: Record<string, unknown> = {}) {
  mockGateway = {
    activeGateway: { id: 'pc-a' },
    activeManifest: { endpoints: { results: '/v1/results' } },
  };
  mockRoutinesValue = {
    routines: routines(),
    askHeadlines: jest.fn(async (keys: string[]) => ({ changed: keys, failed: [] })),
    ...extra,
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount(node: React.ReactElement): Promise<ReactTestRenderer> {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(node);
  });
  await flush();
  return tree;
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'children' in node) {
    return textOf((node as { children?: unknown }).children);
  }
  return '';
}

function allText(tree: ReactTestRenderer): string {
  return tree.root.findAllByType('Text' as never).map((node) => textOf(node.children)).join('\n');
}

function card(tree: ReactTestRenderer) {
  return tree.root.findAllByType('PressableScale' as never)
    .find((node) => /Start with a headline/.test(String(node.props.accessibilityLabel)));
}

function button(tree: ReactTestRenderer, label: string) {
  return tree.root.findAllByType('Button' as never).find((node) => node.props.label === label);
}

beforeEach(() => {
  store = {};
  getItem.mockReset();
  setItem.mockReset();
  getItem.mockImplementation(async (key: string) => (key in store ? store[key] : null));
  setItem.mockImplementation(async (key: string, value: string) => {
    store[key] = value;
  });
  setup();
});

describe('Task 8 — the ask card', () => {
  test('counts Hermes routines that are not paused and do not ask; its sheet names them and shows the exact words', async () => {
    const tree = await mount(<AskHeadlinesCard />);
    expect(card(tree)).toBeDefined();
    expect(allText(tree)).toContain('4 routines');
    const press = card(tree)!;
    await act(async () => {
      press.props.onPress();
    });
    expect(tree.root.findAllByType('BaseSheet' as never)).toHaveLength(1);
    const shown = allText(tree);
    for (const name of ['Harbor inventory check', 'Ledger pass', 'Garden report', 'Cellar count']) {
      expect(shown).toContain(name);
    }
    for (const name of ['Paused one', 'Already asked', 'No declared answer', 'Lantern market pass']) {
      expect(shown).not.toContain(name);
    }
    expect(shown).toContain(HEADLINE_ASK);
    expect(HEADLINE_ASK).toBe(
      'Start your final answer with one line: "Headline: " and what you found or did, in plain words, under 90 characters. If you could not do the job, make that line "Could not do it: " and why. If there is nothing to report, answer the way you normally would.',
    );
    expect(button(tree, 'Add it to 4')).toBeDefined();
    expect(button(tree, 'Not now')).toBeDefined();
    act(() => tree.unmount());
  });

  test('is hidden when the Gate does not offer results', async () => {
    mockGateway = { activeGateway: { id: 'pc-a' }, activeManifest: { endpoints: {} } };
    const tree = await mount(<AskHeadlinesCard />);
    expect(card(tree)).toBeUndefined();
    act(() => tree.unmount());
  });

  test('Add it to 4 saves the eligible routines and hides the card', async () => {
    const askHeadlines = jest.fn(async (keys: string[]) => ({ changed: keys, failed: [] }));
    setup({ askHeadlines });
    const tree = await mount(<AskHeadlinesCard />);
    await act(async () => {
      card(tree)!.props.onPress();
    });
    await act(async () => {
      button(tree, 'Add it to 4')!.props.onPress();
      await Promise.resolve();
    });
    await flush();
    expect(askHeadlines).toHaveBeenCalledWith(
      ['backend:hermes:a', 'backend:hermes:b', 'backend:hermes:c', 'backend:hermes:d'],
      true,
    );
    expect(card(tree)).toBeUndefined();
    act(() => tree.unmount());
  });

  test('a part failure names the ones not changed', async () => {
    const askHeadlines = jest.fn(async () => ({
      changed: ['backend:hermes:a', 'backend:hermes:b'],
      failed: [
        { routine: 'backend:hermes:c', message: 'Hermes is not answering on this PC.' },
        { routine: 'backend:hermes:d', message: 'Hermes could not change that routine.' },
      ],
    }));
    setup({ askHeadlines });
    const tree = await mount(<AskHeadlinesCard />);
    await act(async () => {
      card(tree)!.props.onPress();
    });
    await act(async () => {
      button(tree, 'Add it to 4')!.props.onPress();
      await Promise.resolve();
    });
    await flush();
    const shown = allText(tree);
    expect(shown).toContain('Garden report');
    expect(shown).toContain('Cellar count');
    expect(shown).toContain('Couldn’t change');
    expect(shown).not.toContain('Harbor inventory check');
    expect(button(tree, 'Add it to 2')).toBeDefined();
    act(() => tree.unmount());
  });

  test('a save finishing on the previous PC leaves the new PC’s card alone', async () => {
    let finish!: (value: { changed: string[]; failed: [] }) => void;
    const save = new Promise<{ changed: string[]; failed: [] }>((resolve) => { finish = resolve; });
    setup({ askHeadlines: () => save });
    const tree = await mount(<AskHeadlinesCard />);
    await act(async () => card(tree)!.props.onPress());
    await act(async () => button(tree, 'Add it to 4')!.props.onPress());

    mockGateway = { ...mockGateway, activeGateway: { id: 'pc-b' } };
    await act(async () => tree.update(<AskHeadlinesCard />));
    await flush();
    await act(async () => finish({ changed: routines().slice(0, 4).map((item) => item.key), failed: [] }));

    expect(allText(tree)).toContain('4 routines');
    act(() => tree.unmount());
  });

  test('Not now hides the card on this phone for this PC until a new eligible routine appears', async () => {
    const first = await mount(<AskHeadlinesCard />);
    await act(async () => {
      card(first)!.props.onPress();
    });
    await act(async () => {
      button(first, 'Not now')!.props.onPress();
      await Promise.resolve();
    });
    await flush();
    expect(card(first)).toBeUndefined();
    expect(setItem).toHaveBeenCalled();
    expect(setItem.mock.calls[0]![0]).toBe(askNotNowKey('pc-a'));
    expect(setItem.mock.calls[0]![0]).toContain('pc-a');
    act(() => first.unmount());

    const again = await mount(<AskHeadlinesCard />);
    expect(card(again)).toBeUndefined();
    act(() => again.unmount());

    const newRoutine = routine('e', 'New shelf count');
    mockRoutinesValue = {
      routines: [...routines(), newRoutine],
      askHeadlines: jest.fn(async (keys: string[]) => ({ changed: keys, failed: [] })),
    };
    const withNew = await mount(<AskHeadlinesCard />);
    expect(card(withNew)).toBeDefined();
    expect(allText(withNew)).toContain('5 routines');
    act(() => withNew.unmount());

    mockGateway = {
      activeGateway: { id: 'pc-b' },
      activeManifest: { endpoints: { results: '/v1/results' } },
    };
    const otherPc = await mount(<AskHeadlinesCard />);
    expect(card(otherPc)).toBeDefined();
    act(() => otherPc.unmount());
  });
});
