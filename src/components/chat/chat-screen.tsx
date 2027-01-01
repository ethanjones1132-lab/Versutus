import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { type Href, useFocusEffect, useIsFocused, useLocalSearchParams, useRouter, useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, BackHandler, FlatList, Platform, RefreshControl, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated from 'react-native-reanimated';

import { PlanOutHost } from '@/components/chat/plan-out-host';
import { SignedOutDock } from '@/components/chat/signed-out-dock';
import { usePlansRead } from '@/hooks/use-plans-read';
import { latestOutage } from '@/lib/usage/carry';
import { limitsForModel, planOfModel } from '@/lib/usage/plans';
import { fullest, leftWords, wholeLeft } from '@/lib/usage/forecast';
import { effortLabel, signInCommand } from '@/lib/usage/plan-look';
import { subscribeUsage, usageSlot } from '@/lib/usage/reading-store';
import type { PlanId } from '@/lib/usage/types';
import { ApprovalSheet } from '@/components/chat/approval-sheet';
import { BotChrome } from '@/components/chat/bot-chrome';
import { BotPanelSheet } from '@/components/chat/bot-panel-sheet';
import { BotSheets, type BotSheetsHandle } from '@/components/bots/bot-sheets';
import { ThreadWelcome } from '@/components/chat/thread-welcome';
import { ChatComposer } from '@/components/chat/chat-composer';
import { QuestionSheet } from '@/components/chat/question-card';
import { HandsfreeCallSheet } from '@/components/chat/handsfree-call-sheet';
import { usePcHealth } from '@/context/pc-health-provider';
import { OpeningView, type InFrame } from '@/components/opening/opening-view';
import { StoneTravel, type StonePlace } from '@/components/opening/stone-travel';
import { SwitchBotSheet } from '@/components/opening/switch-bot-sheet';
import { useOpeningBot } from '@/components/opening/use-opening-bot';
import { WaitingTray } from '@/components/opening/waiting-tray';
import { TabBar } from '@/components/nav/tab-bar';
import { MarkdownImageProvider } from '@/components/chat/markdown/markdown-image';
import { REPLY_GUTTER } from '@/components/chat/markdown/markdown-text';
import { GroupRoomView } from '@/components/chat/group-room-view';
import { loadWorkspaceImage } from '@/lib/files/client';
import { RoutinesPane } from '@/components/chat/routines-pane';
import { SkillsPane } from '@/components/chat/skills-pane';
import { ThreadSpendGlance } from '@/components/chat/thread-spend-glance';
import { ToolsPane } from '@/components/chat/tools-pane';
import { DayDivider } from '@/components/chat/day-divider';
import { ChatEmptyState } from '@/components/chat/chat-empty-state';
import { ChatHeader } from '@/components/chat/chat-header';
import { ChatOverflowSheet, type ChatSessionStats } from '@/components/chat/chat-overflow-sheet';
import { SessionChangesSheet } from '@/components/chat/session-changes-sheet';
import { ChatModeSheet } from '@/components/chat/chat-mode-sheet';
import { startDemo } from '@/lib/demo/demo-mode';
import {
  chatModeHeaderLine,
  chatModeName,
  parseChatMode,
  parseModeChoices,
  parseModeRulings,
  withModeRulings,
  type ChatMode,
  type ModeRuling,
  withChatMode,
} from '@/lib/chat/chat-mode';
import { ConfirmationSheet } from '@/components/chat/confirmation-sheet';
import { MessageActionsSheet } from '@/components/chat/message-actions-sheet';
import { MessageBubble } from '@/components/chat/message-bubble';
import { stopListening } from '@/components/chat/reply/reply-foot';
import { SignalLost } from '@/components/chat/reply/signal-lost';
import { BotFigureAt } from '@/components/chat/reply/reply-figure';
import { ReplyView } from '@/components/chat/reply/reply-view';
import { PairingSheet } from '@/components/chat/pairing-sheet';
import { BotChatsSheet } from '@/components/chat/bot-chats-sheet';
import { ThreadConfigSheet } from '@/components/chat/thread-config-sheet';
import type { SessionItem } from '@/lib/gateway/session-list';
import { SlashCommandPalette } from '@/components/chat/slash-command-palette';
import { Button, Card, EmptyState, ErrorCard, Icon, PressableScale, Screen, Skeleton, Text, type IconName, type TextFieldHandle } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/tokens';
import { entering } from '@/lib/motion/presets';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useChatSurface, useGateway } from '@/context/gateway-provider';
import type { SessionChangeFile, SessionChanges } from '@/lib/gateway/manifest-client';
import { useHandsfreeVoice } from '@/context/handsfree-voice-provider';
import { describeGatewayError, errorBannerButton, humanizeGatewayError, plainCause, saysPcUnreachable } from '@/lib/gateway/error-humanizer';
import { catalogueRows } from '@/lib/gateway/model-rows';
import { useChatTitle } from '@/hooks/use-chat-title';
import { useGatewayTurns } from '@/hooks/use-gateway-turns';
import { useTokens } from '@/hooks/use-tokens';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { getSlashCommandSuggestions } from '@/lib/gateway/slash-commands';
import type { AgentQuestion, QuestionAnswer } from '@/lib/gateway/questions';
import { formatDayDividerCached } from '@/lib/format';
import { INITIAL_AUTO_SCROLL, jumpLabel, nextAutoScroll, type AutoScrollState } from '@/lib/chat/auto-scroll';
import { JumpPill } from '@/components/chat/jump-pill';
import { useSendRoom } from '@/hooks/use-send-room';
import { isReplyMessage } from '@/lib/chat/reply-blocks';
import { retryableUserMessage } from '@/lib/chat/retry';
import { stableTranscriptItems, type TranscriptItem } from '@/lib/chat/transcript-items';
import { haptics } from '@/lib/haptics';
// The phone-side local notice a routine's schedule maps to; every confirmed
// mutation below keeps it in step (fire-and-forget, best-effort).
import {
  cancelRoutineNotification,
  rearmRoutineNotifications,
  syncRoutineNotification,
} from '@/lib/notifications/routine-sync';
import { routineReadScope } from '@/lib/notifications/routine-scope';
import { resolvePullRefreshAction } from '@/lib/gateway/messages';
import { openSessionById } from '@/lib/gateway/session-open-by-id';
import type { ChatMessage, HermesSession } from '@/lib/gateway/types';
import { botChromeCombined } from '@/lib/gateway/bot-chrome';
import { composerFocusApplies } from '@/lib/gateway/composer-focus';
import type { RoutineScope } from '@/lib/gateway/activity-feed';
import {
  botProfileFeatures,
  botRuntimeWritable,
  type ChatSurface,
  type PublicBot,
  type RosterRow,
} from '@/lib/gateway/bots';
import {
  resolveOpenGroup,
} from '@/lib/gateway/groups';
import {
  applyRoutineRead,
  EMPTY_ROUTINES,
  routineJobsFromList,
  routineName,
  type RoutineRead,
  type RoutinesState,
} from '@/lib/gateway/routines';
import {
  applySessionSpendRead,
  EMPTY_SESSION_SPEND,
  overflowSpendCopy,
  overflowSpendSession,
  SESSION_SPEND_LIST_LIMIT,
  sessionSpendReadFromUnknown,
  headerSpendNote,
  threadSpendCopy,
  threadSpendFinishedRead,
  threadSpendNeedsWideRead,
  threadSpendRefreshKey,
  threadSpendTrailingDelay,
  threadSpendWideReadDue,
  THREAD_SPEND_GLANCE_LIMIT,
  type SessionSpendRead,
  type SessionSpendState,
} from '@/lib/gateway/session-analytics';
import {
  applySkillsRead,
  EMPTY_SKILLS,
  skillInvokePrefillsComposer,
  skillsReadFromUnknown,
  skillSlashText,
  type SkillsState,
} from '@/lib/gateway/skills';
import {
  applyToolsetsRead,
  EMPTY_TOOLSETS,
  toolsetsListParams,
  toolsetsReadFromUnknown,
  toolsetsVisibleOn,
  type ToolsetsState,
} from '@/lib/gateway/toolsets';
import {
  applyComposerDraft,
  composerDraftKey,
  composerDraftThread,
  loadComposerDraft,
  readComposerDraft,
  saveComposerDraft,
  spokenDraftText,
} from '@/lib/gateway/composer-draft';
import { composeRequestApplies } from '@/lib/gateway/compose-request';
import { effectiveModel, modelPickerName, resolveSendModel, scopeModelsToBackend } from '@/lib/gateway/model-selection';
import {
  chatAttachmentsFromPicker,
  chatFilesFromPicker,
  attachmentChars,
  attachmentSupport,
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_ATTACHMENT_CHARS,
  type ChatAttachment,
} from '@/lib/gateway/chat-parts';
import { insertMention, mentionPicksAtCaret } from '@/lib/gateway/mentions';
import {
  overflowNewSessionHop,
  resolveThreadConfigMode,
  threadConfigBackendsAllowed,
  type ThreadConfigMode,
} from '@/lib/gateway/thread-config';
import {
  botVoiceOptions,
  botVoiceRefinementPatch,
  botVoiceRefinementRows,
  type BotVoiceRefinementField,
} from '@/lib/voice/bot-voices';
import { pushDeviceParams } from '@/lib/notifications/push-registration';
import {
  HANDSFREE_CALL_PREPARING_COPY,
  handsfreeEndReasonCopy,
  handsfreeStartResultCopy,
} from '@/lib/voice/handsfree-call-copy';
import { adoptedCallSessionId } from '@/lib/voice/call-session';
import { handsfreeStartBlockerCopy } from '@/lib/voice/handsfree-start-policy';
import { mergeCallThreadTranscript } from '@/lib/voice/call-thread-projection';
import {
  grantHandsfreeConsent,
  HANDSFREE_CONSENT_STORAGE_KEY,
  handsfreeConsentKey,
  handsfreeConsentStoreFromUnknown,
  handsfreeCallsOffered,
  handsfreeTransportForCall,
  hasHandsfreeConsent,
  logHandsfreeStart,
  type HandsfreeCallConsentStore,
  type HandsfreeStartTransport,
} from '@/lib/voice/handsfree-start-reason';
import { keyValueStorage } from '@/lib/storage/key-value';
import { loadAppSettings } from '@/lib/settings/app-settings';
import {
  chooseVoiceEngine,
  supportsHandsfreeCalls,
  VOICE_CALLS_OFF_REASON,
  type VoiceEngineCapabilities,
  type VoiceEngineChoice,
  type VoiceEnginePreference,
} from '@/lib/voice/voice-engine-choice';
import { VOICE_ENGINE_ROWS, voiceEngineDisclosure } from '@/lib/voice/voice-engine-copy';
import { namedCallEngine } from '@/lib/gateway/deep-link';
import { speakerAction } from '@/lib/voice/speech-reply';
import { availableVoices, speakReply, speechAvailableFrom, stopSpeech } from '@/lib/voice/speech';
import {
  acknowledgeSilentModeHint,
  applyBotVoice,
  applySpeakerOn,
  botVoicePreferenceKey,
  clearVoicePreference,
  loadVoicePreferences,
  readBotVoice,
  readSpeakerOn,
  shouldShowSilentModeHint,
  SILENT_MODE_HINT_COPY,
  speakerPreferenceKey,
  updateVoicePreferences,
  reportVoicePreferencesWriteFailure,
  type BotVoice,
} from '@/lib/voice/voice-preferences';
import { useAmbientParallaxScroll } from '@/lib/motion/ambient-parallax';
import {
  createOpeningSend,
  openingDraftThread,
  turnCarriedAttachments,
  turnCarriedWords,
} from '@/lib/opening/send';
import { FolderChooser } from '@/components/work/folder-chooser';
import { HeldCard } from '@/components/work/held-card';
import { OpeningDesk } from '@/components/work/opening-desk';
import { DeskReturn } from '@/components/work/desk-return';
import { useHeldChat } from '@/hooks/use-held-chat';
import { useOpenChat } from '@/hooks/use-open-chat';
import type { AllChat } from '@/lib/gateway/all-chats';
import { folderBotKey, folderChoice, folderMemory } from '@/lib/work/folder-memory';
import { deskHeaderLine } from '@/lib/work/work';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { botStates, waitingQueue } from '@/lib/activity/bot-state';
import { refusalMessage, type ApprovalRow } from '@/lib/gateway/approvals';
import type { ActivityRun } from '@/lib/gateway/runs';
import { gateLineFor } from '@/lib/home/greeting';
import { BRAND_TONE, type StageRoom } from '@/lib/stage/lamp';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { signalSent, signalSpeaking, signalWorking } from '@/lib/stage/signals';
import { chatTranscriptContentPaddingBottom } from '@/lib/motion/chat-transcript-insets';
import { chatJumpBottom } from '@/lib/motion/chat-jump-inset';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { reconnectChoice } from '@/lib/gateway/reconnect-choice';
import { isConnectionError } from '@/lib/gateway/errors';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';

/** The order the sheet's one-tap Change walks. */
const CALL_ENGINE_ORDER: VoiceEnginePreference[] = ['auto', 'local', 'codex', 'phone'];

const PIN_THRESHOLD_PX = 96;
const JUMP_PILL_THRESHOLD_PX = 260;
// Any offset within this of the true top counts as "at top" so the pull
// gesture pages back instead of reloading the same window (bounce rounding
// and the header button keep tiny offsets live).
const AT_TOP_PX = 8;

/**
 * The disclosure consent this device already holds. Read-through: a refused
 * read is no consent, so the sheet is shown — the safe side of an uncertain
 * answer is always asking again.
 */
async function readHandsfreeConsent(): Promise<HandsfreeCallConsentStore> {
  try {
    const raw = await keyValueStorage.getItem(HANDSFREE_CONSENT_STORAGE_KEY);
    return raw ? handsfreeConsentStoreFromUnknown(JSON.parse(raw) as unknown) : {};
  } catch {
    return {};
  }
}

/**
 * Remember that this engine+transport pair has had its disclosure. Best-effort:
 * a refused write only means the sheet is shown again next time, which is still
 * true, and must never fail the call that just started.
 */
async function rememberHandsfreeConsent(
  engine: string,
  transport: HandsfreeStartTransport,
): Promise<void> {
  try {
    const stored = await readHandsfreeConsent();
    const next = grantHandsfreeConsent(stored, handsfreeConsentKey(engine, transport));
    await keyValueStorage.setItem(HANDSFREE_CONSENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // best-effort: asking again is the honest fallback
  }
}

const NO_ATTACHMENTS: ChatAttachment[] = [];

/** Said beside the composer when a send with attachments never left the phone. */
const ATTACHMENTS_NOT_SENT_COPY =
  'Those attachments did not send. They are back on the composer — send again when the gateway is connected.';

/** Said beside the composer for the pictures a pick was too big to stage. */
function attachmentRefusedCopy(refused: number): string {
  return refused === 1
    ? 'That photo was too large to add to this message. Send it on its own, or pick a smaller one.'
    : `${refused} photos were too large to add to this message. Send these first, then attach the rest.`;
}

function fileAttachmentRefusedCopy(refused: number): string {
  return refused === 1
    ? 'That document could not be added within this message’s size limit. Try a smaller file.'
    : `${refused} documents could not be added within this message’s size limit. Try fewer or smaller files.`;
}

/** Said under the error banner when the clipboard would not take the details. */
const CLIPBOARD_REFUSED_COPY =
  'The details could not be copied to the clipboard. The failure log in Diagnostics has them.';

type SessionRecord = HermesSession & { sessionId?: string; name?: string };

function toSessionItem(session: SessionRecord): SessionItem {
  return {
    id: session.id || session.sessionId || session.name || '',
    title: session.title ?? session.name ?? undefined,
    preview: session.preview ?? undefined,
    status: session.ended_at ? 'ended' : undefined,
    numMessages: session.message_count,
    totalTokens: (session.input_tokens ?? 0) + (session.output_tokens ?? 0),
    costUsd: session.actual_cost_usd ?? session.estimated_cost_usd,
    updatedAt: session.last_active ? session.last_active * (session.last_active > 1_000_000_000_000 ? 1 : 1000) : undefined,
  };
}

function ChatSkeleton() {
  return (
    <View style={styles.skeletonWrap}>
      <Skeleton width="62%" height={64} radius={Radius.lg} style={styles.skeletonLeft} />
      <Skeleton width="48%" height={44} radius={Radius.lg} style={styles.skeletonRight} />
      <Skeleton width="70%" height={88} radius={Radius.lg} style={styles.skeletonLeft} />
    </View>
  );
}

/**
 * How long a banner the operator cannot act on stays up before clearing
 * itself. Only the `dismiss` kind auto-clears: a setup or reconnect banner
 * carries the control that fixes the fault, and timing that out would take
 * the fix away mid-read.
 */
const DISMISSIBLE_ERROR_TIMEOUT_MS = 12000;

/**
 * The identity a banner is mounted under. A replacement error is a new key, so
 * the banner carrying the previous error (and the auto-dismiss timer it armed)
 * is torn down and the new one starts its own full lifetime — instead of
 * inheriting whatever was left of the countdown the old error had already run.
 */
function errorKeyFor(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return `${error.name}:${error.message}`;
  return String(error);
}

function LastErrorBanner({
  error,
  onSetup,
  onReconnect,
  onDismiss,
  onCopyResult,
}: {
  error: unknown;
  onSetup: () => void;
  onReconnect: () => void;
  onDismiss: () => void;
  onCopyResult: (copied: boolean) => void;
}) {
  const humanized = humanizeGatewayError(error);
  const button = errorBannerButton(humanized.action);
  let onRetry: (() => void) | undefined;
  switch (button.kind) {
    case 'setup':
      onRetry = onSetup;
      break;
    case 'reconnect':
      onRetry = onReconnect;
      break;
    case 'copy':
      onRetry = () => {
        // The clipboard write can be refused (a busy Android process, the screen
        // torn down mid-tap). A discarded promise reported nothing at all: the tap
        // looked like it worked, the details were gone, and the only record was a
        // rejection line on Diagnostics. So the refusal is said here, and only a
        // clipboard that really holds the text earns the haptic.
        void Clipboard.setStringAsync(describeGatewayError(error))
          .then(() => {
            onCopyResult(true);
            haptics.success();
          })
          .catch(() => onCopyResult(false));
      };
      break;
    case 'dismiss':
      // No action button: the kind IS "nothing to do but close it". It used to
      // render no control at all, so the card could never be got rid of.
      onRetry = undefined;
      break;
  }

  const selfClearing = button.kind === 'dismiss';
  useEffect(() => {
    if (!selfClearing) return undefined;
    const timer = setTimeout(onDismiss, DISMISSIBLE_ERROR_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [selfClearing, onDismiss]);

  return (
    <Animated.View entering={entering.fadeIn.duration(Motion.duration.fast)} style={styles.bannerWrap}>
      <ErrorCard
        title={humanized.title}
        cause={humanized.cause}
        affected={humanized.affected}
        next={humanized.next}
        retryLabel={button.kind === 'dismiss' ? undefined : button.label}
        onRetry={onRetry}
        collapsible
        onDismiss={onDismiss}
      />
    </Animated.View>
  );
}

function PairingRequiredBanner({ onShow }: { onShow: () => void }) {
  return (
    <View style={styles.bannerWrap}>
      <Card padding={Spacing.three} style={styles.pairingBanner}>
        <Text variant="headline">Pairing required</Text>
        <Text variant="caption" color="secondary">
          Approve this phone on your PC to finish connecting.
        </Text>
        <Button label="Show pairing code" variant="secondary" size="sm" onPress={onShow} />
      </Card>
    </View>
  );
}

const NO_PENDING_QUESTIONS: AgentQuestion[] = [];
const noQuestionRefresh = async (): Promise<void> => undefined;
const noQuestionAnswer = async (_questionId: string, _answer: QuestionAnswer): Promise<void> => undefined;
const noQuestionDecline = async (_questionId: string): Promise<void> => undefined;
const NO_PENDING_APPROVALS: ApprovalRow[] = [];
const NO_ACTIVITY_RUNS: ActivityRun[] = [];
const NO_BOTS: PublicBot[] = [];
const DOWN_COMPOSER_TONE = { from: '#8A8F98', to: '#17171C' };
const noDecision = async (_id: string, _decision: 'approve' | 'deny'): Promise<void> => undefined;
const noApprovalRefresh = async (_options?: { silent?: boolean }): Promise<void> => undefined;

/** The sheet’s words for a tool’s waiting request. */
function approvalWords(row: ApprovalRow): { command?: string; summary?: string; file?: string } {
  if (/command/i.test(row.operation ?? '')) return { command: row.summary };
  if (/fileChange|applyPatch/i.test(row.operation ?? '')) return { summary: 'Wants to change a file', file: row.summary };
  return { summary: row.summary };
}
const QUESTION_REFRESH_INTERVAL_MS = 3_000;
/** How far below the top of the list a sent message comes to rest. */
const SENT_TOP = 8;

/** Still being written, or cut off by the connection and not ended by the PC. */
function cutBySignal(message: ChatMessage): boolean {
  if (message.streaming) return true;
  return Boolean(message.interrupted && message.interruptedReason && isConnectionError(message.interruptedReason));
}

// Opening the copy changes nothing else on screen.
const stayOnCopy = () => undefined;
export function ChatScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{
    call?: string;
    callRequest?: string;
    callBot?: string;
    engine?: string;
  }>();
  const tokens = useTokens();
  const {
    activeGateway,
    gateways,
    status,
    statusDetail,
    connectionPhase,
    probeMessage,
    lastError,
    clearLastError,
    deviceId,
    pairingDetails,
    sendChatInput,
    activeHello,
    reloadHistory,
    retryAutoConnect,
    retryCommand,
    cancelCommand,
    pendingConfirmation,
    confirmPendingAction,
    cancelPendingConfirmation,
    modelPicker,
    openModelPicker,
    closeModelPicker,
    stopStreaming,
    selectModel,
    clearModelLock,
    modelCatalog,
    modelCatalogError,
    modelCatalogLoaded,
    sessionSelector,
    openSessionSelector,
    closeSessionSelector,
    selectSession,
    sessionList,
    sessionListError,
    sessionListLoaded,
    sessionListHasOlder,
    loadingOlderSessions,
    loadOlderSessions,
    currentSessionId,
    prepareCallSession,
    adoptThreadSession,
    resumeThreadSession,
    pendingRunApproval,
    resolveRunApproval,
    gateHoldsTurns,
    waitingMessage,
    lineUpMessage,
    sendWaitingNow,
    removeWaitingMessage,
    pendingQuestions = NO_PENDING_QUESTIONS,
    refreshPendingQuestions = noQuestionRefresh,
    answerQuestion = noQuestionAnswer,
    declineQuestion = noQuestionDecline,
    pendingApprovals = NO_PENDING_APPROVALS,
    decideApproval = noDecision,
    refreshPendingApprovals = noApprovalRefresh,
    activityRunsForActiveGateway: activityRuns = NO_ACTIVITY_RUNS,
    recentCommands,
    historyLoading,
    hasMoreHistory,
    loadingEarlierHistory,
    loadEarlierMessages,
    createNewSession,
    deleteSessionById,
    deleteLocalMessage,
    disconnectGateway,
    capabilitySnapshot,
    dynamicCommands,
    backends,
    selectedBackendId,
    selectBackend,
    hasBotManagement,
    openBot,
    openDirectChat,
    clearBot,
    botJobs,
    botGroups,
    selectedBotId,
    relatedWorkflows,
    gatewayRequest,
    gatewayFetch,
    requestedSurface,
    clearRequestedSurface,
    requestedComposerFocus,
    clearRequestedComposerFocus,
    requestedComposeRequest,
    clearRequestedComposeRequest,
    activityRunsForActiveGateway,
    chatModel,
    copyChat,
  } = useGateway();

  // The transcript and its send state come from the chat-surface context so
  // a streamed frame re-renders this screen alone, not every mounted tab.
  const { messages, isSending, isCommandRunning } = useChatSurface();

  // The hands-free call is orchestrated above navigation. This screen only
  // builds the target from state it alone holds and hands it to `start`.
  const handsfree = useHandsfreeVoice();
  const {
    active: handsfreeActive,
    canStart: providerCanStartCall,
    end: endHandsfree,
    callThreadProjection,
  } = handsfree;
  const callPlatformSupported = supportsHandsfreeCalls(Platform.OS);
  const callOfferHidden = !callPlatformSupported || handsfree.callsDisabled;
  const canStartHandsfree = providerCanStartCall && !callOfferHidden;
  const [callSheetVisible, setCallSheetVisible] = useState(false);
  const [callBusy, setCallBusy] = useState(false);
  /**
   * Start is opening (or waiting for) this chat's conversation. A chat with no
   * session is not refused any more, so the sheet says it is getting ready for
   * at most `CALL_SESSION_READY_MS` and then lets the call proceed (VS-124).
   */
  const [callPreparing, setCallPreparing] = useState(false);
  const [callCapsLoading, setCallCapsLoading] = useState(false);
  const [callError, setCallError] = useState<string | undefined>();
  const [callPreferenceStored, setCallPreferenceStored] = useState<VoiceEnginePreference>('auto');
  /**
   * The engine a `versutus://call?engine=…` link NAMED, held for the one call
   * that link opened (VS-078). It is an override, never a preference: the saved
   * `voiceEngine` is left exactly as it was, and the next offer without a link
   * puts this back so the call button keeps using what the operator saved.
   */
  const [callLinkEngine, setCallLinkEngine] = useState<VoiceEnginePreference | undefined>(undefined);
  /** What this open of the sheet asks about: the link's engine for its call, otherwise the stored preference. */
  const callPreference = callLinkEngine ?? callPreferenceStored;
  const [callCapabilities, setCallCapabilities] = useState<VoiceEngineCapabilities | null>(null);

  // Keyed by gateway + surface + session so leaving a thread and coming
  // back restores that thread's unsent text, never another Bot's.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // P1: images staged for the next send. Cleared on send, and the attach
  // control only appears when the selected model declares image input.
  // Staged photos, under the thread or the Bot they were attached for.
  const [staged, setStaged] = useState<Record<string, ChatAttachment[]>>({});
  // A denied photo-library permission is a line beside the composer, not a
  // silent return — the paperclip must say why nothing opened.
  const [attachNotice, setAttachNotice] = useState<string | undefined>();
  // A refused clipboard write under the error banner is a line there for the
  // same reason: the tap looked like it worked and the details were gone.
  const [copyNotice, setCopyNotice] = useState<string | undefined>();
  const [dismissedPairingKey, setDismissedPairingKey] = useState<string | null>(null);
  const [overflowVisible, setOverflowVisible] = useState(false);
  const [sessionChangesVisible, setSessionChangesVisible] = useState(false);
  // The Bot's own panel (voice, skills, tools, routines), opened from its name.
  const [botPanelVisible, setBotPanelVisible] = useState(false);
  const [backendPickerVisible, setBackendPickerVisible] = useState(false);
  const [paletteVisible, setPaletteVisible] = useState(false);
  const openPalette = useCallback(() => setPaletteVisible(true), [setPaletteVisible]);
  const [actionMessage, setActionMessage] = useState<ChatMessage | null>(null);
  const [jumpVisible, setJumpVisible] = useState(false);
  // Whether the transcript has scrolled under the chat header. The bar is flat
  // at its rest edge and gains a quiet surface only while something is passing
  // beneath it (spec §4: a scroll-edge surface, not decoration).
  const [refreshing, setRefreshing] = useState(false);
  const [surface, setSurface] = useState<ChatSurface>({ kind: 'opening' });
  const {
    gatewayId: rosterGatewayId,
    rows: rosterRows,
    bots: rosterBots,
    loading: rosterLoading,
    error: rosterError,
    inventoryLoaded,
    groups: groupsState,
    refresh: refreshRoster,
    refreshGroups,
    revalidate: revalidateRoster,
  } = useBotRoster();
  const sheetsRef = useRef<BotSheetsHandle>(null);

  /** The chat's scope on a changes route: its Bot or backend, and its folder. */
  const changesScope = useCallback((sessionId: string) => {
    const folderId = activeGateway?.id ? folderMemory.ofChat(activeGateway.id, sessionId) : undefined;
    return {
      ...(selectedBotId ? { bot: selectedBotId } : selectedBackendId ? { backendId: selectedBackendId } : {}),
      ...(folderId ? { folderId } : {}),
    };
  }, [activeGateway?.id, selectedBackendId, selectedBotId]);
  const loadSessionChanges = useCallback(async (sessionId: string): Promise<SessionChanges> => {
    // A direct Hermes/OpenClaw connection is not a Gate-hosted CLI backend, so
    // no session-diff route exists there to ask.
    if (backends.length === 0) return { supported: false, files: [] };
    // A chat in one of My folders is read in that folder.
    const query = new URLSearchParams(changesScope(sessionId)).toString();
    const suffix = query ? `?${query}` : '';
    const response = await gatewayFetch(
      `/v1/sessions/${encodeURIComponent(sessionId)}/changes${suffix}`,
    );
    const raw = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new Error(`The gateway returned an unreadable session diff (HTTP ${response.status}).`);
    }
    if (!response.ok) {
      const message = body && typeof body === 'object'
        ? (body as { error?: { message?: unknown } }).error?.message
        : undefined;
      throw new Error(typeof message === 'string' ? message : `Could not load session changes (HTTP ${response.status}).`);
    }
    if (!body || typeof body !== 'object' || typeof (body as { supported?: unknown }).supported !== 'boolean'
      || !Array.isArray((body as { files?: unknown }).files)) {
      throw new Error('The gateway returned session changes in an unreadable format.');
    }
    return body as SessionChanges;
  }, [backends.length, changesScope, gatewayFetch]);
  /** A changes write: discard or bring back. Says the Gate's own reason when it refuses. */
  const postChange = useCallback(async (sessionId: string, action: 'discard' | 'restore', body: Record<string, unknown>) => {
    const response = await gatewayFetch(`/v1/sessions/${encodeURIComponent(sessionId)}/changes/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...changesScope(sessionId), ...body }),
    });
    const answer = (await response.json().catch(() => null)) as { copyId?: unknown; error?: { message?: unknown } } | null;
    if (!response.ok) {
      const message = answer?.error?.message;
      throw new Error(typeof message === 'string' ? message : `The PC refused that (HTTP ${response.status}).`);
    }
    return answer ?? {};
  }, [changesScope, gatewayFetch]);
  const discardSessionChange = useCallback(async (sessionId: string, file: SessionChangeFile) => {
    const answer = await postChange(sessionId, 'discard', { path: file.path, fingerprint: file.fingerprint });
    if (typeof answer.copyId !== 'string') throw new Error('The PC discarded nothing it could name.');
    return { copyId: answer.copyId };
  }, [postChange]);
  const restoreSessionChange = useCallback(async (sessionId: string, copyId: string) => {
    await postChange(sessionId, 'restore', { copyId });
  }, [postChange]);
  // ── What the agent may do without asking here: Ask, Auto or Planning (ADR 0028) ──
  const [chatMode, setChatMode] = useState<
    { key: string; mode: ChatMode; rulings: ModeRuling[]; modes: ChatMode[]; start: ChatMode } | null
  >(null);
  /** Bumped to read the chat's mode again, and with it what the mode decided. */
  const [modeReads, setModeReads] = useState(0);
  const [choosingMode, setChoosingMode] = useState(false);
  const [modeBusy, setModeBusy] = useState(false);
  const [modeError, setModeError] = useState<string | null>(null);
  const modeKey = activeGateway?.id && currentSessionId && backends.length > 0
    ? `${activeGateway.id}:${selectedBotId ?? selectedBackendId ?? ''}:${currentSessionId}`
    : null;
  useEffect(() => {
    if (!modeKey || !currentSessionId) return;
    let current = true;
    const query = new URLSearchParams(changesScope(currentSessionId)).toString();
    void Promise.resolve()
      .then(() => gatewayFetch(`/v1/sessions/${encodeURIComponent(currentSessionId)}/mode${query ? `?${query}` : ''}`))
      .then(async (response) => {
        // An older Gate has no modes: the control stays hidden.
        const body = response.ok
          ? ((await response.json()) as { mode?: unknown; rulings?: unknown; modes?: unknown; start?: unknown })
          : null;
        const mode = parseChatMode(body?.mode);
        if (current) {
          setChatMode(mode
            ? { key: modeKey, mode, rulings: parseModeRulings(body?.rulings), ...parseModeChoices(body) }
            : null);
        }
      })
      .catch(() => {
        // A read that failed keeps what was shown; only a new chat starts empty.
        if (current) setChatMode((prev) => (prev?.key === modeKey ? prev : null));
      });
    return () => { current = false; };
  }, [changesScope, currentSessionId, gatewayFetch, modeKey, modeReads]);
  const thisChatMode = chatMode && chatMode.key === modeKey ? chatMode.mode : null;
  const modeRulings = useMemo(
    () => (chatMode && chatMode.key === modeKey ? chatMode.rulings : []),
    [chatMode, modeKey],
  );
  const chooseChatMode = async (mode: ChatMode) => {
    if (!currentSessionId || !modeKey || modeBusy) return;
    setModeBusy(true);
    setModeError(null);
    try {
      const response = await gatewayFetch(`/v1/sessions/${encodeURIComponent(currentSessionId)}/mode`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...changesScope(currentSessionId), mode }),
      });
      const answer = (await response.json().catch(() => null)) as { mode?: unknown; error?: { message?: unknown } } | null;
      const set = response.ok ? parseChatMode(answer?.mode) : null;
      if (!set) {
        const message = answer?.error?.message;
        throw new Error(typeof message === 'string' ? message : 'The PC didn’t change the mode.');
      }
      // Said only once the PC has it.
      setChatMode((prev) => (prev?.key === modeKey
        ? { ...prev, mode: set }
        : { key: modeKey, mode: set, rulings: [], ...parseModeChoices(null) }));
      setChoosingMode(false);
    } catch (cause) {
      setModeError(cause instanceof Error ? cause.message : 'The PC didn’t change the mode.');
    } finally {
      setModeBusy(false);
    }
  };
  const [routineState, setRoutineState] = useState<RoutinesState & { botId?: string }>({
    ...EMPTY_ROUTINES,
  });
  const [skillsState, setSkillsState] = useState<SkillsState & { botId?: string }>({
    ...EMPTY_SKILLS,
  });
  // A Bot's routines and skills travel with its export only when this screen
  // has read them for that very Bot.
  const handoffExtras = useCallback(
    (botId: string) => ({
      skills: skillsState.botId === botId ? skillsState.skills : [],
      routines: routineState.botId === botId ? routineState.jobs : [],
    }),
    [routineState, skillsState],
  );
  const [toolsetsState, setToolsetsState] = useState<ToolsetsState & { surfaceKey?: string }>({
    ...EMPTY_TOOLSETS,
  });
  const [spendState, setSpendState] = useState<SessionSpendState & { surfaceKey?: string }>({
    ...EMPTY_SESSION_SPEND,
  });
  // A manual re-read has no gesture to ride on — the spend refresh key is
  // fully derived — so Retry bumps this tick, which is folded into the key
  // below and re-runs the spend effect with the same read.
  const [spendRetryTick, setSpendRetryTick] = useState(0);
  // A finished turn bumps this tick instead, so the only re-read a chat turn
  // still buys the glance is the one at its end.
  const [spendFinishTick, setSpendFinishTick] = useState(0);
  // ── The opening: who stands in the light, and what waits on you ──
  const isFocused = useIsFocused();
  const pc = usePcHealth(isFocused);
  const hermesDown = pc.now?.hermes.find(h => h.state !== 'up');
  const rosterOwned = !rosterGatewayId || rosterGatewayId === activeGateway?.id;
  const openingBots = rosterOwned ? rosterBots : NO_BOTS;
  const openingLoading = !rosterOwned || rosterLoading || Boolean(hermesDown && rosterError && !openingBots.length);
  // A list of Bots that could not be read while Hermes was down is read again
  // once it is back: nothing else asks until the line is tapped.
  const hermesWasDown = useRef(false);
  const rosterUnread = Boolean(rosterError) && openingBots.length === 0;
  useEffect(() => {
    if (hermesDown) hermesWasDown.current = true;
    else if (pc.now && hermesWasDown.current) {
      hermesWasDown.current = false;
      if (rosterUnread) void refreshRoster();
    }
  }, [hermesDown, pc.now, rosterUnread, refreshRoster]);
  const manifestAlternatives = useMemo<PublicBot[]>(() => hermesDown && openingLoading ? (backends ?? []).flatMap(backend => {
    const runtime = backend.adapterId;
    if ((runtime !== 'claude-code' && runtime !== 'codex') || (backend.state !== 'ready' && backend.state !== 'busy')) return [];
    return [{ id: runtime, displayName: runtime === 'codex' ? 'Codex' : 'Claude Code', routable: true, backendId: backend.id, runtime }];
  }) : [], [hermesDown, openingLoading, backends]);
  const waiting = useMemo(() => waitingQueue(pendingQuestions, pendingApprovals), [pendingQuestions, pendingApprovals]);
  const opening = useOpeningBot({
    gatewayId: activeGateway?.id,
    bots: openingBots,
    provisional: manifestAlternatives,
    loading: openingLoading,
    status,
    waiting,
  });
  const onOpening = surface.kind === 'opening';
  const gatewayLabel = gatewayName(activeGateway, 'your Gate');
  const { height: windowHeight } = useWindowDimensions();
  const openingBotId = opening.botId;
  const openingBot = opening.front;
  const knownBackend = backends?.find(backend => backend.adapterId === openingBotId || backend.id === openingBotId);
  const pendingHermes = knownBackend && knownBackend.adapterId !== 'hermes' ? undefined
    : pc.now?.hermes.find(h => h.id === knownBackend?.id) ?? hermesDown;
  const openingHermes = openingBot ? pc.hermesFor(openingBot) : opening.pending ? pendingHermes : undefined;
  const openingDown = openingHermes && openingHermes.state !== 'up' ? openingHermes : undefined;
  const availableBots = [...opening.ready, ...manifestAlternatives.filter(bot => !opening.ready.some(row => row.id === bot.id))]
    .filter(bot => {
      const hermes = pc.hermesFor(bot);
      return !bot.lastSeen && (!hermes || hermes.state === 'up');
    });
  const openingBlocked = Boolean(onOpening && openingDown);
  const [switchVisible, setSwitchVisible] = useState(false);
  // Words typed before this device knows who the Bot is. They belong to
  // whoever steps into the light, so nothing typed from the first frame is lost.
  const [earlyWords, setEarlyWords] = useState<{ gatewayId: string; text: string }>();
  const draftThread = useMemo(
    () =>
      composerDraftThread({
        gatewayId: activeGateway?.id,
        surface,
        sessionId: currentSessionId,
      }),
    [activeGateway?.id, surface, currentSessionId],
  );
  // Where the composer on screen writes: the conversation's own draft, or on
  // the opening the one kept for the Bot in the light.
  const writingThread = useMemo(
    () => (onOpening && activeGateway?.id ? openingDraftThread(activeGateway.id, openingBotId) : draftThread),
    [activeGateway?.id, draftThread, onOpening, openingBotId],
  );
  const nobodyYet = onOpening && opening.pending && !openingBotId;
  // The line beside the composer was about who and where you were.
  const noticeAt = `${activeGateway?.id}|${surface.kind}|${surface.kind === 'bot' ? surface.botId : ''}|${onOpening ? openingBotId : ''}`;
  const [noticedAt, setNoticedAt] = useState(noticeAt);
  if (noticedAt !== noticeAt) {
    setNoticedAt(noticeAt);
    setAttachNotice(undefined);
  }
  const early = onOpening && earlyWords?.gatewayId === activeGateway?.id ? earlyWords?.text : undefined;
  const stored = writingThread && !nobodyYet ? readComposerDraft(drafts, writingThread) : '';
  const draft = early ? spokenDraftText(stored, early) : stored;
  const setDraft = useCallback(
    (text: string) => {
      if (!writingThread) return;
      if (nobodyYet) {
        setEarlyWords({ gatewayId: writingThread.gatewayId, text });
        return;
      }
      setEarlyWords(undefined);
      setDrafts((prev) => applyComposerDraft(prev, writingThread, text));
      void saveComposerDraft(writingThread, text);
    },
    [nobodyYet, writingThread],
  );
  useEffect(() => {
    if (!writingThread) return;
    const thread = writingThread;
    const key = composerDraftKey(thread);
    let cancelled = false;
    void loadComposerDraft(thread).then((text) => {
      if (cancelled) return;
      setDrafts((prev) => {
        if (prev[key] !== undefined) return prev;
        return applyComposerDraft(prev, thread, text);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [writingThread]);
  // A chat whose first reply named its session after the operator had already
  // left it reopens on that session. The id was kept for the chat the turn was
  // SENT from, not for whatever was open when the header arrived, so this is
  // the only place that can claim it (VS-124 item 3).
  useEffect(() => {
    if (currentSessionId || !draftThread || !resumeThreadSession) return;
    resumeThreadSession();
  }, [currentSessionId, draftThread, resumeThreadSession]);
  // A call's recovery merges surviving speech into the stored draft on every
  // terminal path (promoteHandsfreeRecovery in the provider's teardown), but
  // a call is ended from the banner while THIS screen stays mounted — the
  // hydration above already ran, first-write-wins, so the promoted words
  // would land in storage and never repaint. Re-read the stored draft once on
  // the call's terminal edge (active → false) and paint what recovery left.
  const handsfreeWasActiveRef = useRef(false);
  useEffect(() => {
    const wasActive = handsfreeWasActiveRef.current;
    handsfreeWasActiveRef.current = handsfreeActive;
    if (!wasActive || handsfreeActive || !draftThread) return;
    const thread = draftThread;
    let cancelled = false;
    void loadComposerDraft(thread).then((text) => {
      if (cancelled) return;
      setDrafts((prev) => applyComposerDraft(prev, thread, text));
    });
    return () => {
      cancelled = true;
    };
  }, [draftThread, handsfreeActive]);
  // Staged photos belong to ONE thread, exactly as the text above does: the
  // drafts are keyed by gateway + surface + session, and photos were not — so
  // two photos composed in one Bot's Chat rode the next turn typed into another
  // Bot's, or were POSTed to another gateway entirely, with nothing but a
  // removal chip to say whose they had been. Leaving the thread drops them,
  // which also lets this phone give the base64 back.
  //
  // Deferred a tick like every other producer in this repo: writing state
  // straight from an effect body trips react-hooks/set-state-in-effect.
  const writingKeyNow = writingThread ? composerDraftKey(writingThread) : undefined;
  // Like the words, photos attached before anyone is known go to whoever steps into the light.
  const earlyPhotos = activeGateway?.id ? `${activeGateway.id}:early:opening` : undefined;
  const attachmentsThread = nobodyYet ? earlyPhotos : writingKeyNow;
  const inherited = onOpening && !nobodyYet && earlyPhotos ? staged[earlyPhotos] : undefined;
  const own = attachmentsThread ? staged[attachmentsThread] : undefined;
  const attachments = useMemo(
    () => (inherited ? [...inherited, ...(own ?? NO_ATTACHMENTS)] : (own ?? NO_ATTACHMENTS)),
    [inherited, own],
  );
  const setAttachmentsFor = useCallback(
    (key: string | undefined, update: (current: ChatAttachment[]) => ChatAttachment[], early?: string) => {
      if (!key) return;
      setStaged((all) => {
        const carried = early ? all[early] : undefined;
        const next = { ...all, [key]: update([...(carried ?? []), ...(all[key] ?? [])]) };
        if (early && carried) delete next[early];
        return next;
      });
    },
    [],
  );
  // The thread the staged photos belong to, readable from an async continuation.
  // Every attachment path waits on the OS (a permission prompt, the picker, a
  // file read), and the surface can change while it waits — a Bot Chat from a
  // quick reply or a deep link, a roster row, a gateway switch. A closure
  // captures the thread the tap happened in; this ref names the thread the
  // screen shows NOW, so a pick that resolves after the switch can be dropped
  // instead of appending to (or clearing) the new thread's composer.
  const attachmentsOwnerRef = useRef<string | undefined>(attachmentsThread);
  useEffect(() => {
    attachmentsOwnerRef.current = attachmentsThread;
    return () => {
      // Unmount ends every in-flight pick's claim: nothing may land on a
      // composer that is gone, and nothing may clear a later mount's contents.
      attachmentsOwnerRef.current = undefined;
    };
  }, [attachmentsThread]);
  // What the handlers write to: the thread on screen when they answer.
  const setAttachments = useCallback(
    (update: ChatAttachment[] | ((current: ChatAttachment[]) => ChatAttachment[])) =>
      setAttachmentsFor(
        attachmentsOwnerRef.current,
        typeof update === 'function' ? update : () => update,
        onOpening && !nobodyYet ? earlyPhotos : undefined,
      ),
    [earlyPhotos, nobodyYet, onOpening, setAttachmentsFor],
  );
  // Leaving a conversation drops its photos. The opening keeps each Bot's.
  useEffect(() => {
    const timer = setTimeout(() => {
      setStaged((all) => {
        const kept = Object.entries(all).filter(([key]) => key === attachmentsThread || key.endsWith(':opening'));
        return kept.length === Object.keys(all).length ? all : Object.fromEntries(kept);
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [attachmentsThread]);

  // The list is back on screen: read what has grown old since it was last here.
  useEffect(() => {
    if (surface.kind === 'opening') revalidateRoster();
  }, [revalidateRoster, surface.kind]);
  // The active Bot, named once for every Bot-keyed surface below (its skills,
  // its tools, and the voice its replies are read in).
  const botSurfaceId = surface.kind === 'bot' ? surface.botId : undefined;
  // The roster's record for the Bot this thread talks to, when it has been
  // read: the header's name, the Bot panel and the empty-thread welcome all
  // draw from it.
  const activeBotRow = useMemo(
    () =>
      surface.kind === 'bot'
        ? rosterRows.find(
            (row): row is Extract<RosterRow, { kind: 'bot' }> =>
              row.kind === 'bot' && row.bot.id === surface.botId,
          )?.bot
        : undefined,
    [rosterRows, surface],
  );
  // What this Bot's runtime can honestly serve. Memory, skills and routines
  // are a Hermes profile's own tree (ADR 0016); every other runtime — OpenCode,
  // Claude Code, Codex — gets the reduced surface instead of panes that only
  // ever answer a refusal. Runtime absent stays Hermes, as it always was.
  const activeBotFeatures = botProfileFeatures(activeBotRow?.runtime);
  const activeBotRoutineScope = useMemo<RoutineScope | undefined>(
    () => botSurfaceId ? { backendId: activeBotRow?.backendId ?? undefined, botId: botSurfaceId } : undefined,
    [activeBotRow?.backendId, botSurfaceId],
  );
  // The speaker is one conversation's own opt-in (B2), held in this device's
  // store beside a Bot's voice, so the flag is read and written here and the
  // gateway is asked nothing. Whether this device has a voice to read a reply
  // in is the platform's own answer, and the header offers the control only
  // where a tap can finish. That answer is the same read the picker's rows come
  // from (below), so one return paints both and the two surfaces cannot
  // disagree about what this device has.
  const speakerKey = draftThread ? speakerPreferenceKey(draftThread) : undefined;
  const [speakerOn, setSpeakerOn] = useState(false);
  const [speechReady, setSpeechReady] = useState(false);
  // The one-time silent-mode hint B2 asks for (`FUTURE-ITEMS.md:441-442`):
  // whether this device is still owed it, and whether the line is drawn. Both
  // come off the store's own rule, which is handed the platform — the screen
  // authors no platform test of its own, so a device that is not iOS is never
  // owed a hint at all.
  const [silentHintOwed, setSilentHintOwed] = useState(false);
  const [silentHintShown, setSilentHintShown] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void loadVoicePreferences().then((stored) => {
      if (cancelled) return;
      setSpeakerOn(speakerKey ? readSpeakerOn(stored, speakerKey) : false);
      setSilentHintOwed(shouldShowSilentModeHint(stored, Platform.OS));
      // The line belongs to the edge that drew it: a conversation the screen
      // opens or returns to starts without one.
      setSilentHintShown(false);
    });
    return () => {
      cancelled = true;
    };
  }, [speakerKey]);
  const handleSpeakerPress = useCallback(() => {
    const key = speakerKey;
    if (!key) return;
    const next = !speakerOn;
    // A toggle-off is one of the two ways a reply is silenced (B2), and it
    // silences it while the flag it belongs to is still on. The one-time hint
    // goes with the speaker it came with: it is a hint, not an error.
    if (!next) {
      void stopSpeech();
      setSilentHintShown(false);
    }
    setSpeakerOn(next);
    // The hint is drawn on the edge the speaker comes on, and the
    // acknowledgement rides the SAME write as the flag — so it is cleared as
    // it is shown, and this device is never told twice.
    const showHint = next && silentHintOwed;
    if (showHint) {
      setSilentHintShown(true);
      setSilentHintOwed(false);
    }
    // The blob is folded and written through the store's own queue, so this
    // one conversation's flag moves without dropping a Bot's voice beside it —
    // and without a tap on a voice chip landing inside this write and being
    // erased by it.
    void updateVoicePreferences((stored) => {
      const written = applySpeakerOn(stored, key, next);
      return showHint ? acknowledgeSilentModeHint(written) : written;
    }).catch(reportVoicePreferencesWriteFailure);
  }, [speakerKey, speakerOn, silentHintOwed]);

  // A Bot's own voice (B2) is the same device store's, keyed by the gateway and
  // the Bot so one name on two gateways is two voices. The rows are this
  // device's own list through the pure fold, the choice is read with the
  // store's own read, and the reply is read in it — the screen authors neither
  // the key, the order nor the rule. The WHOLE entry is kept rather than its
  // identifier alone, because the rate and pitch beside it are how that voice
  // speaks: they are what the refinement rows mark and what a reply is read
  // with, and neither is the screen's to know.
  const botVoiceKey =
    activeGateway && botSurfaceId ? botVoicePreferenceKey(activeGateway.id, botSurfaceId) : undefined;
  const [botVoice, setBotVoice] = useState<BotVoice | undefined>(undefined);
  const botVoiceId = botVoice?.voiceIdentifier;
  const [deviceVoices, setDeviceVoices] = useState<unknown[]>([]);
  // The list is this device's, and a voice is installed in the phone's own
  // settings while this app is alive — so it is read again on every return to
  // this surface rather than once at a mount a tab screen never repeats. Both
  // routes back in are needed: a download is made by LEAVING the app, which
  // backgrounds this screen rather than blurring its route, so the foreground
  // edge is what catches that trip and the tab's own focus is what asks the
  // device again once the operator is back. The header's own availability
  // answer is this same read asked as the seam's rule, so a device that gains a
  // voice gains its toggle here too, rather than a Voice section whose pick
  // nothing could turn on. What the rows are drawn from is unchanged — the fold
  // still decides what a usable row is, and a device the platform names no
  // voice for is still handed nothing to draw.
  const refreshDeviceVoices = useCallback(() => {
    let live = true;
    void availableVoices().then((voices) => {
      if (!live) return;
      setDeviceVoices(voices);
      setSpeechReady(speechAvailableFrom(voices));
    });
    return () => {
      live = false;
    };
  }, []);
  useFocusEffect(refreshDeviceVoices);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshDeviceVoices();
    });
    return () => subscription.remove();
  }, [refreshDeviceVoices]);
  useEffect(() => {
    let cancelled = false;
    void loadVoicePreferences().then((stored) => {
      if (!cancelled) setBotVoice(botVoiceKey ? readBotVoice(stored, botVoiceKey) : undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [botVoiceKey]);
  const botVoiceChoices = useMemo(
    () => botVoiceOptions(deviceVoices, botVoiceId),
    [deviceVoices, botVoiceId],
  );
  // The rate and pitch rows under those chips: the fold's own ladder, marked
  // with the step this Bot stands at. A Bot stored with no voice is answered no
  // rows at all, so the control appears exactly where it has somewhere to
  // write — and every step it offers is the module's.
  const botVoiceRefinements = useMemo(() => botVoiceRefinementRows(botVoice), [botVoice]);
  const handleBotVoiceSelect = useCallback(
    (identifier: string | undefined) => {
      const key = botVoiceKey;
      if (!key) return;
      // The chip lights before the blob is read, and the entry's own
      // refinements ride along: the store merges the patch onto what it holds,
      // so a voice change leaves this Bot's rate and pitch standing.
      setBotVoice((current) => (identifier ? { ...current, voiceIdentifier: identifier } : undefined));
      // The blob is folded and written through the store's own queue, so one Bot's
      // voice moves without dropping this conversation's speaker flag.
      void updateVoicePreferences((stored) =>
        identifier
          ? applyBotVoice(stored, key, { voiceIdentifier: identifier })
          : clearVoicePreference(stored, key),
      ).catch(reportVoicePreferencesWriteFailure);
    },
    [botVoiceKey],
  );
  const handleBotVoiceRefine = useCallback(
    (field: BotVoiceRefinementField, value: number) => {
      const key = botVoiceKey;
      if (!key) return;
      // A step this ladder does not hold is refused rather than rounded to a
      // neighbour, so nothing is written and nothing is shown to have moved.
      const patch = botVoiceRefinementPatch(field, value);
      if (!patch) return;
      // The blob is folded and written through the store's own queue, so one Bot's
      // rate moves without dropping its voice, its pitch or this
      // conversation's speaker flag — and what the control shows is the store's
      // own read of what was actually written, not the step that was tapped.
      void updateVoicePreferences((stored) => {
        const written = applyBotVoice(stored, key, patch);
        setBotVoice(readBotVoice(written, key));
        return written;
      }).catch(reportVoicePreferencesWriteFailure);
    },
    [botVoiceKey],
  );

  // The transcript's own tail decides what the speaker owes — the rule is
  // `speakerAction`'s, in `src/lib/voice/speech-reply.ts` — so a finished
  // reply is read, a new turn silences the queue, and everything still
  // arriving is left alone. What has been read is remembered by message id,
  // per conversation and per flag: a re-render cannot read one reply twice,
  // and a thread just opened or a speaker just turned on is not read back at
  // the operator — only what arrives from there is new.
  const transcriptTail = messages.length ? messages[messages.length - 1] : undefined;
  const speakerMemoryRef = useRef<{ thread?: string; flag: boolean; id?: string }>({
    flag: false,
  });
  useEffect(() => {
    const memory = speakerMemoryRef.current;
    if (memory.thread !== speakerKey || memory.flag !== speakerOn) {
      speakerMemoryRef.current = { thread: speakerKey, flag: speakerOn, id: transcriptTail?.id };
      return;
    }
    if (!speakerOn) return;
    const action = speakerAction(transcriptTail);
    if (action.kind === 'silence') {
      void stopSpeech();
      return;
    }
    if (action.kind !== 'speak') return;
    if (memory.id === transcriptTail?.id) return;
    speakerMemoryRef.current = { thread: speakerKey, flag: speakerOn, id: transcriptTail?.id };
    // The Bot's own voice, where this device stored one — the rate and pitch it
    // speaks at ride the same entry — and a Bot with none is read with the
    // platform's own defaults, which is exactly what an empty `ReplyVoice`
    // leaves standing.
    void speakReply(action.text, botVoice ?? {});
  }, [transcriptTail, speakerKey, speakerOn, botVoice]);
  const { parallaxY, onScroll } = useAmbientParallaxScroll();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<TranscriptItem>>(null);
  // The composer's input of whichever composer surface is up, so a Bot Chat
  // link (item 8) and a shared text (item 5) can put the cursor in the field
  // they open. The screen holds the handle because the screen decides whether a
  // request applies at all; the composer — and a group room's dock, a thread of
  // the same draft store — just hands its field over. Only one of the two is
  // ever mounted, so the handle is the field that is actually on screen.
  const composerInputRef = useRef<TextFieldHandle>(null);
  const pinnedRef = useRef(true);
  // The transcript's auto-scroll bookkeeping: at most one `scrollToEnd` per
  // frame while the operator is pinned to the bottom. The reducer is pure
  // (`@/lib/chat/auto-scroll`); these two refs are all the screen keeps.
  const autoScrollRef = useRef<AutoScrollState>(INITIAL_AUTO_SCROLL);
  const autoScrollFrameRef = useRef<number | null>(null);
  const atTopRef = useRef(true);
  // Your finger on the page always wins over following the reply.
  const draggingRef = useRef(false);
  // To the end by the heights the list has told us. Its own `scrollToEnd` adds up
  // rows and a footer it may not have measured yet, and stops short of the room.
  const endRef = useRef({ content: 0, viewport: 0 });
  const scrollToLatestEnd = useCallback((animated: boolean) => {
    const { content, viewport } = endRef.current;
    if (!content || !viewport) listRef.current?.scrollToEnd({ animated });
    else listRef.current?.scrollToOffset({ offset: Math.max(0, content - viewport), animated });
  }, []);
  const [unseenAnswer, setUnseenAnswer] = useState(false);
  const wroteRef = useRef(false);
  const jumpVisibleRef = useRef(false);
  // Latest-commit mirror of `messages` so callbacks that need the list stay
  // referentially stable while a turn streams (see handleResumeMessage).
  const messagesRef = useRef<ChatMessage[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  // What the chat's mode did on its own is drawn as lines in the thread (ADR 0028).
  const transcriptMessages = useMemo(() =>
    withModeRulings(mergeCallThreadTranscript(
      callThreadProjection,
      draftThread ? composerDraftKey(draftThread) : undefined,
      messages,
    ), modeRulings), [callThreadProjection, draftThread, messages, modeRulings]);

  // Every surface change funnels through here so the screen-local backends
  // section cannot outlive the configurable thread it belongs to (rook
  // 2026-08-24): navigating to a bot room, group room or the roster closes
  // it together with everything else that thread owned. Provider-owned
  // session/model flags are untouched — they stay valid on every surface.
  const showSurface = useCallback((next: ChatSurface) => {
    setBackendPickerVisible(false);
    setSurface(next);
  }, []);

  // Android's system back follows the header's back control: a thread, a room
  // or configurable chat returns to the roster before the app itself is
  // allowed to close. Without this the one gesture every Android owner uses
  // leaves the product instead of walking one level up inside it. Sheets and
  // the keyboard are native consumers and get the press first; this only sees
  // what they did not take.
  useEffect(() => {
    if (Platform.OS !== 'android' || surface.kind === 'opening') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      showSurface({ kind: 'opening' });
      return true;
    });
    return () => subscription.remove();
  }, [showSurface, surface.kind]);

  // Open one Bot's Chat and stay there only if it opened. `openBot` answers a
  // refusal instead of throwing, so a caller that waits only for a rejection
  // cannot see the two `false` paths that matter here — a superseded open
  // (`isCurrent()` false) and a client that cannot scope sessions — and is left
  // on a Bot thread the provider never switched to, with an empty transcript, a
  // working composer and nothing on screen saying so (OPEN-7). Both answers mean
  // the same thing to this screen: nothing opened, so the operator goes back to
  // the roster. This is the contract the deep-link router already reads.
  const showBotSurface = useCallback(
    (botId: string, sessionId?: string) => {
      showSurface({ kind: 'bot', botId });
      void openBot(botId)
        .then((opened) => {
          if (!opened) {
            showSurface({ kind: 'opening' });
            return;
          }
          if (sessionId) selectSession(sessionId);
        })
        .catch(() => {
          showSurface({ kind: 'opening' });
        });
    },
    [openBot, selectSession, showSurface],
  );

  const showGroupSurface = useCallback(
    (groupId: string) => showSurface({ kind: 'group', groupId }),
    [showSurface],
  );

  // A request to move the surface, from outside this screen — the quick-reply
  // path opens a Bot Chat in the provider, which reloads the transcript this
  // screen renders but cannot reach `showSurface`. Without this the header and
  // the backends picker would keep naming the thread the operator left, over a
  // transcript that is now the Bot Chat's. Applied once and cleared, so it can
  // never fight the operator's own next navigation.
  useEffect(() => {
    if (!requestedSurface) return undefined;
    // Deferred a tick like every other producer in this repo: writing state
    // straight from an effect body trips react-hooks/set-state-in-effect.
    const timer = setTimeout(() => {
      showSurface(requestedSurface);
      clearRequestedSurface();
    }, 0);
    return () => clearTimeout(timer);
  }, [requestedSurface, showSurface, clearRequestedSurface]);

  // A Bot Chat link opens a thread and asks for the cursor in the composer it
  // opens (item 8). The request rides on the provider because the open is a
  // gateway read; it is applied only where it can be honoured — this screen,
  // while it is the tab in front of the operator, showing the Bot Chat the
  // request names — so it can never open the keyboard over a screen the
  // operator has left. A request that names another thread is held rather than
  // dropped: the promise was that Bot Chat. Cleared as it is applied, because a
  // focus is a one-shot and not a surface.
  useEffect(() => {
    if (!requestedComposerFocus || !isFocused) return undefined;
    if (!composerFocusApplies(requestedComposerFocus, surface)) return undefined;
    // Deferred a tick like every other producer in this repo — and the field
    // has to be mounted before it can take the cursor.
    const timer = setTimeout(() => {
      composerInputRef.current?.focus();
      clearRequestedComposerFocus();
    }, 0);
    return () => clearTimeout(timer);
  }, [requestedComposerFocus, isFocused, surface, clearRequestedComposerFocus]);

  // A shared text that arrived from outside the app — item 5's
  // `versutus://compose` link, and a native share later — waits on the provider
  // until the thread it is for is the one in front of the operator. It is
  // written through the composer's one writer and composed with the rule the
  // spoken draft states, so words already typed are never dropped and the
  // shared text is never re-worded: shared content is untrusted input, and what
  // lands is a draft the operator reviews — nothing on this path sends. Applied
  // once and cleared, because a request is a one-shot like a focus and must not
  // fight the operator's own next edit. A request naming another thread, or one
  // that arrives before a thread is up, is HELD rather than dropped: the
  // promise was that thread's draft. Writing the key is what makes the hold
  // safe against the load above — the async read fills a thread's draft only
  // where nothing has written it yet.
  //
  // The workspace is part of whether a request is for this thread: a request
  // names the workspace it arrived in, and the draft this writes is saved under
  // the draft key's own gateway (`draftThread.gatewayId`) — so words shared
  // into one workspace are never written into another's thread.
  useEffect(() => {
    if (!requestedComposeRequest || !isFocused || !writingThread || nobodyYet) return undefined;
    if (!composeRequestApplies(requestedComposeRequest, surface, writingThread.gatewayId)) return undefined;
    // The thread's own stored draft has to have been read first. On a cold
    // start the load above and this effect are in flight together, and that
    // load keeps whatever a thread already holds (`if (prev[key] !== undefined)
    // return prev;`): a shared text written before the read lands is the value
    // that stays, and the words the operator had left in that thread never
    // arrive. A reading is recorded even when it is empty, so the key's
    // presence is the answer.
    if (drafts[composerDraftKey(writingThread)] === undefined) return undefined;
    // Deferred a tick like every other producer in this repo — and the field
    // has to be mounted before it can take the cursor.
    const timer = setTimeout(() => {
      setDraft(spokenDraftText(draft, requestedComposeRequest.text));
      composerInputRef.current?.focus();
      clearRequestedComposeRequest();
    }, 0);
    return () => clearTimeout(timer);
  }, [
    requestedComposeRequest,
    isFocused,
    writingThread,
    nobodyYet,
    drafts,
    draft,
    surface,
    setDraft,
    clearRequestedComposeRequest,
  ]);

  // Stable header callbacks. The chat header is memoized (chat-header.tsx) so it
  // skips a re-render when only the transcript changes; inline arrow wrappers here
  // would hand it a fresh function identity every frame and defeat that memo. These
  // wrappers keep a single reference for the whole surface so the header is skipped
  // during a streaming turn. Each is built from a stable dependency (a callback or a
  // useState setter), so its identity never changes across renders.
  const handleHeaderSessionPress = useCallback(() => {
    void openSessionSelector();
  }, [openSessionSelector]);
  const handleHeaderModelPress = useCallback(() => {
    void openModelPicker('default');
  }, [openModelPicker]);
  const handleHeaderOverflowPress = useCallback(() => {
    setOverflowVisible(true);
  }, []);
  const handleHeaderBackendPress = useCallback(() => {
    setBackendPickerVisible(true);
  }, []);
  const handleHeaderRosterPress = useCallback(() => {
    clearBot();
    showSurface({ kind: 'opening' });
  }, [clearBot, showSurface]);
  const handleHeaderMenuPress = useCallback(() => {
    navigation.dispatch({ type: 'OPEN_DRAWER' });
  }, [navigation]);
  // Settings entry on the Chat chrome itself: the ≤3-taps test reaches it
  // straight from any Chat surface instead of detouring through Home's gear.
  const handleHeaderSettingsPress = useCallback(() => {
    router.push('/gateway/settings');
  }, [router]);

  const pairingKey = `${deviceId ?? ''}:${pairingDetails?.requestId ?? ''}`;
  // What the transcript itself says, in ONE walk. This screen re-renders on
  // every coalesced delta batch, so two `some`/`filter` scans of the message
  // window were paid per streamed frame — and `filter` allocated an array each
  // time for a number. One memoised pass answers both.
  const transcriptAnswers = useMemo(() => {
    let streaming = false;
    let working = false;
    let queued = 0;
    for (const message of messages) {
      if (message.streaming) streaming = true;
      if (message.command?.status === 'running') working = true;
      if (message.queued) queued += 1;
    }
    return { streaming, working, queued };
  }, [messages]);
  const isStreaming = isSending || transcriptAnswers.streaming;
  // What Auto or Planning decides during a reply is read while the reply runs,
  // and once more when it ends, so its lines appear as the work happens.
  const modeActs = thisChatMode === 'auto' || thisChatMode === 'planning';
  const [streamedBefore, setStreamedBefore] = useState(isStreaming);
  if (streamedBefore !== isStreaming) {
    setStreamedBefore(isStreaming);
    if (!isStreaming && modeActs) setModeReads((count) => count + 1);
  }
  useEffect(() => {
    if (!isStreaming || !modeActs) return;
    const timer = setInterval(() => setModeReads((count) => count + 1), 4_000);
    return () => clearInterval(timer);
  }, [isStreaming, modeActs]);
  const listPaddingBottom = chatTranscriptContentPaddingBottom({ platform: Platform.OS, insetBottom: insets.bottom });
  const {
    room,
    anchor: anchorSent,
    reset: resetRoom,
    setRows,
    measureRow,
    onViewport,
    onScrolled,
    onContent,
    takeGlide,
  } = useSendRoom({ live: isStreaming, top: SENT_TOP, paddingBottom: listPaddingBottom, gap: Spacing.two });
  const roomThreadRef = useRef<{ surface?: string; session?: string }>({});
  // A reply that finished while you were reading further up is a new answer.
  useEffect(() => {
    if (isStreaming) wroteRef.current = true;
    else if (wroteRef.current) {
      wroteRef.current = false;
      if (jumpVisibleRef.current) setUnseenAnswer(true);
    }
  }, [isStreaming]);
  // While a Bot is replying the room is a little brighter; it settles after.
  useEffect(() => {
    signalSpeaking(isStreaming);
  }, [isStreaming]);
  useEffect(() => () => signalSpeaking(false), []);
  // While a tool or command runs the room breathes; it settles when it ends.
  const isWorking = transcriptAnswers.working;
  useEffect(() => {
    signalWorking(isWorking);
  }, [isWorking]);
  useEffect(() => () => signalWorking(false), []);
  const queuedCount = transcriptAnswers.queued;
  const showPairingSheet = status === 'pairing' && !!deviceId && dismissedPairingKey !== pairingKey;
  // Dismiss hides the sheet without ending pairing — this banner is the way
  // back to the same approve code while status stays pairing.
  const showPairingBanner = status === 'pairing' && !!deviceId && dismissedPairingKey === pairingKey;
  // The registry build walks every command, dynamic entry, and skill, so it
  // runs only when one of its inputs changes — not on every streamed frame
  // that re-renders this screen while the draft holds `/`.
  const slashSuggestions = useMemo(
    () =>
      draft.trimStart().startsWith('/')
        ? getSlashCommandSuggestions(
            draft,
            activeHello,
            recentCommands,
            capabilitySnapshot.methods,
            dynamicCommands,
            12,
            skillsState.skills,
            relatedWorkflows,
          )
        : [],
    [draft, activeHello, recentCommands, capabilitySnapshot.methods, dynamicCommands, skillsState.skills, relatedWorkflows],
  );
  // Stable across streamed frames (icons + drafts never change) so the memoized
  // ChatComposer short-circuits when only `messages` changed.
  const quickActions: { label: string; draft: string; icon: IconName }[] = useMemo(
    () => [
      { label: 'Run', draft: '/run ', icon: { ios: 'bolt.fill', android: 'bolt', web: 'bolt' } },
      { label: 'Status', draft: '/status', icon: { ios: 'waveform.path.ecg', android: 'monitor_heart', web: 'monitor_heart' } },
      { label: 'Help', draft: '/help', icon: { ios: 'questionmark.circle', android: 'help', web: 'help' } },
    ],
    [],
  );

  // The palette browses the whole surface, so it asks for an uncapped list --
  // the composer strip's 12-row cap is what makes discovery impossible.
  const allCommands = useMemo(
    () =>
      getSlashCommandSuggestions(
        '',
        activeHello,
        recentCommands,
        capabilitySnapshot.methods,
        dynamicCommands,
        Number.POSITIVE_INFINITY,
        skillsState.skills,
        relatedWorkflows,
      ),
    [activeHello, recentCommands, capabilitySnapshot.methods, dynamicCommands, skillsState.skills, relatedWorkflows],
  );

  // The open config sheet's session list re-renders its visible rows whenever
  // this array's identity changes, so it must be stable across the streamed
  // frames that touch everything else on this screen. `sessionList` only
  // changes identity when the gateway actually sends new sessions.
  const sessions = useMemo(() => (sessionList as SessionRecord[]).map(toSessionItem), [sessionList]);
  const currentSession = sessions.find((session) => session.id === currentSessionId);
  const sessionStats: ChatSessionStats | null = currentSession
    ? {
        title: currentSession.title,
        messageCount: currentSession.numMessages,
        totalTokens: currentSession.totalTokens,
        costUsd: currentSession.costUsd,
        lastActive: currentSession.updatedAt,
      }
    : null;

  // A Bot with no explicit pick answers on the model its Hermes profile
  // carries, so name that rather than falling back to a generic label — and
  // never to configurable chat's model, which is not what this thread runs on.
  const botOwnModel = selectedBotId
    ? rosterRows.find(
        (row): row is Extract<RosterRow, { kind: 'bot' }> =>
          row.kind === 'bot' && row.bot.id === selectedBotId,
      )?.bot.model?.default ?? undefined
    : undefined;
  const threadModel = effectiveModel(activeGateway, selectedBackendId, selectedBotId) ?? botOwnModel;
  // The header's name for the thread, and This chat's.
  const sessionLabel = useChatTitle(currentSession?.title);
  // A Bot brings its own tool. The last one picked for direct chat stays
  // selected behind it, and must not name or narrow the Bot's sheets.
  const frontBot = onOpening ? openingBot : activeBotRow;
  const frontBackendId = frontBot ? frontBot.backendId ?? undefined : selectedBackendId;
  // The model SectionList in the config sheet re-renders its visible rows on
  // every new array identity, so memoize on `modelCatalog`; a row the Gate
  // flagged is dropped before it is mapped, except the row this thread is
  // pinned to — which has to stay visible and say why it cannot be picked.
  const modelRows = useMemo(
    () =>
      scopeModelsToBackend(
        catalogueRows(modelCatalog, threadModel, activeGateway?.modelLocks),
        frontBackendId,
      ),
    [modelCatalog, frontBackendId, threadModel, activeGateway?.modelLocks],
  );

  const modelLabel = threadModel ? modelPickerName({ id: threadModel }) : 'Default model';
  // On the opening nothing is open yet: this is what the first message will go to.
  const openingModelId = effectiveModel(activeGateway, selectedBackendId, openingBotId) ?? openingBot?.model?.default;
  const openingModel = openingModelId ? modelPickerName({ id: openingModelId }) : 'Default model';
  // Only the backend actually routing this thread. The `?? backends[0]`
  // fallback that used to be here labelled the chip "Claude Code" whenever the
  // selection had not resolved — the same lie the Gate setup screen told, and
  // the reason the UI could not be trusted about what a send would hit.
  const activeBackend = backends.find((backend) => backend.id === frontBackendId);
  const backendLabel = activeBackend?.label;
  // Runs-on details come from the Gate's own lists and its last Usage reading;
  // absent means the sheet shows no model, effort or plan line at all.
  const usageReading = useSyncExternalStore(
    subscribeUsage,
    () => usageSlot(activeGateway?.id).reading,
    () => null,
  );
  const runsOnRow = modelRows.find((row) => row.id === threadModel || row.modelId === threadModel);
  const runsOnModel = runsOnRow ? modelLabel : undefined;
  const runsOnEffort = chatModel?.effort && runsOnRow?.efforts?.includes(chatModel.effort)
    ? effortLabel(chatModel.effort)
    : undefined;
  const runsOnPlanId: PlanId | null = activeBackend?.tool === 'grok' ? 'grok'
    : activeBackend?.tool === 'antigravity' ? 'antigravity'
      : planOfModel(threadModel, activeBackend?.id);
  const runsOnPlanRow = runsOnPlanId
    ? usageReading?.plans.find((plan) => plan.id === runsOnPlanId && plan.state === 'ok')
    : undefined;
  const runsOnPlanLimit = runsOnPlanRow ? fullest(limitsForModel(runsOnPlanRow, threadModel)) : undefined;
  const runsOnPlan = runsOnPlanLimit
    ? `${wholeLeft(runsOnPlanLimit)}% left ${leftWords(runsOnPlanLimit)}`
    : undefined;
  const signedOutTool = activeBackend?.tool === 'grok' || activeBackend?.tool === 'antigravity'
    ? activeBackend.tool
    : null;
  const signedOutForTool = signedOutTool && lastError
    && /\bis signed out\b/i.test(humanizeGatewayError(lastError).cause);

  // One consolidated thread-config sheet (roadmap 2.2): sessions, models and
    // backends share a single host. Visibility stays owned where it always was —
    // provider modelPicker/sessionSelector flags plus the screen-local backend
    // flag — and the sheet renders whichever section they resolve to. The
    // offered modes come from the same pure contract (thread-config.ts) the
    // jest pins test, so mode and options cannot silently disagree.
    const threadConfigMode = resolveThreadConfigMode({
      sessionsVisible: sessionSelector.visible,
      modelsVisible: modelPicker.visible,
      backendsVisible: backendPickerVisible,
    });

  const handleThreadConfigSwitch = useCallback(
    (next: ThreadConfigMode) => {
      // Close whichever section is open and open the next. The openers fetch first, so the sheet re-lands with fresh data.
      if (next === 'models') {
        closeSessionSelector();
        setBackendPickerVisible(false);
        void openModelPicker('default');
      } else if (next === 'sessions') {
        closeModelPicker();
        setBackendPickerVisible(false);
        void openSessionSelector();
      } else {
        closeModelPicker();
        closeSessionSelector();
        setBackendPickerVisible(true);
      }
    },
    [closeModelPicker, closeSessionSelector, openModelPicker, openSessionSelector],
  );

  const closeThreadConfig = () => {
    closeModelPicker();
    closeSessionSelector();
    setBackendPickerVisible(false);
  };
  // A chats, model or backend sheet that rose as This chat left goes back to it.
  const [trail, setTrail] = useState({ mode: threadConfigMode, overflow: overflowVisible, fromThisChat: false });
  if (trail.mode !== threadConfigMode || trail.overflow !== overflowVisible) {
    setTrail({
      mode: threadConfigMode,
      overflow: overflowVisible,
      fromThisChat: !!threadConfigMode && (trail.mode ? trail.fromThisChat : trail.overflow),
    });
  }
  // The Bot this chat is with, and the one behind a request for your OK.
  const chatBot =
    surface.kind === 'bot'
      ? { id: surface.botId, name: activeBotRow?.displayName ?? surface.botId }
      : undefined;
  // The opening's model sheet is for the Bot standing in front.
  const sheetBot =
    onOpening && openingBot ? { id: openingBot.id, name: openingBot.displayName } : chatBot;
  const askingBotId = pendingRunApproval
    ? activityRunsForActiveGateway?.find((run) => run.id === pendingRunApproval.runId)?.botId
    : undefined;
  const askingBotRow = rosterRows.find(
    (row): row is Extract<RosterRow, { kind: 'bot' }> => row.kind === 'bot' && row.bot.id === askingBotId,
  );

  const handleOpenSessionById = useCallback(
    (sessionId: string) => openSessionById(gatewayRequest, sessionId),
    [gatewayRequest],
  );

  // P1: the attach control is offered when the thread's model declares the input
  // or its backend takes attachments. Unknown on both sides is no attach.
  const selectedModelInfo = useMemo(() => {
    const modelId = onOpening
      ? openingModelId
      : (resolveSendModel(activeGateway, selectedBackendId, selectedBotId)?.model ?? botOwnModel);
    if (!modelId) return undefined;
    return modelCatalog.find((model) => model.id === modelId || model.modelId === modelId);
  }, [activeGateway, selectedBackendId, selectedBotId, botOwnModel, modelCatalog, onOpening, openingModelId]);
  // A Bot answers on its own backend, whatever configurable chat is set to.
  const threadBackendId = (onOpening ? openingBot : activeBotRow)?.backendId ?? selectedBackendId;
  const threadBackend = backends.find((backend) => backend.id === threadBackendId);
  const { images: canAttach, files: canAttachFile } = attachmentSupport(selectedModelInfo, threadBackend?.capabilities);
  // ── Work from the PC: the desk's hold on this chat, and its folder ──
  const deskHeld = useHeldChat({
    active: isFocused && !onOpening,
    sessionId: onOpening ? undefined : currentSessionId ?? undefined,
    backendId: threadBackendId,
  });
  // Re-rendered by the hook above whenever a folder is learned or chosen.
  const folderBotId = onOpening ? openingBotId : selectedBotId;
  const folderTool = threadBackend?.adapterId;
  const newChatFolder = onOpening
    ? folderChoice(folderMemory, {
        gatewayId: activeGateway?.id, botId: folderBotId, backendId: threadBackendId, adapterId: folderTool,
      })
    : null;
  const thisFolders = !onOpening && currentSessionId
    ? folderChoice(folderMemory, { gatewayId: activeGateway?.id, botId: folderBotId, adapterId: folderTool })?.folders
    : undefined;
  const thisFolderId = activeGateway?.id && currentSessionId
    ? folderMemory.ofChat(activeGateway.id, currentSessionId) ?? null
    : null;
  const thisFolder = thisFolders?.find((folder) => folder.id === thisFolderId);
  const [choosingFolder, setChoosingFolder] = useState(false);
  const openCopy = useOpenChat(stayOnCopy);
  // A reply that shows a file on the PC is read from this thread's own folders.
  const loadPicture = useMemo(
    () => (threadBackendId ? (path: string) => loadWorkspaceImage(gatewayFetch, threadBackendId, path) : null),
    [gatewayFetch, threadBackendId],
  );

  const handleAttach = useCallback(async () => {
    if (!canAttach) return;
    // The thread this pick belongs to, captured before the first await. The
    // ref is the authority after each boundary: a closure cannot see the
    // switch that happened while the picker was up.
    const thread = attachmentsThread;
    const stillThisThread = () => attachmentsOwnerRef.current === thread;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!stillThisThread()) return;
    if (!permission.granted) {
      // Two refusals, two fixes: a permission the platform will still re-ask
      // is another tap away, one it will not is a trip to Settings. Either
      // way the control answers instead of doing nothing.
      setAttachNotice(
        permission.canAskAgain
          ? 'Photo access was declined. Tap the paperclip again to allow it.'
          : 'Photos access is off. Enable it in Settings, then attach again.',
      );
      return;
    }
    setAttachNotice(undefined);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      // Not `1`: that is the picker's "compress for maximum quality", so the
      // bytes are the camera's — megabytes per photo, base64-inflated by a third
      // and held in JS for as long as the operator is typing. A model is asked to
      // look at the picture, not at its original entropy, and the turn's size
      // budget below is what bounds the rest (a PNG the picker cannot re-encode
      // keeps its full size whatever this says).
      quality: 0.5,
      base64: true,
      allowsMultipleSelection: true,
    });
    if (!stillThisThread()) return;
    if (result.canceled) return;
    const picked = chatAttachmentsFromPicker(result.assets, attachments.length, attachmentChars(attachments));
    // A picture this turn cannot carry is named here, not discovered at send.
    if (picked.refused > 0) setAttachNotice(attachmentRefusedCopy(picked.refused));
    setAttachments((current) => [...current, ...picked.attachments]);
  }, [attachments, attachmentsThread, canAttach]);

  const handleTakePhoto = useCallback(async () => {
    if (!canAttach) return;
    // Same ownership rule as the library pick: a capture that comes back after
    // the operator has left the thread is dropped rather than staged there.
    const thread = attachmentsThread;
    const stillThisThread = () => attachmentsOwnerRef.current === thread;
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!stillThisThread()) return;
      if (!permission.granted) {
        setAttachNotice(
          permission.canAskAgain
            ? 'Camera access was declined. Tap Take a photo again to allow it.'
            : 'Camera access is off. Enable it in Settings, then try again.',
        );
        return;
      }
      setAttachNotice(undefined);
      const result = await ImagePicker.launchCameraAsync({ quality: 0.5, base64: true });
      if (!stillThisThread()) return;
      if (result.canceled || !result.assets) return;
      const picked = chatAttachmentsFromPicker(result.assets, attachments.length, attachmentChars(attachments));
      if (picked.refused > 0) setAttachNotice(attachmentRefusedCopy(picked.refused));
      setAttachments((current) => [...current, ...picked.attachments]);
    } catch {
      // An old capture's failure says nothing about the thread on screen.
      if (!stillThisThread()) return;
      setAttachNotice('The camera could not open. Check camera access and try again.');
    }
  }, [attachments, attachmentsThread, canAttach]);

  const handleAttachFile = useCallback(async () => {
    if (!canAttachFile) return;
    // The document path awaits the picker and then one read per file; every
    // one of those boundaries can outlive the thread the tap happened in.
    const thread = attachmentsThread;
    const stillThisThread = () => attachmentsOwnerRef.current === thread;
    setAttachNotice(undefined);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'application/json', 'text/plain', 'text/markdown', 'text/csv', 'text/xml'],
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (!stillThisThread()) return;
      if (result.canceled) return;

      const availableCount = Math.max(0, MAX_CHAT_ATTACHMENTS - attachments.length);
      const availableChars = Math.max(0, MAX_CHAT_ATTACHMENT_CHARS - attachmentChars(attachments));
      let remainingChars = availableChars;
      let refused = Math.max(0, result.assets.length - availableCount);
      const readable: { uri: string; name: string; mimeType: string; base64: string }[] = [];

      for (const asset of result.assets.slice(0, availableCount)) {
        if (!stillThisThread()) return;
        try {
          // Use picker metadata before reading the file into JS. When a picker
          // omits size, ask the copied cache file; an unknown size is refused
          // rather than allocating an unbounded base64 string on the phone.
          let size = asset.size;
          if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
            const info = await FileSystem.getInfoAsync(asset.uri);
            if (!stillThisThread()) return;
            size = info.exists && typeof info.size === 'number' ? info.size : undefined;
          }
          if (size === undefined) {
            refused += 1;
            continue;
          }
          const projectedChars = Math.ceil(size / 3) * 4;
          if (projectedChars > remainingChars) {
            refused += 1;
            continue;
          }
          const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
          if (!stillThisThread()) return;
          if (base64.length > remainingChars) {
            refused += 1;
            continue;
          }
          remainingChars -= base64.length;
          readable.push({
            uri: asset.uri,
            name: asset.name,
            mimeType: asset.mimeType ?? 'application/octet-stream',
            base64,
          });
        } catch {
          refused += 1;
        }
      }

      const picked = chatFilesFromPicker(readable, attachments.length, attachmentChars(attachments));
      refused += picked.refused;
      if (refused > 0) setAttachNotice(fileAttachmentRefusedCopy(refused));
      setAttachments((current) => [...current, ...picked.attachments]);
    } catch {
      if (!stillThisThread()) return;
      setAttachNotice('The document picker could not open. Try again.');
    }
  }, [attachments, attachmentsThread, canAttachFile]);

  const handleRemoveAttachment = useCallback((uri: string) => {
    setAttachments((current) => current.filter((attachment) => attachment.uri !== uri));
  }, []);

  const handleSend = useCallback(async () => {
    const text = draft;
    const files = attachments;
    if (!text.trim() && files.length === 0) return;
    setDraft('');
    setAttachments([]);
    pinnedRef.current = true;
    anchorSent();
    signalSent();
    const outcome = await sendChatInput(text, { skills: skillsState.skills, attachments: files });
    // Photos are not words, so they cannot be parked: an outbox row carries the
    // sentence only. A send that did not put this turn on the wire took the
    // pictures with it, and the composer had already let go of them — so they go
    // back on it and the operator is told, rather than the turn reporting success
    // with the images silently missing on the other side.
    if (files.length > 0 && !turnCarriedAttachments(outcome)) {
      setAttachments((current) => [...current, ...files]);
      setAttachNotice(ATTACHMENTS_NOT_SENT_COPY);
    }
    // And with them the sentence, where nothing kept it: the two answers above
    // put this turn nowhere, so a send this screen refused must not also eat the
    // words the operator typed.
    if (!turnCarriedWords(outcome)) setDraft(text);
    // The send settles when the whole reply has: whoever has scrolled up to read
    // by then stays where they are.
    requestAnimationFrame(() => {
      if (pinnedRef.current && !draggingRef.current) scrollToLatestEnd(true);
    });
  }, [anchorSent, attachments, draft, scrollToLatestEnd, sendChatInput, setDraft, skillsState.skills]);

  // ── From the opening into a conversation ──
  const stonePlaceRef = useRef<StonePlace | null>(null);
  const [travel, setTravel] = useState<{ key: number; botId: string; name?: string; from: StonePlace }>();
  const endTravel = useCallback(() => setTravel(undefined), []);
  /** Take the stone up into the header as its conversation appears. */
  const enterThread = useCallback(
    (botId: string | undefined, name?: string) => {
      const from = stonePlaceRef.current;
      if (botId && from) setTravel((was) => ({ key: (was?.key ?? 0) + 1, botId, name, from }));
      pinnedRef.current = true;
      showSurface(botId ? { kind: 'bot', botId } : { kind: 'configurable' });
    },
    [showSurface],
  );
  const forgetOpeningDraft = useCallback((gatewayId: string, botId: string | undefined, sent: string) => {
    const thread = openingDraftThread(gatewayId, botId);
    // Anything typed while the conversation was opening is still being written,
    // and it is read from this Bot's draft even if another is in front by now.
    const live = liveRef.current;
    const now =
      live.writingKey === composerDraftKey(thread) ? live.draft : (live.drafts[composerDraftKey(thread)] ?? sent);
    const added = now.startsWith(sent) ? now.slice(sent.length).trimStart() : now;
    const rest = now === sent ? '' : added;
    setEarlyWords(undefined);
    setDrafts((prev) => applyComposerDraft(prev, thread, rest));
    void saveComposerDraft(thread, rest);
  }, []);
  // What a send reads after it has waited for a conversation to open.
  const writingKey = writingThread ? composerDraftKey(writingThread) : undefined;
  const liveRef = useRef({
    status, openBot, openDirectChat, sendChatInput, draft, setDraft, surface, drafts, writingKey, openingBlocked, gatewayId: activeGateway?.id,
  });
  useEffect(() => {
    liveRef.current = {
      status, openBot, openDirectChat, sendChatInput, draft, setDraft, surface, drafts, writingKey, openingBlocked, gatewayId: activeGateway?.id,
    };
  });
  const onOpenedRef = useRef<(botId: string | undefined) => void>(() => undefined);
  const openingSendRef = useRef<ReturnType<typeof createOpeningSend> | null>(null);
  const openingSendGateway = useRef<string | undefined>(undefined);
  // One send per message: the guard is let go once the words have left the composer.
  const [openingBusy, setOpeningBusy] = useState(false);
  const [wordsLeft, setWordsLeft] = useState(0);
  const releaseSendRef = useRef<() => void>(undefined);
  useEffect(() => {
    releaseSendRef.current?.();
    releaseSendRef.current = undefined;
  }, [wordsLeft]);
  const handleOpeningSend = useCallback(async () => {
    if (openingBlocked || liveRef.current.openingBlocked) return;
    const text = draft;
    const files = attachments;
    const gatewayId = activeGateway?.id;
    if (!gatewayId || (!text.trim() && files.length === 0) || openingSendRef.current?.busy()) return;
    if (nobodyYet) {
      setAttachNotice('Still finding your Bots. Your message is here.');
      return;
    }
    openingSendGateway.current = gatewayId;
    openingSendRef.current ??= createOpeningSend({
      isConnected: () => liveRef.current.status === 'connected',
      canSend: () => !liveRef.current.openingBlocked && openingSendGateway.current === liveRef.current.gatewayId,
      openBot: (id, options) => liveRef.current.openBot(id, options),
      openDirectChat: () => liveRef.current.openDirectChat(),
      sendChatInput: (words, options) => liveRef.current.sendChatInput(words, options),
      onOpened: (id) => onOpenedRef.current(id),
      afterLeft: (release) => {
        releaseSendRef.current = release;
        setOpeningBusy(false);
        setWordsLeft((count) => count + 1);
      },
    });
    const botId = openingBotId;
    const name = openingBot?.displayName;
    let opened = false;
    setAttachNotice(undefined);
    onOpenedRef.current = () => {
      opened = true;
      signalSent();
      forgetOpeningDraft(gatewayId, botId, text);
      // The photos leave this Bot's opening, whoever is in front by now.
      setStaged((all) => {
        const next = { ...all };
        delete next[composerDraftKey(openingDraftThread(gatewayId, botId))];
        delete next[`${gatewayId}:early:opening`];
        return next;
      });
      opening.goHome();
      enterThread(botId, name);
    };
    setOpeningBusy(true);
    let result;
    try {
      result = await openingSendRef.current({ botId, text, attachments: files });
    } finally {
      // Once it has left, the button may belong to a later message.
      if (!opened) setOpeningBusy(false);
    }
    if (result.kind === 'kept') setAttachNotice(result.reason);
    if (result.kind === 'queued' && !opened) {
      forgetOpeningDraft(gatewayId, botId, text);
      setAttachNotice(`Kept on this phone. ${name ?? 'Your message'} ${name ? 'gets it' : 'goes'} when ${gatewayLabel} is back.`);
    }
    if (result.kind === 'refused') {
      // Let the conversation's own composer be the one on screen first.
      await new Promise((resolve) => setTimeout(resolve, 60));
      const live = liveRef.current;
      const there = botId
        ? live.surface.kind === 'bot' && live.surface.botId === botId
        : live.surface.kind === 'configurable';
      if (there) {
        if (result.words) live.setDraft(live.draft ? spokenDraftText(text, live.draft) : text);
        if (result.attachments) {
          setAttachments((current) => [...files, ...current]);
          setAttachNotice(ATTACHMENTS_NOT_SENT_COPY);
        }
      } else if (result.words) {
        const thread = openingDraftThread(gatewayId, botId);
        setDrafts((prev) => applyComposerDraft(prev, thread, text));
        void saveComposerDraft(thread, text);
      }
    }
  }, [
    activeGateway?.id, attachments, draft, enterThread, forgetOpeningDraft, gatewayLabel, nobodyYet, opening,
    openingBot?.displayName, openingBotId, openingBlocked,
  ]);
  // A call is spoken into a conversation, so the Bot's own opens first and the
  // sheet asks there, exactly as a call link does.
  const handleOpeningCall = useCallback(() => {
    const botId = openingBotId;
    const ask = () =>
      router.setParams({ call: '1', callRequest: String(Date.now()), callBot: botId, engine: undefined });
    if (!botId) {
      clearBot();
      enterThread(undefined);
      ask();
      return;
    }
    enterThread(botId, openingBot?.displayName);
    void openBot(botId).then(
      (ok) => (ok ? ask() : showSurface({ kind: 'opening' })),
      () => showSurface({ kind: 'opening' }),
    );
  }, [clearBot, enterThread, openBot, openingBot?.displayName, openingBotId, router, showSurface]);
  // The picker lists and keeps a model for the Bot that is open, so the one in
  // front opens behind the opening first.
  const handleOpeningModel = useCallback(() => {
    if (!openingBotId || openingBotId === selectedBotId) {
      void openModelPicker('default');
      return;
    }
    void openBot(openingBotId).then(
      (ok) => (ok ? openModelPicker('default') : setAttachNotice(`Connect to ${gatewayLabel} to choose a model.`)),
      () => setAttachNotice('The models could not be opened.'),
    );
  }, [gatewayLabel, openBot, openModelPicker, openingBotId, selectedBotId]);
  // The desk keeps this chat; a copy takes what is being typed with it.
  const handleCarryOn = async () => {
    if (!currentSessionId || !threadBackendId || !writingThread) return;
    const botId = surface.kind === 'bot' ? surface.botId : undefined;
    const words = draft;
    try {
      const copy = await copyChat({
        id: currentSessionId,
        scope: { backendId: threadBackendId, ...(botId ? { botId } : {}) },
        title: sessionLabel ?? 'Chat',
        lastActive: Date.now(),
        pinned: false,
      });
      if (words) {
        const thread = { ...writingThread, sessionId: copy.id };
        setDrafts((prev) => applyComposerDraft(prev, thread, words));
        void saveComposerDraft(thread, words);
      }
      if (await openCopy(copy)) setDraft('');
      else setAttachNotice('The copy was made but would not open. It is in All chats.');
    } catch {
      setAttachNotice('That chat couldn’t be copied. Your message is still here.');
    }
  };
  const decideWaiting = useCallback(
    async (id: string, decision: 'approve' | 'deny') => {
      await decideApproval(id, decision);
    },
    [decideApproval],
  );
  const openSwitch = useCallback(() => setSwitchVisible(true), []);
  const closeSwitch = useCallback(() => setSwitchVisible(false), []);
  const pickBot = (botId: string) => {
    setSwitchVisible(false);
    opening.pick(botId);
  };

  // ── What the opening says ──
  const journal = useGatewayTurns(isFocused && onOpening);
  const openingStates = useMemo(
    () =>
      botStates({
        bots: openingBots,
        runs: activityRuns,
        turns: journal.turns ?? [],
        questions: pendingQuestions,
        approvals: pendingApprovals,
        hermesFor: pc.hermesFor,
        offline: status !== 'connected',
      }),
    [openingBots, activityRuns, journal.turns, pendingQuestions, pendingApprovals, status, pc.hermesFor],
  );
  const openingState = openingBotId ? openingStates.get(openingBotId) : undefined;
  const inFrame = useMemo<InFrame>(() => {
    if (openingBot) {
      return {
        botId: openingBot.id,
        name: openingBot.displayName,
        about: openingBot.description?.trim() || (openingModelId ? `Bot · ${openingModelId}` : 'Bot'),
      };
    }
    // Nobody steps in before the Bots are known: a shape is dealt across the
    // whole team, so a Bot drawn from its id alone would change shape.
    return opening.pending ? {} : { name: 'Direct chat' };
  }, [opening.pending, openingBot, openingModelId]);
  const rosterFailed = Boolean(rosterError) && rosterBots.length === 0;
  const openingLine = hermesDown && !openingDown ? (hermesDown.state === 'starting' ? 'Hermes is starting' : 'Hermes is down') : rosterFailed
    ? plainCause(rosterError)
    : gateLineFor({
        gatewayName: gatewayLabel,
        status,
        readyBots: opening.ready.length,
        totalBots: rosterBots.length,
      });
  const { isDefault: openingIsDefault, makeDefault, pending: openingPending, ready: readyBots } = opening;
  const openingAction = useMemo(() => {
    if (openingPending) return undefined;
    if (!openingBot) return { label: 'Set up a Bot', onPress: () => router.navigate('/bots' as Href) };
    if (!openingIsDefault) return { label: 'Make this my default', onPress: () => void makeDefault(openingBot) };
    return readyBots.length > 1 ? { label: 'Switch Bot', onPress: openSwitch } : undefined;
  }, [makeDefault, openSwitch, openingBot, openingIsDefault, openingPending, readyBots.length, router]);

  // The call target is built here, not derived by the provider: this screen is
  // the one place that holds the current surface, the draft thread and the
  // per-Bot voice, none of which is readable from context.
  const callTargetLabel = useMemo(() => {
    if (surface.kind === 'bot') {
      return (
        rosterRows.find(
          (row): row is Extract<RosterRow, { kind: 'bot' }> =>
            row.kind === 'bot' && row.bot.id === surface.botId,
        )?.bot.displayName ??
        selectedBotId ??
        'Bot'
      );
    }
    return sessionLabel ?? 'Versutus chat';
  }, [rosterRows, selectedBotId, sessionLabel, surface]);

  /**
   * The chat the Gate opened for a call whose thread had none. The provider's
   * start answers whether the call opened, not which conversation it speaks
   * into, so the id is read from the live call's own record. A refused read is
   * not a failed call: the call stays live and only the adoption is missed.
   */
  const fetchCallChatSession = useCallback(async (gatewayId: string): Promise<string | undefined> => {
    if (activeGateway?.id !== gatewayId) return undefined;
    try {
      const answer = await gatewayRequest<{ sessionId?: string | null }>(
        'voice.session.chat',
        await pushDeviceParams(),
      );
      return typeof answer?.sessionId === 'string' ? answer.sessionId : undefined;
    } catch {
      return undefined;
    }
  }, [activeGateway?.id, gatewayRequest]);

  /**
   * The chat the Gate opened for a call whose thread had none, waiting until
   * that call is over. The provider binds a live call to the session it started
   * with — a session change on screen ends the call as a thread change — so the
   * id is adopted the moment the call is no longer live.
   */
  const [pendingCallSession, setPendingCallSession] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!pendingCallSession || handsfreeActive) return;
    adoptThreadSession?.(pendingCallSession);
    setPendingCallSession(undefined);
    // The conversation was opened on the Gate during the call, so what is on
    // screen is the pre-call thread: read the call's turns back into it.
    void reloadHistory?.().catch(() => undefined);
  }, [adoptThreadSession, handsfreeActive, pendingCallSession, reloadHistory]);

  // One start path, shared by the sheet's Start and by a call this device has
  // already consented to. `choice` is the engine resolved for THIS call; null
  // means the capabilities read did not answer, which keeps the long-standing
  // fallback to the phone rather than guessing an engine.
  const startCallWith = useCallback(async (
    choice: VoiceEngineChoice | null,
    preference: VoiceEnginePreference,
  ): Promise<boolean> => {
    if (callOfferHidden || !activeGateway || !draftThread) return false;
    if (surface.kind !== 'configurable' && surface.kind !== 'bot') return false;
    if (choice?.engine === 'none') {
      // S7/D7: a disabled Gate is a no-call state. Refuse here even if a caller
      // reached Start anyway — the phone engine is never substituted.
      setCallError(choice.reason ?? VOICE_CALLS_OFF_REASON);
      return false;
    }
    if (handsfree.startBlocker) {
      setCallError(handsfreeStartBlockerCopy(handsfree.startBlocker));
      return false;
    }
    setCallBusy(true);
    setCallError(undefined);
    // A link or the sheet can choose a different engine for this call. Use the
    // provider's saved transport only while this call has no resolved choice.
    const transport = choice || preference === 'phone'
      ? handsfreeTransportForCall(choice?.engine, preference)
      : handsfree.transport ?? 'phone';
    // A chat with nothing sent in it has no session yet. That is not a refusal:
    // the session is resolved (or opened) here, bounded, and a chat that cannot
    // be prepared still starts — the Gate opens the conversation then, and the
    // call adopts it below (VS-124).
    const alreadyHasSession = Boolean(draftThread.sessionId);
    let callSessionId = draftThread.sessionId;
    setCallPreparing(!alreadyHasSession);
    try {
      if (!callSessionId) {
        callSessionId = (await prepareCallSession?.()) ?? '';
      }
      setCallPreparing(false);
      const attempt = await handsfree.start({
        gatewayId: activeGateway.id,
        sessionId: callSessionId,
        surfaceKind: surface.kind,
        botId: surface.kind === 'bot' ? surface.botId : undefined,
        // The call is answered where the thread's typed turns are: the same
        // backend and the same model a send from the composer would name.
        backendId: surface.kind === 'configurable' ? selectedBackendId : undefined,
        model: resolveSendModel(activeGateway, selectedBackendId, selectedBotId).model,
        effort: chatModel?.effort,
        label: callTargetLabel,
        voice: botVoice ?? {},
        transport,
        voiceEngine: preference,
      });
      if (attempt.result === 'started') {
        // Consent belongs to the engine AND transport that actually opened. An
        // unresolved choice records nothing, so the next call asks again.
        if (choice) {
          void rememberHandsfreeConsent(choice.engine, transport);
        }
        setCallSheetVisible(false);
        // The Gate opened the chat this call answers in (the thread had none),
        // so keep the id it names: the transcript lands in this chat and the
        // next typed message continues it rather than opening a second thread.
        // It is adopted when the call is no longer live — see the effect above.
        if (!callSessionId) {
          void (attempt.chatSessionId ? Promise.resolve(attempt.chatSessionId) : fetchCallChatSession(activeGateway.id)).then((returned) => {
            const adopt = adoptedCallSessionId({ sent: callSessionId, returned });
            if (adopt) setPendingCallSession(adopt);
          });
        }
        return true;
      }
      setCallError(
        handsfreeStartResultCopy(attempt.result, {
          transport,
          engine: choice?.engine ?? preference,
          detail: attempt.detail,
        }),
      );
      return false;
    } catch (error) {
      // The provider names every failure it knows; a throw it did not name is
      // this screen's to report, and it must not disappear from the phone log.
      logHandsfreeStart({
        result: 'start-failed-unexpectedly',
        transport,
        engine: choice?.engine ?? preference,
        detail: error instanceof Error ? error.message : String(error),
      });
      setCallError(handsfreeStartResultCopy('start-failed-unexpectedly', { transport, engine: choice?.engine ?? preference }));
      return false;
    } finally {
      setCallPreparing(false);
      setCallBusy(false);
    }
  }, [activeGateway, botVoice, adoptThreadSession, callOfferHidden, callTargetLabel, chatModel?.effort, draftThread, fetchCallChatSession, handsfree, prepareCallSession, selectedBackendId, selectedBotId, surface]);

  // Which open of the sheet a `voice.capabilities` answer belongs to. Opening the
  // sheet twice inside one request's latency left both reads live: the slower
  // first one then cleared the loading flag and installed ITS capabilities while
  // the second read was still in flight — Start enabled, `callEngine` null, and
  // the "your chosen engine is not ready" block unable to fire, so a call from a
  // `codex`/`local` preference was handed to the phone recogniser with nothing
  // saying so. The same sequence guard the provider's own session and model
  // reads use (`sessionReadSeqRef` / `modelReadSeqRef`) answers it.
  const callCapsReadSeqRef = useRef(0);
  /**
   * Offer a call: show the disclosure, or — once this device has consented to
   * this engine AND transport — start on the same tap (D5). The sheet only
   * opens after the answer arrives, because that answer is what says whether
   * there is a consent to honour or a kill switch to report. `requireSheet`
   * serves a `versutus://call` link: a link is never a tap, so it always asks.
   *
   * `engine` is a link's one-call override (VS-078), not a preference: it is
   * held for this offer only, the saved setting is never written, and the next
   * offer without it reads the stored preference again.
   */
  const openCallSheet = useCallback((options?: { requireSheet?: boolean; engine?: VoiceEnginePreference }) => {
    if (callOfferHidden) return;
    const seq = ++callCapsReadSeqRef.current;
    // A chat with no session is no longer a reason to refuse: Start resolves it
    // (or the Gate opens it), and the sheet says "Getting this chat ready…"
    // while that happens (VS-124).
    setCallError(undefined);
    setCallCapsLoading(true);
    // The engine is chosen from the stored preference and the Gate's live
    // readiness, so the sheet can name where the audio will go before consent.
    void (async () => {
      const stored = await loadAppSettings();
      if (seq !== callCapsReadSeqRef.current) return;
      setCallPreferenceStored(stored.voiceEngine);
      setCallLinkEngine(options?.engine);
      const preference = options?.engine ?? stored.voiceEngine;
      let capabilities: VoiceEngineCapabilities | null = null;
      try {
        capabilities = await gatewayRequest<VoiceEngineCapabilities>('voice.capabilities', await pushDeviceParams());
      } catch {
        // A Gate that predates voice leaves the phone engine as the only choice.
        capabilities = null;
      }
      if (seq !== callCapsReadSeqRef.current) return;
      setCallCapabilities(capabilities);
      setCallCapsLoading(false);
      if (!capabilities) {
        setCallSheetVisible(true);
        return;
      }
      const choice = chooseVoiceEngine(preference, capabilities, Platform.OS);
      if (!options?.requireSheet && choice.engine !== 'none') {
        const transport: HandsfreeStartTransport = choice.engine === 'phone' ? 'phone' : 'gate';
        const consent = await readHandsfreeConsent();
        if (seq !== callCapsReadSeqRef.current) return;
        if (hasHandsfreeConsent(consent, handsfreeConsentKey(choice.engine, transport))) {
          setCallSheetVisible(false);
          // A one-tap start that fails still owes the operator the sheet and the
          // reason; the start path has already put the reason in `callError`.
          if (!(await startCallWith(choice, preference))) {
            if (seq === callCapsReadSeqRef.current) setCallSheetVisible(true);
          }
          return;
        }
      }
      setCallSheetVisible(true);
    })();
  }, [callOfferHidden, draftThread?.sessionId, gatewayRequest, startCallWith]);
  const callLinkEntryEngine = namedCallEngine({ engine: params.engine });
  const openCallSheetFromLink = useCallback(
    () => openCallSheet({ requireSheet: true, engine: callLinkEntryEngine }),
    [callLinkEntryEngine, openCallSheet],
  );

  // A `versutus://call` link lands here: the router opened the Bot Chat and
  // passed `call=1`, plus the engine the link named (VS-078), if any. A link
  // never starts capture on its own — the confirm sheet is what opens, and the
  // operator's Start is what begins a call. The sheet opens through
  // openCallSheet, the same path as the call button, so the Gate's readiness is
  // read before it shows; the engine is the link's for this one call and the
  // stored preference otherwise. This effect sits below openCallSheet because
  // its deps read that binding. The param is handled once so a re-render cannot
  // reopen the sheet after the operator dismisses it.
  const callEntry = params.call;
  const callRequest = params.callRequest;
  const callBot = params.callBot;
  const callEntryHandledRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!callPlatformSupported || !isFocused || callEntry !== '1' || status !== 'connected') return undefined;
    const request = callRequest ?? callEntry;
    if (callEntryHandledRef.current === request) return undefined;
    // Marked handled when the sheet opens, not when the timer is scheduled: a
    // re-render that clears the timer before it fires must leave the link free
    // to open the sheet on the next pass.
    const timer = setTimeout(() => {
      if (callBot && (surface.kind !== 'bot' || surface.botId !== callBot)) {
        if (selectedBotId === callBot) showSurface({ kind: 'bot', botId: callBot });
        return;
      }
      if (!draftThread) {
        if (callRequest && !callBot) {
          clearBot();
          showSurface({ kind: 'configurable' });
        }
        return;
      }
      callEntryHandledRef.current = request;
      openCallSheetFromLink();
    }, 0);
    return () => clearTimeout(timer);
  }, [
    callPlatformSupported, isFocused, callEntry, callRequest, callBot, status, surface, selectedBotId, draftThread,
    clearBot, showSurface, openCallSheetFromLink,
  ]);

  const handleChangeEngine = useCallback(() => {
    const index = CALL_ENGINE_ORDER.indexOf(callPreference);
    const next = CALL_ENGINE_ORDER[(index + 1) % CALL_ENGINE_ORDER.length];
    // A link's engine is this sheet's own choice: changing it moves the
    // override, not the saved preference the next call reads.
    if (callLinkEngine !== undefined) setCallLinkEngine(next);
    else setCallPreferenceStored(next);
  }, [callLinkEngine, callPreference]);
  const callEngine = useMemo(
    () => (callCapabilities ? chooseVoiceEngine(callPreference, callCapabilities, Platform.OS) : null),
    [callCapabilities, callPreference],
  );
  const callEngineLabel = useMemo(() => {
    if (!callEngine || callEngine.engine === 'none') return undefined;
    return VOICE_ENGINE_ROWS.find((row) => row.id === callEngine.engine)?.label ?? callEngine.engine;
  }, [callEngine]);
  const callEngineDisclosure = useMemo(() => {
    if (!callEngine || callEngine.engine === 'none') return undefined;
    return voiceEngineDisclosure(callEngine.engine);
  }, [callEngine]);
  // S7/D7: the Gate switch is a no-call state for every engine, so the sheet
  // says why and Start is never offered on a phone call in its place.
  const callCallsOff = handsfree.callsDisabled || callEngine?.engine === 'none' || !handsfreeCallsOffered(callCapabilities);
  const preferredEngineUnready =
    (callPreference === 'local' || callPreference === 'codex') &&
    callEngine?.fellBackFrom === callPreference;
  // Start is withheld only for a reason the call cannot fix: an unreadiness the
  // engine answer named, or the Gate's voice switch being off. A chat with no
  // session yet is NOT one of them — that is what the start path prepares.
  const callStartBlocked = callCapsLoading || preferredEngineUnready || callCallsOff;
  const handleCancelCall = useCallback(() => {
    // Dismissing the sheet ends the open that asked: a read still in flight has
    // nobody to answer for and must not clear the next sheet's loading flag.
    callCapsReadSeqRef.current += 1;
    // And a link's engine belonged to the call it opened (VS-078), so a
    // dismissal drops it; the next offer reads the stored preference.
    setCallLinkEngine(undefined);
    setCallSheetVisible(false);
    setCallError(undefined);
  }, []);
  const handleStartCall = useCallback(async () => {
    await startCallWith(callEngine, callPreference);
  }, [callEngine, callPreference, startCallWith]);

  const { callsEnded: handsfreeCallsEnded, lastEndReason: handsfreeLastEndReason } = handsfree;
  // A call that ended without the operator ending it reopens the sheet with the
  // reason, so a failure is never a banner that silently disappears. The state
  // updates run on a microtask so they are not synchronous within the effect.
  //
  // `lastEndReason` lives in the provider and outlives this screen, so the end
  // it names must be counted, not merely read: keyed on the value alone, this
  // effect re-fires on every mount and re-announces an old end as news — on
  // 2026-09-16 opening Chat raised the start sheet carrying "another app or a
  // phone call took the audio" from a call that had ended much earlier. The
  // ref adopts the provider's count on mount (that end has already been
  // reported, or happened before this screen existed) and only a higher count
  // is a new end.
  const handledCallEndRef = useRef<number | null>(null);
  useEffect(() => {
    if (handledCallEndRef.current === null) {
      handledCallEndRef.current = handsfreeCallsEnded;
      return;
    }
    if (handsfreeCallsEnded <= handledCallEndRef.current) return;
    handledCallEndRef.current = handsfreeCallsEnded;
    if (!handsfreeLastEndReason) return;
    const copy = handsfreeEndReasonCopy(handsfreeLastEndReason);
    if (!copy) return;
    queueMicrotask(() => {
      setCallError(copy);
      setCallSheetVisible(true);
    });
  }, [handsfreeCallsEnded, handsfreeLastEndReason]);

  // A call is bound to the thread it started in. The provider watches the
  // gateway, session and Bot it captured. Only the focused Chat route can end
  // it on a move to the roster or a room. A warm call link can leave an older
  // Chat route mounted on the roster while the focused route starts the call.
  useEffect(() => {
    if (!isFocused || !handsfreeActive) return;
    if (surface.kind !== 'configurable' && surface.kind !== 'bot') endHandsfree();
  }, [endHandsfree, handsfreeActive, isFocused, surface.kind]);

  const handleResumeMessage = useCallback(
    (message: ChatMessage) => {
      const current = messagesRef.current;
      const idx = current.findIndex((m) => m.id === message.id);
      const previousUser = retryableUserMessage(current.slice(0, idx));
      if (previousUser) {
        pinnedRef.current = true;
        void sendChatInput(previousUser.text.trim(), {
          messageId: previousUser.id,
          skills: skillsState.skills,
          attachments: previousUser.attachments,
        });
        requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
      }
    },
    [sendChatInput, skillsState.skills],
  );

  // "Ask again" is your earlier words sent as a new message.
  const handleAskAgain = useCallback(
    (asked: ChatMessage) => {
      pinnedRef.current = true;
      anchorSent();
      void sendChatInput(asked.text.trim(), { skills: skillsState.skills, attachments: asked.attachments });
      requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
    },
    [anchorSent, sendChatInput, skillsState.skills],
  );

  // Words written while a reply runs wait behind it. They leave the field only
  // once they are kept somewhere.
  const handleLineUp = useCallback(() => {
    const words = draft.trim();
    if (!words || !lineUpMessage) return;
    if (attachments.length > 0) {
      setAttachNotice('Photos wait until the reply ends');
      return;
    }
    if (!lineUpMessage(words)) {
      setAttachNotice(words.startsWith('/') ? 'Commands wait until the reply ends' : 'That could not wait. Your words are still here.');
      return;
    }
    setAttachNotice(undefined);
    setDraft('');
  }, [attachments.length, draft, lineUpMessage]);
  const waitingId = waitingMessage?.id;
  const handleSendWaiting = useCallback(() => {
    if (!waitingId) return;
    pinnedRef.current = true;
    anchorSent();
    void sendWaitingNow(waitingId);
  }, [anchorSent, sendWaitingNow, waitingId]);
  const handleRemoveWaiting = useCallback(() => {
    if (!waitingId) return;
    const words = removeWaitingMessage(waitingId);
    if (words && !draft.trim()) setDraft(words);
  }, [draft, removeWaitingMessage, setDraft, waitingId]);
  // One that goes by itself rises like any send, unless you are reading back.
  const waitedRef = useRef(waitingId);
  useEffect(() => {
    if (waitedRef.current && !waitingId && pinnedRef.current) anchorSent();
    waitedRef.current = waitingId;
  }, [anchorSent, waitingId]);

  // A reply that failed because a plan is out keeps its line, and offers another plan.
  const outage = useMemo(() => latestOutage(messages), [messages]);
  const outageId = outage?.message.id;
  const plansRead = usePlansRead(activeGateway?.id);
  const canOfferPlans = Boolean(
    outage && plansRead && (outage.outage.planId ?? planOfModel(outage.outage.model ?? threadModel, selectedBackendId)),
  );
  const [planAsk, setPlanAsk] = useState(0);
  const openPlanOut = useCallback(() => setPlanAsk((count) => count + 1), []);
  const currentMessages = useCallback(() => messagesRef.current, []);

  // "Send again" / "Retry" IS a send, and a send that arrives while a turn is
  // live is dropped by the provider's own `isSending` guard — the chip rendered,
  // the tap did nothing at all, and the operator was left with a button that
  // looked broken. While the thread is busy the chip is simply not offered, and
  // it comes back with the turn that ends the busyness: the same rule the skills
  // pane follows by prefilling instead of dispatching.
  const canResumeTurn = !isSending && !isCommandRunning;

  // A skills-pane tap starts the same `/<skill-name>` turn typing it sends:
  // the text goes through `sendChatInput` with the fetched skill list, so the
  // skill passthrough judges it identically. While a turn streams, a command
  // runs, or no gateway is connected, `sendMessage` would silently drop the
  // turn — so the tap prefills the composer with `/<name> ` instead, and a
  // rejected dispatch surfaces through the normal turn-error path.
  const handleSkillInvoke = useCallback(
    (skillName: string) => {
      if (skillInvokePrefillsComposer({ status, isSending, isCommandRunning })) {
        setDraft(`${skillSlashText(skillName)} `);
        return;
      }
      pinnedRef.current = true;
      void sendChatInput(skillSlashText(skillName), { skills: skillsState.skills });
    },
    [status, isSending, isCommandRunning, setDraft, sendChatInput, skillsState.skills],
  );

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onScroll(event);
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - contentOffset.y - layoutMeasurement.height;
    pinnedRef.current = distanceFromBottom < PIN_THRESHOLD_PX;
    atTopRef.current = contentOffset.y <= AT_TOP_PX;
    const shouldShowJump = distanceFromBottom > JUMP_PILL_THRESHOLD_PX;
    onScrolled(contentOffset.y, contentSize.height);
    if (!shouldShowJump) setUnseenAnswer(false);
    if (shouldShowJump !== jumpVisibleRef.current) {
      jumpVisibleRef.current = shouldShowJump;
      setJumpVisible(shouldShowJump);
    }
  }, [onScroll, onScrolled]);
  const handleScrollBeginDrag = useCallback(() => {
    draggingRef.current = true;
  }, []);
  const handleScrollEndDrag = useCallback(() => {
    draggingRef.current = false;
  }, []);
  const handleListLayout = useCallback(
    (event: LayoutChangeEvent) => {
      endRef.current.viewport = event.nativeEvent.layout.height;
      onViewport(event.nativeEvent.layout.height);
    },
    [onViewport],
  );

  const handleContentSizeChange = useCallback(
    (_contentWidth: number, contentHeight: number) => {
      endRef.current.content = contentHeight;
      onContent(contentHeight);
      const step = nextAutoScroll(autoScrollRef.current, {
        type: 'content-size',
        contentHeight,
        pinned: pinnedRef.current && !draggingRef.current,
        // The scroll that carries a sent message up glides, reply or not.
        animated: takeGlide() || !isStreaming,
      });
      autoScrollRef.current = step.state;
      if (step.scroll) scrollToLatestEnd(step.scroll.animated);
      // While a reply streams, this fires once per delta batch that adds a line.
      // Starting an animated scroll on each one restarted the glide dozens of
      // times a second and the pinned transcript visibly twitched, so a growing
      // content size wants the same jump the list has already made: no
      // animation. A jump pill tap is the operator's own gesture and keeps its
      // glide. The coalescer caps the requests at one per frame, spending a
      // growth that arrived after this frame's request at the frame boundary.
      if (!step.state.framePending || autoScrollFrameRef.current !== null) return;
      autoScrollFrameRef.current = requestAnimationFrame(function autoScrollFrame() {
        autoScrollFrameRef.current = null;
        const frame = nextAutoScroll(autoScrollRef.current, { type: 'frame' });
        autoScrollRef.current = frame.state;
        if (frame.scroll && pinnedRef.current && !draggingRef.current) {
          scrollToLatestEnd(frame.scroll.animated);
        }
        if (frame.state.framePending && autoScrollFrameRef.current === null) {
          autoScrollFrameRef.current = requestAnimationFrame(autoScrollFrame);
        }
      });
    },
    [isStreaming, onContent, scrollToLatestEnd, takeGlide],
  );

  const scrollToLatest = useCallback(() => {
    pinnedRef.current = true;
    listRef.current?.scrollToEnd({ animated: true });
  }, []);

  const currentCallThreadKey = draftThread ? composerDraftKey(draftThread) : undefined;
  const activeCallThreadKey = callThreadProjection?.threadKey;
  const callMode =
    handsfreeActive && activeCallThreadKey
      ? activeCallThreadKey === currentCallThreadKey
        ? 'live-here'
        : 'live-elsewhere'
      : 'start';
  const onCallHeaderPress = useCallback(() => {
    if (callMode === 'live-here') {
      // The banner is docked above the bottom inset; bringing the transcript
      // to its end makes the live call controls immediately visible as well.
      scrollToLatest();
      return;
    }
    if (callMode === 'live-elsewhere' && activeCallThreadKey) {
      const parts = activeCallThreadKey.split(':');
      const kind = parts[1];
      const sessionId = parts.slice(kind === 'bot' ? 3 : 2).join(':');
      if (kind === 'bot' && parts[2]) {
        const botId = parts[2];
        showBotSurface(botId, sessionId);
      } else if (kind === 'configurable') {
        showSurface({ kind: 'configurable' });
        if (sessionId) selectSession(sessionId);
      }
      return;
    }
    openCallSheet();
  }, [activeCallThreadKey, callMode, openCallSheet, scrollToLatest, selectSession, showBotSurface, showSurface]);
  const handleCallHeaderPress = callOfferHidden ? undefined : onCallHeaderPress;

  const callDisabledReason = !activeGateway
    ? 'Connect to a gateway to start a hands-free call.'
    : surface.kind !== 'bot' && surface.kind !== 'configurable'
      ? 'Hands-free calls are unavailable in this chat.'
      : handsfree.startBlocker
        ? handsfreeStartBlockerCopy(handsfree.startBlocker)
        : callCallsOff
          ? callEngine?.reason ?? VOICE_CALLS_OFF_REASON
          : !canStartHandsfree
            ? 'Hands-free calls are unavailable right now.'
            : undefined;

  const spendSurfaceKey =
    surface.kind === 'bot'
      ? `bot:${surface.botId}`
      : surface.kind === 'configurable'
        ? `cfg:${selectedBackendId ?? ''}`
        : undefined;
  const spendRefreshKey = threadSpendRefreshKey({
    surfaceKey: spendSurfaceKey,
    sessionId: currentSessionId,
    sending: isSending,
  });
  // The finish tick and the retry tick are the only non-derived inputs: bumping
  // either re-runs the spend effect below with the same `sessions.list` read. A
  // bump while disconnected is harmless — the effect early-returns and the new
  // key re-reads on the next connect.
  const spendEffectKey = spendRefreshKey
    ? `${spendRefreshKey}:finish${spendFinishTick}:retry${spendRetryTick}`
    : undefined;
  const handleSpendRetry = useCallback(() => {
    setSpendRetryTick((tick) => tick + 1);
  }, []);

  // A turn STARTING must cost nothing: it used to move `threadSpendRefreshKey`,
  // which spent a 200-row catalogue read under the turn the operator was
  // watching, on a single-threaded Gate. The one thing a turn still triggers is
  // its finish, folded into the key above — and a second turn that ends inside
  // the minimum gap is dropped rather than queued.
  const spendWasSendingRef = useRef(false);
  const spendLastReadRef = useRef<Record<string, number>>({});
  // When this surface last spent the wide catalogue read behind the narrow one.
  // Held per surface like the narrow stamp, and on its own clock: the narrow
  // read's 10s floor is a floor, not a bound on the 200-row read's cost.
  const spendWideAtRef = useRef<Record<string, number>>({});
  // The one trailing read a throttled finish owes: it runs when the minimum gap
  // ends, so the newest turn is not lost to the throttle. Cleared by any read
  // that runs first (it already sees the turn) and when the surface changes.
  const spendTrailingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const edge = {
      surfaceKey: spendSurfaceKey,
      wasSending: spendWasSendingRef.current,
      sending: isSending,
      lastReadAt: spendSurfaceKey ? spendLastReadRef.current[spendSurfaceKey] : undefined,
      now: Date.now(),
    };
    const finished = threadSpendFinishedRead(edge);
    spendWasSendingRef.current = isSending;
    if (!finished) {
      const delay = threadSpendTrailingDelay(edge);
      if (delay === undefined) return;
      // A newer throttled finish moves the one timer to its own deadline.
      if (spendTrailingTimerRef.current !== null) clearTimeout(spendTrailingTimerRef.current);
      spendTrailingTimerRef.current = setTimeout(() => {
        spendTrailingTimerRef.current = null;
        setSpendFinishTick((tick) => tick + 1);
      }, delay);
      return;
    }
    setSpendFinishTick((tick) => tick + 1);
  }, [isSending, spendSurfaceKey]);
  // A trailing read belongs to the surface it was scheduled on: switching
  // surface clears it, and so does leaving the screen.
  useEffect(
    () => () => {
      if (spendTrailingTimerRef.current === null) return;
      clearTimeout(spendTrailingTimerRef.current);
      spendTrailingTimerRef.current = null;
    },
    [spendSurfaceKey],
  );
  const toolsSurfaceKey = toolsetsVisibleOn(surface)
    ? surface.kind === 'configurable'
      ? `cfg:${selectedBackendId ?? ''}`
      : `bot:${surface.kind === 'bot' ? surface.botId : ''}`
    : undefined;
  const foldRoutineRead = useCallback((botId: string, read: RoutineRead) => {
    setRoutineState((prev) => {
      const previous = prev.botId === botId ? prev : { ...EMPTY_ROUTINES, botId };
      return { botId, ...applyRoutineRead(previous, read) };
    });
  }, []);
  const handleRoutinesRetry = useCallback(() => {
    // Routines are Hermes-profile crons (ADR 0016): another runtime has none,
    // so the pane is not drawn and no read is owed.
    if (!botSurfaceId || !activeBotFeatures.routines || status !== 'connected') return;
    const target = botSurfaceId;
    void botJobs
      .list()
      .then((jobs) =>
        setRoutineState((prev) => {
          const previous = prev.botId === target ? prev : { ...EMPTY_ROUTINES, botId: target };
          return { botId: target, ...applyRoutineRead(previous, { ok: true, jobs: routineJobsFromList(jobs) }) };
        }),
      )
      .catch((caught) =>
        setRoutineState((prev) => {
          const previous = prev.botId === target ? prev : { ...EMPTY_ROUTINES, botId: target };
          return {
            botId: target,
            ...applyRoutineRead(previous, {
              ok: false,
              error: caught instanceof Error ? caught.message : String(caught),
            }),
          };
        }),
      );
  }, [botSurfaceId, status, botJobs, activeBotFeatures.routines]);
  // The routine actions that RoutinesPane takes as props must keep the
  // same identity across re-renders so the pane's `React.memo` wrapper can
  // hold: chat-screen ticks that do not change `surface.botId`, `botJobs`,
  // `foldRoutineRead`, or `routineJobsFromList` leave these callbacks alone,
  // and a memoized child renders only when its props change. The bodies are
  // byte-identical to the inline closures they replaced — only the closure
  // identity moves; the call graph (`botJobs.create`/`pause`/`.list()`
  // in the same order) is unchanged. The early-return on a non-bot surface
  // is defensive — BotChrome only renders for `surface.kind === 'bot'`, so
  // the user-invoked path cannot hit it, but `useCallback` keeps the deps
  // honest by keying on `botSurfaceId` (string | undefined) instead of the
  // whole `surface` object. A routine row tap no longer runs the job — it
  // opens the same CronJobSheet Activity renders, whose Run now / Pause /
  // Remove re-list through the existing `handleRoutinesRetry` re-read, so
  // there is no run callback to stabilize here.
  const handleRoutineCreate = useCallback(
    async (input: { title: string; prompt: string; schedule: string }) => {
      if (!botSurfaceId) return;
      const target = botSurfaceId;
      const created = await botJobs.create({
        name: routineName(target, input.title),
        prompt: input.prompt,
        schedule: input.schedule,
      });
      // The create landed: schedule the phone-side local notice from the
      // record the gateway returned, fire-and-forget so a locked scheduler
      // never reads as a refused create. The handler is the same contract every
      // other fire-and-forget here keeps: these helpers are best-effort today,
      // but `serialiseSync` hands back whatever the work rejected with and
      // `rearmRoutineNotifications` fans out with `Promise.all`, so an unguarded
      // rejection would be an unhandled one on the device with nothing on screen
      // to explain it (NOTIF-9).
      if (created?.id) void syncRoutineNotification({ ...created, schedule: input.schedule }).catch(() => undefined);
      // Create already landed; a failed re-list must not look like
      // the Gate refused the job (that would keep the draft of a
      // routine that exists). Last-good stays; staleness is named.
      await botJobs
        .list()
        .then((jobs) =>
          foldRoutineRead(target, { ok: true, jobs: routineJobsFromList(jobs) }),
        )
        .catch((caught) =>
          foldRoutineRead(target, {
            ok: false,
            error: caught instanceof Error ? caught.message : String(caught),
          }),
        );
    },
    [botSurfaceId, botJobs, foldRoutineRead, routineJobsFromList],
  );
  const handleRoutineTogglePause = useCallback(
    async (jobId: string, paused: boolean, scope?: RoutineScope) => {
      if (scope) await botJobs.pause(jobId, paused, scope);
      else await botJobs.pause(jobId, paused);
      // A pause retires the held notice up front (the sync below schedules
      // nothing for a paused job); a resume rebuilds it from the re-read.
      // Fire-and-forget: never read as a refused pause/resume.
      if (paused) void cancelRoutineNotification(jobId).catch(() => undefined);
      await botJobs
        .list()
        .then((jobs) => {
          const list = routineJobsFromList(jobs);
          const job = list.find((candidate) => candidate.id === jobId);
          // Hand THIS re-read on: returning nothing made the fold read `undefined` as a successful read of zero jobs — "no routines" after every toggle.
          if (!paused && job) void syncRoutineNotification(job).catch(() => undefined);
          return list;
        })
        .then((list) => foldRoutineRead(botSurfaceId ?? '', { ok: true, jobs: list }))
        .catch((caught) =>
          foldRoutineRead(botSurfaceId ?? '', {
            ok: false,
            error: caught instanceof Error ? caught.message : String(caught),
          }),
        );
    },
    [botSurfaceId, botJobs, foldRoutineRead, routineJobsFromList],
  );
  useEffect(() => {
    // Only a Hermes Bot has routines to read; a reduced runtime is answered no
    // request at all rather than an error the pane would have to show.
    if (!botSurfaceId || !activeBotFeatures.routines || !activeGateway?.id || status !== 'connected') return;
    let cancelled = false;
    void botJobs
      .list()
      .then((jobs) => {
        if (cancelled) return;
        const read = routineJobsFromList(jobs);
        foldRoutineRead(botSurfaceId, { ok: true, jobs: read });
        // This read is the only one that carries this Bot's routines and the
        // gateway's CURRENT next fire for each: re-arm their one-shot notices
        // from it, so a cadence beyond the two repeating shapes that already
        // fired is rebuilt the moment the operator opens the Bot Chat. Same
        // helper and same must-still as the provider's connected re-arm, and
        // the same guarded fire-and-forget: the fan-out rejects with the first
        // job that does (NOTIF-9).
        void rearmRoutineNotifications(read, routineReadScope(activeGateway.id, { botId: botSurfaceId })).catch(
          () => undefined,
        );
      })
      .catch((caught) => {
        if (cancelled) return;
        foldRoutineRead(botSurfaceId, {
          ok: false,
          error: caught instanceof Error ? caught.message : String(caught),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [activeGateway?.id, botSurfaceId, status, botJobs, foldRoutineRead, activeBotFeatures.routines]);

  const handleSkillsRetry = useCallback(() => {
    // Skills live in the Hermes profile (ADR 0016); the pane is absent for
    // every other runtime, so there is no read to retry.
    if (!botSurfaceId || !activeBotFeatures.skills || status !== 'connected') return;
    const target = botSurfaceId;
    const fold = (read: Parameters<typeof applySkillsRead>[1]) => {
      setSkillsState((prev) => {
        const previous =
          prev.botId === target ? prev : { ...EMPTY_SKILLS, botId: target };
        return { botId: target, ...applySkillsRead(previous, read) };
      });
    };
    void gatewayRequest('skills.list')
      .then((payload) => fold(skillsReadFromUnknown(payload)))
      .catch((caught) =>
        fold({
          ok: false,
          error: caught instanceof Error ? caught.message : String(caught),
        }),
      );
  }, [botSurfaceId, status, gatewayRequest, activeBotFeatures.skills]);

  useEffect(() => {
    // Same rule as routines: skills are read from the Hermes profile only, so
    // a reduced runtime is never asked.
    if (!botSurfaceId || !activeBotFeatures.skills || status !== 'connected') return;
    let cancelled = false;
    void gatewayRequest('skills.list')
      .then((payload) => {
        if (cancelled) return;
        const read = skillsReadFromUnknown(payload);
        setSkillsState((prev) => {
          const previous =
            prev.botId === botSurfaceId ? prev : { ...EMPTY_SKILLS, botId: botSurfaceId };
          return { botId: botSurfaceId, ...applySkillsRead(previous, read) };
        });
      })
      .catch((caught) => {
        if (cancelled) return;
        setSkillsState((prev) => {
          const previous =
            prev.botId === botSurfaceId ? prev : { ...EMPTY_SKILLS, botId: botSurfaceId };
          return {
            botId: botSurfaceId,
            ...applySkillsRead(previous, {
              ok: false,
              error: caught instanceof Error ? caught.message : String(caught),
            }),
          };
        });
      });
    return () => {
      cancelled = true;
    };
  }, [botSurfaceId, status, gatewayRequest, activeBotFeatures.skills]);

  const handleToolsetsRetry = useCallback(() => {
    if (!toolsSurfaceKey || status !== 'connected') return;
    const target = toolsSurfaceKey;
    const kind = surface.kind;
    const backend = selectedBackendId;
    const fold = (read: Parameters<typeof applyToolsetsRead>[1]) => {
      setToolsetsState((prev) => {
        const previous =
          prev.surfaceKey === target ? prev : { ...EMPTY_TOOLSETS, surfaceKey: target };
        return { surfaceKey: target, ...applyToolsetsRead(previous, read) };
      });
    };
    void gatewayRequest('tools.list', toolsetsListParams({
      surfaceKind: kind,
      backendId: backend,
    }))
      .then((payload) => fold(toolsetsReadFromUnknown(payload)))
      .catch((caught) =>
        fold({
          ok: false,
          error: caught instanceof Error ? caught.message : String(caught),
        }),
      );
  }, [toolsSurfaceKey, status, surface.kind, selectedBackendId, gatewayRequest]);

  useEffect(() => {
    if (!toolsSurfaceKey || status !== 'connected') return;
    let cancelled = false;
    void gatewayRequest('tools.list', toolsetsListParams({
      surfaceKind: surface.kind,
      backendId: selectedBackendId,
    }))
      .then((payload) => {
        if (cancelled) return;
        const read = toolsetsReadFromUnknown(payload);
        setToolsetsState((prev) => {
          const previous =
            prev.surfaceKey === toolsSurfaceKey
              ? prev
              : { ...EMPTY_TOOLSETS, surfaceKey: toolsSurfaceKey };
          return { surfaceKey: toolsSurfaceKey, ...applyToolsetsRead(previous, read) };
        });
      })
      .catch((caught) => {
        if (cancelled) return;
        setToolsetsState((prev) => {
          const previous =
            prev.surfaceKey === toolsSurfaceKey
              ? prev
              : { ...EMPTY_TOOLSETS, surfaceKey: toolsSurfaceKey };
          return {
            surfaceKey: toolsSurfaceKey,
            ...applyToolsetsRead(previous, {
              ok: false,
              error: caught instanceof Error ? caught.message : String(caught),
            }),
          };
        });
      });
    return () => {
      cancelled = true;
    };
  }, [toolsSurfaceKey, status, surface.kind, selectedBackendId, gatewayRequest]);

  // The glance's own read. A narrow window answers it for the thread that is
  // open — the open thread is normally one of the newest sessions — and only a
  // narrow window that does NOT hold it is worth the catalogue read. The last
  // good answer is held per surface in memory so leaving and re-entering a
  // thread paints instantly instead of blanking.
  const spendGlanceRef = useRef<Record<string, SessionSpendRead>>({});
  useEffect(() => {
    if (!spendEffectKey || !spendSurfaceKey || status !== 'connected') return;
    // This read is sent after every turn that has finished so far, so a trailing
    // read still owed for a throttled finish is redundant now.
    if (spendTrailingTimerRef.current !== null) {
      clearTimeout(spendTrailingTimerRef.current);
      spendTrailingTimerRef.current = null;
    }
    let cancelled = false;
    spendLastReadRef.current[spendSurfaceKey] = Date.now();
    const applyRead = (read: SessionSpendRead) => {
      if (cancelled) return;
      if (read.ok) spendGlanceRef.current[spendSurfaceKey] = read;
      setSpendState((prev) => {
        const previous =
          prev.surfaceKey === spendSurfaceKey
            ? prev
            : { ...EMPTY_SESSION_SPEND, surfaceKey: spendSurfaceKey };
        return { surfaceKey: spendSurfaceKey, ...applySessionSpendRead(previous, read) };
      });
    };
    const held = spendGlanceRef.current[spendSurfaceKey];
    if (held) applyRead(held);
    void gatewayRequest('sessions.list', { limit: THREAD_SPEND_GLANCE_LIMIT })
      .then(async (payload) => {
        const read = sessionSpendReadFromUnknown(payload);
        // The screen may have left this thread while the narrow read was in
        // flight. The wide read is 200 rows on a single-threaded Gate and its
        // stamp spends the surface's throttle window — so a cancelled effect
        // must do neither, or the thread now on screen is refused the read it is
        // owed (SPEND-6). This is the SAME check `applyRead` makes, moved ahead
        // of the work rather than only ahead of the paint.
        if (cancelled) return;
        if (!read.ok || !threadSpendNeedsWideRead(read, currentSessionId)) {
          applyRead(read);
          return;
        }
        // This thread is not in the newest 50, so it owes the wide read — but only
        // once per THREAD_SPEND_WIDE_MIN_READ_MS. Every finished turn re-runs this
        // effect, and a thread that stays outside the newest 50 would otherwise
        // spend 50 + 200 rows after each one, on a single-threaded Gate (SPEND-6).
        // Inside the window the narrow read stands: it is a good read, and it says
        // nothing about this thread, which is silence rather than a wrong total.
        const now = Date.now();
        if (!threadSpendWideReadDue({ lastWideAt: spendWideAtRef.current[spendSurfaceKey], now })) {
          applyRead(read);
          return;
        }
        spendWideAtRef.current[spendSurfaceKey] = now;
        // One wide read covers it; if that one fails the narrow read still stands,
        // marked stale, rather than leaving the glance silent.
        const wide = await gatewayRequest('sessions.list', { limit: SESSION_SPEND_LIST_LIMIT })
          .then((payload) => sessionSpendReadFromUnknown(payload))
          .catch(() => ({ ok: false as const }));
        applyRead(wide.ok ? wide : read);
        if (!wide.ok) applyRead({ ok: false });
      })
      .catch(() => applyRead({ ok: false }));
    return () => {
      cancelled = true;
    };
  }, [spendEffectKey, spendSurfaceKey, status, gatewayRequest, currentSessionId]);

  const openGroup = surface.kind === 'group'
    ? resolveOpenGroup(surface.groupId, groupsState)
    : undefined;
  const activeGroup = openGroup?.kind === 'open' ? openGroup.room : undefined;
  // Thread surfaces ride the provider message pipeline; a group room and the
  // roster do not (the room owns its transcript locally).
  const threadSurface = surface.kind === 'configurable' || surface.kind === 'bot';
  // The card for the open session's question. Matching on sessionId alone is
  // deliberate: a question from a Direct chat has no Bot id.
  const openQuestion = currentSessionId
    ? pendingQuestions.find((question) => question.sessionId === currentSessionId)
    : undefined;
  // A coding tool’s request for this chat. It reaches the app only through the
  // waiting list, so without a card here it would sit unseen until it expired.
  const chatApproval = currentSessionId
    ? pendingApprovals.find((approval) => approval.runId === currentSessionId)
    : undefined;
  const [awayApproval, setAwayApproval] = useState<string>();
  const decideHere = useCallback(
    async (id: string, decision: 'approve' | 'deny') => {
      try {
        await decideApproval(id, decision);
      } catch (caught) {
        setAttachNotice(refusalMessage(caught));
      }
    },
    [decideApproval],
  );
  // While the open thread streams, keep its pending question and request fresh —
  // either can open mid-turn and the Gate lists it lazily.
  useEffect(() => {
    if (!threadSurface || !isStreaming || status !== 'connected') return undefined;
    const timer = setInterval(() => {
      void refreshPendingQuestions();
      void refreshPendingApprovals({ silent: true });
    }, QUESTION_REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [isStreaming, refreshPendingApprovals, refreshPendingQuestions, status, threadSurface]);
  // Whose light fills the room: the Bot in this thread, every member of a
  // group room, or the house violet on the roster and in a direct chat.
  const stageRoom = useMemo<StageRoom>(() => {
    if (surface.kind === 'bot') return { kind: 'bot', botId: surface.botId };
    if (surface.kind === 'group' && activeGroup) return { kind: 'room', memberIds: activeGroup.memberIds };
    if (surface.kind === 'configurable') return { kind: 'direct' };
    if (surface.kind === 'opening') return openingDown
      ? { kind: 'tone', id: 'hermes-down', from: '#22222A', to: '#08080A' }
      : { kind: 'opening', botId: openingBotId, name: openingBot?.displayName };
    return { kind: 'lobby' };
  }, [surface, activeGroup, openingBotId, openingBot?.displayName, openingDown]);
  // The composer is glass in this room's light: it kindles in the Bot's crest
  // colours in the Bot's own thread, and in the house violet elsewhere.
  const lightBotId = surface.kind === 'bot' ? surface.botId : onOpening ? openingBot?.id : undefined;
  const threadCrest = useBotCrest(lightBotId ?? '');
  const composerTone = lightBotId ? threadCrest.tone : BRAND_TONE;
  const spendCopy =
    spendState.surfaceKey === spendSurfaceKey ? threadSpendCopy(spendState, currentSessionId) : undefined;
  const spendRetry =
    spendState.surfaceKey === spendSurfaceKey && !spendState.loaded && spendState.failed
      ? handleSpendRetry
      : undefined;

  // Bot Chat (and configurable chat) @-picks from the roster Bot ids, reusing
  // the group-room helper. TextField has no selection hook, so the caret is
  // the end of the draft — the same assumption group-room-view.tsx makes.
  const rosterBotIds = useMemo(() => rosterBots.map((bot) => bot.id), [rosterBots]);
  const mentionPicks = useMemo(
    () => (threadSurface ? mentionPicksAtCaret(draft, draft.length, rosterBotIds) : []),
    [draft, rosterBotIds, threadSurface],
  );
  const handleSelectMention = useCallback(
    (botId: string) => {
      setDraft(insertMention(draft, draft.length, botId));
    },
    [draft, setDraft],
  );
  const mentionDisplayName = useCallback(
    (botId: string) => rosterBots.find((bot) => bot.id === botId)?.displayName ?? botId,
    [rosterBots],
  );

  // Pull-to-refresh at the top pages back into earlier history when the
  // gateway reports more (the natural "more messages" gesture — the explicit
  // header control stays as a fallback). Anywhere else, or when history is
  // exhausted or a page is already loading, it re-reads the current window.
  // `prependEarlier` id-dedupes the fold, so an overlapping pull cannot render
  // a message twice (same merge rule as group-room pull-to-refresh).
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    const started = Date.now();
    if (resolvePullRefreshAction({ atTop: atTopRef.current, hasMoreHistory, loadingEarlierHistory }) === 'earlier') {
      await loadEarlierMessages().catch(() => undefined);
    } else {
      await reloadHistory().catch(() => undefined);
    }
    const elapsed = Date.now() - started;
    if (elapsed < 400) await new Promise((resolve) => setTimeout(resolve, 400 - elapsed));
    setRefreshing(false);
  }, [hasMoreHistory, loadEarlierMessages, loadingEarlierHistory, reloadHistory]);

  // What the header says in place of the model.
  const asksYou =
    Boolean(pendingRunApproval) ||
    Boolean(chatApproval) ||
    (Boolean(currentSessionId) &&
      (Boolean(openQuestion) || pendingApprovals.some((approval) => approval.botId !== undefined && approval.botId === selectedBotId)));
  const headerState = !threadSurface
    ? undefined
    : status !== 'connected'
      ? 'Offline'
      : asksYou
        ? withChatMode('Waiting for you', thisChatMode)
        : isStreaming
          ? withChatMode('Writing', thisChatMode)
          : deskHeaderLine(deskHeld.desk) ?? chatModeHeaderLine(thisChatMode);

  // Day dividers are decided here, once per message-array change, instead of
  // inside renderItem — renderMessage then depends on the stable callback set
  // only and keeps one identity for the whole streamed turn.
  // The row fold is pure and lives in `@/lib/chat/transcript-items`: it carries
  // an untouched bubble's row object forward, so a streamed flush gives
  // `renderItem` a new object only for the bubble it changed. The ref mirrors
  // the last folded list for that carry, the same way `messagesRef` mirrors the
  // messages (the memo itself stays pure).
  const transcriptItemsRef = useRef<TranscriptItem[]>([]);
  const transcriptItems = useMemo<TranscriptItem[]>(
    () => stableTranscriptItems(transcriptMessages, formatDayDividerCached, transcriptItemsRef.current),
    [transcriptMessages],
  );
  useEffect(() => {
    transcriptItemsRef.current = transcriptItems;
  }, [transcriptItems]);
  useEffect(() => {
    setRows(transcriptItems);
  }, [setRows, transcriptItems]);
  // A different thread is a new list. Its first reported height is not a
  // "shrink" of the previous thread's, so the coalescer's remembered height
  // must not decide whether the pinned transcript follows it to the bottom.
  useEffect(() => {
    autoScrollRef.current = INITIAL_AUTO_SCROLL;
  }, [spendSurfaceKey, currentSessionId]);
  useEffect(() => {
    // A chat that only now got its id is the same chat; its sent message stays put.
    if (roomThreadRef.current.session !== undefined || roomThreadRef.current.surface !== spendSurfaceKey) {
      resetRoom();
      setUnseenAnswer(false);
    }
    roomThreadRef.current = { surface: spendSurfaceKey, session: currentSessionId };
    // Another chat has no key to stop a reply this one was reading aloud.
    stopListening();
  }, [spendSurfaceKey, currentSessionId, resetRoom]);

  // Each row on screen, so a held one can be lifted from where it sits.
  const rowRefs = useRef(new Map<string, View>());
  /** The question put away without an answer. */
  const [awayQuestion, setAwayQuestion] = useState<string | undefined>();
  const chatApprovalUp = !onOpening && Boolean(chatApproval) && awayApproval !== chatApproval?.approvalId
    && !(openQuestion && awayQuestion !== openQuestion.questionId);
  const [actionAnchor, setActionAnchor] = useState<number | undefined>();
  const handleHold = useCallback((message: ChatMessage) => {
    setActionAnchor(undefined);
    rowRefs.current.get(message.id)?.measureInWindow?.((_x, y) => setActionAnchor(y));
    setActionMessage(message);
  }, []);

  // The Bot this chat is with, for its colour and name on what it draws.
  const chatBotName = botSurfaceId ? activeBotRow?.displayName ?? botSurfaceId : undefined;
  // While the signal is gone the newest reply says so under its own words.
  const signalGone = status !== 'connected';
  const phoneOffline = /phone is offline/i.test(`${statusDetail ?? ''} ${probeMessage ?? ''}`);
  // A lost signal is said once: on the reply it cut, or with none to say it on,
  // in the card. The card that would repeat it is put away for good.
  const signalSaid = threadSurface && signalGone && transcriptItems.some(
    (item) => item.latest && isReplyMessage(item.message) && item.messages.some(cutBySignal),
  );
  const unreachable = Boolean(lastError) && saysPcUnreachable(lastError!);
  const saidOnReply = signalSaid && unreachable;
  useEffect(() => {
    if (saidOnReply) clearLastError();
  }, [saidOnReply, clearLastError]);
  const renderMessage = useCallback(
    ({ item }: { item: TranscriptItem }) => {
      return (
        <View
          testID={`row-${item.message.id}`}
          ref={(node) => {
            if (node) rowRefs.current.set(item.message.id, node);
            else rowRefs.current.delete(item.message.id);
          }}
          onLayout={(event) => measureRow(item.message.id, event.nativeEvent.layout.height)}>
          {item.showDivider && item.label ? <DayDivider label={item.label} /> : null}
          {isReplyMessage(item.message) ? (
            <ReplyView
              messages={item.messages}
              botId={botSurfaceId}
              botName={chatBotName}
              pcName={gatewayLabel}
              latest={item.latest}
              asked={canResumeTurn ? item.asked : undefined}
              onAskAgain={handleAskAgain}
              onResume={canResumeTurn ? handleResumeMessage : undefined}
              onPlanOut={canOfferPlans && item.messages.some((message) => message.id === outageId) ? openPlanOut : undefined}
              onLongPress={handleHold}
              voice={botVoice}
              callActive={handsfreeActive}
              sessionId={currentSessionId}
              backendId={selectedBackendId}
              signal={
                signalGone && item.latest && item.messages.some(cutBySignal) ? (
                  <SignalLost
                    botId={botSurfaceId}
                    botName={chatBotName}
                    pcName={gatewayLabel}
                    // A turn id alone proves nothing: every send mints one.
                    held={Boolean(item.messages[item.messages.length - 1].turnId) && (gateHoldsTurns?.() ?? false)}
                    phoneOffline={phoneOffline}
                    lit={composerTone.to}
                    onSendAgain={canResumeTurn ? () => handleResumeMessage(item.messages[item.messages.length - 1]) : undefined}
                  />
                ) : undefined
              }
            />
          ) : (
            <MessageBubble
              message={item.message}
              botId={botSurfaceId}
              botName={chatBotName}
              pcName={gatewayLabel}
              onRetry={retryCommand}
              onCancel={cancelCommand}
              // A spent plan already carried on has nothing left to try.
              onResume={canResumeTurn && (!item.message.outOfPlan || item.message.id === outageId) ? handleResumeMessage : undefined}
              onPlanOut={canOfferPlans && item.message.id === outageId ? openPlanOut : undefined}
              onLongPress={handleHold}
            />
          )}
        </View>
      );
    },
    [botSurfaceId, botVoice, cancelCommand, canOfferPlans, canResumeTurn, chatBotName, currentSessionId, gatewayLabel, handleAskAgain, handleHold, handleResumeMessage, handsfreeActive, measureRow, openPlanOut, outageId, retryCommand, selectedBackendId, signalGone, phoneOffline, gateHoldsTurns, composerTone],
  );

  /** Your earlier words, where the held message is a reply. */
  const heldAsked =
    actionMessage?.role === 'assistant' && !actionMessage.command
      ? transcriptItems.find((item) => item.message.id === actionMessage.id)?.asked
      : undefined;

  if (!activeGateway) {
    // Several PCs and none chosen: nothing connects until one is picked.
    const choosing = reconnectChoice({ gateways: gateways ?? [], activeId: null }).kind === 'choose';
    return (
      <Screen>
        <ChatHeader
          gatewayName="Versutus"
          onCallPress={handleCallHeaderPress}
          callDisabledReason="Connect to a gateway to start a hands-free call."
        />
        <ChatEmptyState
          title="Not connected yet"
          description={
            lastError
              ? describeGatewayError(lastError)
              : choosing
                ? 'Choose which PC to connect to.'
                : connectionPhase === 'searching' || connectionPhase === 'connecting'
                  ? probeMessage || 'Connecting automatically…'
                  : 'Versutus will connect to your PC automatically. You can also tap below.'
          }
          onChoose={choosing ? () => router.push('/gateway/setup' as Href) : undefined}
          onConnect={() => retryAutoConnect()}
          attempting={connectionPhase === 'searching' || connectionPhase === 'connecting'}
          onSetup={() => router.push('/onboarding')}
          onGateways={() => router.push('/gateway/setup' as Href)}
          onSettings={() => router.push('/gateway/settings')}
          onDemo={startDemo}
        />
        <TabBar active="chat" />
      </Screen>
    );
  }

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} parallaxY={parallaxY} room={stageRoom}>
      <BotFigureAnimationProvider active={isFocused}>
      {travel ? <StoneTravel key={travel.key} botId={travel.botId} name={travel.name} from={travel.from} onArrived={endTravel} /> : null}
      <ChatHeader
        gatewayName={gatewayLabel}
        statusDetail={status === 'connected' ? undefined : statusDetail || probeMessage}
        modelLabel={threadSurface ? modelLabel : undefined}
        onModelPress={threadSurface ? handleHeaderModelPress : undefined}
        onOverflowPress={handleHeaderOverflowPress}
        backendLabel={
          surface.kind === 'bot'
            ? rosterRows.find((row): row is Extract<RosterRow, { kind: 'bot' }> => row.kind === 'bot' && row.bot.id === surface.botId)?.bot.displayName
              ?? selectedBotId
            : surface.kind === 'configurable'
              ? backendLabel
              : undefined
        }
        backendTool={surface.kind === 'configurable' ? activeBackend?.tool : undefined}
        groupName={surface.kind === 'group' ? activeGroup?.name : undefined}
        groupMemberIds={surface.kind === 'group' ? activeGroup?.memberIds : undefined}
        botId={surface.kind === 'bot' ? surface.botId : undefined}
        onBotPress={surface.kind === 'bot' ? () => setBotPanelVisible(true) : undefined}
        botThinking={surface.kind === 'bot' && isStreaming}
        stateLine={headerState}
        onChatsPress={threadSurface ? handleHeaderSessionPress : undefined}
        titleHidden={surface.kind === 'opening'}
        crestHidden={travel !== undefined}
        spendNote={threadSurface && spendState.surfaceKey === spendSurfaceKey ? headerSpendNote(spendState, currentSessionId) : undefined}
        onBackendPress={surface.kind === 'configurable' && backends.length > 0 ? handleHeaderBackendPress : undefined}
        onRosterPress={surface.kind === 'opening' ? undefined : handleHeaderRosterPress}
        onMenuPress={surface.kind === 'opening' ? handleHeaderMenuPress : undefined}
        onCallPress={surface.kind === 'opening' ? undefined : handleCallHeaderPress}
        callMode={callMode}
        callLabel={handsfree.label}
        callStartedAtMs={handsfree.startedAtMs}
        callDisabledReason={callMode === 'start' ? callDisabledReason : undefined}
        backendsExpanded={backendPickerVisible}
        overflowExpanded={overflowVisible}
      />

      {silentHintShown ? (
        // The one-time silent-mode hint (B2): drawn under the one-row header
        // whose menu now carries the speaker toggle, and only on the edge the
        // speaker came on — the store has already been told, so it is never
        // owed again.
        <Text variant="micro" color="secondary" style={styles.silentHint}>
          {SILENT_MODE_HINT_COPY}
        </Text>
      ) : null}

      <BotSheets
        ref={sheetsRef}
        onOpenBot={showBotSurface}
        onOpenGroup={showGroupSurface}
        handoffExtras={handoffExtras}
      />

      <PairingSheet
        visible={showPairingSheet}
        deviceId={deviceId ?? ''}
        pairingDetails={pairingDetails}
        onDismiss={() => setDismissedPairingKey(pairingKey)}
      />

      {showPairingBanner ? (
        <PairingRequiredBanner onShow={() => setDismissedPairingKey(null)} />
      ) : null}

      {signedOutForTool && signedOutTool && !saidOnReply ? (
        <SignedOutDock
          label={activeBackend?.label ?? (signedOutTool === 'grok' ? 'Grok Build' : 'Antigravity')}
          command={signInCommand(signedOutTool === 'grok' ? 'grok' : 'antigravity')}
          onTryAgain={() => {
            clearLastError();
            void handleSend();
          }}
        />
      ) : lastError && !saidOnReply ? (
        <LastErrorBanner
          // Each error is its own banner, and its own countdown. The 12 s
          // dismissal belongs to the error that armed it: a replacement that
          // arrives while this one is up used to inherit whatever was left of
          // the previous timer and could vanish under a second later. Keying by
          // the error remounts the banner, so the new one gets a full lifetime
          // of its own — actionable errors arm no timer either way, so their
          // control still stays on screen.
          key={errorKeyFor(lastError)}
          error={lastError}
          onSetup={() => router.push('/gateway/setup' as Href)}
          onReconnect={() => void retryAutoConnect()}
          onDismiss={clearLastError}
          onCopyResult={(copied) => setCopyNotice(copied ? undefined : CLIPBOARD_REFUSED_COPY)}
        />
      ) : null}

      {copyNotice ? (
        <Text variant="micro" color="secondary" style={styles.copyNotice}>
          {copyNotice}
        </Text>
      ) : null}

      {/* Only the failed first read keeps a glance row — it needs room for
          Retry. A read total rides the header's subtitle line instead. */}
      {threadSurface && spendRetry ? (
        <ThreadSpendGlance
          copy={spendCopy}
          // The glance owns no fetch — the retry arrives as a prop, and only
          // on the failed-first-read state. A failed re-read keeps the last
          // good total with its own stale copy, so no button renders there.
          onRetry={spendRetry}
        />
      ) : null}

      {botChromeCombined(surface) ? (
        <BotPanelSheet
          visible={botPanelVisible}
          onClose={() => setBotPanelVisible(false)}
          botId={surface.botId}
          bot={activeBotRow}
          picked={activeGateway?.botModels?.[surface.botId]}
          onChangeLook={() => {
            sheetsRef.current?.look({ id: surface.botId, name: activeBotRow?.displayName });
            setBotPanelVisible(false);
          }}>
        <BotChrome
          // The voice this Bot's replies are read in: this device's own list
          // through the picker's fold, offered only where there is a Bot to key
          // a voice to (the fold answers no rows for a device with no voice, so
          // a platform that named none draws no Voice section). The refinement
          // rows under those chips are the same fold's answer for the voice
          // this Bot is stored with — a Bot stored with none is answered no
          // rows, so nothing is offered that could not be written.
          voiceOptions={botVoiceKey ? botVoiceChoices : undefined}
          onVoiceSelect={botVoiceKey ? handleBotVoiceSelect : undefined}
          voiceRefinements={botVoiceKey ? botVoiceRefinements : undefined}
          onVoiceRefine={botVoiceKey ? handleBotVoiceRefine : undefined}
        >
          {activeBotFeatures.skills ? (
            <SkillsPane
              skills={skillsState.botId === surface.botId ? skillsState.skills : []}
              loaded={skillsState.botId === surface.botId ? skillsState.loaded : false}
              failed={skillsState.botId === surface.botId ? skillsState.failed : false}
              error={skillsState.botId === surface.botId ? skillsState.error : undefined}
              onInvoke={handleSkillInvoke}
              onRetry={handleSkillsRetry}
            />
          ) : null}
          {toolsetsVisibleOn(surface) ? (
            <ToolsPane
              toolsets={toolsetsState.surfaceKey === toolsSurfaceKey ? toolsetsState.toolsets : []}
              loaded={toolsetsState.surfaceKey === toolsSurfaceKey ? toolsetsState.loaded : false}
              failed={toolsetsState.surfaceKey === toolsSurfaceKey ? toolsetsState.failed : false}
              error={toolsetsState.surfaceKey === toolsSurfaceKey ? toolsetsState.error : undefined}
              onRetry={handleToolsetsRetry}
            />
          ) : null}
          {activeBotFeatures.routines ? (
          <RoutinesPane
            jobs={routineState.botId === surface.botId ? routineState.jobs : []}
            loaded={routineState.botId === surface.botId ? routineState.loaded : false}
            failed={routineState.botId === surface.botId ? routineState.failed : false}
            readError={routineState.botId === surface.botId ? routineState.error : undefined}
            onRetry={handleRoutinesRetry}
            onCreate={handleRoutineCreate}
            onTogglePause={handleRoutineTogglePause}
            onChanged={handleRoutinesRetry}
            scope={activeBotRoutineScope}
          />
          ) : null}
        </BotChrome>
        </BotPanelSheet>
      ) : toolsetsVisibleOn(surface) ? (
        <ToolsPane
          toolsets={toolsetsState.surfaceKey === toolsSurfaceKey ? toolsetsState.toolsets : []}
          loaded={toolsetsState.surfaceKey === toolsSurfaceKey ? toolsetsState.loaded : false}
          failed={toolsetsState.surfaceKey === toolsSurfaceKey ? toolsetsState.failed : false}
          error={toolsetsState.surfaceKey === toolsSurfaceKey ? toolsetsState.error : undefined}
          onRetry={handleToolsetsRetry}
        />
      ) : null}

      {surface.kind === 'opening' ? (
        <OpeningView
          front={inFrame}
          hermesDown={openingDown ? {
            hermes: openingDown, now: Date.now(), readyNames: availableBots.map(bot => bot.displayName).sort((a, b) => a.localeCompare(b)),
            error: pc.startError, onStart: () => void pc.startHermes(openingDown.id), onSwitch: openSwitch,
          } : undefined}
          isDefault={opening.isDefault}
          line={openingLine}
          onLine={
            rosterFailed ? () => void refreshRoster() : () => router.push('/gateway/setup' as Href)
          }
          status={status}
          action={openingAction}
          said={opening.said}
          tone={composerTone}
          mood={openingState?.kind === 'working' ? 'thinking' : 'idle'}
          active={isFocused}
          onStonePress={!openingDown && opening.ready.length > 1 ? openSwitch : undefined}
          placeRef={stonePlaceRef}
        />
      ) : surface.kind === 'group' ? (
        <View style={styles.listWrap}>
          {activeGroup ? (
            <GroupRoomView
                          key={activeGroup.id}
                          group={activeGroup}
                          members={rosterBots}
                          draft={draft}
                          onDraftChange={setDraft}
                          // The cursor a shared text asked for lands in this
                          // dock, through the same handle the thread composer
                          // takes — a group surface is not a thread surface, so
                          // ChatComposer is not mounted beside it.
                          inputRef={composerInputRef}
                          // Verified-inventory honesty: only a completed, error-free read
                          // counts, plus rows that survive from an earlier success. A FAILED
                          // read verifies nothing even though its spinner stopped — the room
                          // names the unread roster instead of asserting routing verdicts
                          // from zero knowledge (rook 2026-08-24T20:51).
                          inventoryLoaded={inventoryLoaded}
                          onSend={(text, mentionedIds) => {
                            // The room answers a round the way a thread answers a message:
                            // a swell as it leaves, a brighter room while the members reply.
                            signalSent();
                            signalSpeaking(true);
                            return botGroups
                              .send(activeGroup.id, { text, mentionedIds })
                              .finally(() => signalSpeaking(false));
                          }}
              loadHistory={() => botGroups.history(activeGroup.id)}
              onRename={(name) =>
                botGroups.rename(activeGroup.id, name).then((room) => {
                  void refreshGroups();
                  return room;
                })
              }
              onAddMembers={(memberIds) =>
                botGroups.addMembers(activeGroup.id, memberIds).then((room) => {
                  // The Gate's answer is the truth: refresh the roster copy
                  // behind the room so the member chips show the joined
                  // roster, same as the roster detail sheet's add path.
                  void refreshGroups();
                  return room;
                })
              }
              onLeave={(memberId) =>
                botGroups.leave(activeGroup.id, memberId).then((room) => {
                  void refreshGroups();
                  // Leaving may drop the room to the two-member floor on an
                  // older Gate that has no floor guard; either way the roster
                  // copy is now authoritative.
                  return room;
                })
              }
              onDisband={() =>
                botGroups.deleteGroup(activeGroup.id).then((result) => {
                  void refreshGroups();
                  // The room is gone from the Gate; the roster copy is now
                  // authoritative, so leave the room surface behind.
                  showSurface({ kind: 'opening' });
                  return result;
                })
              }
            />
          ) : (
            <EmptyState
              icon={{ ios: 'person.3', android: 'groups', web: 'groups' }}
              title={openGroup?.kind === 'unread' ? 'Rooms could not be read' : 'This room is gone'}
              description={
                openGroup?.kind === 'unread'
                  ? "The Gate's group rooms could not be listed. The room may still be there."
                  : 'The Gate no longer lists this group room.'
              }
              actionLabel="Back to the roster"
              onAction={() => showSurface({ kind: 'opening' })}
            />
          )}
        </View>
      ) : (
      <View style={styles.listWrap}>
        <MarkdownImageProvider load={loadPicture}>
          <FlatList
            {...SCROLL_FADE}
            ref={listRef}
            data={transcriptItems}
            keyExtractor={(item) => item.message.id}
            style={styles.list}
            contentContainerStyle={[
              styles.messages,
              { paddingBottom: listPaddingBottom },
            ]}
            onLayout={handleListLayout}
            ListFooterComponent={room > 0 ? <View testID="room-below" style={{ height: room }} /> : null}
            onScrollBeginDrag={handleScrollBeginDrag}
            onScrollEndDrag={handleScrollEndDrag}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            removeClippedSubviews
            initialNumToRender={12}
            maxToRenderPerBatch={16}
            windowSize={9}
            onContentSizeChange={handleContentSizeChange}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            renderItem={renderMessage}
            ListHeaderComponent={
              hasMoreHistory && messages.length > 0 ? (
                <View style={styles.loadEarlierWrap}>
                  <Button
                    label={loadingEarlierHistory ? 'Loading…' : 'Load earlier messages'}
                    variant="ghost"
                    size="md"
                    disabled={loadingEarlierHistory}
                    busy={loadingEarlierHistory}
                    onPress={() => void loadEarlierMessages()}
                  />
                </View>
              ) : null
            }
            ListEmptyComponent={
              historyLoading ? (
                <ChatSkeleton />
              ) : status === 'connected' ? (
                // A connected, empty thread greets the operator by the Bot's
                // name and offers starting points that fill the composer.
                <ThreadWelcome
                  botId={surface.kind === 'bot' ? surface.botId : undefined}
                  botName={surface.kind === 'bot' ? activeBotRow?.displayName ?? surface.botId : undefined}
                  purpose={surface.kind === 'bot' ? activeBotRow?.description : undefined}
                  onPick={setDraft}
                />
              ) : (
                <EmptyState
                  icon={{ ios: 'bubble.left.and.bubble.right', android: 'chat', web: 'chat' }}
                  title="Waiting for connection"
                  description="The chat goes live as soon as the gateway connects."
                  actionLabel="Reconnect"
                  onAction={() => void retryAutoConnect()}
                />
              )
            }
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void onRefresh()}
                tintColor={tokens.accent}
                colors={[tokens.accent]}
                progressBackgroundColor={tokens.backgroundElevated}
              />
            }
          />
        </MarkdownImageProvider>

        {jumpVisible ? (
          <Animated.View
            entering={entering.fadeIn.duration(Motion.duration.fast)}
            style={[styles.jumpWrap, { bottom: chatJumpBottom({ platform: Platform.OS, insetBottom: insets.bottom }) }]}>
            <JumpPill
              label={jumpLabel(isStreaming, unseenAnswer)}
              botId={botSurfaceId}
              lit={composerTone.from}
              onPress={scrollToLatest}
            />
          </Animated.View>
        ) : null}
      </View>

      )}

      {threadSurface || onOpening ? (
      // One composer for both, so the field keeps its cursor and the keyboard
      // as the opening becomes the conversation.
      <>
      {onOpening ? (
        <>
        <WaitingTray
          items={waiting}
          nameOf={mentionDisplayName}
          open={opening.trayOpen}
          onOpenChange={opening.setTray}
          maxHeight={Math.max(132, Math.min(320, windowHeight * 0.36))}
          onAnswer={answerQuestion}
          onDecline={declineQuestion}
          onDecide={decideWaiting}
        />
        <View style={styles.desk}>
          <OpeningDesk bots={rosterBots} active={isFocused} onMore={() => router.push('/chats' as Href)} />
        </View>
        </>
      ) : openQuestion && awayQuestion === openQuestion.questionId ? (
        <PressableScale
          onPress={() => setAwayQuestion(undefined)}
          accessibilityRole="button"
          accessibilityLabel="Show the question"
          style={styles.askLine}>
          <Text variant="callout" color="secondary" numberOfLines={1} style={styles.askLineText}>
            {`${chatBotName ?? 'It'} is waiting for your answer`}
          </Text>
          <Text variant="callout" style={[styles.askLineKey, { color: composerTone.to }]}>
            Answer
          </Text>
        </PressableScale>
      ) : chatApproval && awayApproval === chatApproval.approvalId ? (
        <PressableScale
          onPress={() => setAwayApproval(undefined)}
          accessibilityRole="button"
          accessibilityLabel="Show the request"
          style={styles.askLine}>
          <Text variant="callout" color="secondary" numberOfLines={1} style={styles.askLineText}>
            {`${chatBotName ?? 'It'} is waiting for your OK`}
          </Text>
          <Text variant="callout" style={[styles.askLineKey, { color: composerTone.to }]}>
            See it
          </Text>
        </PressableScale>
      ) : null}
      {openQuestion && !onOpening ? (
        <QuestionSheet
          key={openQuestion.questionId}
          visible={awayQuestion !== openQuestion.questionId}
          question={openQuestion}
          hero={botSurfaceId ? <BotFigureAt botId={botSurfaceId} size={96} /> : undefined}
          tone={composerTone}
          onAnswer={(answer) => answerQuestion(openQuestion.questionId, answer)}
          onDecline={() => declineQuestion(openQuestion.questionId)}
          onClose={() => setAwayQuestion(openQuestion.questionId)}
        />
      ) : null}
      {attachNotice ? (
        <PressableScale
          onPress={() => setAttachNotice(undefined)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Dismiss attach notice"
          style={styles.attachNotice}>
          <Icon name={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }} size={13} color="accent" />
          <Text variant="caption" color="accent" style={styles.attachNoticeText}>
            {attachNotice}
          </Text>
        </PressableScale>
      ) : null}
      {!onOpening && deskHeld.state ? (
        <View style={styles.held}>
          <HeldCard
            state={deskHeld.state}
            botName={chatBotName ?? backendLabel ?? 'PC'}
            onCopy={() => void handleCarryOn()}
            onAnyway={deskHeld.anyway}
          />
        </View>
      ) : (
      <ChatComposer
        lossSaid={signalSaid || unreachable}
        draft={draft}
        onChangeText={setDraft}
        onSend={onOpening ? handleOpeningSend : handleSend}
        onLineUp={threadSurface && typeof lineUpMessage === 'function' ? handleLineUp : undefined}
        waiting={threadSurface ? waitingMessage?.text : undefined}
        waitingSends={waitingMessage?.sends}
        onSendWaiting={handleSendWaiting}
        onRemoveWaiting={handleRemoveWaiting}
        onStop={stopStreaming}
        slashSuggestions={slashSuggestions}
        onSelectSlashSuggestion={setDraft}
        mentionPicks={mentionPicks}
        onSelectMention={handleSelectMention}
        mentionDisplayName={mentionDisplayName}
        onBrowseCommands={openPalette}
        quickActions={quickActions}
        isStreaming={threadSurface && isStreaming}
        status={status}
        queuedCount={threadSurface ? queuedCount : 0}
        // The cursor a Bot Chat link asked for lands in this field; the screen
        // owns the handle and focuses it only on the Bot Chat the link named.
        inputRef={composerInputRef}
        // Allow send while disconnected so the offline outbox can queue; the
        // provider flushes on reconnect. Block only when no gateway exists.
        canSend={!!activeGateway && (onOpening || !isCommandRunning)}
        waitForHermes={openingBlocked}
        sending={onOpening && openingBusy}
        // Offered only where the provider says a tap can start a session.
        onStartCall={canStartHandsfree ? (onOpening ? handleOpeningCall : openCallSheet) : undefined}
        callActive={handsfreeActive}
        // P1: offered only when the selected model declares image input.
        onAttach={canAttach ? handleAttach : undefined}
        onTakePhoto={canAttach ? handleTakePhoto : undefined}
        onAttachFile={canAttachFile ? handleAttachFile : undefined}
        attachments={attachments}
        tone={openingBlocked ? DOWN_COMPOSER_TONE : composerTone}
        onRemoveAttachment={handleRemoveAttachment}
        recipientName={onOpening ? openingBot?.displayName ?? (openingBlocked ? openingBotId : undefined) : surface.kind === 'bot' ? activeBotRow?.displayName : undefined}
        modelLabel={onOpening ? openingModel ?? (openingBlocked ? openingModelId ?? 'Model' : undefined) : undefined}
        onModelPress={onOpening ? handleOpeningModel : undefined}
        folderLabel={newChatFolder?.label}
        onFolderPress={newChatFolder ? () => setChoosingFolder(true) : undefined}
      />
      )}
      </>
      ) : null}

      {choosingFolder && newChatFolder ? (
        <FolderChooser
          botName={openingBot?.displayName ?? backendLabel ?? 'This tool'}
          botKey={folderBotKey(folderBotId, threadBackendId)}
          choice={newChatFolder}
          onClose={() => setChoosingFolder(false)}
        />
      ) : null}

      <SlashCommandPalette
        visible={paletteVisible}
        commands={allCommands}
        // Opening from the `/` strip carries the partial command across, so the
        // palette lands already filtered to what the user was typing.
        initialQuery={draft.trimStart().startsWith('/') ? draft : ''}
        onClose={() => setPaletteVisible(false)}
        onSelect={(value) => setDraft(value)}
      />

      <ConfirmationSheet
        visible={!!pendingConfirmation}
        preview={pendingConfirmation}
        onConfirm={() => void confirmPendingAction()}
        onCancel={() => void cancelPendingConfirmation()}
      />

      <ApprovalSheet
        {...(pendingRunApproval || !chatApproval
          ? {
              visible: !!pendingRunApproval,
              runId: pendingRunApproval?.runId,
              prompt: pendingRunApproval?.prompt,
              command: pendingRunApproval?.detail?.command,
              summary: pendingRunApproval?.detail?.summary,
              file: pendingRunApproval?.detail?.file,
              bot: askingBotId ? { id: askingBotId, name: askingBotRow?.bot.displayName ?? askingBotId } : undefined,
              requestKey: pendingRunApproval?.requestKey,
              refusal: pendingRunApproval?.refusal,
              onApprove: (feedback?: string) => resolveRunApproval(true, feedback),
              onDeny: (feedback?: string) => resolveRunApproval(false, feedback),
              onLeave: () => resolveRunApproval(false, undefined, true),
            }
          : {
              visible: chatApprovalUp,
              runId: chatApproval.runId,
              ...approvalWords(chatApproval),
              bot: botSurfaceId ? { id: botSurfaceId, name: chatBotName ?? botSurfaceId } : undefined,
              requestKey: chatApproval.approvalId,
              noteless: true,
              onApprove: () => void decideHere(chatApproval.approvalId, 'approve'),
              onDeny: () => void decideHere(chatApproval.approvalId, 'deny'),
              onPutAway: () => setAwayApproval(chatApproval.approvalId),
            })}
        gatewayName={gatewayLabel}
      />

      <HandsfreeCallSheet
        visible={callPlatformSupported && callSheetVisible}
        startHidden={Boolean(callCallsOff || (
          handsfreeLastEndReason === 'voice-disabled' && callError === handsfreeEndReasonCopy('voice-disabled')
        ))}
        label={callTargetLabel}
        busy={callBusy || callCapsLoading}
        startDisabled={callStartBlocked}
        notice={callPreparing ? HANDSFREE_CALL_PREPARING_COPY : undefined}
        error={callError ?? (callCallsOff ? callEngine?.reason : undefined)}
        engineLabel={callEngineLabel}
        engineWarning={callCallsOff ? undefined : callEngine?.reason}
        disclosure={callEngineDisclosure}
        onChangeEngine={callEngine ? handleChangeEngine : undefined}
        onCancel={handleCancelCall}
        onStart={() => void handleStartCall()}
      />

      <ChatOverflowSheet
        visible={overflowVisible}
        onClose={() => setOverflowVisible(false)}
        // The one-row header hands its chrome to this menu: connection status,
        // the chats key, the speaker toggle, and settings.
        bot={chatBot}
        directChat={surface.kind === 'configurable'}
        backendLabel={surface.kind === 'configurable' ? backendLabel : undefined}
        pcName={gatewayLabel}
        modelLabel={threadSurface ? modelLabel : undefined}
        onModelPress={threadSurface ? handleHeaderModelPress : undefined}
        onRunsOnPress={threadConfigBackendsAllowed(surface.kind, backends.length) && backends.length > 1
          ? handleHeaderBackendPress
          : undefined}
        status={status}
        statusDetail={status === 'connected' ? undefined : statusDetail || probeMessage}
        sessionLabel={threadSurface ? sessionLabel : undefined}
        onSessionsPress={threadSurface ? handleHeaderSessionPress : undefined}
        speakerOn={threadSurface ? speakerOn : undefined}
        onSpeakerPress={
          threadSurface && speakerKey && speechReady ? handleSpeakerPress : undefined
        }
        onSettingsPress={handleHeaderSettingsPress}
        session={sessionStats}
        spendCopy={
          spendState.surfaceKey === spendSurfaceKey
            ? overflowSpendCopy(spendState, currentSessionId)
            : undefined
        }
        spendSession={
          spendState.surfaceKey === spendSurfaceKey
            ? overflowSpendSession(spendState, currentSessionId)
            : undefined
        }
        sessions={
          spendState.surfaceKey === spendSurfaceKey && spendState.loaded
            ? spendState.sessions
            : []
        }
        rowCount={
          spendState.surfaceKey === spendSurfaceKey && spendState.loaded
            ? spendState.rowCount
            : 0
        }
        folderName={thisFolder?.name}
        modeName={thisChatMode ? chatModeName(thisChatMode) : undefined}
        onModeNamePress={thisChatMode ? () => { setModeError(null); setChoosingMode(true); } : undefined}
        deskReturn={thisFolders && currentSessionId ? (
          <DeskReturn
            chat={{ id: currentSessionId, folder: thisFolder } as AllChat}
            adapterId={folderTool}
          />
        ) : undefined}
        onReloadHistory={() => void reloadHistory()}
        onNewSession={() => handleThreadConfigSwitch(overflowNewSessionHop())}
        onDisconnect={disconnectGateway}
        runsSupported={
          capabilitySnapshot.groups.find((group) => group.id === 'agent')?.status === 'ready'
        }
        onStartRun={() => {
          setDraft('/run ');
          setOverflowVisible(false);
        }}
        onChangesPress={threadSurface && currentSessionId
          ? () => setSessionChangesVisible(true)
          : undefined}
        onEditAgent={
          surface.kind === 'bot' && hasBotManagement && botRuntimeWritable(activeBotRow?.runtime)
            ? () => {
                const row = rosterRows.find(
                  (candidate): candidate is Extract<RosterRow, { kind: 'bot' }> =>
                    candidate.kind === 'bot' && candidate.bot.id === surface.botId,
                );
                if (!row) return;
                sheetsRef.current?.edit(row.bot);
              }
            : undefined
        }
      />

      {thisChatMode ? (
        <ChatModeSheet
          visible={choosingMode}
          mode={thisChatMode}
          modes={chatMode?.modes}
          start={chatMode?.start}
          busy={modeBusy}
          error={modeError}
          onChoose={(mode) => void chooseChatMode(mode)}
          onClose={() => setChoosingMode(false)}
        />
      ) : null}
      {/* Mounted only while open: it reads the session on demand, and a closed
          sheet has nothing to hold. */}
      {sessionChangesVisible ? (
        <SessionChangesSheet
          visible={sessionChangesVisible}
          sessionId={currentSessionId}
          onClose={() => setSessionChangesVisible(false)}
          loadChanges={loadSessionChanges}
          onSendComments={async (text) => {
            // Taken as a typed message is: a send that kept nothing hands the
            // comments back to the sheet.
            return turnCarriedWords(await sendChatInput(text));
          }}
          onDiscard={discardSessionChange}
          onRestore={restoreSessionChange}
        />
      ) : null}

      <MessageActionsSheet
        visible={!!actionMessage}
        message={actionMessage}
        onClose={() => setActionMessage(null)}
        anchorY={actionAnchor}
        lit={composerTone.to}
        voice={botVoice}
        callActive={handsfreeActive}
        onAskAgain={heldAsked && canResumeTurn ? () => handleAskAgain(heldAsked) : undefined}
        onEdit={setDraft}
        onSendAgain={
          actionMessage?.role === 'user' && !actionMessage.command && canResumeTurn
            ? () => handleAskAgain(actionMessage)
            : undefined
        }
        onRetry={retryCommand}
        onDelete={deleteLocalMessage}
        // A reply is several stored messages; removing it removes them all.
        alsoRemove={transcriptItems.find((item) => item.message.id === actionMessage?.id)?.messages.slice(1).map((message) => message.id)}
      />

      <BotChatsSheet
        visible={threadConfigMode === 'sessions'}
        bot={chatBot}
        keepDrafts={overflowVisible}
        onBack={trail.fromThisChat
          ? () => {
              closeThreadConfig();
              setOverflowVisible(true);
            }
          : undefined}
        onClose={closeThreadConfig}
        sessions={sessions}
        onOpenById={handleOpenSessionById}
      />

      {outage ? (
        <PlanOutHost
          outage={outage.outage}
          botId={botSurfaceId}
          botName={chatBotName}
          backendId={selectedBackendId}
          model={threadModel}
          focused={isFocused}
          blocked={Boolean(
            overflowVisible || sessionChangesVisible || botPanelVisible || paletteVisible ||
            actionMessage || threadConfigMode || callSheetVisible || handsfreeActive ||
            showPairingSheet || switchVisible || pendingRunApproval || chatApprovalUp ||
            (openQuestion && awayQuestion !== openQuestion.questionId),
          )}
          ask={planAsk}
          canResume={canResumeTurn}
          messages={currentMessages}
          onResume={handleResumeMessage}
        />
      ) : null}

      <ThreadConfigSheet
        mode={threadConfigMode === 'sessions' ? null : threadConfigMode}
        bot={sheetBot}
        keepDrafts={overflowVisible}
        onBack={trail.fromThisChat
          ? () => {
              closeThreadConfig();
              setOverflowVisible(true);
            }
          : undefined}
        onClose={closeThreadConfig}
        gatewayId={activeGateway.id}
        models={modelRows}
        modelsError={modelCatalogError}
        modelsLoaded={modelCatalogLoaded}
        // "Current" in the thread's own picker is the model this thread runs on
        // — the one the header names — not the Gate-wide default: a Bot's
        // thread answers on its own pin, and marking the default "Current"
        // there claimed a model the thread was not using.
        currentModel={modelPicker.mode === 'default' ? threadModel ?? activeGateway.model : activeGateway.model}
        backendLabel={backends.length > 1 ? activeBackend?.label : undefined}
        modelMode={modelPicker.mode}
        modelAgentId={modelPicker.agentId}
        onSelectModel={selectModel}
        effort={chatModel?.effort}
        onEffortChange={chatModel?.keepEffort}
        onClearModelLock={clearModelLock}
        onRefreshModels={() => {
          closeModelPicker();
          void openModelPicker(modelPicker.mode, modelPicker.agentId);
        }}
        backends={backends}
        selectedBackendId={activeBackend?.id}
        onSelectBackend={selectBackend}
        runsOnModel={runsOnModel}
        runsOnEffort={runsOnEffort}
        runsOnPlan={runsOnPlan}
      />
      {surface.kind === 'opening' ? <TabBar active="chat" botId={opening.isDefault ? undefined : openingBotId} onReselect={opening.goHome} /> : null}
      <SwitchBotSheet
        visible={onOpening && switchVisible}
        bots={openingDown ? availableBots : opening.ready}
        availableOnly={Boolean(openingDown)}
        states={openingStates}
        currentId={openingBotId}
        defaultId={opening.home?.id}
        offline={status !== 'connected'}
        onPick={pickBot}
        onClose={closeSwitch}
      />
      </BotFigureAnimationProvider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  desk: { paddingHorizontal: 12, paddingBottom: 8 },
  held: { paddingHorizontal: 12, paddingBottom: 12 },
  askLine: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 30 },
  askLineText: { flex: 1 },
  askLineKey: { fontWeight: '600' },
  bannerWrap: {
    marginHorizontal: Spacing.four,
    marginBottom: Spacing.two,
  },
  attachNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    marginHorizontal: Spacing.four,
    marginBottom: Spacing.one,
  },
  attachNoticeText: {
    flex: 1,
  },
  pairingBanner: {
    gap: Spacing.two,
  },
  // The one-time silent-mode hint sits under the header card, aligned with it.
  silentHint: {
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
  },
  copyNotice: {
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
  },
  listWrap: {
    flex: 1,
    position: 'relative',
  },
  list: {
    flex: 1,
  },
  loadEarlierWrap: {
    alignItems: 'center',
    paddingVertical: Spacing.two,
  },
  messages: {
    paddingHorizontal: REPLY_GUTTER,
    paddingBottom: Spacing.two,
    gap: Spacing.two,
    flexGrow: 1,
  },
  jumpWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    bottom: Spacing.two,
  },
  skeletonWrap: {
    flex: 1,
    justifyContent: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.five,
  },
  skeletonLeft: {
    alignSelf: 'flex-start',
  },
  skeletonRight: {
    alignSelf: 'flex-end',
  },
});
