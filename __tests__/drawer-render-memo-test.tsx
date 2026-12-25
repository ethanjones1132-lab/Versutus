import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { View } from 'react-native';

import { SideDrawerContent } from '@/components/nav/side-drawer-content';
import { BotRosterProvider } from '@/context/bot-roster-provider';
import type { PublicBot } from '@/lib/gateway/bots';
import type { ActivityRun } from '@/lib/gateway/runs';

// DRW-1/2/3: the drawer is mounted beside every screen for the life of the app,
// so every node below it was rebuilt on an OPEN_DRAWER and on every gateway
// update — two gradient canvases, the brand mark, three nav rows, up to six SVG
// avatars and the pulsing Gate footer, all of it landing while the slide
// animation is supposed to be starting. These count what actually renders, and
// pin what the drawer offers and in what order.

// The drawer's own chrome is irrelevant to what is being decided here.
jest.mock('react-native-reanimated', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_target, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  const easing = new Proxy(
    { bezier: () => (value: number) => value },
    {
      get: (target, key) =>
        key in target
          ? (target as unknown as Record<string | symbol, unknown>)[key]
          : () => (value: number) => value,
    },
  ) as Record<string, unknown>;
  return {
    default: { View: 'Animated.View', createAnimatedComponent: (component: unknown) => component },
    Easing: easing,
    useSharedValue: (value: unknown) => ({ value }),
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => false,
    withSpring: (value: unknown) => value,
    withTiming: (value: unknown) => value,
    withRepeat: (value: unknown) => value,
    cancelAnimation: () => undefined,
    View: 'Animated.View',
    Text: 'Animated.Text',
    ScrollView: 'Animated.ScrollView',
    createAnimatedComponent: (component: unknown) => component,
    runOnJS: (fn: unknown) => fn,
    FadeIn: { duration: chain, easing: chain, delay: chain },
    FadeInDown: { duration: chain, easing: chain, delay: chain },
    FadeOut: { duration: chain, easing: chain },
    Layout: { duration: chain, easing: chain },
    LinearTransition: { duration: chain, easing: chain },
    Keyframe: class {
      duration() {
        return this;
      }

      easing() {
        return this;
      }
    },
  };
});
// The real `router` singleton is module-level and never changes identity; a
// fresh object per call would make every `useCallback` in the drawer look
// unstable and hide what these tests are about.
jest.mock('expo-router', () => ({ useRouter: () => mockEnv.router }));
jest.mock('expo-router/drawer', () => ({
  DrawerContentScrollView: 'DrawerContentScrollView',
  useDrawerStatus: () => mockEnv.drawerStatus,
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@shopify/react-native-skia', () => ({
  Canvas: 'Canvas',
  Fill: 'Fill',
  Shader: 'Shader',
  Skia: {},
  Group: 'Group',
  Circle: 'Circle',
  Path: 'Path',
  LinearGradient: 'LinearGradient',
  SweepGradient: 'SweepGradient',
  useClock: () => 0,
  usePathValue: () => ({ current: null }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: () => Promise.resolve() } }));
jest.mock('@/lib/cache/swr-store', () => ({
  readCached: jest.fn(async () => null),
  writeCached: jest.fn(async () => undefined),
}));

/** `avatar` is the gems across the top; `row` is the chat cards' own, by Bot; `council` is Council's small picture. */
type Renders = { council: number; avatar: number; avatarByBot: Record<string, number>; row: Record<string, number>; dot: number };

/**
 * One Bot's avatar — the SVG figure the drawer draws per teammate — counted per
 * Bot so a presence change can be asked to move ONE row rather than all of them.
 */
jest.mock('@/components/chat/bot-avatar', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  return {
    BotAvatar: ({ botId, name, size }: { botId: string; name?: string; size?: number }) => {
      // A Bot's card of chats, first painted when the list arrives.
      if (size !== undefined && size < 40) {
        mockRenders.council += 1;
      } else if (size === 62) {
        mockRenders.row[botId] = (mockRenders.row[botId] ?? 0) + 1;
      } else {
        mockRenders.avatar += 1;
        mockRenders.avatarByBot[botId] = (mockRenders.avatarByBot[botId] ?? 0) + 1;
      }
      return react.createElement('BotAvatar', { botId, name, size });
    },
  };
});

/** The Gate footer's dot — the one node only the footer draws. */
jest.mock('@/components/connection-badge', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const actual = jest.requireActual('@/components/connection-badge') as Record<string, unknown>;
  return {
    ...actual,
    PulsingDot: ({ color, active }: { color: string; active: boolean }) => {
      mockRenders.dot += 1;
      return react.createElement('PulsingDot', { color, active });
    },
  };
});

let mockRenders: Renders;
let mockEnv: {
  router: { push: (...args: unknown[]) => void };
  push: jest.Mock;
  listBots: jest.Mock;
  openBot: jest.Mock;
  requestSurface: jest.Mock;
  clearBot: jest.Mock;
  closeDrawer: jest.Mock;
  drawerStatus: 'open' | 'closed';
  gateway: Record<string, unknown>;
};

jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockEnv.gateway }));

function bot(id: string): PublicBot {
  return { id, displayName: id, routable: true } as unknown as PublicBot;
}

function run(id: string, botId: string | undefined, status: ActivityRun['status']): ActivityRun {
  return { id, botId, status, prompt: id, startedAt: 0, events: [] };
}

const TEAM = [bot('forge'), bot('ledger')];

type StatePatch = { routes?: { name: string }[]; index?: number; history?: string[]; status?: string };

function drawProps(gatewayPatch: Record<string, unknown> = {}, statePatch: StatePatch = {}) {
  mockEnv.gateway = { ...mockEnv.gateway, ...gatewayPatch };
  mockEnv.drawerStatus = statePatch.status === 'open' || statePatch.status === 'opened' ? 'open' : 'closed';
  const routes = statePatch.routes ?? [{ name: 'chat' }];
  return {
    navigation: { closeDrawer: mockEnv.closeDrawer },
    state: {
      routes: routes.map((route) => ({ ...route, key: `${route.name}-key` })),
      index: statePatch.index ?? 0,
      key: 'drawer',
      routeNames: routes.map((route) => route.name),
      history: statePatch.history ?? ['chat'],
      status: statePatch.status ?? 'closed',
    },
    descriptors: {},
    route: { key: 'drawer' },
  };
}

const mockGroups = { list: async () => [] };

/** The drawer over the one shared roster, as the (tabs) layout mounts it. */
const drawer = (props: unknown) =>
  createElement(BotRosterProvider, null, createElement(SideDrawerContent, props as never));

async function settle(rounds = 4) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

let renderer: ReactTestRenderer | null = null;
// The read chats outlive a mount, so each test has a PC of its own.
let gates = 0;

beforeEach(() => {
  jest.useFakeTimers();
  mockRenders = { council: 0, avatar: 0, avatarByBot: {}, row: {}, dot: 0 };
  mockEnv = {
    router: { push: (...args: unknown[]) => mockEnv.push(...args) },
    push: jest.fn() as unknown as jest.Mock,
    listBots: jest.fn() as unknown as jest.Mock,
    openBot: jest.fn() as unknown as jest.Mock,
    requestSurface: jest.fn() as unknown as jest.Mock,
    clearBot: jest.fn() as unknown as jest.Mock,
    closeDrawer: jest.fn() as unknown as jest.Mock,
    drawerStatus: 'closed',
    gateway: {},
  };
  mockEnv.gateway = {
    status: 'connected',
    statusDetail: undefined,
    activeGateway: { id: `gate-${(gates += 1)}`, name: 'Studio' },
    gateways: [{ id: 'gate-1', name: 'Studio' }],
    settings: {},
    listBots: () => mockEnv.listBots(),
    openBot: (id: string) => mockEnv.openBot(id),
    requestSurface: (value: unknown) => mockEnv.requestSurface(value),
    clearBot: () => mockEnv.clearBot(),
    botGroups: mockGroups,
    pendingApprovals: [],
    activityRunsForActiveGateway: [run('r1', 'forge', 'running')],
    sessionList: [],
    backends: [],
    pendingQuestions: [],
    selectSession: async () => true,
    readScopedSessions: async (_gatewayId: string, scope: { botId?: string }) => [
      { id: `${scope.botId}-chat`, title: `${scope.botId} notes`, last_active: 1_000 },
    ],
    rememberedSessions: async () => undefined,
    deleteSessionById: async () => ({ ok: true }),
  };
  mockEnv.listBots.mockResolvedValue(TEAM);
});

afterEach(async () => {
  if (renderer) {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
  }
  jest.useRealTimers();
});

async function mount(gatewayPatch: Record<string, unknown> = {}, statePatch: StatePatch = {}) {
  await act(async () => {
    renderer = create(drawer(drawProps(gatewayPatch, statePatch)));
  });
  await settle();
}

/** Re-render the same mounted drawer, as a state move or a provider update is. */
async function redraw(gatewayPatch: Record<string, unknown> = {}, statePatch: StatePatch = {}) {
  await act(async () => {
    renderer?.update(drawer(drawProps(gatewayPatch, statePatch)));
  });
  await settle();
}

test('the closed drawer is hidden from accessibility and becomes available when opened', async () => {
  await mount();
  const root = renderer!.root.findByType(View);
  expect(root.props.accessibilityElementsHidden).toBe(true);
  expect(root.props.importantForAccessibility).toBe('no-hide-descendants');

  await redraw({}, { status: 'open' });
  expect(root.props.accessibilityElementsHidden).toBe(false);
  expect(root.props.importantForAccessibility).toBe('auto');
});

/** Everything the drawer put on screen, as one flat list of strings. */
function texts(root: ReactTestRenderer): string {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      out.push(node);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node && typeof node === 'object') {
      const children = (node as { children?: unknown }).children;
      if (children) walk(children);
    }
  };
  walk(root.toJSON());
  return out.join(' | ');
}

function rowWith(root: ReactTestRenderer, label: string) {
  const row = root.root
    .findAll((node) => typeof node.props?.accessibilityLabel === 'string')
    .filter((node) => node.props.accessibilityLabel === label || node.props.accessibilityLabel.startsWith(`${label},`));
  if (row.length === 0) throw new Error(`no row labelled "${label}"`);
  return row[row.length - 1];
}

describe('opening the drawer redraws nothing that did not change', () => {
  test('the gems, the chat rows and the PC line survive an OPEN_DRAWER', async () => {
    await mount();
    const before = { ...mockRenders, avatarByBot: { ...mockRenders.avatarByBot } };
    // The roster is painted, so there is something below to spare.
    expect(before.avatar).toBe(2);
    expect(before.dot).toBeGreaterThan(0);

    // Opening the drawer is a navigator state move and nothing else: the route
    // history grows and the drawer status flips, with the same gateway, the same
    // roster and the same runs behind it.
    await redraw(
      {},
      { history: ['chat', 'chat'], status: 'opened', routes: [{ name: 'chat' }], index: 0 },
    );

    expect(mockRenders.avatar).toBe(before.avatar);
    expect(mockRenders.dot).toBe(before.dot);
    expect(mockRenders.council).toBe(before.council);
    // ...and the drawer is still the same drawer.
    expect(texts(renderer!)).toContain('forge notes');
    expect(texts(renderer!)).toContain('forge');
    expect(texts(renderer!)).toContain('ledger');
  });

  test('a gateway update that moves nothing on screen redraws nothing', async () => {
    await mount();
    const before = { ...mockRenders, avatarByBot: { ...mockRenders.avatarByBot } };

    // A new provider value: a session list arrived, a run event landed and a
    // second run of the same Bot's joined the list. Presence is unchanged.
    await redraw({
      sessionList: [{ id: 's1', title: 'Morning run' }],
      activityRunsForActiveGateway: [
        run('r1', 'forge', 'running'),
        run('r2', 'forge', 'complete'),
      ],
    });

    expect(mockRenders.avatar).toBe(before.avatar);
    expect(rowWith(renderer!, 'Chat with forge').props.accessibilityLabel).toBe('Chat with forge, working');
  });

  test('a re-read that answers with the same roster repaints nothing', async () => {
    await mount();
    const before = { ...mockRenders.avatarByBot };

    // The roster read is throttled against the status ledger, so an outage is
    // what earns a second `/v1/bots`. The Gate answers with the list the drawer
    // is already showing — a fresh answer, but not new rows.
    await redraw({ status: 'disconnected' });
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    await settle();
    await redraw({ status: 'connected' });

    expect(mockEnv.listBots).toHaveBeenCalledTimes(2);
    // forge's row drops Working for the outage and takes it back, and no more.
    expect(mockRenders.avatarByBot.forge).toBe(before.forge + 2);
    expect(mockRenders.avatarByBot.ledger).toBe(before.ledger);
    expect(texts(renderer!)).toContain('forge');
  });
});

test('a list read again redraws no Bot’s chats that did not change', async () => {
  await mount();
  await redraw({}, { status: 'open' });
  const before = { ...mockRenders.row };
  expect(before.forge).toBeGreaterThan(0);

  // Closed and opened again after the freshness window: both lists are read
  // again and answer with new objects holding the same chats.
  await redraw();
  await act(async () => {
    jest.advanceTimersByTime(31_000);
  });
  await redraw({}, { status: 'open' });

  expect(mockRenders.row).toEqual(before);
});

describe('a change that IS visible still lands', () => {
  test('a presence change redraws the one teammate it is about', async () => {
    await mount();
    const before = { ...mockRenders.avatarByBot };
    // Both teammates are on screen: one paint each.
    expect(before.forge).toBe(before.ledger);
    expect(before.forge).toBeGreaterThan(0);

    // Forge moves from "working" to "needs you"; Ledger says nothing new.
    await redraw({
      activityRunsForActiveGateway: [run('r1', 'forge', 'waiting-approval')],
    });

    expect(mockRenders.avatarByBot.forge).toBe(before.forge + 1);
    expect(mockRenders.avatarByBot.ledger).toBe(before.ledger);
    // The row's own label says so too, for the screen reader.
    expect(rowWith(renderer!, 'Chat with forge').props.accessibilityLabel).toBe('Chat with forge, waiting on you');
  });

  test('a connection change redraws the footer', async () => {
    await mount();
    const before = mockRenders.dot;

    await redraw({ status: 'reconnecting' });

    expect(mockRenders.dot).toBe(before + 1);
    expect(texts(renderer!)).toContain('Reconnecting');
  });

  test('moving between tabs redraws none of it', async () => {
    await mount();
    const before = { ...mockRenders, avatarByBot: { ...mockRenders.avatarByBot } };

    await redraw({}, { routes: [{ name: 'chat' }, { name: 'activity' }], index: 1 });

    expect(mockRenders).toEqual(before);
  });
});

test('the drawer reads top to bottom: search, your Bots, your chats, the places, the PC, a new chat', async () => {
  await mount({
    pendingApprovals: [{ approvalId: 'a1', botId: 'ledger' }],
    activityRunsForActiveGateway: [run('r1', 'forge', 'waiting-approval')],
  }, { status: 'open' });
  const labels = renderer!.root
    .findAll((node) => (node.type as unknown) === 'View' && node.props.accessibilityRole === 'button')
    .map((node) => node.props.accessibilityLabel as string);
  expect(labels).toEqual([
    'Find a chat',
    'Chat with forge, waiting on you',
    'Chat with ledger, waiting on you',
    'All of forge’s chats',
    expect.stringMatching(/^forge notes, forge, /),
    'All of ledger’s chats',
    expect.stringMatching(/^ledger notes, ledger, /),
    'All chats',
    'Usage',
    'Routines',
    'Council',
    'Settings',
    'Gate status: Connected. Studio. Open Gate details.',
    'New chat',
  ]);
});
