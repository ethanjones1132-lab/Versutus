import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  BackHandler,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { MarkFace, WARM, WideKey } from '@/components/material/keys';
import { Wash } from '@/components/material/wash';
import { DraftRing, RoutineSentence } from '@/components/routines/sentence';
import { InputSheet } from '@/components/routines/input-sheet';
import { StepEditorSheet } from '@/components/routines/step-editor-sheet';
import { WhenSheet } from '@/components/routines/when-sheet';
import {
  AppHeader,
  ConfirmSheet,
  Icon,
  PressableScale,
  Screen,
  SwitchRow,
  Text,
  TextField,
  type IconName,
} from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useBotRosterIfAny } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useBackendRoutine } from '@/hooks/use-backend-routine';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { routineTemplateByKey, type RoutineTemplate } from '@/lib/gateway/routine-templates';
import { botReportedRoutable } from '@/lib/gateway/roster-tap';
import type { PublicBot } from '@/lib/gateway/bots';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { AutomationRequestError } from '@/lib/routines/automation-client';
import type { AutomationStep, When } from '@/lib/routines/automation-types';
import { hourTone } from '@/lib/material/day-hours';
import { dayFraction, deviceHour12 } from '@/lib/routines/day-words';
import {
  clearDraft,
  holdDraft,
  moveStep,
  newStepId,
  takeDraft,
  type DraftStep,
  type HeldDraft,
} from '@/lib/routines/edit-draft';
import { homeBotId, type RoutineItem } from '@/lib/routines/routine-list';
import { asksForInput, OLD_GATE, type Saved } from '@/lib/routines/save-plan';
import { suggestedName } from '@/lib/routines/sentence';
import { whenFromCron, whenToCron, type WhenChoice } from '@/lib/routines/when';
import { hexAlpha } from '@/lib/stage/composer-light';

const CLOSE: IconName = { ios: 'xmark', android: 'close', web: 'close' };
const BACK: IconName = { ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' };
const PLAY: IconName = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' };
const PLUS: IconName = { ios: 'plus', android: 'add', web: 'add' };
const NAMED: IconName = { ios: 'pencil', android: 'edit', web: 'edit' };
const BELL: IconName = { ios: 'bell', android: 'notifications', web: 'notifications' };
const GRAB: IconName = { ios: 'line.3.horizontal', android: 'drag_handle', web: 'drag_handle' };
const STEP_CAP = 8;
const INSET = 24;

const TEMPLATE_BOT: Record<string, string> = {
  'morning-briefing': 'scout',
  'inbox-triage': 'echo',
  'server-watchdog': 'hermes',
  'weekly-code-review': 'forge',
};

type EditorState = {
  name: string;
  steps: DraftStep[];
  when: WhenChoice;
  notify: boolean;
  dirty: boolean;
};

type StepSession = { index: number | null; step: DraftStep };

type ReorderApi = {
  grant: (id: string) => void;
  move: (id: string, dy: number) => void;
  end: () => void;
};

function blank(): EditorState {
  return { name: '', steps: [], when: { kind: 'tap' }, notify: true, dirty: false };
}

function oneParam(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function routeKey(id: string, template: string): string {
  if (id) return id;
  if (template) return `template:${template}`;
  return 'new';
}

function said(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function editorFromHeld(draft: HeldDraft): EditorState {
  return {
    name: draft.name,
    dirty: draft.dirty,
    notify: draft.notify !== false,
    when: draft.when ?? { kind: 'tap' },
    steps: (draft.steps ?? []).map((step) => ({ ...step })),
  };
}

function readyBot(bots: readonly PublicBot[], wanted: string | undefined): PublicBot | undefined {
  const named = wanted
    ? bots.find((bot) => bot.displayName.trim().toLowerCase() === wanted && botReportedRoutable(bot))
    : undefined;
  return named ?? bots.find((bot) => botReportedRoutable(bot));
}

function editorFromTemplate(pack: RoutineTemplate, bots: readonly PublicBot[]): EditorState {
  const bot = readyBot(bots, TEMPLATE_BOT[pack.key]);
  return {
    name: pack.draft.title,
    dirty: false,
    notify: true,
    when: whenFromCron(pack.draft.schedule),
    steps: [{
      id: newStepId(),
      prompt: pack.draft.prompt,
      botId: bot?.id ?? '',
      botName: bot?.displayName ?? 'Choose a Bot',
      ...(bot?.backendId ? { backendId: bot.backendId } : {}),
    }],
  };
}

function editorFromItem(item: RoutineItem, names: ReadonlyMap<string, string>, words = ''): EditorState {
  const source = item.steps && item.steps.length > 0
    ? item.steps
    : [{ id: item.id, prompt: words, botId: homeBotId(item), backendId: item.backendId }];
  return {
    name: item.name,
    dirty: false,
    notify: item.notify !== false,
    when: item.when.kind === 'tap' ? { kind: 'tap' } : whenFromCron(item.when.cron),
    steps: source.map((step, index) => {
      const botId = step.botId || item.botId || '';
      const backendId = step.backendId || item.backendId;
      return {
        id: step.id || `${item.key}-${index}`,
        prompt: step.prompt,
        botId,
        botName: botId ? (names.get(botId) ?? 'Bot') : 'Choose a Bot',
        ...(backendId ? { backendId } : {}),
      };
    }),
  };
}

/** What it is called: its own name, or one from what it does. */
function nameOf(editor: EditorState): string {
  return editor.name.trim() || suggestedName(editor.steps[0]?.prompt ?? '');
}

function problem(editor: EditorState): string | null {
  if (editor.steps.length === 0) return 'Choose a Bot and what it does first.';
  if (!nameOf(editor)) return 'Give this routine a name.';
  if (editor.name.trim().length > 80) return 'Keep the name to 80 characters.';
  if (editor.steps.length > STEP_CAP) return 'A routine can have up to 8 steps.';
  if (editor.steps.some((step) => !step.prompt.trim())) return 'Give each step something to do.';
  if (editor.steps.some((step) => !step.botId)) return 'Choose a Bot for each step.';
  if (editor.when.kind === 'days' && editor.when.days.length === 0) return 'Pick at least one day.';
  if (editor.when.kind === 'text' && !editor.when.text.trim()) return 'Say when this routine runs.';
  return null;
}

function toSteps(steps: readonly DraftStep[]): AutomationStep[] {
  return steps.map((step) => ({
    id: step.id,
    prompt: step.prompt.trim(),
    ...(step.botId ? { botId: step.botId } : {}),
    ...(step.backendId ? { backendId: step.backendId } : {}),
  }));
}

function toWhen(choice: WhenChoice): When {
  if (choice.kind === 'tap') return { kind: 'tap' };
  const cron = whenToCron(choice);
  if (!cron) return { kind: 'tap' };
  return { kind: 'cron', cron };
}

/**
 * Build a routine, or change one. The draft stays through Back, rotation and
 * a failed save. Leaving with changes asks first.
 */
export default function EditRoutinePage() {
  const router = useRouter();
  const tokens = useTokens();
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ id?: string | string[]; template?: string | string[] }>();
  const id = oneParam(params.id);
  const template = oneParam(params.template);
  const key = routeKey(id, template);
  const roster = useBotRosterIfAny();
  const { activeGateway } = useGateway();
  const {
    state,
    routines,
    save,
    tryIt,
  } = useRoutines();
  const hour12 = deviceHour12();
  const item = id ? routines.find((row) => row.key === id) : undefined;
  const { detail: own, read: readOwn } = useBackendRoutine(item, focused);
  const gateId = activeGateway?.id ?? null;
  const [routeKeyHeld, setRouteKeyHeld] = useState(key);
  const [seenGate, setSeenGate] = useState(gateId);
  const [editor, setEditor] = useState<EditorState>(() => {
    const held = takeDraft(key);
    return held ? editorFromHeld(held) : blank();
  });
  const [seeded, setSeeded] = useState(() => takeDraft(key) !== null);
  const [notice, setNotice] = useState<string | null>(null);
  const [askLeave, setAskLeave] = useState(false);
  const [busy, setBusy] = useState<'save' | 'try' | null>(null);
  const [stepSheet, setStepSheet] = useState<StepSession | null>(null);
  const [heldStep, setHeldStep] = useState<DraftStep | null>(null);
  const [whenOpen, setWhenOpen] = useState(false);
  const [leavingNow, setLeavingNow] = useState(false);
  const [asking, setAsking] = useState(false);
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const bot of roster?.bots ?? []) map.set(bot.id, bot.displayName);
    return map;
  }, [roster?.bots]);
  const namedSteps = editor.steps.map((step) => {
    if (!step.botId) return step;
    const botName = names.get(step.botId) ?? step.botName;
    if (botName === step.botName) return step;
    return { ...step, botName };
  });
  const nameChanged = namedSteps.some((step, index) => step !== editor.steps[index]);

  if (seenGate !== gateId) {
    clearDraft(key);
    setSeenGate(gateId);
    setRouteKeyHeld(key);
    setEditor(blank());
    setSeeded(false);
    setNotice(null);
    setAskLeave(false);
    setBusy(null);
    setStepSheet(null);
    setHeldStep(null);
    setWhenOpen(false);
    setLeavingNow(false);
  } else if (routeKeyHeld !== key) {
    const held = takeDraft(key);
    setRouteKeyHeld(key);
    setEditor(held ? editorFromHeld(held) : blank());
    setSeeded(Boolean(held));
    setNotice(null);
    setAskLeave(false);
    setBusy(null);
    setStepSheet(null);
    setHeldStep(null);
    setWhenOpen(false);
    setLeavingNow(false);
  } else if (!seeded) {
    if (id) {
      if (state !== 'loading') {
        // A Bot's own routine has its words on the Bot. They are read before
        // anything can be changed, so a save never writes over them with nothing.
        if (!item) setSeeded(true);
        else if (item.source === 'gate') {
          setEditor(editorFromItem(item, names));
          setSeeded(true);
        } else if (own.prompt !== undefined) {
          setEditor(editorFromItem(item, names, own.prompt));
          setSeeded(true);
        }
      }
    } else if (template) {
      if (!(roster?.loading && roster.bots.length === 0)) {
        const pack = routineTemplateByKey(template);
        setEditor(pack ? editorFromTemplate(pack, roster?.bots ?? []) : blank());
        setSeeded(true);
      }
    } else {
      setSeeded(true);
    }
  } else if (nameChanged) {
    setEditor({ ...editor, steps: namedSteps });
  }

  const missing = Boolean(id) && seeded && !item && state !== 'loading';
  const showNotify = !(item?.source === 'backend' && editor.steps.length <= 1);

  useEffect(() => {
    if (!seeded || leavingNow) return;
    holdDraft({
      key,
      name: editor.name,
      dirty: editor.dirty,
      steps: editor.steps,
      when: editor.when,
      notify: editor.notify,
    });
  }, [editor, key, leavingNow, seeded]);

  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/routines');
  }, [router]);

  function requestLeave() {
    if (busy) return;
    if (editor.dirty) {
      setAskLeave(true);
      return;
    }
    setLeavingNow(true);
    clearDraft(key);
    back();
  }

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stepSheet) {
        setStepSheet(null);
        return true;
      }
      if (whenOpen) {
        setWhenOpen(false);
        return true;
      }
      if (askLeave) {
        setAskLeave(false);
        return true;
      }
      if (busy) return true;
      if (editor.dirty) {
        setAskLeave(true);
        return true;
      }
      setLeavingNow(true);
      clearDraft(key);
      back();
      return true;
    });
    return () => subscription.remove();
  }, [askLeave, back, busy, editor.dirty, key, stepSheet, whenOpen]);

  function patch(next: Partial<EditorState>) {
    setEditor((prev) => ({ ...prev, ...next, dirty: true }));
  }

  const onReorder = useCallback((steps: DraftStep[]) => {
    setEditor((prev) => ({ ...prev, steps, dirty: true }));
  }, [setEditor]);

  const openStep = useCallback((index: number) => {
    const step = editor.steps[index];
    if (!step) return;
    const copy = { ...step };
    setHeldStep(copy);
    setStepSheet({ index, step: copy });
  }, [editor.steps, setHeldStep, setStepSheet]);

  function addStep() {
    if (editor.steps.length >= STEP_CAP) {
      setNotice('A routine can have up to 8 steps.');
      return;
    }
    setNotice(null);
    const step = { id: newStepId(), prompt: '', botId: '', botName: 'Choose a Bot' };
    setHeldStep(step);
    setStepSheet({ index: null, step });
  }

  function commitStep(step: DraftStep) {
    setEditor((prev) => {
      const index = stepSheet?.index;
      const steps = index == null
        ? [...prev.steps, step]
        : prev.steps.map((row, at) => (at === index ? step : row));
      return { ...prev, steps, dirty: true };
    });
    setStepSheet(null);
  }

  function removeStep(index: number) {
    setEditor((prev) => ({ ...prev, steps: prev.steps.filter((_, at) => at !== index), dirty: true }));
    setStepSheet(null);
  }

  async function writeSaved(): Promise<Saved> {
    const draft = {
      name: nameOf(editor),
      steps: toSteps(editor.steps),
      when: toWhen(editor.when),
      notify: editor.notify,
    };
    return save(draft, item, own.taggedBotId);
  }

  async function onSave() {
    if (busy || missing) return;
    const reason = problem(editor);
    if (reason) {
      setNotice(reason);
      return;
    }
    setBusy('save');
    setNotice(null);
    try {
      const saved = await writeSaved();
      setLeavingNow(true);
      clearDraft(key);
      // One the Bot keeps gets its id from the Bot, so the list shows it.
      if (!saved.key) router.replace('/routines');
      else router.replace({
        pathname: '/routines/[id]',
        params: saved.warning ? { id: saved.key, warning: saved.warning } : { id: saved.key },
      });
    } catch (caught) {
      setNotice(said(caught, 'Couldn’t save it.'));
    } finally {
      setBusy(null);
    }
  }

  async function onTry(input?: string) {
    if (busy || missing) return;
    if (state === 'old-gate') {
      setNotice(OLD_GATE);
      return;
    }
    const reason = problem(editor);
    if (reason) {
      setNotice(reason);
      return;
    }
    if (!input && asksForInput(editor.steps)) {
      setAsking(true);
      return;
    }
    setBusy('try');
    setNotice(null);
    try {
      const run = await tryIt({ name: nameOf(editor), steps: toSteps(editor.steps), ...(input ? { input } : {}) });
      router.replace({ pathname: '/routines/run/[runId]', params: { runId: run.id } });
    } catch (caught) {
      if (caught instanceof AutomationRequestError && caught.runId) {
        router.replace({ pathname: '/routines/run/[runId]', params: { runId: caught.runId } });
        return;
      }
      setNotice(said(caught, 'Couldn’t try it.'));
    } finally {
      setBusy(null);
    }
  }

  const locked = busy !== null || state === 'offline' || state === 'loading' || !seeded;
  const editing = Boolean(id);

  return (
    <Screen
      edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })}
      ambient={false}>
      <Wash ink={hourTone(dayFraction(new Date()))} at="50% 24%" reach="110% 38%" strength={0.42} />
      <BotFigureAnimationProvider active={focused}>
        <AppHeader
          variant="page"
          title={editing ? 'Edit routine' : 'New routine'}
          inset={INSET}
          leading={(
            <PressableScale
              onPress={requestLeave}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={editing ? 'Back' : 'Close'}
              style={styles.back}>
              <Icon name={editing ? BACK : CLOSE} size={24} color="textPrimary" />
            </PressableScale>
          )}
          status={notice ? <Text color="secondary" style={styles.status}>{notice}</Text> : undefined}
        />
        {id && !seeded ? (
          <View style={styles.missing}>
            <Text color="secondary" style={styles.status}>
              {own.phase === 'failed' ? 'Its words could not be read, so it can’t be edited yet.' : 'Loading routines'}
            </Text>
            {own.phase === 'failed' ? (
              <PressableScale accessibilityRole="button" accessibilityLabel="Try again" onPress={() => void readOwn()} style={styles.retry}>
                <Text style={styles.retryText}>Try again</Text>
              </PressableScale>
            ) : null}
          </View>
        ) : missing ? (
          <View style={styles.missing}>
            <Text color="secondary" style={styles.status}>This routine is not on this PC.</Text>
          </View>
        ) : (
          <View style={styles.body}>
            <ScrollView
              {...SCROLL_FADE}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.content}>
              <DraftRing steps={editor.steps} when={editor.when} active={focused} onAdd={addStep} />
              <View style={styles.sheet}>
              <RoutineSentence
                steps={editor.steps}
                when={editor.when}
                hour12={hour12}
                onWhen={() => setWhenOpen(true)}
                onStep={() => (editor.steps.length > 0 ? openStep(0) : addStep())}
              />
              {editor.steps.length > 1 ? (
                <View style={styles.steps}>
                  <StepList steps={editor.steps} onOpen={openStep} onReorder={onReorder} />
                </View>
              ) : <View style={styles.gap} />}
              {editor.steps.length > 0 && editor.steps.length < STEP_CAP ? (
                <PressableScale accessibilityRole="button" accessibilityLabel="Then hand it to another Bot" onPress={addStep} style={styles.line}>
                  <MarkFace icon={PLUS} />
                  <Text style={styles.lineText}>Then hand it to another Bot</Text>
                </PressableScale>
              ) : null}
              {showNotify ? (
                <View style={styles.line}>
                  <MarkFace icon={BELL} />
                  <SwitchRow
                    title="Tell me when it’s done"
                    value={editor.notify}
                    onValueChange={(notify) => patch({ notify })}
                    style={styles.switch}
                  />
                </View>
              ) : null}
              <View style={styles.line}>
                <MarkFace icon={NAMED} />
                <TextField
                  value={editor.name}
                  onChangeText={(name) => patch({ name })}
                  placeholder={nameOf(editor) || 'Name'}
                  accessibilityLabel="Routine name"
                  autoCapitalize="sentences"
                  editable={!locked}
                  style={styles.name}
                />
              </View>
              {state === 'old-gate' ? <Text color="secondary" style={styles.note}>{OLD_GATE}</Text> : null}
              </View>
            </ScrollView>
            <View style={styles.dock}>
              <WideKey label={busy === 'try' ? 'Trying' : 'Try it'} said="Try it" icon={PLAY} disabled={locked || missing} busy={busy === 'try'} onPress={() => void onTry()} />
              <WideKey
                label={busy === 'save' ? 'Saving' : 'Save routine'}
                said="Save routine"
                ink={WARM}
                disabled={locked || missing}
                busy={busy === 'save'}
                onPress={() => void onSave()}
                style={styles.save}
              />
            </View>
          </View>
        )}
        {heldStep ? (
          <StepEditorSheet
            visible={stepSheet !== null}
            step={heldStep}
            bots={roster?.bots ?? []}
            loading={Boolean(roster?.loading)}
            onClose={() => setStepSheet(null)}
            onDone={commitStep}
            onRemove={stepSheet?.index != null && editor.steps.length > 1 ? () => removeStep(stepSheet.index ?? 0) : undefined}
          />
        ) : null}
        <WhenSheet
          visible={whenOpen}
          choice={editor.when}
          hour12={hour12}
          onClose={() => setWhenOpen(false)}
          onDone={(when) => {
            patch({ when });
            setWhenOpen(false);
          }}
        />
        <ConfirmSheet
          visible={askLeave}
          title="Leave this routine?"
          message="The changes are not saved yet."
          confirmLabel="Leave"
          cancelLabel="Stay"
          danger
          onCancel={() => setAskLeave(false)}
          onConfirm={() => {
            setLeavingNow(true);
            clearDraft(key);
            setAskLeave(false);
            back();
          }}
        />
        <InputSheet
          name={asking ? (nameOf(editor) || 'Try it') : null}
          onClose={() => setAsking(false)}
          onRun={(input) => {
            setAsking(false);
            void onTry(input);
          }}
        />
      </BotFigureAnimationProvider>
    </Screen>
  );
}

function StepList({
  steps,
  onOpen,
  onReorder,
}: {
  steps: DraftStep[];
  onOpen: (index: number) => void;
  onReorder: (steps: DraftStep[]) => void;
}) {
  const stepsRef = useRef(steps);
  const heights = useRef<Record<string, number>>({});
  const onMeasure = useCallback((id: string, height: number) => {
    if (height > 0) heights.current[id] = height;
  }, []);
  const origin = useRef(0);
  const dragged = useRef<string | null>(null);
  const lift = useSharedValue(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const api = useRef<ReorderApi>({
    grant() {},
    move() {},
    end() {},
  });
  useEffect(() => {
    stepsRef.current = steps;
    api.current = {
    grant(id) {
      dragged.current = id;
      origin.current = 0;
      lift.value = 0;
      setActiveId(id);
    },
    move(id, dy) {
      if (dragged.current !== id) return;
      let delta = dy - origin.current;
      let list = stepsRef.current.slice();
      let index = list.findIndex((step) => step.id === id);
      const heightOf = (stepId: string) => heights.current[stepId] ?? 76;
      let guard = 0;
      while (index >= 0 && guard < list.length) {
        guard += 1;
        const next = list[index + 1];
        const prev = list[index - 1];
        if (next && delta > heightOf(next.id) * 0.5) {
          const crossed = heightOf(next.id);
          list = moveStep(list, index, index + 1);
          index += 1;
          origin.current += crossed;
          delta -= crossed;
          continue;
        }
        if (prev && delta < -heightOf(prev.id) * 0.5) {
          const crossed = heightOf(prev.id);
          list = moveStep(list, index, index - 1);
          index -= 1;
          origin.current -= crossed;
          delta += crossed;
          continue;
        }
        break;
      }
      const changed = list.some((step, at) => step.id !== stepsRef.current[at]?.id);
      if (changed) {
        stepsRef.current = list;
        onReorder(list);
      }
      lift.value = delta;
    },
    end() {
      dragged.current = null;
      origin.current = 0;
      lift.value = 0;
      setActiveId(null);
    },
    };
  });

  return (
    <View>
      {steps.map((step, index) => (
        <DraftRow
          key={step.id}
          step={step}
          index={index}
          last={index === steps.length - 1}
          count={steps.length}
          active={activeId === step.id}
          lift={lift}
          api={api}
          onOpen={onOpen}
          onReorder={onReorder}
          onMeasure={onMeasure}
          stepsRef={stepsRef}
        />
      ))}
    </View>
  );
}

type DraftRowProps = {
  step: DraftStep;
  index: number;
  last: boolean;
  count: number;
  active: boolean;
  lift: ReturnType<typeof useSharedValue<number>>;
  api: RefObject<ReorderApi>;
  onOpen: (index: number) => void;
  onReorder: (steps: DraftStep[]) => void;
  onMeasure: (id: string, height: number) => void;
  stepsRef: RefObject<DraftStep[]>;
};

function sameDraftRow(prev: DraftRowProps, next: DraftRowProps): boolean {
  return prev.index === next.index
    && prev.last === next.last
    && prev.count === next.count
    && prev.active === next.active
    && prev.step.id === next.step.id
    && prev.step.prompt === next.step.prompt
    && prev.step.botId === next.step.botId
    && prev.step.botName === next.step.botName
    && prev.step.backendId === next.step.backendId
    && prev.onOpen === next.onOpen
    && prev.onReorder === next.onReorder
    && prev.onMeasure === next.onMeasure
    && prev.lift === next.lift
    && prev.api === next.api
    && prev.stepsRef === next.stepsRef;
}

const DraftRow = memo(function DraftRow({
  step,
  index,
  last,
  count,
  active,
  lift,
  api,
  onOpen,
  onReorder,
  onMeasure,
  stepsRef,
}: DraftRowProps) {
  const crest = useBotCrest(step.botId || step.id, step.botName);
  const dragging = useSharedValue(active ? 1 : 0);
  useEffect(() => {
    dragging.value = active ? 1 : 0;
  }, [active, dragging]);
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => api.current?.grant(step.id),
    onPanResponderMove: (_event, gesture) => api.current?.move(step.id, gesture.dy),
    onPanResponderRelease: () => api.current?.end(),
    onPanResponderTerminate: () => api.current?.end(),
  }), [api, step.id]);
  const raised = useAnimatedStyle(() => ({
    transform: [{ translateY: dragging.value ? lift.value : 0 }],
  }));
  const actions = [
    ...(index > 0 ? [{ name: 'move-up', label: 'Move up' }] : []),
    ...(index < count - 1 ? [{ name: 'move-down', label: 'Move down' }] : []),
  ];

  return (
    <Animated.View
      onLayout={(event) => onMeasure(step.id, event.nativeEvent.layout.height)}
      style={[styles.step, active ? styles.stepActive : null, raised]}>
      {last ? null : (
        <View style={[styles.connector, { backgroundColor: hexAlpha(crest.tone.from, 0.85) }]} />
      )}
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`Edit ${step.botName}. ${step.prompt || 'No words yet'}`}
        accessibilityActions={actions}
        onAccessibilityAction={(event) => {
          const name = event.nativeEvent.actionName;
          const list = stepsRef.current ?? [];
          if (name === 'move-up') onReorder(moveStep(list, index, index - 1));
          if (name === 'move-down') onReorder(moveStep(list, index, index + 1));
        }}
        onPress={() => onOpen(index)}
        style={styles.stepMain}>
        <View style={styles.figure}>
          <BotAvatar botId={step.botId || step.id} name={step.botName} size={44} animated={false} />
        </View>
        <View style={styles.copy}>
          <Text numberOfLines={1} style={[styles.bot, { color: crest.tone.from }]}>{step.botName}</Text>
          {/* A press opens all of it, to change. */}
          <Text numberOfLines={6} style={styles.prompt}>{step.prompt || 'What should this step do?'}</Text>
        </View>
      </PressableScale>
      <View
        {...pan.panHandlers}
        accessibilityLabel={`Reorder ${step.botName}`}
        style={styles.grab}>
        <Icon name={GRAB} size={18} color="textTertiary" />
      </View>
    </Animated.View>
  );
}, sameDraftRow);

const styles = StyleSheet.create({
  retry: { minHeight: 44, justifyContent: 'center' },
  retryText: { fontFamily: FontFamily.sansSemiBold, fontSize: 15, lineHeight: 20 },
  body: { flex: 1 },
  content: { paddingBottom: 28 },
  sheet: { paddingHorizontal: INSET },
  steps: { marginTop: 22 },
  gap: { height: 14 },
  back: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  status: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
  },
  missing: {
    paddingHorizontal: INSET,
    paddingTop: 12,
  },
  name: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 48,
    paddingHorizontal: 0,
    paddingVertical: 0,
    fontSize: 16.5,
    backgroundColor: 'rgba(0, 0, 0, 0)',
    borderWidth: 0,
    borderRadius: 0,
  },
  step: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    position: 'relative',
    paddingBottom: 22,
  },
  stepActive: {
    zIndex: 2,
  },
  connector: {
    position: 'absolute',
    left: 21,
    top: 40,
    bottom: -4,
    width: 2.5,
    borderRadius: 2,
  },
  stepMain: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    gap: 16,
  },
  figure: {
    width: 44,
    height: 44,
    zIndex: 1,
  },
  copy: {
    flexGrow: 1,
    flexShrink: 1,
    paddingTop: 1,
  },
  bot: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
  },
  prompt: {
    flexGrow: 1,
    fontSize: 16,
    lineHeight: 23,
    marginTop: 2,
  },
  grab: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  line: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  lineText: {
    flexShrink: 1,
    fontSize: 16.5,
    lineHeight: 22,
  },
  switch: {
    flexGrow: 1,
    flexShrink: 1,
  },
  note: {
    flexGrow: 1,
    fontSize: 14.5,
    lineHeight: 20,
    marginTop: 14,
  },
  dock: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: INSET,
    paddingTop: 8,
    paddingBottom: 20,
  },
  save: {
    flexGrow: 1,
    flexShrink: 1,
  },
});
