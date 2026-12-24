import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import CouncilScreen from '@/app/council';
import { useGateway } from '@/context/gateway-provider';
import { forgetCouncilPicks } from '@/components/tools/council-panel';
import type { PublicBot } from '@/lib/gateway/bots';

jest.mock('@/components/tools/bot-pick', () => ({ BotPick: 'BotPick' }));
jest.mock('@/components/tools/tool-controls', () => ({ BigButton: 'Button', FieldLabel: 'Text', field: {}, SHEET_PAD: 0 }));
jest.mock('@/components/tools/section-head', () => ({ QuietLink: 'Button' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/lib/stage/use-stage-hold', () => ({ useStageHold: () => ({}) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const mockFetch = jest.fn(async (path: string, init?: RequestInit) => {
  const bot = init?.body && JSON.parse(String(init.body)).bot;
  return { ok: true, json: async () => ({ id: 's-' + bot, turnId: path.split('/').pop(), status: 'running' }) };
});
jest.mock('expo-router', () => ({
  useRouter: () => ({ navigate: jest.fn(), push: jest.fn(), back: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/components/ui', () => ({
  Screen: 'Screen',
  Card: 'Card',
  Chip: 'Chip',
  Button: 'Button',
  Text: 'Text',
  TextField: 'TextField',
  Skeleton: 'Skeleton',
  EmptyState: 'EmptyState',
  ErrorCard: 'ErrorCard',
  AppHeader: 'AppHeader',
  PageTitle: 'PageTitle',
  PressableScale: 'PressableScale',
  Icon: 'Icon',
}));
jest.mock('@/context/gateway-provider', () => ({ useGateway: jest.fn() }));
// tokens.ts only needs Easing for its motion curves; reanimated's native
// worklet unpackers cannot load under jest-expo.
jest.mock('react-native-reanimated', () => ({
  Easing: {
    bezier: () => (value: number) => value,
    elastic: () => (value: number) => value,
  },
}));
// A real key-value map so the transient-room ledger the screen writes behaves
// as it does on device (read-back included) rather than as a bare stub.
let mockStore = new Map<string, string>();

jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStore.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      mockStore.delete(key);
    }),
  },
}));
const BUTTON = 'Button' as ElementType;
const TEXT = 'Text' as ElementType;
const TEXT_FIELD = 'TextField' as ElementType;

const scout: PublicBot = { id: 'scout', displayName: 'Scout', routable: true };
const night: PublicBot = { id: 'night', displayName: 'Night', routable: true };
const ada: PublicBot = { id: 'ada', displayName: 'ada', routable: true };

let state: {
  status: string;
  hasGroupRooms: boolean;
  listBots: jest.Mock<Promise<PublicBot[]>, []>;
  openBot: jest.Mock<Promise<boolean>, [string]>;
  requestSurface: jest.Mock;
  botGroups: { create: jest.Mock; send: jest.Mock; deleteGroup: jest.Mock };
};

let renderer: ReactTestRenderer;

async function mount(): Promise<void> {
  await act(async () => {
    renderer = create(createElement(CouncilScreen));
  });
}

async function flush(ms = 0): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function findAll(type: ElementType): ReactTestInstance[] {
  return renderer.root.findAll((node) => node.type === type);
}

function button(label: string): ReactTestInstance {
  return findAll(BUTTON).find((node) => node.props.label === label) as ReactTestInstance;
}

async function press(label: string): Promise<void> {
  await act(async () => {
    button(label).props.onPress();
  });
}

async function typePrompt(text: string): Promise<void> {
  await act(async () => {
    findAll(TEXT_FIELD)[0].props.onChangeText(text);
  });
}

function pickRow(): ReactTestInstance | undefined {
  return renderer.root.findAll((node) => node.type === ('BotPick' as ElementType))[0];
}

function chips(): { label: string; selected: boolean; disabled: boolean }[] {
  const row = pickRow();
  if (!row) return [];
  return row.props.bots.map((bot: PublicBot) => ({
    label: bot.displayName,
    selected: row.props.selected.includes(bot.id),
    disabled: row.props.disabled(bot.id),
  }));
}

/** The press the tile row would make for this Bot, as rendered now. */
function chipPress(label: string): () => void {
  const row = pickRow()!;
  const id = row.props.bots.find((bot: PublicBot) => bot.displayName === label).id;
  const press = row.props.onPress;
  return () => press(id);
}

function picked(): string[] {
  return chips().filter((entry) => entry.selected).map((entry) => entry.label);
}

async function select(label: string): Promise<void> {
  await act(async () => {
    chipPress(label)();
  });
}

function stringsIn(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(stringsIn);
  if (node && typeof node === 'object' && 'children' in node) {
    return stringsIn((node as { children: unknown }).children);
  }
  return [];
}

function said(): string[] {
  return findAll(TEXT).flatMap((node) => stringsIn(node.props.children));
}

async function readyToCompare(labels: string[] = ['Scout', 'Night', 'ada']): Promise<void> {
  await mount();
  await flush();
  // With nothing chosen yet, all three are already picked.
  expect(picked()).toEqual(labels);
  await typePrompt('Compare notes.');
}


beforeEach(() => {
  jest.useFakeTimers();
    forgetCouncilPicks();
  mockStore = new Map();
  mockFetch.mockClear();
  state = { status:'connected', listBots:jest.fn().mockResolvedValue([scout,night,ada]), hasGroupRooms:true, openBot:jest.fn(), requestSurface:jest.fn(), botGroups:{create:jest.fn(),send:jest.fn(),deleteGroup:jest.fn()} };
  jest.mocked(useGateway).mockImplementation(() => ({ ...state, activeGateway:{id:'a'}, activeManifest:{endpoints:{bots:'b',sessions:'s',turns:'t'}}, gatewayFetch:mockFetch }) as unknown as ReturnType<typeof useGateway>);
});
afterEach(async () => {
  await act(async () => renderer.unmount());
  jest.useRealTimers();
});
test('one refusal leaves the other slots running beyond two minutes', async () => {
  mockFetch.mockRejectedValueOnce(new Error('Scout is starting'));
  await readyToCompare();
  await press('Ask 3 Bots');
  await flush(121000);
  expect(said()).toContain('Scout is starting');
  expect(said().filter(s => s === 'Thinking…')).toHaveLength(2);
  expect(state.botGroups.create).not.toHaveBeenCalled();
  await press('Stop');
  expect(said().filter(s => s === 'Stopped')).toHaveLength(2);
});
test('a failed durable write blocks every send', async () => {
  await readyToCompare();
  jest.mocked(jest.requireMock('@/lib/storage/key-value').keyValueStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
  await press('Ask 3 Bots');
  expect(mockFetch.mock.calls.filter(([path]) => path === '/v1/sessions')).toHaveLength(0);
  expect(said()).toContain('disk full');
});

test('an answered round leads with Sum it up until the question or picks change, and the summary comes first', async () => {
  mockFetch.mockImplementation((async (path: string, init?: RequestInit) => {
    const bot = init?.body && JSON.parse(String(init.body)).bot;
    const turnId = path.split('/').pop();
    return { ok: true, json: async () => ({ id: 's-' + bot, turnId, status: 'done', text: 'Answer', finishedAt: 1 }) };
  }) as unknown as Parameters<typeof mockFetch.mockImplementation>[0]);
  await readyToCompare();
  await press('Ask 3 Bots');
  await flush(2500);
  await flush(2500);
  const actions = () => findAll(BUTTON).map((node) => String(node.props.label)).filter((label) => /^(Ask|Sum|Stop)/.test(label));
  expect(actions()).toEqual(['Sum it up for me']);
  await typePrompt('Something else');
  expect(actions()).toEqual(['Ask 3 Bots']);
  await typePrompt('Compare notes.');
  await select('ada');
  expect(actions()).toEqual(['Ask 2 Bots']);
  await select('ada');
  await press('Sum it up for me');
  await flush(2500);
  await flush(2500);
  expect(actions()).toEqual([]);
  const titles = said().filter((text) => /^(Summary|Scout$)/.test(text));
  expect(titles[0]).toBe('Summary · Scout');

  // Opened again, the field holds the saved round's question.
  await act(async () => renderer.unmount());
  forgetCouncilPicks();
  await mount();
  await flush();
  expect(findAll(TEXT_FIELD)[0].props.value).toBe('Compare notes.');
  expect(actions()).toEqual([]);
});

test('a Council closed just after Ask and reopened still shows the same live round', async () => {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  mockFetch.mockImplementation((async (path: string, init?: RequestInit) => {
    if (path === '/v1/sessions') await gate;
    const bot = init?.body && JSON.parse(String(init.body)).bot;
    if (path.startsWith('/v1/turns/')) return { ok: false, status: 404 };
    return { ok: true, json: async () => ({ id: 's-' + bot, turnId: path.split('/').pop(), status: 'running' }) };
  }) as unknown as Parameters<typeof mockFetch.mockImplementation>[0]);
  await readyToCompare();
  await press('Ask 3 Bots');
  await act(async () => renderer.unmount());
  await mount();
  await flush(2500);
  expect(said().filter((s) => s === 'Thinking…')).toHaveLength(3);
  expect(said()).not.toContain('The Gate could not find this answer.');
  await act(async () => { open(); });
  await flush();
  expect(said()).not.toContain('The Gate could not find this answer.');
});

test('one failed save does not block the saves that follow', async () => {
  await readyToCompare();
  jest.mocked(jest.requireMock('@/lib/storage/key-value').keyValueStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
  await press('Ask 3 Bots');
  expect(said()).toContain('disk full');
  await press('Ask 3 Bots');
  expect(said().filter((s) => s === 'Thinking…')).toHaveLength(3);
});
