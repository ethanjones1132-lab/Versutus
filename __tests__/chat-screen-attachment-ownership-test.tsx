/**
 * R4S-chat1a — the chat screen's own defects, rendered.
 *
 * Every case here is a behaviour of the mounted screen: what the composer is
 * handed, what a send is handed, what the transcript is asked to do, and what
 * the call sheet is told while a read is in flight. Nothing reaches the
 * network: the provider is the seam, exactly as it is on the device, and the
 * parts of the tree that are not under test stand in as host components whose
 * props are the screen's real output.
 */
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
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}));
// The document path: the picker hands back a cache copy and the screen reads it.
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}));
jest.mock('expo-file-system/legacy', () => ({
  getInfoAsync: jest.fn(async () => ({ exists: true, size: 8 })),
  readAsStringAsync: jest.fn(async () => 'AAAA'),
  EncodingType: { Base64: 'base64' },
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
jest.mock('@/components/chat/bot-chats-sheet', () => ({ BotChatsSheet: 'BotChatsSheet' }));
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
import { FlatList } from 'react-native';

import { BotSheets } from '@/components/bots/bot-sheets';
import { OpeningView } from '@/components/opening/opening-view';
import { SwitchBotSheet } from '@/components/opening/switch-bot-sheet';
import { ChatScreen } from '@/components/chat/chat-screen';
import { BotRosterProvider } from '@/context/bot-roster-provider';
import { MarkdownImageProvider } from '@/components/chat/markdown/markdown-image';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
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

/** Leave the open thread for a Bot Chat — a different composer on the same screen. */
async function switchToBotThread(): Promise<void> {
  await act(async () => {
    (find(HEADER).props as { onRosterPress: () => void }).onRosterPress();
  });
  await settle();
  await act(async () => {
    (find(BotSheets as unknown as ElementType).props as { onOpenBot: (id: string) => void }).onOpenBot('bot-9');
  });
  await settle();
}

/** A promise the test resolves itself, so an OS round trip can be held open. */
function deferredValue<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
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

beforeEach(() => {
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


describe('ATTACH-5 — a pick owns the thread it was opened for', () => {
  /** Start a pick without waiting for it, as the OS picker really behaves. */
  async function startAttach(kind: 'library' | 'camera' | 'file'): Promise<{ pending: Promise<void> }> {
    const props = find(COMPOSER).props as {
      onAttach?: () => Promise<void>;
      onTakePhoto?: () => Promise<void>;
      onAttachFile?: () => Promise<void>;
    };
    const start =
      kind === 'library' ? props.onAttach : kind === 'camera' ? props.onTakePhoto : props.onAttachFile;
    expect(typeof start).toBe('function');
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = start?.();
      // The permission prompt (where there is one) answers; the OS sheet stays up.
      await Promise.resolve();
    });
    await settle();
    // Box the handler. An async function flattens a returned Promise, which both
    // types this as void and waits the pick out before the test can resolve it.
    return { pending: pending as Promise<void> };
  }

  /** Let the held-open OS round trip answer, and wait for its continuation. */
  async function resolveWith<T>(held: { resolve: (value: T) => void }, value: T, pending: Promise<void>): Promise<void> {
    await act(async () => {
      held.resolve(value);
      await pending;
    });
    await settle();
  }

  test('a library pick that resolves after a thread switch stages nothing there', async () => {
    await mount();
    await openConfigurableThread();
    const pick = deferredValue<{ canceled: boolean; assets: unknown[] }>();
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockReturnValueOnce(pick.promise);

    const { pending } = await startAttach('library');
    await switchToBotThread();

    // One photo that fits and one that would have been refused out loud: a
    // stale pick must neither append the first nor put the refusal line under
    // the new thread's composer.
    await resolveWith(
      pick,
      { canceled: false, assets: [photo(2048, 1), photo(MAX_CHAT_ATTACHMENT_CHARS, 2)] },
      pending,
    );

    expect(staged()).toHaveLength(0);
    expect(shown().join(' ')).not.toContain('too large to add');
  });

  test('an old pick finishing does not take the new thread\'s photos with it', async () => {
    await mount();
    await openConfigurableThread();
    const oldPick = deferredValue<{ canceled: boolean; assets: unknown[] }>();
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockReturnValueOnce(oldPick.promise);

    const { pending } = await startAttach('library');
    await switchToBotThread();

    // A fresh pick in the thread now on screen lands normally.
    pickerReturns([photo(2048, 2)]);
    await attach();
    expect(staged()).toHaveLength(1);
    const keptUri = staged()[0].uri;

    await resolveWith(oldPick, { canceled: false, assets: [photo(2048, 1)] }, pending);

    // The new thread's photo is still the only one staged: the stale result
    // landed nowhere, and did not clear what the new thread had composed.
    expect(staged()).toHaveLength(1);
    expect(staged()[0].uri).toBe(keptUri);
  });

  test('a capture that resolves after a thread switch stages nothing there', async () => {
    await mount();
    await openConfigurableThread();
    const capture = deferredValue<{ canceled: boolean; assets: unknown[] }>();
    (ImagePicker.launchCameraAsync as jest.Mock).mockReturnValueOnce(capture.promise);

    const { pending } = await startAttach('camera');
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(1);
    await switchToBotThread();

    await resolveWith(capture, { canceled: false, assets: [photo(2048, 3)] }, pending);

    expect(staged()).toHaveLength(0);
  });

  test('a capture in the thread it was taken in still stages', async () => {
    await mount();
    await openConfigurableThread();
    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [photo(2048, 4)],
    });

    const { pending } = await startAttach('camera');
    await pending;

    expect(staged()).toHaveLength(1);
  });

  test('a document read that resolves after a thread switch stages nothing there', async () => {
    reset({ modelCatalog: [{ id: 'vision-1', capabilities: ['image', 'file'] }] });
    await mount();
    await openConfigurableThread();
    const docs = deferredValue<{ canceled: boolean; assets: unknown[] }>();
    (DocumentPicker.getDocumentAsync as jest.Mock).mockReturnValueOnce(docs.promise);
    (FileSystem.readAsStringAsync as jest.Mock).mockResolvedValue('AAAA');

    const { pending } = await startAttach('file');
    await switchToBotThread();

    await resolveWith(
      docs,
      {
        canceled: false,
        assets: [{ uri: 'file:///tmp/notes.pdf', name: 'notes.pdf', mimeType: 'application/pdf', size: 4 }],
      },
      pending,
    );

    // Neither the document nor a refusal line from the old thread's read lands
    // on the composer the operator is looking at now.
    expect(staged()).toHaveLength(0);
    expect(shown().join(' ')).not.toContain('could not be added');
    expect(shown().join(' ')).not.toContain('document picker could not open');
  });
});

describe('ATTACH-6 — a Bot whose backend takes attachments offers them without a picked model', () => {
  const offered = () => {
    const { onAttach, onTakePhoto, onAttachFile } = find(COMPOSER).props;
    return [onAttach, onTakePhoto, onAttachFile].map((handler) => typeof handler === 'function');
  };

  async function openBot(capabilities: string[]): Promise<void> {
    reset({
      activeGateway: { ...GATEWAY, model: undefined },
      modelCatalog: [],
      backends: [{ id: 'cli-1', label: 'CLI', capabilities }],
      listBots: jest.fn(async () => [{ id: 'bot-9', displayName: 'Ada', backendId: 'cli-1', routable: true }]),
    });
    await mount();
    await openConfigurableThread();
    await switchToBotThread();
  }

  it('offers photo, camera and file when the backend declares them', async () => {
    await openBot(['chat', 'image-input', 'file-input']);
    expect(offered()).toEqual([true, true, true]);
  });

  it('offers none when the backend declares neither', async () => {
    await openBot(['chat']);
    expect(offered()).toEqual([false, false, false]);
  });
});

describe('PICTURES-1 — a picture in a reply is read from the open thread’s own folders', () => {
  it('asks the Bot’s backend for the file', async () => {
    const reply = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) }) as Response;
    const gatewayFetch = jest.fn(async (path: string) => path === '/v1/files/roots'
      ? reply({ environments: [{ environmentId: 'cli-1', label: 'CLI', roots: [{ index: 0, name: 'app', path: '/app' }] }] })
      : reply({ kind: 'image', mime: 'image/png', data: 'AAAA' }));
    reset({
      gatewayFetch,
      backends: [{ id: 'cli-1', label: 'CLI', capabilities: ['chat'] }],
      listBots: jest.fn(async () => [{ id: 'bot-9', displayName: 'Ada', backendId: 'cli-1', routable: true }]),
    });
    await mount();
    await openConfigurableThread();
    await switchToBotThread();

    const load = renderer.root.findByType(MarkdownImageProvider).props.load as (path: string) => Promise<string>;
    await act(async () => {
      await expect(load('a.png')).resolves.toBe('data:image/png;base64,AAAA');
    });
    expect(gatewayFetch).toHaveBeenCalledWith('/v1/files/read?environmentId=cli-1&root=0&path=a.png&image=1');
  });
});

describe('one send from the opening', () => {
  type Composer = { draft: string; sending?: boolean; onSend: () => void; onChangeText: (text: string) => void };
  const composer = () => find(COMPOSER).props as unknown as Composer;
  const type = async (text: string) => {
    await act(async () => composer().onChangeText(text));
    await settle();
  };
  const tapTwice = async () => {
    const { onSend } = composer();
    await act(async () => {
      onSend();
      onSend();
    });
    await settle();
  };

  test.each(['connected', 'disconnected'])('two taps before a re-render send once, %s', async (status) => {
    const send = jest.fn(() => new Promise<string>((resolve) => setTimeout(() => resolve('queued'), 5)));
    const openDirectChat = jest.fn(async () => true);
    reset({ status, sendChatInput: send, openDirectChat });
    await mount();
    await type('hello');
    await tapTwice();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('the send button is busy while the conversation opens', async () => {
    const opening = deferredValue<boolean>();
    reset({ openDirectChat: jest.fn(() => opening.promise) });
    await mount();
    await type('hello');
    expect(composer().sending).toBe(false);
    await act(async () => {
      void composer().onSend();
    });
    expect(composer().sending).toBe(true);
    await act(async () => opening.resolve(false));
    await settle();
    expect(composer().sending).toBe(false);
  });

  test.each([
    ['rewritten', 'something else entirely', 'something else entirely'],
    ['added to', 'hello and more', 'and more'],
  ])('words %s while the conversation opens stay with their Bot', async (_name, typed, kept) => {
    const opening = deferredValue<boolean>();
    reset({ openDirectChat: jest.fn(() => opening.promise) });
    await mount();
    await type('hello');
    await act(async () => {
      void composer().onSend();
    });
    await type(typed);
    await act(async () => opening.resolve(true));
    await settle();
    await act(async () => (find(HEADER).props as { onRosterPress: () => void }).onRosterPress());
    await settle();
    expect(composer().draft).toBe(kept);
  });
});

describe('on the opening, what belongs to a Bot stays with it', () => {
  const bots = ['writer', 'coder'].map((id) => ({ id, displayName: id, routable: true, model: { default: 'vision-1' } }));
  const pick = async (botId: string) => {
    await act(async () => (find(SwitchBotSheet as unknown as ElementType).props as { onPick: (id: string) => void }).onPick(botId));
    await settle();
  };
  const rerender = async () => {
    await act(async () => {
      renderer.update(createElement(BotRosterProvider, null, createElement(ChatScreen)));
    });
    await settle();
  };
  async function mountWithBots(patch: Record<string, unknown> = {}) {
    reset({ listBots: jest.fn(async () => bots), ...patch });
    await mount();
    await settle();
  }

  test('photos come back with their Bot and show under no other Bot or Gate', async () => {
    await mountWithBots();
    await pick('writer');
    pickerReturns([photo(16, 1)]);
    await attach();
    expect(staged()).toHaveLength(1);
    await pick('coder');
    expect(staged()).toHaveLength(0);
    await pick('writer');
    expect(staged()).toHaveLength(1);
    mockGateway.activeGateway = { ...GATEWAY, id: 'gw-2' };
    await rerender();
    expect(staged()).toHaveLength(0);
  });

  test('a send takes only the photos of the Bot in front', async () => {
    const send = jest.fn(async (_text: string, _options?: unknown) => 'sent');
    await mountWithBots({ sendChatInput: send });
    await pick('writer');
    pickerReturns([photo(16, 1)]);
    await attach();
    await pick('coder');
    await act(async () => (find(COMPOSER).props as { onChangeText: (text: string) => void }).onChangeText('hi'));
    await act(async () => {
      void (find(COMPOSER).props as { onSend: () => void }).onSend();
    });
    await settle();
    expect(send.mock.calls[0]?.[1]).toMatchObject({ attachments: [] });
    await act(async () => (find(HEADER).props as { onRosterPress: () => void }).onRosterPress());
    await settle();
    await pick('writer');
    expect(staged()).toHaveLength(1);
  });

  test('the line beside the composer goes when the Bot in front or the Gate changes', async () => {
    await mountWithBots();
    await pick('writer');
    pickerReturns([photo(MAX_CHAT_ATTACHMENT_CHARS, 1)]);
    await attach();
    expect(shown().join(' ')).toContain('too large');
    await pick('coder');
    expect(shown().join(' ')).not.toContain('too large');
    await attach();
    mockGateway.activeGateway = { ...GATEWAY, id: 'gw-2' };
    await rerender();
    expect(shown().join(' ')).not.toContain('too large');
  });
});

test('a roster that never reached the PC says so plainly on the opening', async () => {
  reset({
    listBots: jest.fn(async () => {
      throw new TypeError('Network request failed');
    }),
  });
  // A Gate with nothing cached, so there is no team to fall back on.
  mockGateway.activeGateway = { ...GATEWAY, id: 'gw-cold' };
  await mount();
  await settle();
  expect((find(OpeningView as unknown as ElementType).props as { line: string }).line).toBe('Your PC did not answer.');
});

test('Switch Bot reads a replying Bot as Working, and knows when the Gate is gone', async () => {
  reset({
    listBots: jest.fn(async () => [{ id: 'writer', displayName: 'writer', routable: true }]),
    activityFeed: {
      readTurns: jest.fn(async () => [{ turnId: 't', botId: 'writer', status: 'running', startedAt: Date.now() }]),
    },
  });
  mockGateway.activeGateway = { ...GATEWAY, id: 'gw-turns' };
  await mount();
  await settle();
  const sheet = () =>
    find(SwitchBotSheet as unknown as ElementType).props as { states: Map<string, { kind: string }>; offline?: boolean };
  expect(sheet().states.get('writer')?.kind).toBe('working');
  expect(sheet().offline).toBe(false);
  mockGateway.status = 'disconnected';
  await act(async () => {
    renderer.update(createElement(BotRosterProvider, null, createElement(ChatScreen)));
  });
  await settle();
  expect(sheet().states.get('writer')?.kind).not.toBe('working');
  expect(sheet().offline).toBe(true);
});
