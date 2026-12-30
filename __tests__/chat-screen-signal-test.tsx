// The chat screen when the signal drops, and what it says where.

jest.mock('@/components/chat/reply/reply-view', () => ({ ReplyView: 'ReplyView' }));
jest.mock('@/components/chat/question-card', () => ({ QuestionSheet: 'QuestionSheet' }));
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
  speechAvailable: jest.fn(async () => true),
  isSpeaking: () => false,
  subscribeSpeech: () => () => undefined,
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
  haptics: { selection: jest.fn(async () => undefined), medium: jest.fn(async () => undefined), warning: jest.fn(async () => undefined), light: jest.fn(async () => undefined), success: jest.fn(async () => undefined) },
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
jest.mock('@/components/ui/SheetKey', () => ({ SheetKey: 'SheetKey' }));
jest.mock('@/components/chat/markdown/markdown-text', () => ({ MarkdownText: 'MarkdownText' }));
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

const REPLY = 'ReplyView' as ElementType;
const cut: ChatMessage = { id: 'run-t1', role: 'assistant', text: 'Alder Creek', interrupted: true, interruptedReason: 'Connection lost', turnId: 't1', timestamp: 4 };
const asked: ChatMessage = { id: 'u1', role: 'user', text: 'Find cabins', timestamp: 3 };

async function open(patch: Record<string, unknown>, reply: ChatMessage = cut): Promise<void> {
  reset(patch);
  await mount();
  await openConfigurableThread();
  mockSurface.messages = [asked, reply];
  await act(async () => renderer.update(createElement(BotRosterProvider, null, createElement(ChatScreen))));
  await settle();
}

const signal = () => find(REPLY).props.signal as { props: Record<string, unknown> } | undefined;

test('a Gate-held reply under a lost signal is said to go on', async () => {
  await open({ status: 'reconnecting', gateHoldsTurns: () => true });
  expect(signal()?.props).toMatchObject({ held: true, phoneOffline: false, pcName: 'Home PC' });
});

test('without a Gate that holds it, nothing claims the work goes on', async () => {
  await open({ status: 'disconnected', gateHoldsTurns: () => false });
  expect(signal()?.props.held).toBe(false);
  expect(typeof signal()?.props.onSendAgain).toBe('function');
});

test('a provider that cannot say counts as not holding it', async () => {
  await open({ status: 'disconnected' });
  expect(signal()?.props.held).toBe(false);
});

test('a reply with no turn id is never held', async () => {
  await open({ status: 'disconnected', gateHoldsTurns: () => true }, { ...cut, turnId: undefined });
  expect(signal()?.props.held).toBe(false);
});

test('it names the phone when the phone is what is offline', async () => {
  await open({ status: 'disconnected', statusDetail: 'The phone is offline. Check Wi-Fi or mobile data, then try again.' });
  expect(signal()?.props.phoneOffline).toBe(true);
});

test('with the signal there, or a finished reply, there is no signal line', async () => {
  await open({ status: 'connected' });
  expect(signal()).toBeUndefined();
  await act(async () => renderer.unmount());
  renderer = undefined as unknown as ReactTestRenderer;
  await open({ status: 'disconnected' }, { ...cut, interrupted: false });
  expect(signal()).toBeUndefined();
});

test('a question comes on its sheet, and putting it away leaves a line that brings it back', async () => {
  const answerQuestion = jest.fn();
  await open({
    status: 'connected',
    answerQuestion,
    pendingQuestions: [{ questionId: 'q1', sessionId: 'sess-1', title: 'Which?', prompts: [] }],
  });
  const sheet = () => find('QuestionSheet' as ElementType).props;
  const line = () => renderer.root.findAll((n) => n.props.accessibilityLabel === 'Show the question' && (n.type as unknown) === 'PressableScale');
  expect(sheet().visible).toBe(true);
  expect(line()).toHaveLength(0);
  await act(async () => sheet().onClose());
  expect(sheet().visible).toBe(false);
  expect(answerQuestion).not.toHaveBeenCalled();
  await act(async () => line()[0].props.onPress());
  expect(sheet().visible).toBe(true);
});

test('a reply the PC itself ended is not said to go on', async () => {
  await open({ status: 'disconnected', gateHoldsTurns: () => true }, { ...cut, interruptedReason: 'The PC stopped this turn before it finished.' });
  expect(signal()).toBeUndefined();
});

const cards = () => renderer.root.findAllByType('ErrorCard' as ElementType);
const composer = () => find('ChatComposer' as ElementType).props;

test('a lost signal said on the reply is not said again in a card or under the field', async () => {
  const clearLastError = jest.fn();
  await open({ status: 'disconnected', lastError: 'Network request failed', clearLastError });
  expect(signal()).toBeDefined();
  expect(cards()).toHaveLength(0);
  expect(composer().lossSaid).toBe(true);
  // Said once: the card does not turn up later, when the line has gone.
  expect(clearLastError).toHaveBeenCalled();
});

test('with no reply to say it on, the card says it, once', async () => {
  const clearLastError = jest.fn();
  await open({ status: 'disconnected', lastError: 'Network request failed', clearLastError }, { ...cut, interrupted: false });
  expect(signal()).toBeUndefined();
  expect(cards()).toHaveLength(1);
  expect(composer().lossSaid).toBe(true);
  expect(clearLastError).not.toHaveBeenCalled();
});

test('an error that is not the lost signal keeps its card', async () => {
  await open({ status: 'disconnected', lastError: 'Activity could not be saved: disk full' });
  expect(signal()).toBeDefined();
  expect(cards()).toHaveLength(1);
});

test('with nothing said yet, the voice hint is left to say it', async () => {
  await open({ status: 'disconnected' }, { ...cut, interrupted: false });
  expect(composer().lossSaid).toBe(false);
});

const waitingApproval = {
  approvalId: 'a1', cls: 'workspace_write' as const, runId: 'sess-1', environmentId: 'codex-local',
  operation: 'item/commandExecution/requestApproval', summary: 'Set-Content a.txt hello',
};
const approvalSheet = () => find('ApprovalSheet' as ElementType).props;
const approvalLine = () => renderer.root.findAll((n) => n.props.accessibilityLabel === 'Show the request' && (n.type as unknown) === 'PressableScale');

test('a tool that asks in this chat puts the request on the sheet and approves it', async () => {
  const decideApproval = jest.fn(async () => undefined);
  await open({ status: 'connected', decideApproval, pendingQuestions: [], pendingApprovals: [waitingApproval] });
  expect(approvalSheet().visible).toBe(true);
  expect(approvalSheet().command).toBe('Set-Content a.txt hello');
  expect(approvalSheet().noteless).toBe(true);
  await act(async () => approvalSheet().onApprove());
  expect(decideApproval).toHaveBeenCalledWith('a1', 'approve');
});

test('denying it sends a deny, and another chat’s request stays off this one', async () => {
  const decideApproval = jest.fn(async () => undefined);
  await open({ status: 'connected', decideApproval, pendingQuestions: [], pendingApprovals: [{ ...waitingApproval, runId: 'sess-other' }] });
  expect(approvalSheet().visible).toBe(false);
  await open({ status: 'connected', decideApproval, pendingQuestions: [], pendingApprovals: [waitingApproval] });
  await act(async () => approvalSheet().onDeny());
  expect(decideApproval).toHaveBeenCalledWith('a1', 'deny');
});

test('closing it decides nothing and leaves a line that brings it back', async () => {
  const decideApproval = jest.fn(async () => undefined);
  await open({ status: 'connected', decideApproval, pendingQuestions: [], pendingApprovals: [waitingApproval] });
  await act(async () => approvalSheet().onPutAway());
  expect(approvalSheet().visible).toBe(false);
  expect(decideApproval).not.toHaveBeenCalled();
  await act(async () => approvalLine()[0].props.onPress());
  expect(approvalSheet().visible).toBe(true);
});
