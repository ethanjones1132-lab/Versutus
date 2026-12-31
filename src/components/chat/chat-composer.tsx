import { memo, useEffect, useRef, useState, useSyncExternalStore, type Ref } from 'react';
import {
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type TextStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { CALL_GLYPH, ComposerBezel, LaunchRing, SendOrb } from '@/components/chat/composer-lens';
import { ComposerKeyboardLift } from '@/components/layout/ComposerKeyboardLift';
import { NextLine } from '@/components/chat/next-line';
import { MicDisclosureSheet } from '@/components/chat/mic-disclosure-sheet';
import { Badge, Card, Icon, PressableScale, Text, TextField, type IconName, type TextFieldHandle } from '@/components/ui';
import { BARE_FIELD_ON_WEB } from '@/components/ui/bare-field';
import { FontFamily, Radius, Spacing } from '@/constants/tokens';
import { composerCopy, composerDockUtilities } from '@/lib/gateway/composer-copy';
import { spokenDraftHold, type SpokenDraftHold } from '@/lib/gateway/composer-draft';
import type { SlashCommandSuggestion } from '@/lib/gateway/slash-commands';
import type { ConnectionStatus } from '@/lib/gateway/types';
import type { BotCrestTone } from '@/lib/bot-avatar';
import { BRAND_TONE } from '@/lib/stage/lamp';
import { haptics } from '@/lib/haptics';
import type { ChatAttachment } from '@/lib/gateway/chat-parts';
import { chatComposerKeyboardOffset } from '@/lib/motion/chat-composer-layout';
import {
  chatComposerPaletteMaxHeight,
  chatComposerPaletteScrollMaxHeight,
} from '@/lib/motion/chat-composer-palette';
import {
  HANDSFREE_MIC_LOCK_COPY,
  HANDSFREE_START_LABEL,
} from '@/lib/voice/handsfree-call-copy';
import { micControlState, reasonAlreadySaid } from '@/lib/voice/mic-state';
import { readableInk } from '@/lib/stage/composer-light';
import {
  acknowledgeSpeechRecognitionDisclosure,
  speechRecognitionDisclosureAcknowledged,
} from '@/lib/voice/mic-disclosure';
import {
  speechRecognitionAvailable,
  speechRecognitionPermissionAskable,
  cancelSpeechRecognition,
  startSpeechRecognition,
  stopSpeechRecognition,
} from '@/lib/voice/speech-recognition';
import { useTokens } from '@/hooks/use-tokens';

type ChatComposerProps = {
  draft: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  slashSuggestions?: SlashCommandSuggestion[];
  onSelectSlashSuggestion?: (value: string) => void;
  /** Roster Bot ids matching the @token at the caret. Shown above the input. */
  mentionPicks?: string[];
  onSelectMention?: (botId: string) => void;
  /** Display name for a roster Bot id. Defaults to the id itself. */
  mentionDisplayName?: (botId: string) => string;
  /** Open the browsable command palette. Hidden when not provided. */
  onBrowseCommands?: () => void;
  /** One-tap command seeds shown in the dock's left slot while idle. */
  quickActions?: { label: string; draft: string; icon: IconName }[];
  isStreaming: boolean;
  /**
   * Present where a message can wait behind a running reply: the field stays
   * open while it writes, and Send lines the words up.
   */
  onLineUp?: () => void;
  /** The words waiting, drawn above the field with Send and remove. */
  waiting?: string;
  /** The waiting words are cleared to go, and go by themselves. */
  waitingSends?: boolean;
  onSendWaiting?: () => void;
  onRemoveWaiting?: () => void;
  canSend: boolean;
  waitForHermes?: boolean;
  /** A message is on its way: the send button waits for it to leave. */
  sending?: boolean;
  status: ConnectionStatus;
  queuedCount?: number;
  /**
   * The input's own handle, for a host that has to put the cursor in it (a Bot
   * Chat link opens this composer and focuses it). `undefined` for every other
   * caller: the composer renders the same field with or without a handle.
   */
  inputRef?: Ref<TextFieldHandle>;
  /**
   * The hands-free call control, offered beside the mic only where the provider
   * says Start can succeed. `undefined` hides it.
   */
  onStartCall?: () => void;
  /**
   * A call is live for this thread: manual send and dictation are held so the
   * call's own auto-send is the only thing leaving the phone. The draft is not
   * cleared.
   */
  callActive?: boolean;
  /**
   * P1: open the image picker. The parent supplies it only when the selected
   * model declares image input, so no control is drawn that would send an
   * image a text model rejects.
   */
  onAttach?: () => void;
  /** P1: camera capture, offered only when the selected model accepts images. */
  onTakePhoto?: () => void;
  /** P1: document picker, offered only when the selected model accepts files. */
  onAttachFile?: () => void;
  /** P1: bounded attachments staged for the next send. */
  attachments?: ChatAttachment[];
  /** P1: drop one staged attachment before sending. */
  onRemoveAttachment?: (uri: string) => void;
  /** The Bot this thread talks to, named in the empty pill ("Message Forge"). */
  recipientName?: string;
  /**
   * The model the first message will go to. Given one, the composer is a card
   * with a line for its controls under the words, as the opening draws it.
   */
  modelLabel?: string;
  /** Opens the choice of that model. */
  onModelPress?: () => void;
  /** The folder a new chat will work in; only where one can be chosen. */
  folderLabel?: string;
  onFolderPress?: () => void;
  /**
   * The room's colours — the crest tone of the Bot this thread talks to, the
   * house violet otherwise. The glass kindles in them when it holds the
   * cursor, and the send orb is cut from them.
   */
  tone?: BotCrestTone;
  /** The lost signal is already said on screen, so the mic does not say it again. */
  lossSaid?: boolean;
};

export const ChatComposer = memo(function ChatComposer({
  draft,
  onChangeText,
  onSend,
  onStop,
  slashSuggestions = [],
  onSelectSlashSuggestion,
  mentionPicks = [],
  onSelectMention,
  mentionDisplayName,
  onBrowseCommands,
  quickActions = [],
  isStreaming,
  onLineUp,
  waiting,
  waitingSends,
  onSendWaiting,
  onRemoveWaiting,
  canSend,
  waitForHermes,
  sending = false,
  status,
  queuedCount,
  inputRef,
  onStartCall: startCall,
  callActive = false,
  onAttach,
  onTakePhoto,
  onAttachFile,
  attachments = [],
  onRemoveAttachment,
  recipientName,
  modelLabel,
  onModelPress,
  folderLabel,
  onFolderPress,
  tone = BRAND_TONE,
  lossSaid,
}: ChatComposerProps) {
  const tokens = useTokens();
  const card = modelLabel !== undefined || folderLabel !== undefined;
  const [focused, setFocused] = useState(false);
  // The glass's light, as counters the Lens animates on: a shimmer for each
  // burst of typing, one glint when the glass takes focus or a message
  // leaves, a ring of light from the orb on send, and the rim's breath while
  // a hold-to-talk is listening.
  const [keystrokes, setKeystrokes] = useState(0);
  const [sweeps, setSweeps] = useState(0);
  const [launches, setLaunches] = useState(0);
  const [listening, setListening] = useState(false);
  const lastDraftLength = useRef(draft.length);
  useEffect(() => {
    // Only growth shimmers: a cleared draft after a send is not typing.
    if (draft.length > lastDraftLength.current) setKeystrokes((n) => n + 1);
    lastDraftLength.current = draft.length;
  }, [draft]);
  // The `+` menu: every composer affordance the pill itself has no room for
  // (attach, hands-free call, the one-tap commands, browse) lives behind the
  // one borderless control on the pill's left, so the dock keeps no chip row
  // and no floating terminal on the thread.
  const [menuOpen, setMenuOpen] = useState(false);
  // The composer outlives the thread under it, so the menu closes with it.
  const [menuFor, setMenuFor] = useState(recipientName);
  if (menuFor !== recipientName) {
    setMenuFor(recipientName);
    setMenuOpen(false);
  }
  const [micDevice, setMicDevice] = useState({
    available: false,
    permissionAskable: false,
    disclosureAcknowledged: false,
  });
  // The app's own microphone disclosure, up while the first hold waits on it.
  const [micDisclosureOpen, setMicDisclosureOpen] = useState(false);

  // What this phone can do about voice is a device answer the composer cannot
  // know until it asks: whether this build carries a recognizer, whether a
  // hold can be offered on the phone at all (granted, or the platform will
  // still put its own dialog up), and whether the operator has already agreed
  // to the app's own disclosure. Read once, together, so the control is never
  // drawn from half an answer — before either lands there is no mic at all.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      speechRecognitionAvailable(),
      speechRecognitionPermissionAskable(),
      speechRecognitionDisclosureAcknowledged(),
    ]).then(([available, permissionAskable, disclosureAcknowledged]) => {
      if (!cancelled) setMicDevice({ available, permissionAskable, disclosureAcknowledged });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Nobody would pick up while Hermes is down.
  const onStartCall = waitForHermes ? undefined : startCall;
  // While a reply is written the button is Stop, until there are words that can
  // wait behind it; Stop then moves to the line above.
  const lining = isStreaming && Boolean(onLineUp) && !callActive;
  const stops = isStreaming && !(lining && draft.trim().length > 0);
  const copy = composerCopy({ canSend, isStreaming, status, queuedCount, recipient: recipientName, lining, stops, waits: waitForHermes });
  const dockUtilities = composerDockUtilities({ canBrowseCommands: Boolean(onBrowseCommands) });
  const micState = micControlState({
    available: micDevice.available,
    status,
    isStreaming,
    permissionAskable: micDevice.permissionAskable,
  });

  // The pill's trailing slot holds exactly one control: the mic holds the
  // empty draft, and the round send (Stop while a reply streams) takes the
  // slot the moment there is text. Nothing else draws beside the field, so
  // the placeholder keeps the whole line to itself at phone width.
  // Keep the mic mounted for the whole hold: writing the transcript into
  // the draft must not swap this control for send, or press-out never
  // arrives and the recognizer stays hot.
  const showSend = !listening && (draft.trim().length > 0 || isStreaming);
  // The card has room for both, so an empty one keeps the mic and offers a call.
  const callOrb = card && !showSend && !listening && !callActive && Boolean(onStartCall);
  // What the `+` menu can offer right now. With nothing to offer there is no
  // control to draw rather than a `+` that opens an empty panel.
  const canOpenMenu = Boolean(
    (onAttach && !callActive && !isStreaming) ||
      (onTakePhoto && !callActive && !isStreaming) ||
      (onAttachFile && !callActive && !isStreaming) ||
      (onStartCall && !callActive) ||
      (quickActions.length > 0 && !isStreaming && !draft.trim()) ||
      (dockUtilities.includes('browse-commands') && onBrowseCommands),
  );

  // The menu is drawn in place, not in a Modal, so Android's Back has to be
  // taken here or it leaves the chat with the menu still open.
  const menuShown = menuOpen && canOpenMenu;
  useEffect(() => {
    if (!menuShown) return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setMenuOpen(false);
      return true;
    });
    return () => back.remove();
  }, [menuShown]);

  const handleAction = async () => {
    if (waitForHermes) return;
    setMenuOpen(false);
    if (stops) {
      await haptics.warning();
      onStop();
      return;
    }
    await haptics.light();
    // Lined up, nothing has left yet.
    if (lining) {
      onLineUp?.();
      return;
    }
    // The message leaves as light: a ring from the orb, a glint across the
    // glass — and the stage's swell rises from here (src/lib/stage/signals).
    setLaunches((n) => n + 1);
    setSweeps((n) => n + 1);
    onSend();
  };

  // The live hold, if any: the draft fold that owns the words, and whether the
  // finger has already come up. A release that lands while the phone is still
  // answering the microphone prompt must still end the session it started.
  const micHoldRef = useRef<{ hold: SpokenDraftHold; released: boolean } | null>(null);

  // The mic's two edges. Press-in starts a hold against the text the field
  // already held; press-out ends recognition and leaves what was said in the
  // draft, for review. The words land through the composer's own change
  // handler — the only writer on this path — and neither edge sends.
  const handleMicPressIn = () => {
    void haptics.light();
    if (!micDevice.disclosureAcknowledged) {
      // Play's prominent-disclosure rule: the app's own words come before the
      // microphone is touched, and before the platform's dialog. This press
      // starts no hold — `I agree` writes the record, and the next press is the
      // hold the operator asked for. The seam refuses an unacknowledged start
      // on its own, so this is the surface's half of one rule rather than the
      // only guard.
      setMicDisclosureOpen(true);
      return;
    }
    const hold = spokenDraftHold(draft, onChangeText);
    const entry = { hold, released: false };
    micHoldRef.current = entry;
    setListening(true);

    void startSpeechRecognition({}, (transcript) => {
      const live = micHoldRef.current;
      if (!live || live.released || live.hold !== hold) return;
      hold.onTranscript(transcript);
    }).then((started) => {
      if (!started) {
        // Nothing is listening: a phone that refused, or a recognizer that
        // would not start, puts the text the hold began with back rather than
        // leaving half a draft nobody asked for.
        hold.onCancelled();
        if (micHoldRef.current === entry) micHoldRef.current = null;
        setListening(false);
        // A refused hold is a line rather than a quiet no-op — and only the
        // platform's own record is allowed to name the reason. The phone's
        // answer says whether a hold can be offered at all, so a microphone the
        // platform will not re-ask is drawn refused from here on, while a
        // recognizer that merely would not start claims nothing about the
        // microphone.
        void speechRecognitionPermissionAskable().then((askable) => {
          if (!askable) setMicDevice((device) => ({ ...device, permissionAskable: false }));
        });
        return;
      }
      if (entry.released) {
        // The finger came up while the phone was still answering: end the
        // session that just started, rather than leave a microphone listening
        // with nothing holding it.
        void stopSpeechRecognition();
      }
    });
  };

  const handleMicPressOut = () => {
    void haptics.light();
    setListening(false);
    const entry = micHoldRef.current;
    micHoldRef.current = null;
    if (!entry) return;
    entry.released = true;
    void stopSpeechRecognition();
  };

  // A hold that outlives this composer (Back, thread switch) must retire the
  // recognizer: the captured writer would otherwise keep persisting speech
  // into the thread the operator already left.
  useEffect(() => {
    return () => {
      const entry = micHoldRef.current;
      if (!entry) return;
      entry.released = true;
      micHoldRef.current = null;
      setListening(false);
      void cancelSpeechRecognition();
    };
  }, [onChangeText]);

  // A live call holds manual send and dictation for its thread: speech is the
  // call's to send, and a typed draft is preserved untouched rather than
  // cleared.
  const isActionDisabled = callActive || !canSend || waitForHermes || (!isStreaming && (sending || !draft.trim()));
  // Input stays editable whenever the user can queue or send (including offline).
  const inputEditable = !callActive && canSend && (!isStreaming || lining);
  const micDisabled = callActive || micState.kind !== 'live';
  const micLabel = callActive
    ? HANDSFREE_MIC_LOCK_COPY
    : micState.kind === 'disabled'
      ? micState.reason
      : 'Hold to talk';

  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const kavOffset = chatComposerKeyboardOffset({
    platform: Platform.OS,
    topInset: insets.top,
  });
  const keyboardHeight = useSyncExternalStore(subscribeKeyboardHeight, getKeyboardHeight, () => 0);
  const paletteMaxHeight = chatComposerPaletteMaxHeight({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    keyboardHeight,
  });
  const paletteScrollMaxHeight = chatComposerPaletteScrollMaxHeight({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    keyboardHeight,
  });

  // Android owns IME lift via ComposerKeyboardLift (useAnimatedKeyboard) —
  // KAV with undefined behavior still participates in layout and is not needed.
  const composerInner = (
    <ComposerKeyboardLift>
      <View style={styles.dock}>
        {menuOpen && canOpenMenu ? (
          <View
            style={[
              styles.palette,
              { backgroundColor: tokens.backgroundRaised, borderColor: tokens.specular, maxHeight: paletteMaxHeight },
            ]}>
            <Text variant="micro" color="tertiary" style={styles.paletteTitle}>
              Add
            </Text>
            <ScrollView
              style={[styles.paletteScroll, { maxHeight: paletteScrollMaxHeight }]}
              contentContainerStyle={styles.paletteContent}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              {onAttach && !callActive && !isStreaming ? (
                <PressableScale
                  style={styles.menuRow}
                  accessibilityRole="button"
                  accessibilityLabel="Attach an image"
                  onPress={async () => {
                    await haptics.selection();
                    setMenuOpen(false);
                    onAttach();
                  }}>
                  <View style={[styles.menuTile, { backgroundColor: tokens.backgroundInset }]}>
                    <Icon name={{ ios: 'photo', android: 'image', web: 'image' }} size={15} color="accent" />
                  </View>
                  <Text variant="callout" style={styles.menuLabel}>
                    Attach an image
                  </Text>
                </PressableScale>
              ) : null}
              {onTakePhoto && !callActive && !isStreaming ? (
                <PressableScale
                  style={styles.menuRow}
                  accessibilityRole="button"
                  accessibilityLabel="Take a photo"
                  onPress={async () => {
                    await haptics.selection();
                    setMenuOpen(false);
                    onTakePhoto();
                  }}>
                  <View style={[styles.menuTile, { backgroundColor: tokens.backgroundInset }]}>
                    <Icon name={{ ios: 'camera', android: 'photo_camera', web: 'photo_camera' }} size={15} color="accent" />
                  </View>
                  <Text variant="callout" style={styles.menuLabel}>Take a photo</Text>
                </PressableScale>
              ) : null}
              {onAttachFile && !callActive && !isStreaming ? (
                <PressableScale
                  style={styles.menuRow}
                  accessibilityRole="button"
                  accessibilityLabel="Attach a document"
                  onPress={async () => {
                    await haptics.selection();
                    setMenuOpen(false);
                    onAttachFile();
                  }}>
                  <View style={[styles.menuTile, { backgroundColor: tokens.backgroundInset }]}>
                    <Icon name={{ ios: 'doc.text', android: 'description', web: 'description' }} size={15} color="accent" />
                  </View>
                  <Text variant="callout" style={styles.menuLabel}>Attach a document</Text>
                </PressableScale>
              ) : null}
              {onStartCall && !callActive ? (
                <PressableScale
                  style={styles.menuRow}
                  accessibilityRole="button"
                  accessibilityLabel={HANDSFREE_START_LABEL}
                  onPress={async () => {
                    await haptics.selection();
                    setMenuOpen(false);
                    onStartCall();
                  }}>
                  <View style={[styles.menuTile, { backgroundColor: tokens.backgroundInset }]}>
                    <Icon name={{ ios: 'phone.fill', android: 'call', web: 'call' }} size={15} color="accent" />
                  </View>
                  <Text variant="callout" style={styles.menuLabel}>
                    {HANDSFREE_START_LABEL}
                  </Text>
                </PressableScale>
              ) : null}
              {!isStreaming && !draft.trim() && quickActions.length > 0
                ? quickActions.map((action) => (
                    <PressableScale
                      key={action.label}
                      onPress={async () => {
                        await haptics.selection();
                        setMenuOpen(false);
                        onSelectSlashSuggestion?.(action.draft);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Quick action ${action.label}`}
                      style={styles.menuRow}>
                      <View style={[styles.menuTile, { backgroundColor: tokens.backgroundInset }]}>
                    <Icon name={action.icon} size={15} color="accent" />
                  </View>
                      <Text variant="callout" style={styles.menuLabel}>
                        {action.label}
                      </Text>
                    </PressableScale>
                  ))
                : null}
              {dockUtilities.includes('browse-commands') && onBrowseCommands ? (
                <PressableScale
                  onPress={async () => {
                    await haptics.light();
                    setMenuOpen(false);
                    onBrowseCommands();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Browse commands"
                  style={styles.menuRow}>
                  <View style={[styles.menuTile, { backgroundColor: tokens.backgroundInset }]}>
                    <Icon
                      name={{ ios: 'command', android: 'terminal', web: 'terminal' }}
                      size={15}
                      color="accent"
                    />
                  </View>
                  <Text variant="callout" style={styles.menuLabel}>
                    Browse commands
                  </Text>
                </PressableScale>
              ) : null}
            </ScrollView>
          </View>
        ) : null}

        {mentionPicks.length > 0 && onSelectMention ? (
          <View
            style={[
              styles.palette,
              { backgroundColor: tokens.backgroundRaised, borderColor: tokens.specular, maxHeight: paletteMaxHeight },
            ]}>
            <Text variant="micro" color="tertiary" style={styles.paletteTitle}>
              Mention
            </Text>
            <ScrollView
              style={[styles.paletteScroll, { maxHeight: paletteScrollMaxHeight }]}
              contentContainerStyle={styles.paletteContent}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              {mentionPicks.map((botId) => {
                const label = mentionDisplayName?.(botId) ?? botId;
                return (
                  <PressableScale
                    key={botId}
                    style={styles.paletteItem}
                    accessibilityRole="button"
                    accessibilityLabel={`Mention ${label}`}
                    onPress={async () => {
                      await haptics.selection();
                      onSelectMention(botId);
                    }}>
                    <View style={styles.paletteRow}>
                      <Text variant="caption" numberOfLines={1} style={styles.paletteLabel}>
                        @{botId}
                      </Text>
                    </View>
                    {label !== botId ? (
                      <Text variant="micro" color="tertiary" numberOfLines={1} style={styles.paletteDesc}>
                        {label}
                      </Text>
                    ) : null}
                  </PressableScale>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {slashSuggestions.length > 0 ? (
          <View
            style={[
              styles.palette,
              { backgroundColor: tokens.backgroundRaised, borderColor: tokens.specular, maxHeight: paletteMaxHeight },
            ]}>
            <Text variant="micro" color="tertiary" style={styles.paletteTitle}>
              Commands
            </Text>
            <ScrollView
              style={[styles.paletteScroll, { maxHeight: paletteScrollMaxHeight }]}
              contentContainerStyle={styles.paletteContent}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              {slashSuggestions.map((item) => {
                const unavailable = item.unavailable;
                const danger = item.danger === 'write' || item.danger === 'destructive';
                return (
                  <PressableScale
                    key={item.value}
                    style={[
                      styles.paletteItem,
                      danger ? { backgroundColor: tokens.accentWarmMuted } : null,
                      { opacity: unavailable ? 0.55 : 1 },
                    ]}
                    disabled={unavailable}
                    accessibilityRole="button"
                    accessibilityLabel={`Command ${item.label}`}
                    accessibilityState={{ disabled: unavailable }}
                    onPress={async () => {
                      if (!unavailable) {
                        await haptics.selection();
                        onSelectSlashSuggestion?.(item.value);
                      }
                    }}>
                    <View style={styles.paletteRow}>
                      <Text variant="caption" numberOfLines={1} style={styles.paletteLabel}>
                        {item.label}
                      </Text>
                      {item.danger === 'destructive' ? (
                        <Icon
                          name={{ ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' }}
                          size={11}
                          color="statusDisconnected"
                        />
                      ) : item.danger === 'write' ? (
                        <Icon
                          name={{ ios: 'exclamationmark.triangle', android: 'warning', web: 'warning' }}
                          size={11}
                          color="statusConnecting"
                        />
                      ) : null}
                      {item.family ? <Badge label={item.family} dot={false} /> : null}
                    </View>
                    <Text variant="micro" color="tertiary" numberOfLines={1} style={styles.paletteDesc}>
                      {item.description}
                      {unavailable ? ' (unavailable)' : ''}
                    </Text>
                  </PressableScale>
                );
              })}
              {onBrowseCommands ? (
                <PressableScale
                  style={styles.paletteItem}
                  accessibilityRole="button"
                  accessibilityLabel="Browse all commands"
                  onPress={async () => {
                    await haptics.selection();
                    onBrowseCommands();
                  }}>
                  <View style={styles.paletteRow}>
                    <Text variant="caption" color="accent" numberOfLines={1} style={styles.paletteLabel}>
                      Browse all commands
                    </Text>
                    <Icon
                      name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                      size={11}
                      color="textTertiary"
                    />
                  </View>
                  <Text variant="micro" color="tertiary" numberOfLines={1} style={styles.paletteDesc}>
                    This list is capped — the palette groups every command by family.
                  </Text>
                </PressableScale>
              ) : null}
            </ScrollView>
          </View>
        ) : null}

        {attachments.length > 0 ? (
          <View style={styles.attachmentRow}>
            {attachments.map((attachment) => (
              <PressableScale
                key={attachment.uri}
                style={[styles.attachmentChip, { backgroundColor: tokens.backgroundRaised }]}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${attachment.name ?? (attachment.kind === 'file' ? 'document' : 'image')}`}
                onPress={() => onRemoveAttachment?.(attachment.uri)}>
                <Icon
                  name={attachment.kind === 'file'
                    ? { ios: 'doc.text', android: 'description', web: 'description' }
                    : { ios: 'photo', android: 'image', web: 'image' }}
                  size={12}
                  color="textSecondary" />
                <Text variant="micro" color="secondary" numberOfLines={1} style={styles.attachmentName}>
                  {attachment.name ?? (attachment.kind === 'file' ? 'Document' : 'image')}
                </Text>
                <Icon name={{ ios: 'xmark', android: 'close', web: 'close' }} size={11} color="textTertiary" />
              </PressableScale>
            ))}
          </View>
        ) : null}

        <NextLine
          waiting={waiting}
          running={isStreaming}
          offline={waitingSends && status !== 'connected'}
          lit={readableInk(tone.from)}
          onSend={onSendWaiting}
          onRemove={onRemoveWaiting}
          onStop={lining && !stops ? onStop : undefined}
        />

        <ComposerBezel
          tone={tone}
          focused={focused}
          listening={listening}
          keystrokes={keystrokes}
          sweeps={sweeps}
          corner={CARD_CORNER}
          style={styles.lens}>
        <Card variant="hero" padding={card ? 0 : Spacing.one} style={[styles.pill, { backgroundColor: tokens.backgroundRaised }, card && styles.card]}>
          {/* The glass's own depth: a faint lift of light at the top of the
              body, falling to nothing, so the pill reads as curved glass. */}
          <GlassDepth corner={CARD_CORNER} />
          {canOpenMenu ? (
            // The one control on the left: borderless, and the door to the
            // affordances the pill has no room to draw inline (attach, call,
            // the one-tap commands, browse).
            <PressableScale
              onPress={async () => {
                await haptics.light();
                setMenuOpen((open) => !open);
              }}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Add image or command"
              style={[styles.plusButton, card && styles.cardPlus]}>
              <Icon
                name={
                  menuOpen
                    ? { ios: 'xmark', android: 'close', web: 'close' }
                    : { ios: 'plus', android: 'add', web: 'add' }
                }
                size={20}
                color={menuOpen ? 'textPrimary' : 'textSecondary'}
              />
            </PressableScale>
          ) : null}
          <TextField
            inputRef={inputRef}
            value={draft}
            onChangeText={onChangeText}
            placeholder={copy.placeholder}
            multiline
            editable={inputEditable}
            // Chat keeps the platform typing defaults — the kit's form defaults
            // (none / no autocorrect) are for URLs and tokens, not prose.
            autoCapitalize="sentences"
            autoCorrect={true}
            onFocus={() => {
              setFocused(true);
              setSweeps((n) => n + 1);
              // The field taking the cursor is the operator typing, not
              // reading the menu: the panel leaves with the keyboard up.
              setMenuOpen(false);
            }}
            onBlur={() => setFocused(false)}
            accessibilityLabel="Message input"
            style={[styles.input, BARE_FIELD_ON_WEB, card && styles.cardInput]}
          />
          {!showSend && micState.kind !== 'hidden' ? (
            // The empty pill's trailing control: drawn from the one fold and
            // nothing else — dimmed with the module's own reason line while
            // the gateway is away, live while it is connected. A build with
            // no recognizer draws no mic at all.
            <PressableScale
              style={[
                styles.micButton,
                card && (callOrb ? styles.cardMicBesideCall : styles.cardTrailing),
                micDisabled && styles.micDisabled,
              ]}
              disabled={micDisabled}
              onPressIn={handleMicPressIn}
              onPressOut={handleMicPressOut}
              accessibilityRole="button"
              accessibilityLabel={micLabel}>
              <Icon
                name={{ ios: 'mic.fill', android: 'mic', web: 'mic' }}
                size={20}
                color={!micDisabled ? 'textSecondary' : 'textTertiary'}
              />
            </PressableScale>
          ) : null}
          {showSend ? (
            // The mic's own slot once there is text: the jewel send, and a
            // plain white Stop while a reply is streaming — the one control
            // that changes meaning changes material, and nothing else does.
            <PressableScale
              style={[styles.sendButton, card && styles.cardTrailing]}
              onPress={() => void handleAction()}
              disabled={isActionDisabled}
              accessibilityRole="button"
              accessibilityLabel={copy.sendLabel}
              accessibilityState={{ disabled: isActionDisabled, busy: isStreaming || sending }}>
              <LaunchRing tone={tone} launches={launches} />
              {stops ? (
                <View style={[styles.sendOrb, styles.stopLift, { backgroundColor: tokens.textPrimary }]}>
                  <Icon name={{ ios: 'stop.fill', android: 'stop', web: 'stop' }} size={14} weight="semibold" color="textInverse" />
                </View>
              ) : (
                <SendOrb tone={tone} disabled={isActionDisabled} />
              )}
            </PressableScale>
          ) : null}
          {callOrb ? (
            <PressableScale
              style={[styles.sendButton, styles.cardTrailing]}
              onPress={() => {
                void haptics.light();
                onStartCall?.();
              }}
              accessibilityRole="button"
              accessibilityLabel={recipientName ? `Start a call with ${recipientName}` : 'Start hands-free call'}>
              <SendOrb tone={tone} disabled={false} glyph={CALL_GLYPH} />
            </PressableScale>
          ) : null}
          {card ? (
            <View style={[styles.cardModel, canOpenMenu ? null : styles.cardModelAlone]} pointerEvents="box-none">
              {folderLabel !== undefined ? (
                <PressableScale
                  onPress={onFolderPress}
                  accessibilityRole="button"
                  accessibilityLabel={`Works in ${folderLabel}. Change folder.`}
                  style={styles.cardFolderKey}>
                  <Icon name={{ ios: 'folder', android: 'folder', web: 'folder' }} size={14} color="textSecondary" />
                  <Text variant="caption" color="secondary" numberOfLines={1} style={styles.cardFolderText}>
                    {folderLabel}
                  </Text>
                </PressableScale>
              ) : null}
              {modelLabel !== undefined ? (
                <PressableScale
                  onPress={onModelPress}
                  disabled={!onModelPress}
                  accessibilityRole={onModelPress ? 'button' : undefined}
                  accessibilityLabel={onModelPress ? `Model: ${modelLabel}. Change model.` : modelLabel}
                  style={styles.cardModelKey}>
                  <Text variant="caption" color="secondary" numberOfLines={1}>
                    {modelLabel}
                  </Text>
                </PressableScale>
              ) : null}
            </View>
          ) : null}
        </Card>
        </ComposerBezel>

        {!showSend && micState.kind !== 'hidden' && micDisabled && !reasonAlreadySaid(micLabel, lossSaid) ? (
          // The mic says why it cannot be held, in the module's own words:
          // a dimmed control on its own is silence, and silence about a
          // microphone reads as a broken one. A live call states its own lock.
          <Text variant="micro" color="tertiary" style={styles.micReason}>
            {micLabel}
          </Text>
        ) : null}

        <MicDisclosureSheet
          visible={micDisclosureOpen}
          onCancel={() => setMicDisclosureOpen(false)}
          onAgree={() => {
            // Close on the tap, then record. A write the device refused leaves
            // the mic unacknowledged, so the sheet asks again rather than a
            // hold starting on a consent this phone did not keep.
            setMicDisclosureOpen(false);
            void acknowledgeSpeechRecognitionDisclosure().then((stored) => {
              if (!stored) return;
              setMicDevice((device) => ({ ...device, disclosureAcknowledged: true }));
            });
          }}
        />
      </View>
    </ComposerKeyboardLift>
  );

  if (Platform.OS !== 'ios') return composerInner;

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={kavOffset}>
      {composerInner}
    </KeyboardAvoidingView>
  );
});

function subscribeKeyboardHeight(onChange: () => void) {
  const show = Keyboard.addListener('keyboardDidShow', onChange);
  const hide = Keyboard.addListener('keyboardDidHide', onChange);
  const frame = Keyboard.addListener('keyboardDidChangeFrame', onChange);
  return () => {
    show.remove();
    hide.remove();
    frame.remove();
  };
}

function getKeyboardHeight(): number {
  // react-native-web ships no Keyboard.metrics — the web has no IME inset.
  if (typeof Keyboard.metrics !== 'function') return 0;
  const height = Keyboard.metrics()?.height;
  return typeof height === 'number' && Number.isFinite(height) ? height : 0;
}

/** The glass body's depth: light at its top lip falling away, like curved glass. */
function GlassDepth({ corner }: { corner: number }) {
  return (
    <View pointerEvents="none" style={[styles.depth, { borderRadius: corner }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="composer-depth" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.065} />
            <Stop offset="0.45" stopColor="#FFFFFF" stopOpacity={0.015} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0.1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#composer-depth)" />
      </Svg>
    </View>
  );
}

const CARD_CORNER = 28;

const styles = StyleSheet.create({
  dock: {
    paddingTop: Spacing.one,
    paddingBottom: Spacing.two,
    gap: Spacing.two,
  },
  // Menus float above the pill on the raised step, lit along the edge like
  // every other floating surface; the rows inside carry no boxes of their own.
  palette: {
    marginHorizontal: Spacing.four,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    maxHeight: 180,
    boxShadow: '0 18px 40px rgba(0,0,0,0.45)',
  },
  paletteTitle: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.three - 4,
  },
  paletteScroll: {
    maxHeight: 150,
  },
  paletteContent: {
    padding: Spacing.one,
    gap: Spacing.one,
  },
  paletteItem: {
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.two + 2,
    paddingVertical: Spacing.two,
    gap: 2,
  },
  paletteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  paletteLabel: {
    flex: 1,
    fontFamily: FontFamily.sansSemiBold,
  },
  paletteDesc: {
    paddingRight: Spacing.two,
  },
  // The one pill: a single rounded row the field sits in. `+` on the left,
  // the field, and one trailing control (mic, or the round send once there
  // is text) — no chip row, no floating terminal, no boxed button cluster.
  // The one pill, on the raised step with a lit edge (the accent ring while it
  // holds the cursor) and a soft shadow that lifts it off the transcript.
  // The Lens (composer-lens.tsx) sits where the pill used to: the margin is
  // its, so the halo and the rim wrap the glass exactly.
  lens: {
    marginHorizontal: Spacing.four,
    borderRadius: CARD_CORNER,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.half,
    // Fixed, not full: at one line it still reads as a pill, and a long
    // message keeps straight sides instead of growing into an oval.
    borderRadius: CARD_CORNER,
    borderWidth: 0,
    paddingHorizontal: Spacing.one,
    // Not clipped: the ring a message lets go leaves the glass. The depth
    // layer clips itself to the pill's curve instead.
    overflow: 'visible',
    boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
  },
  depth: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
  },
  // The opening's card: words across the top, controls along the bottom. The
  // tree is the pill's own, so the field keeps its words and the cursor when
  // the conversation opens and the card becomes the pill.
  card: {
    paddingTop: Spacing.one,
    paddingBottom: 50,
  },
  cardInput: { paddingHorizontal: Spacing.three - 4 },
  cardPlus: { position: 'absolute', left: Spacing.one + 2, bottom: 3, width: 44 },
  cardTrailing: { position: 'absolute', right: Spacing.one, bottom: 3 },
  cardMicBesideCall: { position: 'absolute', right: 54, bottom: 3 },
  cardModel: { position: 'absolute', left: 54, right: 104, bottom: 3, height: 48, flexDirection: 'row', alignItems: 'center' },
  cardModelKey: { height: 48, flexShrink: 1, justifyContent: 'center', paddingRight: Spacing.two },
  cardFolderKey: { height: 48, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.one, paddingRight: Spacing.three },
  cardFolderText: { flexShrink: 1 },
  cardModelAlone: { left: Spacing.three },
  plusButton: {
    width: 36,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.full,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    minHeight: 44,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    borderRadius: Radius.md,
  },
  menuTile: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuLabel: {
    flex: 1,
  },
  attachmentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one,
    marginHorizontal: Spacing.four,
    marginBottom: Spacing.one,
  },
  attachmentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingHorizontal: Spacing.two + 2,
    paddingVertical: Spacing.one + 2,
    borderRadius: Radius.full,
    maxWidth: 180,
  },
  attachmentName: {
    flexShrink: 1,
  },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 140,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.three - 4,
    // The pill's Card owns the chrome (focus-driven border, Radius.full);
    // the kit field renders bare inside it. No horizontal padding beyond
    // this: the placeholder keeps the whole line at 375px.
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
  },
  // The send is a full 48pt target; the orb drawn inside it is 40pt round.
  sendButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendOrb: {
    width: 40,
    height: 40,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopLift: {
    boxShadow: '0 6px 18px rgba(0,0,0,0.4)',
  },
  // The mic is the empty pill's trailing control: a borderless round glyph
  // in the slot the send takes once there is text. It carries no fill and no
  // hairline — a hold is a secondary action, and only its glyph is lit.
  micButton: {
    width: 44,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.full,
  },
  micDisabled: {
    opacity: 0.5,
  },
  micReason: {
    paddingHorizontal: Spacing.four,
  },
});
