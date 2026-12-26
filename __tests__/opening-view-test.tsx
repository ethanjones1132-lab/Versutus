/**
 * The opening: your default Bot alone in the light, a composer that already
 * works, and everything you do there belonging to one Bot on one Gate. The real
 * chat screen is rendered; only the provider and the native drawing stand in.
 */
import { createElement } from 'react';
import { BackHandler, Platform, StyleSheet } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ChatScreen } from '@/components/chat/chat-screen';
import { GatewayHttpError } from '@/lib/gateway/errors';
import { PcHealthProvider } from '@/context/pc-health-provider';
import { BotRosterProvider } from '@/context/bot-roster-provider';
import { resetBotHomeForTests, saveDefaultBot } from '@/lib/gateway/bot-home-store';
import type { PublicBot } from '@/lib/gateway/bots';
import type { AgentQuestion } from '@/lib/gateway/questions';

const mockRouter = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), setParams: jest.fn(), navigate: jest.fn() };
let mockCanCall = false;

jest.mock('@/components/avatar/stone-stage', () => ({ StoneStage: () => null }));
let mockTabBar: { botId?: string; onReselect?: () => void } = {};
jest.mock('@/components/nav/tab-bar', () => ({
  TabBar: (props: { botId?: string; onReselect?: () => void }) => {
    mockTabBar = props;
    return null;
  },
}));

// chat-screen pulls in the whole visual tree. None of it is what these tests
// are about, so the native seams are mocked and every stand-in is built INSIDE
// its factory (chat-screen is imported at the top of this file).
jest.mock('react-native-reanimated', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get: (_target, key) => (key === 'then' ? undefined : proxy),
      apply: () => proxy,
    });
    return proxy;
  };
  const easing = new Proxy({ bezier: () => (value: number) => value }, {
    get: (target, key) =>
      key in target
        ? (target as unknown as Record<string | symbol, unknown>)[key]
        : () => (value: number) => value,
  }) as Record<string, unknown>;
  const sharedBox = (value: unknown) => {
    const box = {
      value,
      get: () => box.value,
      set: (next: unknown) => {
        box.value = next;
      },
      modify: (modify: (current: unknown) => unknown) => {
        box.value = modify(box.value);
      },
      addListener: () => undefined,
      removeListener: () => undefined,
    };
    return box;
  };
  const known: Record<string, unknown> = {
    default: { View: 'Animated.View', createAnimatedComponent: (component: unknown) => component },
    Easing: easing,
    Extrapolation: { CLAMP: 'clamp', EXTEND: 'extend', IDENTITY: 'identity' },
    useSharedValue: (value: unknown) => sharedBox(value),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useDerivedValue: (factory: () => unknown) => sharedBox(factory()),
    useReducedMotion: () => false,
    View: 'Animated.View',
    Text: 'Animated.Text',
    ScrollView: 'Animated.ScrollView',
    createAnimatedComponent: (component: unknown) => component,
    runOnJS: (fn: unknown) => fn,
  };
  // Everything else the avatar/figure animations reach for is a chainable
  // no-op: this screen's behaviour under test is reads and surfaces, not the
  // Bot's blink.
  return new Proxy(known, { get: (target, key) => (key in target ? target[key as string] : chain()) });
});
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => true }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useFocusEffect: () => undefined,
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ dispatch: jest.fn(), setOptions: jest.fn() }),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@shopify/react-native-skia', () => ({
  Canvas: 'Canvas',
  Fill: 'Fill',
  Shader: 'Shader',
  Skia: {
    RuntimeEffect: { Make: jest.fn(() => ({ uniforms: {} })) },
    Paint: jest.fn(),
    Color: jest.fn(),
    Point: jest.fn(),
  },
  RuntimeEffect: { Make: jest.fn(() => ({ uniforms: {} })) },
  Paint: jest.fn(),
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
  SafeAreaView: 'SafeAreaView',
  SafeAreaProvider: 'SafeAreaProvider',
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  initialWindowMetrics: {
    frame: { x: 0, y: 0, width: 0, height: 0 },
    insets: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  withSafeAreaInsets: (component: unknown) => component,
}));
jest.mock('@/lib/haptics', () => ({
  haptics: { selection: () => Promise.resolve(), light: () => Promise.resolve(), success: () => Promise.resolve() },
}));
// The design primitives are host elements here: every runtime export of
// `@/components/ui` is a component, and the roster rules under test are in
// chat-screen and in the components it draws. The one that cannot load under
// jest is the iOS TextField (`@expo/ui`'s native state), which the roster's
// own search field reaches as soon as a Bot row exists.
jest.mock(
  '@/components/ui',
  () =>
    new Proxy(
      {},
      {
        get: (_target, key) => (typeof key === 'string' && key !== '__esModule' ? key : undefined),
      },
    ),
);

/** This device's own store, which the remembered roster is read from. */
let mockCache: Map<string, { value: unknown; savedAt: number }>;
/** Parks every `readCached` behind a promise the test releases. */
let mockCacheGate: Promise<void> | null = null;
jest.mock('@/lib/cache/swr-store', () => ({
  readCached: jest.fn(async (namespace: string, gatewayId: string, key: string) => {
    const entry = mockCache.get(`${namespace}:${gatewayId}:${key}`) ?? null;
    if (mockCacheGate) await mockCacheGate;
    return entry;
  }),
  writeCached: jest.fn(async (namespace: string, gatewayId: string, key: string, value: unknown) => {
    mockCache.set(`${namespace}:${gatewayId}:${key}`, { value, savedAt: Date.now() });
  }),
}));

type GatewayEnv = {
  gateway: Record<string, unknown>;
  listBots: jest.Mock;
  openBot: jest.Mock;
  createBot: jest.Mock;
  listGroups: jest.Mock;
  botGroups: Record<string, jest.Mock>;
};

const mockEnv: GatewayEnv = {
  gateway: {},
  listBots: jest.fn(),
  openBot: jest.fn(),
  createBot: jest.fn(),
  listGroups: jest.fn(),
  botGroups: {},
};

jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => mockEnv.gateway,
  useChatSurface: () => ({ messages: [], isSending: false, isCommandRunning: false }),
}));
jest.mock('@/context/handsfree-voice-provider', () => ({
  useHandsfreeVoice: () => ({ active: false, canStart: mockCanCall, end: jest.fn() }),
}));
jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({
    accent: '#fff',
    accentWarmMuted: '#fff',
    border: '#fff',
    background: '#fff',
    backgroundElevated: '#fff',
    backgroundRaised: '#fff',
    statusDisconnected: '#fff',
    stageGlass: '#fff',
    specular: '#fff',
    accentMuted: '#fff',
  }),
}));

const GATEWAY_A = { id: 'gw-a', name: 'Studio', model: 'm', modelLocks: [] };
const GATEWAY_B = { id: 'gw-b', name: 'Attic', model: 'm', modelLocks: [] };

function bot(id: string, displayName: string, more: Partial<PublicBot> = {}): PublicBot {
  return { id, displayName, routable: true, ...more };
}

/** The provider shape chat-screen reads. Built ONCE per test: the screen keys
 * several of its reads on `listBots`, so a fresh function identity on every
 * re-render would re-run those effects on a redraw that changed nothing. */
function gatewayEnv(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    activeGateway: GATEWAY_A,
    settings: {},
    routineRead: { jobs: [], status: 'unreported' },
    status: 'connected',
    statusDetail: undefined,
    connectionPhase: 'idle',
    probeMessage: undefined,
    lastError: undefined,
    clearLastError: jest.fn(),
    deviceId: 'device-1',
    pairingDetails: undefined,
    sendChatInput: jest.fn(),
    activeHello: undefined,
    reloadHistory: jest.fn(),
    retryAutoConnect: jest.fn(),
    retryCommand: jest.fn(),
    cancelCommand: jest.fn(),
    pendingConfirmation: undefined,
    confirmPendingAction: jest.fn(),
    cancelPendingConfirmation: jest.fn(),
    modelPicker: { mode: 'default', visible: false, agentId: undefined },
    openModelPicker: jest.fn(),
    closeModelPicker: jest.fn(),
    stopStreaming: jest.fn(),
    selectModel: jest.fn(),
    clearModelLock: jest.fn(),
    modelCatalog: [],
    modelCatalogError: undefined,
    modelCatalogLoaded: false,
    sessionSelector: { visible: false, loading: false, error: undefined },
    openSessionSelector: jest.fn(),
    closeSessionSelector: jest.fn(),
    selectSession: jest.fn(),
    sessionList: [],
    sessionListError: undefined,
    sessionListLoaded: false,
    sessionListHasOlder: false,
    loadingOlderSessions: false,
    loadOlderSessions: jest.fn(),
    currentSessionId: undefined,
    pendingRunApproval: undefined,
    resolveRunApproval: jest.fn(),
    recentCommands: [],
    commandTranscripts: [],
    historyLoading: false,
    hasMoreHistory: false,
    loadingEarlierHistory: false,
    loadEarlierMessages: jest.fn(),
    createNewSession: jest.fn(),
    deleteSessionById: jest.fn(),
    deleteLocalMessage: jest.fn(),
    disconnectGateway: jest.fn(),
    capabilitySnapshot: { methods: [], groups: [] },
    dynamicCommands: [],
    backends: [],
    selectedBackendId: undefined,
    selectBackend: jest.fn(),
    listBots: mockEnv.listBots,
    createBot: mockEnv.createBot,
    updateBot: jest.fn(),
    hasBotManagement: true,
    hasGroupRooms: true,
    openBot: mockEnv.openBot,
    clearBot: jest.fn(),
    botJobs: { list: jest.fn().mockResolvedValue([]), create: jest.fn(), pause: jest.fn() },
    botGroups: mockEnv.botGroups,
    selectedBotId: undefined,
    relatedWorkflows: [],
    gatewayRequest: jest.fn().mockResolvedValue({ sessions: [] }),
    requestedSurface: undefined,
    clearRequestedSurface: jest.fn(),
    requestedComposerFocus: undefined,
    clearRequestedComposerFocus: jest.fn(),
    requestedComposeRequest: undefined,
    clearRequestedComposeRequest: jest.fn(),
    ...patch,
  };
}

let renderer: ReactTestRenderer | null = null;

async function mount(patch: Record<string, unknown> = {}) {
  mockEnv.gateway = gatewayEnv(patch);
  await act(async () => {
    renderer = create(createElement(BotRosterProvider, null, createElement(PcHealthProvider, null, createElement(ChatScreen))));
  });
  await settle();
}

/** Re-render the SAME screen with a new provider shape, as a status or a
 * gateway switch does — the screen stays mounted across both. */
async function redraw(patch: Record<string, unknown>) {
  mockEnv.gateway = { ...mockEnv.gateway, ...patch };
  await act(async () => {
    renderer?.update(createElement(BotRosterProvider, null, createElement(PcHealthProvider, null, createElement(ChatScreen))));
  });
  await settle();
}

/** Let the microtask queue drain and the effects that follow it come due.
 *
 * The async timer advance is the point: React 19 parks follow-up work on
 * `queueMicrotask`, which jest's modern fake timers fake, so awaiting a bare
 * `Promise.resolve()` left timers sitting in the fake queue past this window —
 * the test then hung until its 20s timeout. `advanceTimersByTimeAsync` drains
 * the timers *and* the microtasks they queue, round after round. */
async function settle(rounds = 6, ms = 1) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }
}

async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
  await settle();
}

const WRITER = bot('writer', 'Writer', { description: 'Drafts and edits' });
const CODER = bot('coder', 'Coder', { description: 'Reads and writes code' });
const CLOSER = bot('closer', 'Closer');

function question(id: string, botId: string | undefined, text = 'Run the tests before I commit?'): AgentQuestion {
  return {
    questionId: id,
    sessionId: `s-${id}`,
    botId,
    title: '',
    prompts: [
      {
        key: 'k',
        header: '',
        text,
        mode: 'single',
        allowCustom: false,
        options: [
          { label: 'Run them', description: '' },
          { label: 'Skip', description: '' },
        ],
      },
    ],
  };
}

const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

const view = {
  texts: () => renderer!.root.findAll((node) => (node.type as unknown) === 'Text').map(textOf),
  says: (text: string) => view.texts().includes(text),
  bots: () => renderer!.root.findAll((node) => (node.type as unknown) === 'Animated.View' && node.props.testID === 'opening-bot'),
  composer: () =>
    renderer!.root.findAll((node) => (node.type as unknown) === 'TextField' && node.props.accessibilityLabel === 'Message input')[0],
  composerText: () => view.composer()?.props.value as string,
  button: (label: string | RegExp) =>
    renderer!.root.findAll(
      (node) =>
        ['PressableScale', 'Pressable'].includes(node.type as unknown as string) &&
        typeof node.props.accessibilityLabel === 'string' &&
        (typeof label === 'string' ? node.props.accessibilityLabel === label : label.test(node.props.accessibilityLabel)),
    )[0],
};

async function press(label: string | RegExp) {
  const target = view.button(label);
  if (!target) throw new Error(`No button ${String(label)}`);
  await act(async () => {
    target.props.onPress();
  });
  await settle();
}
async function type(text: string) {
  await act(async () => {
    view.composer()!.props.onChangeText(text);
  });
  await settle();
}
const pick = (name: string) => press(new RegExp(`^${name}, `));
async function reselectChat() {
  await act(async () => mockTabBar.onReselect?.());
  await settle();
}
async function open(bots: PublicBot[] = [WRITER, CODER, CLOSER], patch: Record<string, unknown> = {}) {
  mockEnv.listBots.mockResolvedValue(bots);
  await mount(patch);
  await advance(900);
}

const AsyncStorage = jest.requireMock('@react-native-async-storage/async-storage') as {
  clear: () => Promise<void>;
};

beforeEach(async () => {
  jest.useFakeTimers();
  mockCache = new Map();
  mockCacheGate = null;
  mockCanCall = false;
  mockTabBar = {};
  Object.values(mockRouter).forEach((fn) => fn.mockReset());
  await AsyncStorage.clear();
  resetBotHomeForTests();
  mockEnv.listBots.mockReset().mockResolvedValue([]);
  mockEnv.openBot.mockReset().mockResolvedValue(true);
  mockEnv.listGroups.mockReset().mockResolvedValue([]);
  mockEnv.botGroups = { list: jest.fn(() => Promise.resolve([])) };
});

afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
  });
  renderer = null;
  jest.useRealTimers();
});

describe('who is in frame', () => {
  test('the greeting has the whole line, so a tight measure cannot drop its last word', async () => {
    await open();
    const line = renderer!.root.findAll((node) => node.props.adjustsFontSizeToFit === true)[0];
    expect(StyleSheet.flatten(line.props.style)).toMatchObject({ alignSelf: 'stretch', textAlign: 'center' });
  });

  test('opens on the default Bot alone, with a composer', async () => {
    await saveDefaultBot('gw-a', 'writer');
    await open([CODER, WRITER, CLOSER]);

    expect(view.bots()).toHaveLength(1);
    expect(view.composer()!.props.placeholder).toBe('Message Writer');
    expect(view.says('Switch Bot')).toBe(true);
    expect(view.says('Studio · all 3 Bots ready')).toBe(true);
  });

  test('no stone is drawn until the Bots are known, so it never changes shape', async () => {
    await saveDefaultBot('gw-a', 'writer');
    let answer!: (bots: PublicBot[]) => void;
    mockEnv.listBots.mockReturnValue(new Promise<PublicBot[]>((resolve) => (answer = resolve)));
    await mount();
    await advance(900);
    expect(view.bots()).toHaveLength(0);
    await act(async () => answer([WRITER, CODER]));
    await settle();
    expect(view.bots()).toHaveLength(1);
    expect(view.composer()!.props.placeholder).toBe('Message Writer');
  });

  test('picking another Bot offers to make it the default, and Chat brings the default back', async () => {
    await open();
    expect(view.composer()!.props.placeholder).toBe('Message Writer');

    await pick('Coder');
    await advance(900);
    expect(view.composer()!.props.placeholder).toBe('Message Coder');
    expect(view.says('Make this my default')).toBe(true);
    expect(view.says('Reads and writes code')).toBe(true);
    expect(mockTabBar.botId).toBe('coder');
    expect(view.bots()).toHaveLength(1);

    await reselectChat();
    await advance(900);
    expect(view.composer()!.props.placeholder).toBe('Message Writer');
    expect(view.says('Make this my default')).toBe(false);
  });

  test('making it the default says so, and it stays', async () => {
    await open();
    await pick('Coder');
    await advance(900);
    await press('Make this my default');

    expect(view.says('Coder now opens first')).toBe(true);
    await advance(3_000);
    await reselectChat();
    expect(view.composer()!.props.placeholder).toBe('Message Coder');
  });

  test('no set-up Bot means Direct chat, never a blank screen', async () => {
    await open([]);

    expect(view.says('Direct chat')).toBe(true);
    expect(view.composer()).toBeTruthy();
    await press('Set up a Bot');
    expect(mockRouter.navigate).toHaveBeenCalledWith('/bots');
  });
});

describe('what you write here', () => {
  test('changing Gate clears the tray, the draft on screen and the Bot in frame', async () => {
    await open(undefined, { pendingQuestions: [question('q1', 'coder')] });
    await pick('Closer');
    await type('half a thought');
    expect(view.texts().some((text) => /waiting on you/.test(text))).toBe(true);

    mockEnv.listBots.mockResolvedValue([bot('scout', 'Scout')]);
    await redraw({ activeGateway: GATEWAY_B, pendingQuestions: [] });
    await advance(900);

    expect(view.texts().some((text) => /waiting on you/.test(text))).toBe(false);
    expect(view.composerText()).toBe('');
    expect(view.composer()!.props.placeholder).toBe('Message Scout');
  });

  test('each Bot keeps its own unsent words', async () => {
    await open();
    await type('for the writer');
    await pick('Coder');
    expect(view.composerText()).toBe('');
    await reselectChat();
    expect(view.composerText()).toBe('for the writer');
  });

  test('words typed before the Bots are known go to the one that steps in', async () => {
    let answer: (bots: PublicBot[]) => void = () => undefined;
    mockEnv.listBots.mockReturnValue(new Promise<PublicBot[]>((resolve) => (answer = resolve)));
    await mount();
    await type('early');
    expect(view.composerText()).toBe('early');

    await act(async () => answer([WRITER, CODER]));
    await advance(900);
    expect(view.composer()!.props.placeholder).toBe('Message Writer');
    expect(view.composerText()).toBe('early');
  });

  test('sending opens a new conversation with that Bot, then carries the words in', async () => {
    const sendChatInput = jest.fn().mockResolvedValue('sent');
    await open(undefined, { sendChatInput });
    await pick('Coder');
    await type('fix the build');
    await press('Send message');

    expect(mockEnv.openBot).toHaveBeenCalledWith('coder', { fresh: true });
    expect(sendChatInput).toHaveBeenCalledWith('fix the build', expect.objectContaining({ botId: 'coder' }));
    expect(view.bots()).toHaveLength(0);
    expect(view.composerText()).toBe('');
  });

  test('a conversation that will not open leaves everything where it was', async () => {
    mockEnv.openBot.mockResolvedValue(false);
    const sendChatInput = jest.fn();
    await open(undefined, { sendChatInput });
    await type('do not lose me');
    await press('Send message');

    expect(sendChatInput).not.toHaveBeenCalled();
    expect(view.composerText()).toBe('do not lose me');
    expect(view.bots()).toHaveLength(1);
    expect(view.texts().some((text) => /could not be opened/.test(text))).toBe(true);
  });

  test('words the conversation refused go back into its composer', async () => {
    const sendChatInput = jest.fn().mockResolvedValue('busy');
    await open(undefined, { sendChatInput });
    await type('try again');
    await press('Send message');
    await advance(200);

    expect(view.bots()).toHaveLength(0);
    expect(view.composerText()).toBe('try again');
  });

  test('offline, the message waits and the opening says so', async () => {
    const sendChatInput = jest.fn().mockResolvedValue('queued');
    await open(undefined, { sendChatInput });
    await redraw({ status: 'disconnected' });
    await type('later');
    await press(/^(Send|Queue) message$/);

    expect(mockEnv.openBot).not.toHaveBeenCalled();
    expect(view.composerText()).toBe('');
    expect(view.bots()).toHaveLength(1);
    expect(view.says('Kept on this phone. Writer gets it when Studio is back.')).toBe(true);
  });

  test('a shared text lands in the draft on screen and is not sent', async () => {
    const sendChatInput = jest.fn();
    const clearRequestedComposeRequest = jest.fn(() => {
      mockEnv.gateway = { ...mockEnv.gateway, requestedComposeRequest: undefined };
    });
    await open(undefined, { sendChatInput, clearRequestedComposeRequest });
    await redraw({ requestedComposeRequest: { text: 'look at this', gatewayId: 'gw-a' } });

    expect(view.composerText()).toBe('look at this');
    expect(clearRequestedComposeRequest).toHaveBeenCalled();
    expect(sendChatInput).not.toHaveBeenCalled();
  });
});

describe('what is waiting on you', () => {
  test('opening the question brings its Bot forward, and answering it brings the default back', async () => {
    const answerQuestion = jest.fn(async () => undefined);
    await open(undefined, { pendingQuestions: [question('q1', 'coder')], answerQuestion });
    expect(view.composer()!.props.placeholder).toBe('Message Writer');

    await press(/^Coder is waiting on you/);
    expect(view.composer()!.props.placeholder).toBe('Message Coder');
    await press('Run them');
    expect(answerQuestion).toHaveBeenCalledWith('q1', { k: 'Run them' });

    await redraw({ pendingQuestions: [] });
    expect(view.composer()!.props.placeholder).toBe('Message Writer');
  });

  test('a question with no Bot never moves one into frame', async () => {
    await open(undefined, { pendingQuestions: [question('q1', undefined)] });
    await press(/^An agent is waiting on you/);
    expect(view.composer()!.props.placeholder).toBe('Message Writer');
  });
});

describe('a call from here', () => {
  const os = Platform.OS;
  afterEach(() => {
    Platform.OS = os;
  });

  test('opens the Bot in frame first, then asks', async () => {
    Platform.OS = 'android';
    mockCanCall = true;
    await open();
    await pick('Coder');
    await press('Start a call with Coder');

    expect(mockEnv.openBot).toHaveBeenCalledWith('coder');
    expect(mockRouter.setParams).toHaveBeenCalledWith(expect.objectContaining({ call: '1', callBot: 'coder' }));
  });
});

test('Android back from a conversation returns here', async () => {
  const os = Platform.OS;
  Platform.OS = 'android';
  const listeners: ((event: never) => boolean | null | undefined)[] = [];
  const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.push(listener);
    return { remove: () => undefined };
  });
  try {
    await open(undefined, { sendChatInput: jest.fn().mockResolvedValue('sent') });
    await type('hello');
    await press('Send message');
    expect(view.bots()).toHaveLength(0);
    await act(async () => {
      expect(listeners.at(-1)!(undefined as never)).toBe(true);
    });
    await advance(900);
    expect(view.bots()).toHaveLength(1);
    expect(view.composer()!.props.placeholder).toBe('Message Writer');
  } finally {
    Platform.OS = os;
    spy.mockRestore();
  }
});

test('the Gate line is 44 dp to touch and drawn where it was', async () => {
  await saveDefaultBot('gw-a', 'writer');
  await open();
  const style = StyleSheet.flatten(
    renderer!.root.findAll((node) => node.props.accessibilityLabel === 'Studio · all 3 Bots ready')[0].props.style,
  ) as {
    paddingTop: number;
    marginTop: number;
  };
  // One line of callout is 20 dp, and the room above it is added to the touch only.
  expect(20 + style.paddingTop).toBeGreaterThanOrEqual(44);
  expect(style.marginTop + style.paddingTop).toBe(8);
});


test('a typed message is kept, not sent, while it is down', async () => {
  await open([WRITER, { ...CODER, runtime: 'codex' }], {
    pcAlerts: {
      readPcNow: async () => ({ hermes: [{ id: 'h', label: 'Hermes', state: 'down', due: 0, wontStart: false }], missed: new Map() }),
      readAlertSettings: async () => ({ hermes: true, failed: true, missed: true, finished: [], autoStart: false }),
    },
  });
  expect(view.button('Start Hermes')).toBeTruthy();
  expect(view.button('Use another Bot')).toBeTruthy();
  await type('save these words');
  expect(view.button('Send message')?.props.disabled).toBe(true);
  expect(view.composerText()).toBe('save these words');
  await press('Use another Bot');
  expect(view.button(/^Coder, /)).toBeTruthy();
  expect(view.button(/^Writer, /)).toBeUndefined();
  expect(mockEnv.openBot).not.toHaveBeenCalled();
});


test('a default Bot that is not on Hermes keeps its page, with one line: Hermes is down', async () => {
  await saveDefaultBot('gw-a', 'coder');
  await open([WRITER, { ...CODER, runtime: 'codex' }], {
    pcAlerts: {
      readPcNow: async () => ({ hermes: [{ id: 'h', label: 'Hermes', state: 'down', due: 0, wontStart: false }], missed: new Map() }),
      readAlertSettings: async () => ({ hermes: true, failed: true, missed: true, finished: [], autoStart: false }),
    },
  });
  expect(view.composer()!.props.placeholder).toBe('Message Coder');
  expect(view.says('Hermes is down')).toBe(true);
  expect(view.button('Start Hermes')).toBeUndefined();
});
test('with an old Gate the opening is unchanged', async () => {
  const readPcNow = jest.fn().mockRejectedValue(new GatewayHttpError('Not Found', 404));
  await saveDefaultBot('gw-a', 'writer');
  await open([WRITER, CODER], { pcAlerts: { readPcNow } });
  expect(view.composer()!.props.placeholder).toBe('Message Writer');
  expect(view.says('Studio · all 2 Bots ready')).toBe(true);
  expect(readPcNow).toHaveBeenCalledTimes(1);
});


test('the stopped words and both keys arrive before the roster', async () => {
  let answer!: (bots: PublicBot[]) => void;
  mockEnv.listBots.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  await mount({
    backends: [
      { id: 'h', label: 'Hermes', adapterId: 'hermes', kind: 'environment', state: 'stopped' },
      { id: 'cc', label: 'Claude Code', adapterId: 'claude-code', kind: 'environment', state: 'ready' },
      { id: 'cx', label: 'Codex', adapterId: 'codex', kind: 'environment', state: 'ready' },
    ],
    pcAlerts: {
      readPcNow: async () => ({ hermes: [{ id: 'h', label: 'Hermes', state: 'down', due: 2, wontStart: false }], missed: new Map() }),
      readAlertSettings: async () => ({ hermes: true, failed: true, missed: true, finished: [], autoStart: false }),
    },
  });
  expect(view.button('Start Hermes')).toBeTruthy();
  expect(view.button('Use another Bot')).toBeTruthy();
  expect(view.says('Claude Code and Codex are ready')).toBe(true);
  expect(view.bots()).toHaveLength(0);
  await act(async () => { answer([WRITER, { ...CODER, runtime: 'codex' }]); });
});
