import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import CouncilScreen from '@/app/council';
import { useGateway } from '@/context/gateway-provider';
import { forgetCouncilPicks } from '@/components/tools/council-panel';
import type { PublicBot } from '@/lib/gateway/bots';
import { COUNCIL_OFFLINE_COPY } from '@/lib/gateway/council';

jest.mock('@/components/tools/bot-pick', () => ({ BotPick: 'BotPick' }));
jest.mock('@/components/tools/tool-controls', () => ({ BigButton: 'Button', FieldLabel: 'Text', field: {}, SHEET_PAD: 0 }));
jest.mock('@/components/tools/section-head', () => ({ QuietLink: 'Button' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/lib/stage/use-stage-hold', () => ({ useStageHold: () => ({}) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: jest.fn(), push: jest.fn() }) }));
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
jest.mock('@/components/chat/council-compare-view', () => ({
  CouncilCompareView: 'CouncilCompareView',
}));
jest.mock('@/context/gateway-provider', () => ({ useGateway: jest.fn() }));
// A key-value store the mocked ledger module really reads and writes, so a
// record kept by one mutation is still there for the next one.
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
// tokens.ts only needs Easing for Motion curves; reanimated's native worklet
// unpackers cannot load under jest-expo.
jest.mock('react-native-reanimated', () => ({
  Easing: {
    bezier: () => (value: number) => value,
    elastic: () => (value: number) => value,
  },
}));

const BUTTON = 'Button' as ElementType;
const TEXT = 'Text' as ElementType;
const SKELETON = 'Skeleton' as ElementType;
const EMPTY_STATE = 'EmptyState' as ElementType;

const scout: PublicBot = { id: 'scout', displayName: 'Scout', routable: true };
const night: PublicBot = { id: 'night', displayName: 'Night', routable: true };
const ada: PublicBot = { id: 'ada', displayName: 'ada', routable: true };

type Round = { replies: { botId: string; text: string }[]; errors?: { botId: string; error: string }[] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function answered(text: string): Round {
  return {
    replies: [
      { botId: 'scout', text: `${text} (Scout)` },
      { botId: 'night', text: `${text} (Night)` },
      { botId: 'ada', text: `${text} (ada)` },
    ],
  };
}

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

async function render(): Promise<void> {
  await act(async () => {
    renderer.update(createElement(CouncilScreen));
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

function labels(): string[] {
  return findAll(BUTTON).map((node) => String(node.props.label));
}

async function press(label: string): Promise<void> {
  await act(async () => {
    button(label).props.onPress();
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

describe('the roster read is a state machine, not a wipe', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    forgetCouncilPicks();
    mockStore = new Map<string, string>();
    state = {
      status: 'connected',
      hasGroupRooms: true,
      listBots: jest.fn().mockResolvedValue([scout, night, ada]),
      openBot: jest.fn().mockResolvedValue(true),
      requestSurface: jest.fn(),
      botGroups: {
        create: jest.fn().mockResolvedValue({ id: 'room-1', name: 'Council', memberIds: ['scout', 'night'] }),
        send: jest.fn().mockResolvedValue(answered('here')),
        deleteGroup: jest.fn().mockResolvedValue({ ok: true }),
      },
    };
    jest.mocked(useGateway).mockImplementation(() => state as unknown as ReturnType<typeof useGateway>);
  });

  afterEach(async () => {
    if (renderer) await act(async () => { renderer.unmount(); });
    jest.useRealTimers();
  });

  test('a screen opened while disconnected says so instead of showing skeletons', async () => {
    state.status = 'disconnected';
    await mount();
    await flush();

    expect(findAll(SKELETON)).toHaveLength(0);
    const offline = findAll(EMPTY_STATE);
    expect(offline).toHaveLength(1);
    expect(offline[0].props.description).toBe(COUNCIL_OFFLINE_COPY);
    expect(offline[0].props.title).toMatch(/not connected/i);
    expect(findAll('ErrorCard' as ElementType)).toHaveLength(0);
    expect(state.listBots).not.toHaveBeenCalled();
  });

  test('a connection that drops mid-read stops claiming to load a list it never asked for', async () => {
    const read = deferred<PublicBot[]>();
    state.listBots.mockReturnValue(read.promise);
    await mount();
    await flush();
    expect(findAll(SKELETON).length).toBeGreaterThan(0);

    state.status = 'disconnected';
    await render();
    expect(findAll(SKELETON)).toHaveLength(0);
    expect(findAll(EMPTY_STATE)[0].props.description).toBe(COUNCIL_OFFLINE_COPY);

    // Reconnecting reads again, and the roster lands.
    state.listBots.mockResolvedValue([scout, night]);
    state.status = 'connected';
    await render();
    await flush();
    // Nothing chosen yet, so the default Bot and the next one are picked.
    expect(picked()).toEqual(['Scout', 'Night']);
    expect(state.listBots).toHaveBeenCalledTimes(2);
  });

  test('a failed re-read keeps the chips, the selection, and says the refresh failed', async () => {
    await mount();
    await flush();
    // All three start picked; dropping one is the person's own choice.
    await select('ada');

    state.status = 'disconnected';
    await render();
    state.listBots.mockRejectedValue(new Error('refused'));
    state.status = 'connected';
    await render();
    await flush();

    expect(chips().map((chip) => chip.label)).toEqual(['Scout', 'Night', 'ada']);
    expect(picked()).toEqual(['Scout', 'Night']);
    expect(said()).toContain("Couldn't refresh the Bot list");
    expect(labels()).toContain('Retry');
    expect(findAll(EMPTY_STATE)).toHaveLength(0);

    // The retry reads again and a good roster replaces the stale one.
    state.listBots.mockResolvedValue([scout]);
    await press('Retry');
    await flush();
    expect(chips().map((chip) => chip.label)).toEqual(['Scout']);
    expect(picked()).toEqual(['Scout']);
  });

  test('a read that lands after a newer one cannot repaint over it', async () => {
    await mount();
    await flush();
    state.listBots.mockRejectedValueOnce(new Error('refused'));
    state.status = 'disconnected';
    await render();
    state.status = 'connected';
    await render();
    await flush();
    expect(said()).toContain("Couldn't refresh the Bot list");

    const slow = deferred<PublicBot[]>();
    state.listBots.mockReturnValue(slow.promise);
    await press('Retry');
    state.listBots.mockResolvedValue([ada]);
    state.status = 'disconnected';
    await render();
    state.status = 'connected';
    await render();
    await flush();
    expect(chips().map((chip) => chip.label)).toEqual(['ada']);

    await act(async () => { slow.resolve([scout, night, ada]); });
    await flush();
    expect(chips().map((chip) => chip.label)).toEqual(['ada']);
  });

  test('a first read with no roster behind it is still an honest failure', async () => {
    state.listBots.mockRejectedValue(new Error('refused'));
    await mount();
    await flush();

    expect(findAll(EMPTY_STATE)).toHaveLength(0);
    const failures = findAll('ErrorCard' as ElementType);
    expect(failures).toHaveLength(1);
    expect(failures[0].props.cause).toBe('refused');
  });
});
