// The chat screen's scrolling: a sent message rises and room is kept under it,
// your scroll always wins, and the way down says what is below.

jest.mock('@/components/chat/reply/reply-view', () => ({ ReplyView: 'ReplyView' }));
jest.mock('@/components/chat/reply/reply-figure', () => ({ BotFigureAt: 'BotFigureAt' }));
jest.mock('@/components/chat/bot-chats-sheet', () => ({ BotChatsSheet: 'BotChatsSheet' }));

import { createElement, type ElementType, type ReactNode } from 'react';

jest.mock('@/components/nav/tab-bar', () => ({ TabBar: () => null }));
jest.mock('@/components/opening/opening-view', () => ({ OpeningView: () => null }));
jest.mock('@/components/opening/stone-travel', () => ({ StoneTravel: () => null }));
jest.mock('@/components/opening/switch-bot-sheet', () => ({ SwitchBotSheet: () => null }));
jest.mock('react-native-reanimated', () => {
  const chain = {
    duration: () => chain,
    easing: () => chain,
    delay: () => chain,
    withInitialValues: () => chain,
    springify: () => chain,
  };
  const Keyframe = function KeyframeStub() {
    return chain;
  } as unknown as new () => unknown;
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    Keyframe,
    Easing: {
      bezier: () => (value: number) => value,
      elastic: () => (value: number) => value,
      cubic: (value: number) => value,
      ease: (value: number) => value,
      inOut: (fn: unknown) => fn,
      out: (fn: unknown) => fn,
      linear: (value: number) => value,
    },
    FadeIn: chain,
    FadeInDown: chain,
    FadeOut: chain,
    FadeOutDown: chain,
    Layout: chain,
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: unknown) => ({ value }),
    useDerivedValue: (compute: () => number) => compute(),
    withRepeat: () => undefined,
    withTiming: () => undefined,
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0, top: 0, left: 0, right: 0 }),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
/** Focus effects the screen registered, so a test can run the focus reads. */
const focusEffects: (() => unknown)[] = [];
/** The route params the screen reads; a `versutus://call` link sets `call: '1'`. */
let mockRouteParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useFocusEffect: (effect: () => unknown) => {
    focusEffects.push(effect);
  },
  useIsFocused: () => true,
  useLocalSearchParams: () => mockRouteParams,
  useNavigation: () => ({ dispatch: jest.fn() }),
}));
jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({
    accent: '#0af',
    accentMuted: '#00f2',
    backgroundInset: '#111',
    backgroundElevated: '#111',
    border: '#333',
    borderSubtle: '#222',
    textPrimary: '#fff',
    textTertiary: '#777',
    statusConnected: '#0f0',
  }),
}));
jest.mock('@/lib/motion/ambient-parallax', () => ({
  useAmbientParallaxScroll: () => ({ parallaxY: { value: 0 }, onScroll: jest.fn() }),
}));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: 'violet' }) }));
const mockDeviceSpeech = { voices: [{ identifier: 'en-GB-Samantha' }] as unknown[] };
jest.mock('@/lib/voice/speech', () => ({
  availableVoices: jest.fn(async () => mockDeviceSpeech.voices),
  speechAvailableFrom: () => mockDeviceSpeech.voices.length > 0,
  speakReply: jest.fn(async () => undefined),
  stopSpeech: jest.fn(async () => undefined),
}));
jest.mock('@/lib/notifications/push-registration', () => ({
  pushDeviceParams: jest.fn(async () => ({ platform: 'android' })),
}));
jest.mock('@/lib/notifications/routine-sync', () => ({
  cancelRoutineNotification: jest.fn(async () => undefined),
  rearmRoutineNotifications: jest.fn(async () => undefined),
  syncRoutineNotification: jest.fn(async () => undefined),
}));
jest.mock('@/lib/gateway/session-analytics', () => ({
  ...jest.requireActual('@/lib/gateway/session-analytics'),
  readBotSpend: jest.fn(async () => null),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}));
jest.mock('@/lib/haptics', () => ({
  haptics: { light: jest.fn(async () => undefined), success: jest.fn(async () => undefined) },
}));

// The kit primitives: host components that keep their props verbatim, so a test
// can read what the screen handed them.
jest.mock('@/components/ui', () => ({
  Badge: 'Badge',
  Button: 'Button',
  Card: 'Card',
  EmptyState: 'EmptyState',
  ErrorCard: 'ErrorCard',
  Icon: 'Icon',
  PageTitle: 'PageTitle',
  PressableScale: 'PressableScale',
  Screen: 'Screen',
  SectionHeader: 'SectionHeader',
  Skeleton: 'Skeleton',
  Text: 'Text',
  TextField: 'TextField',
}));

// The screen's own children: stand-ins whose props ARE the screen's output.
const passthrough = (name: string) => {
  const Host = ({ children }: { children?: ReactNode }) => children ?? null;
  Host.displayName = name;
  return Host;
};
jest.mock('@/components/chat/chat-composer', () => ({ ChatComposer: 'ChatComposer' }));
jest.mock('@/components/chat/chat-header', () => ({ ChatHeader: 'ChatHeader' }));
jest.mock('@/components/chat/message-bubble', () => ({ MessageBubble: 'MessageBubble' }));
jest.mock('@/components/chat/bot-chrome', () => ({ BotChrome: 'BotChrome' }));
jest.mock('@/components/chat/bot-panel-sheet', () => ({ BotPanelSheet: passthrough('BotPanelSheet') }));
jest.mock('@/components/chat/handsfree-call-sheet', () => ({ HandsfreeCallSheet: 'HandsfreeCallSheet' }));
jest.mock('@/components/chat/chat-overflow-sheet', () => ({ ChatOverflowSheet: 'ChatOverflowSheet' }));
jest.mock('@/components/chat/thread-config-sheet', () => ({
  ThreadConfigSheet: 'ThreadConfigSheet',
}));
jest.mock('@/components/chat/new-agent-sheet', () => ({ NewAgentSheet: 'NewAgentSheet' }));
jest.mock('@/components/chat/approval-sheet', () => ({ ApprovalSheet: 'ApprovalSheet' }));
jest.mock('@/components/chat/bot-detail-sheet', () => ({ BotDetailSheet: 'BotDetailSheet' }));
jest.mock('@/components/chat/create-group-sheet', () => ({ CreateGroupSheet: 'CreateGroupSheet' }));
jest.mock('@/components/chat/group-room-action-sheet', () => ({
  GroupRoomActionSheet: 'GroupRoomActionSheet',
}));
jest.mock('@/components/chat/message-actions-sheet', () => ({
  MessageActionsSheet: 'MessageActionsSheet',
}));
jest.mock('@/components/chat/pairing-sheet', () => ({ PairingSheet: 'PairingSheet' }));
jest.mock('@/components/chat/confirmation-sheet', () => ({ ConfirmationSheet: 'ConfirmationSheet' }));
jest.mock('@/components/chat/slash-command-palette', () => ({
  SlashCommandPalette: 'SlashCommandPalette',
}));
jest.mock('@/components/chat/thread-spend-glance', () => ({ ThreadSpendGlance: 'ThreadSpendGlance' }));
jest.mock('@/components/chat/skills-pane', () => ({ SkillsPane: 'SkillsPane' }));
jest.mock('@/components/chat/tools-pane', () => ({ ToolsPane: 'ToolsPane' }));
jest.mock('@/components/chat/routines-pane', () => ({ RoutinesPane: 'RoutinesPane' }));
jest.mock('@/components/chat/day-divider', () => ({ DayDivider: 'DayDivider' }));
jest.mock('@/components/chat/chat-empty-state', () => ({ ChatEmptyState: 'ChatEmptyState' }));
jest.mock('@/components/chat/thread-welcome', () => ({ ThreadWelcome: 'ThreadWelcome' }));
jest.mock('@/components/avatar/look-studio-sheet', () => ({ LookStudioSheet: 'LookStudioSheet' }));
jest.mock('@/components/chat/group-room-view', () => ({ GroupRoomView: 'GroupRoomView' }));
jest.mock('@/lib/diagnostics/failure-log', () => ({
  recordFailure: jest.fn(),
  loadFailures: jest.fn(async () => []),
}));

const mockGateway: Record<string, unknown> = {};
const mockSurface = { messages: [] as unknown[], isSending: false, isCommandRunning: false };

jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => mockGateway,
  useChatSurface: () => mockSurface,
}));
jest.mock('@/context/handsfree-voice-provider', () => ({
  useHandsfreeVoice: () => ({
    active: false,
    canStart: true,
    start: jest.fn(),
    end: jest.fn(),
    startBlocker: undefined,
    callsEnded: 0,
    lastEndReason: undefined,
  }),
}));

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { FlatList, Platform } from 'react-native';

import { BotSheets } from '@/components/bots/bot-sheets';
import { ChatScreen } from '@/components/chat/chat-screen';
import { BotRosterProvider } from '@/context/bot-roster-provider';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import { haptics } from '@/lib/haptics';
import { MAX_CHAT_ATTACHMENT_CHARS } from '@/lib/gateway/chat-parts';
import { VOICE_PREFERENCES_STORAGE_KEY } from '@/lib/voice/voice-preferences';
import { saveAppSettings } from '@/lib/settings/app-settings';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ChatMessage } from '@/lib/gateway/types';

const COMPOSER = 'ChatComposer' as ElementType;
const HEADER = 'ChatHeader' as ElementType;
const BUBBLE = 'MessageBubble' as ElementType;
const OVERFLOW = 'ChatOverflowSheet' as ElementType;
const BOT_CHROME = 'BotChrome' as ElementType;
const CALL_SHEET = 'HandsfreeCallSheet' as ElementType;
const ERROR_CARD = 'ErrorCard' as ElementType;

const GATEWAY = { id: 'gw-1', name: 'Home PC', url: 'http://gate.test', kind: 'hermes', model: 'vision-1' };

function reset(patch: Record<string, unknown> = {}): void {
  Object.assign(mockGateway, {
    activeGateway: GATEWAY,
    settings: { pcName: 'Home PC' },
    status: 'connected',
    statusDetail: undefined,
    connectionPhase: 'connected',
    probeMessage: undefined,
    lastError: null,
    clearLastError: jest.fn(),
    deviceId: 'dev-1',
    pairingDetails: null,
    sendChatInput: jest.fn(async () => 'sent' as string),
    activeHello: null,
    reloadHistory: jest.fn(async () => undefined),
    retryAutoConnect: jest.fn(async () => undefined),
    retryCommand: jest.fn(),
    cancelCommand: jest.fn(),
    pendingConfirmation: null,
    confirmPendingAction: jest.fn(),
    cancelPendingConfirmation: jest.fn(),
    modelPicker: { visible: false },
    openModelPicker: jest.fn(),
    closeModelPicker: jest.fn(),
    stopStreaming: jest.fn(),
    selectModel: jest.fn(),
    clearModelLock: jest.fn(),
    // A gateway whose send model DECLARES image input: the attach control is
    // offered on the strength of this catalogue entry, so the photo cases below
    // are the ones an operator with a vision model is in.
    routineRead: { jobs: [], status: 'unreported' },
    modelCatalog: [{ id: 'vision-1', capabilities: ['image'] }] as unknown[],
    modelCatalogError: undefined,
    modelCatalogLoaded: false,
    sessionSelector: { visible: false },
    openSessionSelector: jest.fn(),
    closeSessionSelector: jest.fn(),
    selectSession: jest.fn(),
    sessionList: [],
    sessionListError: undefined,
    sessionListLoaded: true,
    sessionListHasOlder: false,
    loadingOlderSessions: false,
    loadOlderSessions: jest.fn(),
    currentSessionId: 'sess-1',
    pendingRunApproval: null,
    resolveRunApproval: jest.fn(),
    recentCommands: [],
    historyLoading: false,
    hasMoreHistory: false,
    loadingEarlierHistory: false,
    loadEarlierMessages: jest.fn(),
    createNewSession: jest.fn(),
    deleteSessionById: jest.fn(),
    deleteLocalMessage: jest.fn(),
    disconnectGateway: jest.fn(),
    capabilitySnapshot: { status: 'fresh', groups: [], methods: {} },
    dynamicCommands: [],
    backends: [],
    selectedBackendId: undefined,
    selectBackend: jest.fn(),
    listBots: jest.fn(async () => []),
    createBot: jest.fn(),
    updateBot: jest.fn(),
    hasBotManagement: false,
    hasGroupRooms: false,
    openBot: jest.fn(async () => true),
    clearBot: jest.fn(),
    botJobs: { available: false, list: jest.fn(async () => []) },
    botGroups: { available: false, list: jest.fn(async () => []) },
    selectedBotId: undefined,
    relatedWorkflows: [],
    gatewayRequest: jest.fn(async () => ({})),
    requestedSurface: null,
    clearRequestedSurface: jest.fn(),
    requestedComposerFocus: null,
    clearRequestedComposerFocus: jest.fn(),
    requestedComposeRequest: null,
    clearRequestedComposeRequest: jest.fn(),
    ...patch,
  });
  mockSurface.messages = [];
  mockSurface.isSending = false;
  mockSurface.isCommandRunning = false;
}

function userMessage(text: string): ChatMessage {
  return { id: `m-${text}`, role: 'user', text, timestamp: 1 } as ChatMessage;
}

let renderer: ReactTestRenderer;
/** Every host/composite ref the tree was given, in the order React created them. */
const refMocks: Record<string, unknown>[] = [];

/** The object behind the transcript list's own ref. */
function listRefMock(): { scrollToEnd: jest.Mock } {
  // The list the screen holds by ref is this instance, so the scroll command it
  // issues is this method: recorded here rather than on the prototype.
  const list = find(FlatList).instance as unknown as { scrollToEnd?: unknown } | null;
  if (!list) throw new Error('the transcript list has no ref');
  const recorder = jest.fn();
  list.scrollToEnd = recorder;
  return { scrollToEnd: recorder };
}

async function settle(rounds = 6, ms = 1): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }
}

async function mount(): Promise<void> {
  await act(async () => {
    renderer = create(createElement(BotRosterProvider, null, createElement(ChatScreen)), {
      // react-test-renderer leaves every ref null unless the tree is told what a
      // host object is; the transcript list keeps its scrolling methods on its ref.
      createNodeMock: () => {
        const mock = { scrollToEnd: jest.fn(), scrollToIndex: jest.fn(), scrollToOffset: jest.fn() };
        refMocks.push(mock);
        return mock;
      },
    });
  });
  await settle();
}

/** Open the plain thread, which is the surface that owns the composer. */
async function openConfigurableThread(): Promise<void> {
  mockGateway.requestedSurface = { kind: 'configurable' };
  await act(async () => {
    renderer.update(createElement(BotRosterProvider, null, createElement(ChatScreen)));
  });
  await settle();
  mockGateway.requestedSurface = undefined;
}

function find(type: ElementType): ReactTestInstance {
  const found = renderer.root.findAllByType(type);
  if (found.length === 0) throw new Error(`${String(type)} is not on screen`);
  return found[0];
}

/** The composer's staged attachments, as the screen handed them over. */
function staged(): { kind: string; uri: string }[] {
  return (find(COMPOSER).props.attachments ?? []) as { kind: string; uri: string }[];
}

/** Every string rendered under the mocked Text primitive, in order. */
function shown(): string[] {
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
    if (node && typeof node === 'object' && 'children' in node) {
      walk((node as { children: unknown }).children);
    }
  };
  for (const text of renderer.root.findAllByType('Text' as ElementType)) walk(text.props.children);
  return out;
}

const originalPlatform = Platform.OS;
beforeEach(() => {
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  jest.useFakeTimers();
  reset();
  jest.clearAllMocks();
  refMocks.length = 0;
  focusEffects.length = 0;
  mockRouteParams = {};
  mockDeviceSpeech.voices = [{ identifier: 'en-GB-Samantha' }];
  (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue({ canceled: true, assets: null });
  (Clipboard.setStringAsync as jest.Mock).mockResolvedValue(true);
});

afterEach(async () => {
  if (renderer) {
    const doomed = renderer;
    renderer = undefined as unknown as ReactTestRenderer;
    await act(async () => {
      doomed.unmount();
    });
  }
  jest.clearAllTimers();
  jest.useRealTimers();
  Object.defineProperty(Platform, 'OS', { value: originalPlatform, configurable: true });
  await AsyncStorage.clear();
});

test('the screen mounts a thread composer', async () => {
  await mount();
  await openConfigurableThread();
  expect(renderer.root.findAllByType(COMPOSER).length).toBeGreaterThan(0);
});

/** The picker answered with these photos. */
function pickerReturns(assets: unknown[]): void {
  (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValue({ canceled: false, assets });
}

/** A picker asset of `chars` base64 characters, which is what the phone holds. */
function photo(chars: number, index: number) {
  return {
    uri: `file:///tmp/${index}.jpg`,
    mimeType: 'image/jpeg',
    base64: String.fromCharCode(65 + index).repeat(chars),
    fileName: `${index}.jpg`,
  };
}

/** Tap the paperclip, which is only offered where the model takes images. */
async function attach(): Promise<void> {
  const composer = find(COMPOSER);
  const onAttach = (composer.props as { onAttach?: () => Promise<void> }).onAttach;
  expect(typeof onAttach).toBe('function');
  await act(async () => {
    await onAttach?.();
  });
  await settle();
}

async function type(text: string): Promise<void> {
  const composer = find(COMPOSER);
  await act(async () => {
    (composer.props as { onChangeText: (next: string) => void }).onChangeText(text);
  });
  await settle();
}

async function pressSend(): Promise<void> {
  const composer = find(COMPOSER);
  await act(async () => {
    void (composer.props as { onSend: () => Promise<void> }).onSend();
  });
  await settle();
}

/** Run the reads the screen defers to a focus edge (this device's voices). */
async function runFocusEffects(): Promise<void> {
  await act(async () => {
    for (const effect of focusEffects.splice(0)) effect();
  });
  await settle();
}

/** Open the hands-free confirm sheet (the composer's own call control). */
async function pressStartCall(): Promise<void> {
  const onStartCall = (find(COMPOSER).props as { onStartCall?: () => void }).onStartCall;
  expect(typeof onStartCall).toBe('function');
  await act(async () => {
    onStartCall?.();
  });
  await settle();
}

async function pressCancelCall(): Promise<void> {
  await act(async () => {
    (find(CALL_SHEET).props as { onCancel: () => void }).onCancel();
  });
  await settle();
}

function sendInput(): jest.Mock {
  return mockGateway.sendChatInput as jest.Mock;
}

/** What the send was actually handed, images and all. */
function sentAttachments(): unknown {
  const calls = sendInput().mock.calls;
  const last = calls[calls.length - 1];
  return (last?.[1] as { attachments?: unknown[] } | undefined)?.attachments;
}

const list = () => find(FlatList).props;
const row = (id: string) => renderer.root.findAll((n) => n.props.testID === `row-${id}` && typeof n.type === 'string')[0];
const room = () => {
  const found = renderer.root.findAll((n) => n.props.testID === 'room-below' && typeof n.type === 'string');
  return found.length ? (found[0].props.style as { height: number }).height : 0;
};
const jump = () => renderer.root.findAll((n) => n.props.accessibilityHint === 'Scrolls to the newest message' && (n.type as unknown) === 'PressableScale')[0];
const height = async (id: string, value: number) => {
  await act(async () => row(id).props.onLayout({ nativeEvent: { layout: { height: value } } }));
};
const scroll = async (offset: number, content: number) => {
  await act(async () =>
    list().onScroll({ nativeEvent: { contentOffset: { y: offset }, contentSize: { height: content }, layoutMeasurement: { height: 700 } } }),
  );
};
const show = async (messages: ChatMessage[], sending: boolean) => {
  mockSurface.messages = messages;
  mockSurface.isSending = sending;
  await act(async () => renderer.update(createElement(BotRosterProvider, null, createElement(ChatScreen))));
  await settle();
};

const earlier: ChatMessage[] = [
  { id: 'u0', role: 'user', text: 'before', timestamp: 1 },
  { id: 'a0', role: 'assistant', text: 'answer', timestamp: 2 },
];
const asked: ChatMessage = { id: 'u1', role: 'user', text: 'November?', timestamp: 3 };
const answer = (text: string, streaming = true): ChatMessage => ({ id: 'a1', role: 'assistant', text, streaming, timestamp: 4 });

async function open(): Promise<jest.Mock> {
  await mount();
  await openConfigurableThread();
  await show(earlier, false);
  const scrollToEnd = listRefMock().scrollToEnd;
  await act(async () => list().onLayout({ nativeEvent: { layout: { height: 700 } } }));
  return scrollToEnd;
}

async function send(): Promise<void> {
  await act(async () => find(COMPOSER).props.onChangeText('November?'));
  await act(async () => find(COMPOSER).props.onSend());
  await show([...earlier, asked, answer('')], true);
  await height('u1', 80);
  await height('a1', 100);
}

test('opening a saved chat keeps no room and lands at its end', async () => {
  await open();
  expect(room()).toBe(0);
});

test('after a send, the room shrinks by exactly what the reply grows', async () => {
  await open();
  await send();
  const before = room();
  expect(before).toBeGreaterThan(0);
  await height('a1', 220);
  expect(room()).toBe(before - 120);
  await height('a1', 2000);
  expect(room()).toBe(0);
});

test('a reply that ends while you have scrolled up moves nothing', async () => {
  const scrollToEnd = await open();
  await send();
  const before = room();
  await scroll(100, 1000);
  scrollToEnd.mockClear();
  const scrollToOffset = jest.fn();
  (find(FlatList).instance as unknown as { scrollToOffset: unknown }).scrollToOffset = scrollToOffset;
  await show([...earlier, asked, answer('The whole answer.', false)], false);
  await act(async () => list().onContentSizeChange(400, 1060));
  expect(scrollToEnd).not.toHaveBeenCalled();
  expect(scrollToOffset).not.toHaveBeenCalled();
  // Only what was out of sight below is given back.
  expect(room()).toBe(Math.min(before, Math.max(0, 100 + 700 - (1000 - before))));
});

test('a send that settles after you have scrolled up to read moves nothing', async () => {
  const scrollToEnd = await open();
  let settleSend: (outcome: string) => void = () => undefined;
  (mockGateway.sendChatInput as jest.Mock).mockImplementationOnce(
    () => new Promise<string>((resolve) => { settleSend = resolve; }),
  );
  // Not awaited: the send stays open for as long as the reply does.
  await act(async () => find(COMPOSER).props.onChangeText('November?'));
  await act(async () => { void find(COMPOSER).props.onSend(); });
  await show([...earlier, asked, answer('Half')], true);
  await scroll(100, 3000);
  scrollToEnd.mockClear();
  const scrollToOffset = jest.fn();
  (find(FlatList).instance as unknown as { scrollToOffset: unknown }).scrollToOffset = scrollToOffset;
  await act(async () => settleSend('sent'));
  await settle(3, 20);
  expect(scrollToEnd).not.toHaveBeenCalled();
  expect(scrollToOffset).not.toHaveBeenCalled();
});

test('a settled reply seen at its end keeps the room in view, and gives it back as you scroll up', async () => {
  await open();
  await send();
  const before = room();
  await scroll(500, 1200);
  await show([...earlier, asked, answer('Done.', false)], false);
  expect(room()).toBe(before);
  await scroll(0, 1200);
  expect(room()).toBe(0);
});

test('while your finger is on the page, growth does not pull it', async () => {
  const scrollToEnd = await open();
  await send();
  await act(async () => list().onScrollBeginDrag());
  const scrollToOffset = jest.fn();
  (find(FlatList).instance as unknown as { scrollToOffset: unknown }).scrollToOffset = scrollToOffset;
  scrollToEnd.mockClear();
  await act(async () => list().onContentSizeChange(400, 3000));
  await settle(3, 20);
  expect(scrollToEnd).not.toHaveBeenCalled();
  expect(scrollToOffset).not.toHaveBeenCalled();
});

test('away from the end the button says Still writing, then New answer, then nothing once seen', async () => {
  await open();
  await send();
  await scroll(0, 2000);
  expect(jump().props.accessibilityLabel).toBe('Still writing');
  await show([...earlier, asked, answer('Done.', false)], false);
  expect(jump().props.accessibilityLabel).toBe('New answer');
  await scroll(1300, 2000);
  expect(jump()).toBeUndefined();
  await scroll(0, 2000);
  expect(jump().props.accessibilityLabel).toBe('Scroll to latest message');
});

/**
 * The list as the web build runs it. One layout pass reports the content's height
 * BEFORE the footer's own, and `scrollToEnd` works from the footer it last heard
 * of, which is left standing when the footer goes.
 */
function transcript(scrollToEnd: jest.Mock) {
  const heights = new Map<string, number>();
  let offset = 0;
  let footer = 0;
  let told = 0;
  const ids = () => (list().data as { message: ChatMessage }[]).map((item) => item.message.id);
  const rows = (of = ids()) => of.reduce((sum, id) => sum + (heights.get(id) ?? 0) + 8, 0);
  const padding = () => (list().contentContainerStyle as { paddingBottom?: number }[])[1].paddingBottom ?? 0;
  const content = () => rows() + padding() + room();
  const report = () => scroll(offset, content());
  const to = (target: number) => {
    offset = Math.max(0, Math.min(target, content() - 700));
  };
  const scrollToOffset = jest.fn(({ offset: target }: { offset: number }) => to(target));
  (find(FlatList).instance as unknown as { scrollToOffset: unknown }).scrollToOffset = scrollToOffset;
  scrollToEnd.mockImplementation(() => to(rows() + padding() + footer - 700));

  async function lay(sizes: Record<string, number> = {}): Promise<void> {
    for (let pass = 0; pass < 4; pass += 1) {
      const height_ = content();
      if (height_ !== told) {
        told = height_;
        to(offset);
        await act(async () => list().onContentSizeChange(400, height_));
        await settle(2, 20);
        await report();
      }
      if (room() > 0) footer = room();
      for (const [id, value] of Object.entries(sizes)) {
        if (ids().includes(id) && heights.get(id) !== value) {
          heights.set(id, value);
          await height(id, value);
        }
      }
    }
  }

  return {
    lay,
    /** The reader's own scroll, a step at a time. */
    async drag(target: number): Promise<void> {
      await act(async () => list().onScrollBeginDrag());
      const from = offset;
      for (let step = 1; step <= 4; step += 1) {
        to(from + ((target - from) * step) / 4);
        await report();
        await lay();
      }
      await act(async () => list().onScrollEndDrag());
    },
    /** How far down the screen a row starts. */
    topOf: (id: string) => rows(ids().slice(0, ids().indexOf(id))) - offset,
  };
}

test('a message typed and sent after reading back still rises to the top', async () => {
  let waiting: { id: string; text: string } | undefined;
  mockGateway.lineUpMessage = jest.fn(() => true);
  mockGateway.sendWaitingNow = jest.fn(async () => undefined);
  mockGateway.removeWaitingMessage = jest.fn();
  const page = transcript(await open());
  await page.lay({ u0: 80, a0: 900 });

  const said = (id: string, role: 'user' | 'assistant', text: string, streaming = false) =>
    ({ id, role, text, streaming, timestamp: 3 }) as ChatMessage;
  const sendTyped = async (text: string, after: ChatMessage[]) => {
    await act(async () => find(COMPOSER).props.onChangeText(text));
    await act(async () => find(COMPOSER).props.onSend());
    await show(after, true);
  };

  // Send.
  const first = [...earlier, said('u1', 'user', 'Why?')];
  await sendTyped('Why?', [...first, said('a1', 'assistant', '', true)]);
  await page.lay({ u1: 80, a1: 100 });
  expect(page.topOf('u1')).toBeLessThan(60);

  // Line up, Send now, let it finish.
  waiting = { id: 'w1', text: 'Then a routine' };
  mockGateway.waitingMessage = waiting;
  await show([...first, said('a1', 'assistant', 'Half', true)], true);
  await act(async () => find(COMPOSER).props.onSendWaiting());
  mockGateway.waitingMessage = undefined;
  const second = [...first, said('a1', 'assistant', 'Half'), said('u2', 'user', 'Then a routine')];
  await show([...second, said('a2', 'assistant', '', true)], true);
  await page.lay({ u2: 80, a2: 100 });
  expect(page.topOf('u2')).toBeLessThan(60);
  const done = [...second, said('a2', 'assistant', 'All of it.')];
  await show(done, false);
  await page.lay({ a2: 300 });

  // Scroll back to a message, hold it, close it.
  await page.drag(900);
  await act(async () => find('MessageActionsSheet' as ElementType).props.onClose());

  const third = [...done, said('u3', 'user', 'Tell me everything')];
  await sendTyped('Tell me everything', [...third, said('a3', 'assistant', '', true)]);
  await page.lay({ u3: 80, a3: 100 });
  await page.lay({ a3: 260 });

  expect(page.topOf('u3')).toBeLessThan(60);
  expect(page.topOf('u3')).toBeGreaterThanOrEqual(0);
});
