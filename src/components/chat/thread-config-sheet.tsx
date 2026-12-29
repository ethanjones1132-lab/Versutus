import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, Keyboard, SectionList, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated from 'react-native-reanimated';

import { BackendLogo } from '@/components/brand/backend-logo';
import { RunsOnTiles } from '@/components/chat/runs-on-tiles';
import { BaseSheet, EmptyState, Icon, PressableScale, Text, TextField } from '@/components/ui';
import { EffortStops } from '@/components/usage/effort-stops';
import { Radius, Spacing } from '@/constants/tokens';
import { environmentStateWord } from '@/lib/gateway/entity-actions';
import { modelLockNote, type ModelTurnLock } from '@/lib/gateway/run-failures';
import {
  filterModels,
  groupByProvider,
  providerDisplayName,
  modelPickerName,
  sameModelId,
  OTHER_GROUP_KEY,
  type ModelSection,
} from '@/lib/gateway/model-selection';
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
 * The host for a chat's two lists: its models and what it runs on. Each is its
 * own sheet, reached from This chat or from the screen. Visibility stays owned
 * where it always was (the provider's modelPicker flag and the screen's backend
 * flag); the host draws whichever `mode` resolves to. Its chats are
 * bot-chats-sheet.tsx.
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
  /** The efforts this model takes; a Gate that lists none shows no row. */
  efforts?: readonly string[];
  defaultEffort?: string;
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
  /** Active section; null renders nothing (sheet closed). Chats have their own sheet. */
  mode: Exclude<ThreadConfigMode, 'sessions'> | null;
  onClose: () => void;
  /** Present when this was opened from This chat: back returns there. */
  onBack?: () => void;
  /** True while This chat is up again, so what was typed waits for the return. */
  keepDrafts?: boolean;
  /** The Bot this chat is with; it names the sheet and lends it its colour. */
  bot?: { id: string; name: string };
  /** The PC these lists are of; what was typed does not follow to another. */
  gatewayId?: string;
  // Models section
  models?: ModelItem[];
  currentModel?: string;
  modelMode?: ModelPickerMode;
  modelAgentId?: string;
  onSelectModel?: (modelId: string, providerId?: string) => void;
  /** The effort kept for this chat, shown on the current model. */
  effort?: string;
  onEffortChange?: (effort: string) => void;
  /** Drop this device's recorded turn-failure lock for a model. */
  onClearModelLock?: (modelId: string) => void;
  onRefreshModels?: () => void;
  /** Set when the last model-catalog read failed. Empty is not "no catalog". */
  modelsError?: string;
  /**
   * True once a catalog read has settled. The sheet opens BEFORE its read
   * answers, so an empty list with this false is "still reading", not "none".
   */
  modelsLoaded?: boolean;
  /** Names the backend the Models list is scoped to; absent when there is nothing to lock against. */
  backendLabel?: string;
  // Backends section
  backends?: GatewayBackend[];
  selectedBackendId?: string;
  /** Selecting a backend also closes the sheet — switching restarts the session. */
  onSelectBackend?: (backendId: string) => void;
  /** Runs-on details, shown only when the Gate listed them and read the plan. */
  runsOnModel?: string;
  runsOnEffort?: string;
  runsOnPlan?: string;
};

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
  effort,
  onEffortChange,
}: {
  models?: ModelItem[];
  effort?: string;
  onEffortChange?: (effort: string) => void;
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
  const sections = useMemo(() => groupByProvider(visibleModels, searching), [visibleModels, searching]);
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

  const currentHeader = current ? (
    <>
      {renderModelItem({ item: current })}
      {current.efforts?.length && onEffortChange ? (
        <View style={styles.effort}>
          <EffortStops
            efforts={current.efforts}
            value={effortShown(current, effort)}
            onChange={onEffortChange}
            color={tone}
          />
        </View>
      ) : null}
    </>
  ) : null;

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
          ListHeaderComponent={currentHeader}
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

/** The kept effort where the model has it, else the model's own. */
function effortShown(model: ModelItem, kept: string | undefined): string {
  if (kept && model.efforts?.includes(kept)) return kept;
  return model.defaultEffort ?? '';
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
  runsOnModel,
  runsOnEffort,
  runsOnPlan,
}: {
  backends?: GatewayBackend[];
  selectedBackendId?: string;
  tone: string;
  onSelect?: (backendId: string) => void;
  runsOnModel?: string;
  runsOnEffort?: string;
  runsOnPlan?: string;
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
        <>
          {runsOnModel || runsOnEffort || runsOnPlan ? (
            <RunsOnTiles
              backends={backends}
              selectedBackendId={selectedBackendId}
              tone={tone}
              runsOnModel={runsOnModel}
              runsOnEffort={runsOnEffort}
              runsOnPlan={runsOnPlan}
              onSelect={onSelect}
            />
          ) : null}
          <FlatList data={backends} keyExtractor={(item) => item.id} style={[styles.list, { maxHeight: listMaxHeight }]} renderItem={renderItem} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" removeClippedSubviews />
        </>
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
  gatewayId,
  models,
  currentModel,
  modelMode,
  modelAgentId,
  effort,
  onEffortChange,
  onSelectModel,
  onClearModelLock,
  onRefreshModels,
  modelsError,
  modelsLoaded,
  backendLabel,
  backends,
  selectedBackendId,
  onSelectBackend,
  runsOnModel,
  runsOnEffort,
  runsOnPlan,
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
          effort={effort}
          onEffortChange={(modelMode ?? 'default') === 'default' ? onEffortChange : undefined}
        />
      </View>
      <View style={shown === 'backends' ? undefined : styles.hiddenSection}>
        <BackendsSection
          backends={backends}
          selectedBackendId={selectedBackendId}
          tone={tone?.from ?? tokens.accent}
          runsOnModel={runsOnModel}
          runsOnEffort={runsOnEffort}
          runsOnPlan={runsOnPlan}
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
  effort: { paddingHorizontal: 16, paddingVertical: 12 },
  // Keep inactive sections mounted so a hop does not throw away typed drafts.
  hiddenSection: {
    display: 'none',
  },
  blurb: { paddingBottom: Spacing.two },
  list: {
    flexGrow: 0,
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
