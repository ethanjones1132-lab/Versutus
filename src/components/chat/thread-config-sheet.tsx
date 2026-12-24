import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, Keyboard, SectionList, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated from 'react-native-reanimated';

import { BackendLogo } from '@/components/brand/backend-logo';
import { Badge, BaseSheet, Button, ConfirmSheet, EmptyState, Icon, PressableScale, Text, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { sessionBotChatBadge } from '@/lib/gateway/bots';
import { environmentStateWord } from '@/lib/gateway/entity-actions';
import { modelLockNote, type ModelTurnLock } from '@/lib/gateway/run-failures';
import { formatCost, formatRelativeTime, formatTokenCount } from '@/lib/format';
import {
  filterModels,
  groupByProvider,
  providerDisplayName,
  modelPickerName,
  sameModelId,
  OTHER_GROUP_KEY,
  type ModelSection,
} from '@/lib/gateway/model-selection';
import { filterSessions, sessionCreateTitle, sessionListTitle, sessionListWindowCopy } from '@/lib/gateway/session-list';
import {
  applySessionLabel,
  loadSessionLabels,
  orderSessionsByLabel,
  saveSessionLabels,
  sessionLabelKey,
  sessionLabelTitle,
  type SessionLabel,
} from '@/lib/gateway/session-labels';
import { openSessionByIdFailureText } from '@/lib/gateway/session-open-by-id';
import type { ThreadSwitchValidation } from '@/lib/gateway/thread-switch';
import { glow } from '@/lib/motion/glow';
import { entering } from '@/lib/motion/presets';
import { hexAlpha, LIT_INK } from '@/lib/stage/composer-light';
import type { GatewayBackend } from '@/lib/portal/manifest';
import {
  threadConfigTitle,
  type ModelPickerMode,
  type ThreadConfigMode,
} from '@/lib/gateway/thread-config';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { threadConfigListMaxHeight } from '@/lib/motion/thread-config-list-height';
import { haptics } from '@/lib/haptics';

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

/**
 * The one host for a chat's three lists: its chats, its models and what it
 * runs on. Each is its own sheet, reached from This chat or from the screen.
 * Visibility stays owned where it always was (provider modelPicker and
 * sessionSelector flags, and the screen's backend flag); the host draws
 * whichever `mode` resolves to.
 */

/**
 * What the operator has typed. It outlives the sections themselves, which the
 * shell unmounts between two visits, so a hop back to This chat keeps it.
 */
const Drafts = createContext(new Map<string, unknown>());

function useDraft<T>(key: string, initial: T): [T, (next: T) => void] {
  const drafts = useContext(Drafts);
  const [value, setValue] = useState<T>(() => (drafts.has(key) ? (drafts.get(key) as T) : initial));
  const set = useCallback(
    (next: T) => {
      drafts.set(key, next);
      setValue(next);
    },
    [drafts, key],
  );
  return [value, set];
}

export type SessionItem = {
  id: string;
  title?: string;
  preview?: string;
  status?: string;
  updatedAt?: number;
  numMessages?: number;
  totalTokens?: number;
  costUsd?: number | null;
};

type ModelItem = {
  id: string;
  provider?: string;
  providerId?: string;
  modelId?: string;
  available?: boolean;
  context?: number;
  price?: number;
  auth?: string;
  usage?: string;
  catalogState?: string;
  backendId?: string;
  modelLock?: ModelTurnLock;
};

/** A provider group as the list draws it: `count` is the group's size, open or shut. */
type PickerSection = ModelSection<ModelItem> & { count: number };

function formatContext(context?: number): string | undefined {
  if (!context || context <= 0) return undefined;
  if (context < 1000) return `${context} context`;
  // One decimal where it says something (1500 → "1.5k ctx"), none on a whole
  // count (2000 → "2k ctx"). A count that would round up to "1000k" reads in
  // millions instead (1,000,000 → "1M ctx").
  const thousands = Math.round(context / 100) / 10;
  if (thousands < 1000) {
    return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(1)}k context`;
  }
  const millions = Math.round(context / 100_000) / 10;
  return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M context`;
}

export type ThreadConfigSheetProps = {
  /** Active section; null renders nothing (sheet closed). */
  mode: ThreadConfigMode | null;
  onClose: () => void;
  /** Present when this was opened from This chat: back returns there. */
  onBack?: () => void;
  /** True while This chat is up again, so what was typed waits for the return. */
  keepDrafts?: boolean;
  /** The Bot this chat is with; it names the sheet and lends it its colour. */
  bot?: { id: string; name: string };
  // Sessions section
  sessions?: SessionItem[];
  /** Set when the last session-list read failed. Empty is not "No sessions yet". */
  sessionsError?: string;
  /**
   * The gateway whose sessions these are. Session pins and names are this
   * device's and are keyed gateway + session, so with no id there is no key
   * to read or write a label under — and the row offers no such control.
   */
  gatewayId?: string;
  /**
   * True once a session read has landed. The sheet now opens BEFORE its read
   * answers, so an empty list with this false is "still reading", not "none".
   * Without it the sheet greets every open with a confident "No sessions yet".
   */
  sessionsLoaded?: boolean;
  currentSessionId?: string;
  onSelectSession?: (sessionId: string) => void;
  onRefreshSessions?: () => void;
  /** True when the last read filled its window — older threads may exist. */
  hasMoreSessions?: boolean;
  /** True while a widened "show older" read is in flight. */
  loadingOlderSessions?: boolean;
  /** Re-read the window one page wider so older threads appear. */
  onShowOlderSessions?: () => void;
  onNewSession?: (title?: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  /**
   * Exact-id read behind the sessions "Open by id" row (`session.get`).
   * Absent hides the row (e.g. previews with no gateway).
   */
  onOpenSessionById?: (sessionId: string) => Promise<ThreadSwitchValidation>;
  // Models section
  models?: ModelItem[];
  currentModel?: string;
  modelMode?: ModelPickerMode;
  modelAgentId?: string;
  onSelectModel?: (modelId: string, providerId?: string) => void;
  /** Drop this device's recorded turn-failure lock for a model. */
  onClearModelLock?: (modelId: string) => void;
  onRefreshModels?: () => void;
  /** Set when the last model-catalog read failed. Empty is not "no catalog". */
  modelsError?: string;
  /**
   * True once a catalog read has settled. The sheet opens BEFORE its read
   * answers, so an empty list with this false is "still reading", not "none" —
   * the same gate the sessions section above already uses.
   */
  modelsLoaded?: boolean;
  /** Names the backend the Models list is scoped to; absent when there is nothing to lock against. */
  backendLabel?: string;
  // Backends section
  backends?: GatewayBackend[];
  selectedBackendId?: string;
  /** Selecting a backend also closes the sheet — switching restarts the session. */
  onSelectBackend?: (backendId: string) => void;
};

/** Formerly session-selector-sheet: list, switch, new, delete (confirm-gated). */
function SessionsSection({
  sessions = [],
  sessionsError,
  sessionsLoaded,
  gatewayId,
  currentSessionId,
  onSelect,
  onRefresh,
  hasMoreSessions,
  loadingOlderSessions,
  onShowOlder,
  onNewSession,
  onDeleteSession,
  onOpenById,
}: {
  sessions?: SessionItem[];
  sessionsError?: string;
  sessionsLoaded?: boolean;
  gatewayId?: string;
  currentSessionId?: string;
  onSelect?: (sessionId: string) => void;
  onRefresh?: () => void;
  hasMoreSessions?: boolean;
  loadingOlderSessions?: boolean;
  onShowOlder?: () => void;
  onNewSession?: (title?: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  /**
   * Exact-id read behind the "Open by id" row (`session.get`). The section
   * calls the existing `onSelect` only after the read resolves — never on a
   * missing id. Absent hides the row (e.g. previews with no gateway).
   */
  onOpenById?: (sessionId: string) => Promise<ThreadSwitchValidation>;
}) {
  const tokens = useTokens();
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useSyncExternalStore(subscribeKeyboardHeight, getKeyboardHeight, () => 0);
  const listMaxHeight = threadConfigListMaxHeight({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    keyboardHeight,
  });
  const [deleteCandidate, setDeleteCandidate] = useState<SessionItem | null>(null);
  const [nameDraft, setNameDraft] = useDraft('sessions.nameDraft', '');
  const [query, setQuery] = useDraft('sessions.query', '');
  const [idDraft, setIdDraft] = useDraft('sessions.idDraft', '');
  const [openError, setOpenError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  // P3's pin/rename half: the pins and names THIS device keeps, keyed gateway
  // + session by the store. Read once per open — the section unmounts between
  // opens — and written back through the store's own folds, so a blank rename
  // clears a name and an unpin of an unlabelled row stores nothing.
  const [labels, setLabels] = useState<Record<string, SessionLabel>>({});
  const [renamingId, setRenamingId] = useDraft<string | null>('sessions.renamingId', null);
  const [renameDraft, setRenameDraft] = useDraft('sessions.renameDraft', '');
  useEffect(() => {
    let cancelled = false;
    void loadSessionLabels().then((stored) => {
      if (!cancelled) setLabels(stored);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const labelFor = useCallback(
    (sessionId: string) => (gatewayId ? labels[sessionLabelKey(gatewayId, sessionId)] : undefined),
    [gatewayId, labels],
  );
  // Pinned first, then the read's own order. This runs BEFORE the search
  // narrows the list, so a search keeps the pinned-first ordering.
  const ordered = useMemo(
    () => orderSessionsByLabel(sessions, labels, gatewayId),
    [sessions, labels, gatewayId],
  );
  const visibleSessions = useMemo(() => filterSessions(ordered, query), [ordered, query]);
  const windowCopy = sessionListWindowCopy(sessions.length);

  const confirmDelete = useCallback((item: SessionItem) => {
    setDeleteCandidate(item);
  }, []);

  const submitNewSession = useCallback(async () => {
    await haptics.light();
    onNewSession?.(sessionCreateTitle(nameDraft));
    setNameDraft('');
  }, [nameDraft, onNewSession]);

  const executeDelete = useCallback(() => {
    if (deleteCandidate) {
      onDeleteSession?.(deleteCandidate.id);
    }
    setDeleteCandidate(null);
  }, [deleteCandidate, onDeleteSession]);

  /**
   * Write one session's label through the store's folds and persist the whole
   * blob. No gateway id means no key, and no control that could call this is
   * rendered without one.
   */
  const writeLabel = useCallback(
    (sessionId: string, patch: SessionLabel) => {
      if (!gatewayId) return;
      const next = applySessionLabel(labels, sessionLabelKey(gatewayId, sessionId), patch);
      setLabels(next);
      void saveSessionLabels(next);
    },
    [gatewayId, labels],
  );

  const togglePin = useCallback(
    async (item: SessionItem) => {
      await haptics.selection();
      writeLabel(item.id, { pinned: labelFor(item.id)?.pinned !== true });
    },
    [labelFor, writeLabel],
  );

  const startRename = useCallback(
    async (item: SessionItem) => {
      await haptics.selection();
      // A second tap on the same row's Rename closes the field unwritten.
      if (renamingId === item.id) {
        setRenamingId(null);
        setRenameDraft('');
        return;
      }
      setRenamingId(item.id);
      setRenameDraft(labelFor(item.id)?.label ?? '');
    },
    [labelFor, renamingId],
  );

  const submitRename = useCallback(
    (item: SessionItem) => {
      // A blank name clears the label, which is how the gateway's own title
      // comes back — the store's rule, not a second one on this surface.
      writeLabel(item.id, { label: renameDraft });
      setRenamingId(null);
      setRenameDraft('');
    },
    [renameDraft, writeLabel],
  );

  const submitOpenById = useCallback(async () => {
    const reader = onOpenById;
    if (!reader || opening) return;
    const id = idDraft.trim();
    if (!id) {
      setOpenError('Enter a session id');
      return;
    }
    setOpening(true);
    setOpenError(null);
    await haptics.light();
    try {
      const result = await reader(id);
      if (result.ok) {
        setIdDraft('');
        setOpenError(null);
        onSelect?.(id);
      } else {
        setOpenError(openSessionByIdFailureText(id, result.error));
      }
    } catch (cause: unknown) {
      setOpenError(openSessionByIdFailureText(id, cause instanceof Error ? cause.message : String(cause)));
    } finally {
      setOpening(false);
    }
  }, [idDraft, onOpenById, onSelect, opening]);

  const renderSessionItem = useCallback(
    ({ item }: { item: SessionItem }) => {
      const isCurrent = item.id === currentSessionId;
      const botChatBadge = sessionBotChatBadge(item);
      const label = labelFor(item.id);
      const pinned = label?.pinned === true;
      const renaming = renamingId === item.id;
      const stats = [
        item.numMessages !== undefined ? `${item.numMessages} msgs` : undefined,
        item.totalTokens !== undefined && item.totalTokens > 0
          ? `${formatTokenCount(item.totalTokens)} tok`
          : undefined,
        item.costUsd != null && item.costUsd > 0 ? formatCost(item.costUsd) : undefined,
        item.updatedAt ? formatRelativeTime(item.updatedAt) : undefined,
      ]
        .filter(Boolean)
        .join(' · ');

      return (
        <Animated.View entering={entering.fadeIn}>
          <PressableScale
            style={[styles.sessionCard, { backgroundColor: isCurrent ? tokens.rowSelected : 'transparent' }]}
            accessibilityRole="button"
            accessibilityLabel={`Switch to session ${sessionLabelTitle(item.title, label)}`}
            accessibilityState={{ selected: isCurrent }}
            onPress={async () => {
              await haptics.selection();
              onSelect?.(item.id);
            }}>
            {isCurrent ? <CurrentBar /> : null}
            <View style={styles.sessionHeader}>
              {renaming ? (
                <TextField
                  value={renameDraft}
                  onChangeText={setRenameDraft}
                  placeholder={sessionListTitle(item.title)}
                  autoCapitalize="sentences"
                  onSubmitEditing={() => submitRename(item)}
                  returnKeyType="done"
                  accessibilityLabel={`Name for session ${sessionListTitle(item.title)}`}
                  style={styles.renameField}
                />
              ) : (
                <Text variant="body" numberOfLines={1} style={styles.sessionTitle}>
                  {sessionLabelTitle(item.title, label)}
                </Text>
              )}
              {botChatBadge ? <Badge label={botChatBadge} tone="neutral" dot={false} /> : null}
              {isCurrent ? (
                <Icon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={16} color="accent" />
              ) : null}
              {pinned ? <Badge label="Pinned" tone="neutral" dot={false} /> : null}
              {gatewayId ? (
                <PressableScale
                  onPress={() => void togglePin(item)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`${pinned ? 'Unpin' : 'Pin'} session ${sessionListTitle(item.title)}`}
                  style={styles.rowAction}>
                  <Icon
                    name={{ ios: pinned ? 'pin.fill' : 'pin', android: 'push_pin', web: 'push_pin' }}
                    size={14}
                    color={pinned ? 'accent' : 'textTertiary'}
                  />
                </PressableScale>
              ) : null}
              {gatewayId ? (
                <PressableScale
                  onPress={() => void startRename(item)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Rename session ${sessionListTitle(item.title)}`}
                  style={styles.rowAction}>
                  <Icon
                    name={{ ios: 'pencil', android: 'edit', web: 'edit' }}
                    size={14}
                    color="textTertiary"
                  />
                </PressableScale>
              ) : null}
              {onDeleteSession && !isCurrent ? (
                <PressableScale
                  onPress={() => confirmDelete(item)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete session ${sessionListTitle(item.title)}`}
                  accessibilityHint="Opens a confirmation, then removes this session from the gateway."
                  style={styles.deleteButton}>
                  <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} size={14} color="textTertiary" />
                </PressableScale>
              ) : null}
            </View>
            {renaming ? (
              <>
                <Text variant="micro" color="tertiary">
                  {`Kept on this device — the gateway still calls this session “${sessionListTitle(
                    item.title,
                  )}”. Clear the name to use the gateway’s own.`}
                </Text>
                <View style={styles.renameRow}>
                  <Button
                    label="Save name"
                    variant="secondary"
                    size="sm"
                    onPress={() => submitRename(item)}
                  />
                </View>
              </>
            ) : null}
            {item.preview ? (
              <Text variant="caption" color="secondary" numberOfLines={1}>
                {item.preview}
              </Text>
            ) : null}
            {stats ? (
              <Text variant="micro" color="tertiary" numberOfLines={1} style={styles.stats}>
                {stats}
              </Text>
            ) : null}
          </PressableScale>
        </Animated.View>
      );
    },
    [
      confirmDelete,
      currentSessionId,
      gatewayId,
      labelFor,
      onDeleteSession,
      onSelect,
      renamingId,
      renameDraft,
      startRename,
      submitRename,
      togglePin,
      tokens.rowSelected,
    ],
  );

  return (
    <>
      {onNewSession ? (
        <>
          <TextField
            value={nameDraft}
            onChangeText={setNameDraft}
            placeholder="Session name"
            autoCapitalize="sentences"
            onSubmitEditing={() => void submitNewSession()}
            returnKeyType="done"
            accessibilityLabel="Session name"
            style={styles.nameField}
          />
          <View style={styles.newRow}>
            <Button
              label="New session"
              variant="secondary"
              size="sm"
              onPress={() => void submitNewSession()}
            />
          </View>
        </>
      ) : null}

      {sessions.length > 1 ? (
        <TextField
          value={query}
          onChangeText={setQuery}
          placeholder="Search sessions"
          returnKeyType="search"
          accessibilityLabel="Search sessions"
          style={styles.nameField}
        />
      ) : null}

      {onOpenById ? (
        <>
          <View style={styles.openByIdRow}>
            <TextField
              value={idDraft}
              onChangeText={(text) => {
                setIdDraft(text);
                if (openError) setOpenError(null);
              }}
              placeholder="Session id"
              autoCapitalize="none"
              onSubmitEditing={() => void submitOpenById()}
              returnKeyType="go"
              accessibilityLabel="Session id"
              style={styles.openByIdField}
            />
            <Button
              label={opening ? 'Opening…' : 'Open'}
              variant="secondary"
              size="sm"
              disabled={opening || idDraft.trim().length === 0}
              busy={opening}
              onPress={() => void submitOpenById()}
            />
          </View>
          {openError ? (
            <Text variant="caption" color="statusDisconnected" style={styles.blurb}>
              {openError}
            </Text>
          ) : null}
        </>
      ) : null}

      {sessionsError && sessions.length > 0 ? (
        <Text variant="caption" color="secondary" style={styles.blurb}>
          {sessionsError}
        </Text>
      ) : null}

      {sessions.length === 0 && !sessionsLoaded && !sessionsError ? (
        <EmptyState
          icon={{ ios: 'bubble.left.and.bubble.right', android: 'chat', web: 'chat' }}
          title="Reading sessions…"
          description="The gateway is answering."
        />
      ) : sessions.length === 0 ? (
        <EmptyState
          icon={{ ios: 'bubble.left.and.bubble.right', android: 'chat', web: 'chat' }}
          title={sessionsError ?? 'No sessions yet'}
          description={
            sessionsError
              ? undefined
              : 'Start a new session or send a message — the gateway creates one for you.'
          }
          actionLabel={onNewSession ? 'New session' : undefined}
          onAction={onNewSession ? () => void submitNewSession() : undefined}
        />
      ) : visibleSessions.length === 0 ? (
        <EmptyState
          icon={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
          title="No matches"
          description={`Nothing in the session list matches “${query.trim()}”.`}
          actionLabel="Clear search"
          onAction={() => setQuery('')}
        />
      ) : (
        <FlatList
          data={visibleSessions}
          keyExtractor={(item) => item.id}
          style={[styles.list, { maxHeight: listMaxHeight }]}
          renderItem={renderSessionItem}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          removeClippedSubviews
        />
      )}

      {onShowOlder && hasMoreSessions ? (
        <Button
          label={loadingOlderSessions ? 'Loading older…' : 'Show older sessions'}
          variant="ghost"
          size="sm"
          disabled={loadingOlderSessions}
          busy={loadingOlderSessions}
          onPress={async () => {
            await haptics.light();
            onShowOlder();
          }}
          style={styles.refresh}
        />
      ) : windowCopy ? (
        <Text variant="micro" color="tertiary" style={styles.blurb}>
          {windowCopy}
        </Text>
      ) : null}

      {onRefresh && (sessions.length > 0 || sessionsError) ? (
        <Button
          label="Refresh sessions"
          variant="ghost"
          size="sm"
          onPress={async () => {
            await haptics.light();
            onRefresh();
          }}
          style={styles.refresh}
        />
      ) : null}

      <ConfirmSheet
        visible={deleteCandidate !== null}
        title="Delete session?"
        message={`"${sessionListTitle(deleteCandidate?.title)}" is removed from the gateway.`}
        confirmLabel="Delete session"
        danger
        onCancel={() => setDeleteCandidate(null)}
        onConfirm={executeDelete}
      />
    </>
  );
}

/**
 * The current item's mark in a sheet's list: a thin bar of violet light at the
 * row's leading edge. With the row's soft lift and a check, it is how every
 * list in this sheet says "this one" — light, never a violet box.
 */
function CurrentBar() {
  const tokens = useTokens();
  return <View pointerEvents="none" style={[styles.currentBar, { backgroundColor: tokens.accent }]} />;
}

/** Formerly model-picker-sheet: searchable, provider-grouped catalog. */
function ModelsSection({
  models = [],
  modelsError,
  modelsLoaded,
  currentDefault,
  backendLabel,
  tone,
  onSelect,
  onClearLock,
  onRefresh,
}: {
  models?: ModelItem[];
  /** Set when the last catalog read failed. Empty is not "no catalog". */
  modelsError?: string;
  /** True once a catalog read has settled. Empty before it is not "no models". */
  modelsLoaded?: boolean;
  currentDefault?: string;
  /** Names the backend the list is locked to; absent when there is nothing to lock against. */
  backendLabel?: string;
  /** The sheet's light, on the current model. */
  tone: string;
  onSelect?: (modelId: string, providerId?: string) => void;
  /** Release this device's recorded turn-failure lock for a model. */
  onClearLock?: (modelId: string) => void;
  onRefresh?: () => void;
}) {
  const tokens = useTokens();
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useSyncExternalStore(subscribeKeyboardHeight, getKeyboardHeight, () => 0);
  const listMaxHeight = threadConfigListMaxHeight({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    keyboardHeight,
  });
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useDraft('models.query', '');

  const searching = query.trim().length > 0;
  const visibleModels = useMemo(() => filterModels(models, query), [models, query]);
  const sections = useMemo(() => groupByProvider(visibleModels), [visibleModels]);
  const currentGroupKey = useMemo(
    () =>
      sections.find((section) =>
        section.data.some((item) => item.id === currentDefault || sameModelId(item.id, currentDefault)),
      )?.key,
    [sections, currentDefault],
  );
  // Default: the group holding the current model is open (or the first group); everything else collapsed.
  const fallbackExpandedKey = currentGroupKey ?? sections[0]?.key;
  const isExpanded = useCallback(
    // While searching every group is open: a match must never stay hidden
    // inside a collapsed section.
    (key: string) => (searching ? true : (expanded[key] ?? key === fallbackExpandedKey)),
    [expanded, fallbackExpandedKey, searching],
  );

  const toggleSection = useCallback(
    async (key: string) => {
      await haptics.selection();
      setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? key === fallbackExpandedKey) }));
    },
    [fallbackExpandedKey],
  );

  // The current model stands first, on its own; its group still counts it.
  const current = visibleModels.find(
    (item) => item.id === currentDefault || sameModelId(item.id, currentDefault),
  );

  const renderModelItem = useCallback(
    ({ item }: { item: ModelItem }) => {
      const isCurrent = sameModelId(item.id, currentDefault) || item.id === currentDefault;
      const name = modelPickerName(item);
      // This device recorded a turn failure for this model: the operator's
      // own verdict outranks the catalogue's sign-in guess, so the row shows
      // locked with the reason even when `available` reads true.
      const locked = item.modelLock !== undefined;
      const provider = item.provider ?? item.providerId;
      const meta = [
        isCurrent && provider ? providerDisplayName(provider) : undefined,
        item.catalogState,
        formatContext(item.context),
        item.price !== undefined ? `$${item.price}` : undefined,
        item.auth,
      ]
        .filter(Boolean)
        .join(' · ');

      return (
        <Animated.View entering={entering.fadeIn}>
          <PressableScale
            style={[
              styles.modelCard,
              isCurrent ? styles.lit : null,
              { backgroundColor: isCurrent ? tokens.rowSelected : 'transparent' },
              isCurrent ? litBy(tone) : null,
            ]}
            disabled={item.available === false || locked}
            accessibilityRole="button"
            accessibilityLabel={`Apply model ${name}`}
            accessibilityState={{ selected: isCurrent, disabled: item.available === false || locked }}
            onPress={async () => {
              await haptics.selection();
              onSelect?.(item.id, item.providerId ?? item.provider);
            }}>
            <View style={styles.modelHeader}>
              <View style={styles.modelId}>
                <Text
                  variant={isCurrent ? 'title' : 'body'}
                  color={item.available === false || locked ? 'tertiary' : 'primary'}
                  numberOfLines={2}
                  style={isCurrent ? styles.litName : styles.name}>
                  {name}
                </Text>
                {meta ? (
                  <Text variant="caption" color={isCurrent ? 'secondary' : 'tertiary'}>
                    {meta}
                  </Text>
                ) : null}
                {item.usage ? (
                  <Text variant="caption" color="secondary">
                    {item.usage}
                  </Text>
                ) : null}
                {item.available === false && !locked ? (
                  <Text variant="caption" color="tertiary">
                    Locked
                  </Text>
                ) : null}
              </View>
              {isCurrent ? <Tick tone={tone} /> : null}
            </View>
            {locked ? (
              <View style={styles.modelLockRow}>
                <Text variant="caption" color="tertiary" style={styles.modelId}>
                  {modelLockNote(item.modelLock!)}
                </Text>
                {/* Only this device's own lock is this device's to clear; a row
                    the Gate hid comes back when the Gate lifts its verdict. */}
                {onClearLock && item.modelLock?.source !== 'gate' ? (
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel={`Clear lock for ${name}`}
                    style={styles.clear}
                    onPress={() => onClearLock(item.id)}>
                    <Text variant="callout" color="primary">
                      Clear
                    </Text>
                  </PressableScale>
                ) : null}
              </View>
            ) : null}
          </PressableScale>
        </Animated.View>
      );
    },
    [currentDefault, onClearLock, onSelect, tokens.rowSelected, tone],
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: PickerSection }) => {
      const open = isExpanded(section.key);
      return (
        <PressableScale
          style={styles.sectionHeader}
          accessibilityRole="button"
          accessibilityLabel={`${open ? 'Collapse' : 'Expand'} ${section.title} models`}
          accessibilityState={{ expanded: open }}
          onPress={() => toggleSection(section.key)}>
          <Icon
            name={
              open
                ? { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
                : { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }
            }
            size={14}
            color={tokens.textSecondary}
          />
          <Text variant="caption" color="secondary" style={styles.sectionTitle}>
            {providerDisplayName(section.title)}
          </Text>
          {/* The group's whole size — a collapsed group hands the list no
              rows, and used to read "0" as if it were empty. */}
          <Text variant="caption" color="tertiary">
            {String(section.count)}
          </Text>
        </PressableScale>
      );
    },
    [isExpanded, toggleSection, tokens.textSecondary],
  );

  return (
    <>
      {models.length > 1 ? (
        <View style={[styles.find, { backgroundColor: hexAlpha(tokens.background, 0.28) }]}>
          <Icon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={18} color="textTertiary" />
          <TextField
            value={query}
            onChangeText={setQuery}
            placeholder="Find a model"
            accessibilityLabel="Find a model"
            style={styles.findField}
            returnKeyType="search"
          />
        </View>
      ) : null}

      {backendLabel ? (
        <Text variant="caption" color="tertiary" style={styles.blurb}>
          Models served by {backendLabel}.
        </Text>
      ) : null}

      {modelsError && models.length > 0 ? (
        <Text variant="caption" color="secondary" style={styles.blurb}>
          {modelsError}
        </Text>
      ) : null}

      {models.length === 0 && !modelsLoaded && !modelsError ? (
        <EmptyState
          icon={{ ios: 'cpu', android: 'memory', web: 'memory' }}
          title="Reading models…"
          description="The gateway is answering."
        />
      ) : models.length === 0 ? (
        <EmptyState
          icon={{ ios: 'cpu', android: 'memory', web: 'memory' }}
          title={modelsError ?? 'No models found'}
          description={
            modelsError
              ? undefined
              : 'The gateway has not reported a model catalog yet. Refresh to ask again.'
          }
        />
      ) : visibleModels.length === 0 ? (
        <EmptyState
          icon={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
          title="No matches"
          description={`Nothing in the catalog matches “${query.trim()}”.`}
          actionLabel="Clear search"
          onAction={() => setQuery('')}
        />
      ) : (
        <SectionList
          sections={sections.map((section) => ({
            ...section,
            count: section.data.length,
            data: isExpanded(section.key) ? section.data.filter((item) => item !== current) : [],
          }))}
          keyExtractor={(item) => `${item.providerId ?? item.provider ?? OTHER_GROUP_KEY}:${item.id}`}
          style={[styles.list, { maxHeight: listMaxHeight }]}
          ListHeaderComponent={current ? renderModelItem({ item: current }) : null}
          renderItem={renderModelItem}
          renderSectionHeader={renderSectionHeader}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          removeClippedSubviews
        />
      )}

      {onRefresh && (models.length > 0 || modelsLoaded || modelsError) ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Look for new models"
          onPress={async () => {
            await haptics.light();
            onRefresh();
          }}
          style={styles.refresh}>
          <Text variant="callout" style={{ color: tone }}>
            Look for new models
          </Text>
        </PressableScale>
      ) : null}
    </>
  );
}

/** The current item's light: the sheet's own colour pooled under it. */
function litBy(tone: string) {
  return glow(`linear-gradient(90deg, ${hexAlpha(tone, 0.26)} 0%, ${hexAlpha(tone, 0.06)} 100%)`);
}

function Tick({ tone }: { tone: string }) {
  return (
    <View testID="current-tick" style={[styles.tick, { backgroundColor: tone }]}>
      <Icon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={16} color={LIT_INK} />
    </View>
  );
}

/** What a chat can run on; switching starts a fresh chat. */
function BackendsSection({
  backends = [],
  selectedBackendId,
  tone,
  onSelect,
}: {
  backends?: GatewayBackend[];
  selectedBackendId?: string;
  tone: string;
  onSelect?: (backendId: string) => void;
}) {
  const tokens = useTokens();
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useSyncExternalStore(subscribeKeyboardHeight, getKeyboardHeight, () => 0);
  const listMaxHeight = threadConfigListMaxHeight({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    keyboardHeight,
  });

  const renderItem = useCallback(
    ({ item }: { item: GatewayBackend }) => {
      const current = item.id === selectedBackendId;
      // One line on the face: ready, or why not. The rest is for the hint.
      const word = environmentStateWord(item.state);
      const detail = [
        item.adapterId,
        item.cliVersion ? `version ${item.cliVersion}` : undefined,
        ...(item.capabilities ?? []),
      ]
        .filter(Boolean)
        .join(', ');
      return (
        <PressableScale
          style={[
            styles.backend,
            current ? styles.lit : null,
            current ? { backgroundColor: tokens.rowSelected } : null,
            current ? litBy(tone) : null,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`${item.label}, ${word}`}
          accessibilityHint={detail || undefined}
          accessibilityState={{ selected: current }}
          onPress={() => onSelect?.(item.id)}>
          <BackendLogo backend={item} />
          <View style={styles.modelId}>
            <Text
              variant={current ? 'title' : 'body'}
              color={item.state === 'ready' || current ? 'primary' : 'tertiary'}
              style={current ? styles.litName : styles.name}>
              {item.label}
            </Text>
            <Text variant="caption" color={current ? 'secondary' : 'tertiary'}>
              {word}
            </Text>
          </View>
          {current ? <Tick tone={tone} /> : null}
        </PressableScale>
      );
    },
    [onSelect, selectedBackendId, tokens.rowSelected, tone],
  );

  return (
    <>
      {backends.length === 0 ? (
        <EmptyState
          icon={{ ios: 'terminal', android: 'terminal', web: 'terminal' }}
          title="No chat backends"
          description="Attach a CLI environment on the Gate — OpenCode, Codex or Claude Code — to converse through it."
        />
      ) : (
        <FlatList data={backends} keyExtractor={(item) => item.id} style={[styles.list, { maxHeight: listMaxHeight }]} renderItem={renderItem} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" removeClippedSubviews />
      )}
    </>
  );
}

export function ThreadConfigSheet({
  mode,
  onClose,
  onBack,
  keepDrafts = false,
  bot,
  sessions,
  sessionsError,
  sessionsLoaded,
  gatewayId,
  currentSessionId,
  onSelectSession,
  onRefreshSessions,
  hasMoreSessions,
  loadingOlderSessions,
  onShowOlderSessions,
  onNewSession,
  onDeleteSession,
  onOpenSessionById,
  models,
  currentModel,
  modelMode,
  modelAgentId,
  onSelectModel,
  onClearModelLock,
  onRefreshModels,
  modelsError,
  modelsLoaded,
  backendLabel,
  backends,
  selectedBackendId,
  onSelectBackend,
}: ThreadConfigSheetProps) {
  const tokens = useTokens();
  const crest = useBotCrest(bot?.id ?? '', bot?.name);
  const tone = bot ? crest.tone : undefined;
  const [heldMode, setHeldMode] = useState(mode);
  if (mode && mode !== heldMode) setHeldMode(mode);

  // Drafts belong to one PC and one visit: a real close or another PC starts clean.
  const inUse = !!mode || keepDrafts;
  const [visit, setVisit] = useState({ inUse, count: 0 });
  if (visit.inUse !== inUse) setVisit({ inUse, count: inUse ? visit.count : visit.count + 1 });
  const scope = `${gatewayId ?? ''}:${visit.count}`;
  const [drafts, setDrafts] = useState(() => ({ scope, map: new Map<string, unknown>() }));
  if (drafts.scope !== scope) setDrafts({ scope, map: new Map() });

  // One switch of backend for each time the list is opened.
  const picked = useRef(false);
  useEffect(() => {
    if (mode === 'backends') picked.current = false;
  }, [mode]);

  if (!heldMode) return null;

  const shown = mode ?? heldMode;
  const thinker = bot?.name ?? backendLabel;
  const note =
    shown === 'backends'
      ? 'Switching starts a fresh chat'
      : shown === 'models' && (modelMode ?? 'default') === 'default'
        ? thinker
          ? `What ${thinker} thinks with in this chat`
          : 'What this chat thinks with'
        : undefined;

  return (
    <BaseSheet
      visible={!!mode}
      title={threadConfigTitle(shown, modelMode, modelAgentId, bot?.name)}
      note={note}
      tone={tone}
      onBack={onBack}
      onClose={onClose}
      closeLabel="Done"
      position="bottom">
      <Drafts.Provider key={gatewayId} value={drafts.map}>
      <View style={shown === 'sessions' ? undefined : styles.hiddenSection}>
        <SessionsSection
          sessions={sessions}
          sessionsError={sessionsError}
          sessionsLoaded={sessionsLoaded}
          gatewayId={gatewayId}
          currentSessionId={currentSessionId}
          onSelect={onSelectSession}
          onRefresh={onRefreshSessions}
          hasMoreSessions={hasMoreSessions}
          loadingOlderSessions={loadingOlderSessions}
          onShowOlder={onShowOlderSessions}
          onNewSession={onNewSession}
          onDeleteSession={onDeleteSession}
          onOpenById={onOpenSessionById}
        />
      </View>
      <View style={shown === 'models' ? undefined : styles.hiddenSection}>
        <ModelsSection
          models={models}
          modelsError={modelsError}
          modelsLoaded={modelsLoaded}
          currentDefault={currentModel}
          backendLabel={backendLabel}
          tone={tone?.from ?? tokens.accent}
          onSelect={onSelectModel}
          onClearLock={onClearModelLock}
          onRefresh={onRefreshModels}
        />
      </View>
      <View style={shown === 'backends' ? undefined : styles.hiddenSection}>
        <BackendsSection
          backends={backends}
          selectedBackendId={selectedBackendId}
          tone={tone?.from ?? tokens.accent}
          onSelect={(backendId) => {
            if (picked.current) return;
            picked.current = true;
            // Switching starts a fresh chat; the one already chosen only closes.
            if (backendId !== selectedBackendId) onSelectBackend?.(backendId);
            onClose();
          }}
        />
      </View>
      </Drafts.Provider>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  // Keep inactive sections mounted so a hop does not throw away typed drafts.
  hiddenSection: {
    display: 'none',
  },
  blurb: { paddingBottom: Spacing.two },
  nameField: {
    marginBottom: Spacing.two,
    minHeight: 0,
  },
  renameField: {
    flex: 1,
    minWidth: 0,
    marginBottom: 0,
  },
  renameRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: Spacing.one,
  },
  newRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingBottom: Spacing.two,
  },
  openByIdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    marginBottom: Spacing.two,
  },
  openByIdField: {
    flex: 1,
    minWidth: 0,
    marginBottom: 0,
  },
  list: {
    flexGrow: 0,
  },
  sessionCard: {
    borderRadius: Radius.md,
    paddingVertical: Spacing.two + 2,
    paddingHorizontal: Spacing.three - 2,
    marginBottom: 2,
    gap: 2,
    overflow: 'hidden',
  },
  currentBar: {
    position: 'absolute',
    left: 0,
    top: 10,
    bottom: 10,
    width: 3,
    borderRadius: 2,
  },
  sessionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  sessionTitle: {
    flex: 1,
    minWidth: 0,
  },
  deleteButton: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowAction: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stats: {
    marginTop: 2,
  },
  refresh: {
    minHeight: 44,
    justifyContent: 'center',
    alignSelf: 'flex-end',
    marginTop: Spacing.one,
  },
  find: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 50,
    borderRadius: 25,
    paddingLeft: 18,
    paddingRight: 6,
    marginBottom: Spacing.two,
  },
  findField: {
    flex: 1,
    minWidth: 0,
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  sectionTitle: {
    flex: 1,
    minWidth: 0,
  },
  modelCard: {
    minHeight: 56,
    justifyContent: 'center',
    borderRadius: Radius.md,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    marginBottom: 2,
  },
  // The current one stands taller, lit.
  lit: {
    minHeight: 74,
    borderRadius: 20,
    paddingVertical: Spacing.three - 4,
    overflow: 'hidden',
  },
  litName: {
    fontSize: 25,
    lineHeight: 28,
  },
  name: {
    fontWeight: '500',
  },
  modelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  modelId: {
    flex: 1,
    minWidth: 0,
  },
  modelLockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  clear: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 68,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  tick: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
