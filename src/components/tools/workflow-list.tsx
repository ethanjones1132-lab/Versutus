import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { BaseSheet, Button, ConfirmSheet, EmptyState, Skeleton, Text, TextField } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { haptics } from '@/lib/haptics';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useTools } from '@/context/tools-provider';
import { MOVED_LIST_COPY, visibleWorkflows } from '@/lib/routines/workflow-import';
import { canAskBots } from '@/lib/gateway/ask-bot';
import { applyWorkflowInput, workflowNeedsInput, type Workflow } from '@/lib/gateway/workflow-model';
import { inProgress, type WorkflowRun } from '@/lib/tools/workflow-runner';
import { useToolBots } from './use-tool-bots';
import { needsInput } from '@/lib/tools/pending-input';
import { WorkflowBuilder } from './workflow-builder';
import { StepSpine, type SpineStep } from './step-spine';
import { useDiscardGuard } from './use-discard-guard';
import { QuietLink } from './section-head';
import { BigButton, fieldLines, SHEET_PAD } from './tool-controls';

export type WorkflowListProps = {
  runId?: string;
  onClose: () => void;
  onMake: (workflowId: string) => void;
};

type ViewState =
  | { kind: 'list' }
  | { kind: 'open'; id: string }
  | { kind: 'build'; workflow?: Workflow }
  | { kind: 'run'; runId: string };

/** The line under a workflow's name while it is being looked at or run. */
const HANDOFF = 'Each Bot waits for the one before';

export function WorkflowList({ runId, onClose, onMake }: WorkflowListProps) {
  const tools = useTools();
  const owner = tools.workflows;
  const { bots, front, online: botsOnline, error: botError, retry: retryBots } = useToolBots();
  const gateway = useGateway();
  const router = useRouter();
  // A run id from a button or a notification lands straight on that run.
  const [nav, setNav] = useState<ViewState>(() => (runId ? { kind: 'run', runId } : { kind: 'list' }));
  const [navRunId, setNavRunId] = useState(runId);
  const view: ViewState = navRunId !== runId ? (runId ? { kind: 'run', runId } : { kind: 'list' }) : nav;
  const go = (next: ViewState) => {
    setNavRunId(runId);
    setNav(next);
  };
  const [inputFor, setInputFor] = useState<Workflow>();
  const [input, setInput] = useState('');
  const [deleting, setDeleting] = useState<Workflow>();
  const [notice, setNotice] = useState('');
  const [draftChanged, setDraftChanged] = useState(false);
  // From the tap until the run opens, so a second tap cannot start it twice.
  const [starting, setStarting] = useState(false);
  const beginning = useRef(false);

  const online = botsOnline && tools.connected;
  const runs = owner.runs;
  const routines = useRoutines();
  const phoneRunning = useMemo(
    () => new Set(runs.filter((run) => inProgress(run)).map((run) => run.workflowId)),
    [runs],
  );
  const workflows = useMemo(
    () => visibleWorkflows(owner.workflows, new Set(routines.movedIds), phoneRunning),
    [owner.workflows, routines.movedIds, phoneRunning],
  );
  const selectedRun = view.kind === 'run' ? runs.find((item) => item.runId === view.runId) : undefined;
  const supported = canAskBots(gateway.activeManifest);

  function waitingOnYou(run: WorkflowRun): boolean {
    const turn = run.turns[run.at];
    return (
      inProgress(run) &&
      run.status !== 'stopping' &&
      !!turn &&
      (needsInput(gateway, turn) || gateway.pendingApprovals.some((a) => a.runId === run.runId))
    );
  }

  function runCopy(run: WorkflowRun): string {
    if (inProgress(run)) {
      if (run.status === 'stopping') return run.error || 'Stopping…';
      if (waitingOnYou(run)) return 'Waiting on you';
      if (run.status === 'paused') return `Paused after step ${run.at + 1}`;
      if (run.status === 'waiting') return 'Waiting for the Gate';
      return `Step ${run.at + 1} of ${run.steps.length}`;
    }
    if (run.status === 'done') return 'Done';
    if (run.status === 'unknown') return 'Not known';
    return run.error || (run.status === 'stopped' ? 'Stopped' : 'Failed');
  }

  async function act(action: () => Promise<unknown>) {
    setNotice('');
    try {
      await action();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not finish.');
    }
  }

  function start(workflow: Workflow, value?: string) {
    if (!online) {
      setNotice(tools.offline);
      return;
    }
    if (!supported) {
      setNotice('Update the Gate to ask Bots independently.');
      return;
    }
    if (workflowNeedsInput(workflow) && value === undefined) {
      setInput('');
      setInputFor(workflow);
      return;
    }
    setInputFor(undefined);
    if (beginning.current) return;
    beginning.current = true;
    setStarting(true);
    void act(async () => {
      const id = await owner.start(workflow.id, value);
      go({ kind: 'run', runId: id });
    }).finally(() => {
      beginning.current = false;
      setStarting(false);
    });
  }

  async function openChat(sessionId?: string, botId?: string) {
    if (!online || !sessionId) {
      setNotice(online ? 'No conversation to open.' : tools.offline);
      return;
    }
    const ownerBotId = botId ?? front?.id ?? '';
    const backendId =
      bots?.find((b) => b.id === ownerBotId)?.backendId ??
      gateway.selectedBackendId ??
      gateway.backends?.[0]?.id;
    if (!backendId) {
      setNotice('Could not open that Bot’s conversation.');
      return;
    }
    try {
      if (!(await gateway.selectSession(sessionId, { backendId, botId: ownerBotId }))) throw new Error();
      gateway.requestSurface({ kind: 'bot', botId: ownerBotId });
      onClose();
      router.navigate('/chat');
    } catch {
      setNotice('Could not open that Bot’s conversation.');
    }
  }

  const tokens = useTokens();
  const opened = view.kind === 'open' ? workflows.find((w) => w.id === view.id) : undefined;
  // A workflow that has gone leaves its open view for the list.
  const kind = view.kind === 'open' && !opened ? 'list' : view.kind;

  const botFor = (botId?: string) => {
    const id = botId ?? front?.id;
    const bot = bots?.find((item) => item.id === id);
    return {
      id: id ?? '',
      name: bot?.displayName ?? (front && front.id === id ? front.displayName : 'Default Bot'),
    };
  };
  // A sheet is lit by the Bot that starts its workflow; the list by the default Bot.
  const shownSteps =
    view.kind === 'open'
      ? opened?.steps
      : view.kind === 'build'
        ? view.workflow?.steps
        : view.kind === 'run'
          ? selectedRun?.steps
          : undefined;
  const lead = botFor(shownSteps?.[0]?.botId);
  const crest = useBotCrest(lead.id, lead.name);
  const tone = lead.id ? crest.tone : { from: tokens.accent, to: tokens.accentDeep };

  const title =
    view.kind === 'build'
      ? view.workflow
        ? 'Edit workflow'
        : 'New workflow'
      : view.kind === 'run'
        ? (selectedRun?.name ?? 'Workflow run')
        : (opened?.name ?? 'Workflows');
  const note =
    kind === 'list'
      ? 'Each Bot builds on the one before'
      : kind === 'build'
        ? undefined
        : HANDOFF;

  function card(workflow: Workflow) {
    const active = runs.find((r) => r.workflowId === workflow.id && inProgress(r));
    const count = `${workflow.steps.length} ${workflow.steps.length === 1 ? 'step' : 'steps'}`;
    const line = active
      ? runCopy(active)
      : workflow.runCount
        ? `${count} · Run ${workflow.runCount === 1 ? 'once' : `${workflow.runCount} times`}`
        : count;
    return (
      <Pressable
        key={workflow.id}
        accessibilityRole="button"
        accessibilityLabel={`${workflow.name}, ${line}`}
        onPress={async () => {
          await haptics.selection();
          go(active ? { kind: 'run', runId: active.runId } : { kind: 'open', id: workflow.id });
        }}
        style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      >
        <View
          style={styles.stones}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {workflow.steps.slice(0, 4).map((step, i) => {
            const bot = botFor(step.botId);
            return (
              <View key={step.id} style={i > 0 && styles.overlap}>
                <BotAvatar botId={bot.id} name={bot.name} size={40} animated={false} />
              </View>
            );
          })}
        </View>
        <View style={styles.grow}>
          <Text style={styles.name}>{workflow.name}</Text>
          <Text variant="caption" color={active ? 'accentWarm' : 'secondary'}>
            {line}
          </Text>
        </View>
      </Pressable>
    );
  }

  function openView(workflow: Workflow) {
    return (
      <>
        {!online && <Text color="statusDisconnected">{tools.offline}</Text>}
        {!supported && <Text color="secondary">Update the Gate to ask Bots independently.</Text>}
        <StepSpine
          steps={workflow.steps.map((step) => {
            const bot = botFor(step.botId);
            return { key: step.id, botId: bot.id, name: bot.name, job: step.prompt };
          })}
        />
        <View style={[styles.actions, styles.pair]}>
          <BigButton label="Edit" grow onPress={() => go({ kind: 'build', workflow })} />
          <BigButton label="Make a button" grow onPress={() => onMake(workflow.id)} />
        </View>
      </>
    );
  }

  function runView(run: WorkflowRun) {
    const waiting = waitingOnYou(run);
    const going = inProgress(run);
    const failed = run.status === 'failed' || run.status === 'unknown';
    // The error is said under its step; the status line does not say it twice.
    const copy = runCopy(run);
    const status = run.error && copy === run.error
      ? (run.status === 'stopped' ? 'Stopped' : run.status === 'stopping' ? 'Stopping…' : 'Failed')
      : copy;
    const steps: SpineStep[] = run.steps.map((step, index) => {
      const turn = run.turns[index];
      const bot = botFor(step.botId);
      const active = going && index === run.at;
      return {
        key: step.id,
        botId: bot.id,
        name: bot.name,
        job: applyWorkflowInput(step.prompt, run.input ?? ''),
        answered: !!turn?.text,
        attention: active && waiting,
        children: (
          <>
            {!!turn?.text && (
              <Text selectable style={styles.answer}>
                {turn.text}
              </Text>
            )}
            {!turn?.text && active && (
              <Text color={waiting ? 'accentWarm' : 'secondary'}>{waiting ? 'Waiting on you' : 'Working…'}</Text>
            )}
            {index === run.at && !!run.error && (
              // Stopping it was the person's own choice, not a fault.
              <Text color={run.status === 'stopped' ? 'secondary' : 'statusDisconnected'}>{run.error}</Text>
            )}
            {!!turn?.sessionId && (
              <View style={styles.link}>
                <QuietLink
                  label="Open the chat"
                  color={tokens.textSecondary}
                  disabled={!online}
                  onPress={() => void openChat(turn.sessionId, step.botId)}
                />
              </View>
            )}
          </>
        ),
      };
    });
    return (
      <>
        <Text color={failed ? 'statusDisconnected' : 'secondary'} style={styles.status}>
          {status}
        </Text>
        {!!run.error && run.at >= run.steps.length && <Text color="statusDisconnected">{run.error}</Text>}
        <StepSpine steps={steps} />
        <View style={styles.actions}>
          {workflows.some((w) => w.id === run.workflowId) && (
            <BigButton label="Make a button" onPress={() => onMake(run.workflowId)} />
          )}
        </View>
      </>
    );
  }

  function runFooter(run: WorkflowRun) {
    const waiting = waitingOnYou(run);
    const going = inProgress(run);
    const main = !going
      ? undefined
      : waiting
        ? {
            label: 'Answer in chat',
            press: () => void openChat(run.turns[run.at]?.sessionId, run.steps[run.at]?.botId),
          }
        : run.status === 'paused'
          ? { label: 'Continue', press: () => void act(() => owner.resume(run.runId)) }
          : {
              label:
                run.status === 'stopping'
                  ? 'Stopping…'
                  : run.status === 'waiting'
                  ? 'Waiting for the Gate'
                  : `${botFor(run.steps[run.at]?.botId).name} is working`,
            };
    const again = going ? undefined : workflows.find((w) => w.id === run.workflowId);
    if (again)
      return (
        <BigButton
          label="Run it again"
          tone={tone.from}
          busy={starting}
          disabled={!online || !supported}
          onPress={() => start(again)}
        />
      );
    return (
      main && (
        <View style={styles.pair}>
          <View style={styles.main}>
            <BigButton
              label={main.label}
              tone={tone.from}
              variant={main.press ? 'go' : 'status'}
              disabled={!main.press || !online}
              onPress={() => main.press?.()}
            />
          </View>
          <BigButton label="Stop" disabled={!online} onPress={() => void act(() => owner.stop(run.runId))} />
        </View>
      )
    );
  }

  const footer =
    view.kind === 'run' && selectedRun ? (
      runFooter(selectedRun)
    ) : opened ? (
      <BigButton
        label="Run it"
        tone={tone.from}
        busy={starting}
        disabled={!online || !supported}
        onPress={() => start(opened)}
      />
    ) : undefined;

  const unsaved = view.kind === 'build' && draftChanged;
  const guard = useDiscardGuard(unsaved);
  const back = () =>
    guard.leave(() =>
      go(view.kind === 'build' && view.workflow ? { kind: 'open', id: view.workflow.id } : { kind: 'list' }),
    );

  return (
    <BaseSheet
      visible
      flush
      title={title}
      note={note}
      tone={tone}
      holdsDraft={unsaved}
      onClose={() => guard.leave(onClose)}
      onBack={kind === 'list' ? undefined : back}
      footer={footer || undefined}
    >
      {view.kind === 'build' ? (
          <WorkflowBuilder
            bots={bots ?? []}
            workflows={workflows}
            front={front}
            initial={view.workflow}
            onDirty={setDraftChanged}
            onDelete={view.workflow ? () => setDeleting(view.workflow) : undefined}
            onSave={async (draft) => {
              await owner.save(draft);
              go(view.workflow ? { kind: 'open', id: draft.id } : { kind: 'list' });
            }}
          />
      ) : (
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.content}>
        {view.kind === 'run' ? (
          !selectedRun && !owner.ready ? (
            <Skeleton height={44} />
          ) : !selectedRun ? (
            <Text color="secondary">This run is no longer on this phone.</Text>
          ) : (
            runView(selectedRun)
          )
        ) : opened ? (
          openView(opened)
        ) : (
          <>
            {!front && bots && <Text color="secondary">Set up a default Bot first.</Text>}
            {!online && <Text color="statusDisconnected">{tools.offline}</Text>}
            {!supported && <Text color="secondary">Update the Gate to ask Bots independently.</Text>}
            {!!owner.error && <Text color="statusDisconnected">{owner.error}</Text>}
            {!!botError && (
              <>
                <Text color="statusDisconnected">{botError}</Text>
                <Button label="Retry" variant="ghost" onPress={retryBots} />
              </>
            )}
            {!owner.ready && !owner.error && (
              <>
                <Skeleton height={64} />
                <Skeleton height={64} />
              </>
            )}
            {owner.ready && owner.workflows.length > 0 && workflows.length === 0 && (
              <Text color="secondary">{MOVED_LIST_COPY}</Text>
            )}
            {owner.ready && !owner.workflows.length && (
              <EmptyState
                icon={{ ios: 'flowchart', android: 'account_tree', web: 'account_tree' }}
                title="No workflows yet"
                description="Make a chain of steps and give each one a Bot. Each step reads the answer before it."
              />
            )}
            {workflows.map(card)}
            <BigButton
              label="New workflow"
              tone={tone.from}
              disabled={!online || !supported || !owner.ready}
              onPress={() => go({ kind: 'build' })}
            />
            {!!runs.length && (
              <Text variant="title" style={styles.heading}>
                Recent runs
              </Text>
            )}
            {runs.map((run) => (
              <Pressable
                key={run.runId}
                accessibilityRole="button"
                accessibilityLabel={`${run.name}, ${runCopy(run)}`}
                onPress={async () => {
                  await haptics.selection();
                  go({ kind: 'run', runId: run.runId });
                }}
                style={({ pressed }) => [styles.run, pressed && styles.pressed]}
              >
                <Text>{run.name}</Text>
                <Text
                  variant="caption"
                  color={
                    run.status === 'failed' || run.status === 'unknown' ? 'statusDisconnected' : 'secondary'
                  }
                >
                  {runCopy(run)}
                </Text>
              </Pressable>
            ))}
          </>
        )}
        {!!notice && <Text color="statusDisconnected">{notice}</Text>}
      </ScrollView>
      )}
      {inputFor && (
        <BaseSheet visible flush title={inputFor.name} tone={tone} onClose={() => setInputFor(undefined)}>
          <View style={styles.content}>
            <TextField
              value={input}
              onChangeText={setInput}
              multiline
              placeholder="Input for this workflow"
              accessibilityLabel="Workflow input"
              style={fieldLines}
            />
            <BigButton
              label="Run"
              tone={tone.from}
              busy={starting}
              disabled={!input.trim() || !online}
              onPress={() => start(inputFor, input)}
            />
          </View>
        </BaseSheet>
      )}
      <ConfirmSheet quiet
        visible={!!deleting}
        title="Delete workflow?"
        message={deleting ? `${deleting.name} will be removed from this phone.` : ''}
        confirmLabel="Delete"
        onCancel={() => setDeleting(undefined)}
        onConfirm={() => {
          const target = deleting;
          setDeleting(undefined);
          if (target)
            void act(async () => {
              await owner.remove(target.id);
              go({ kind: 'list' });
            });
        }}
      />
      {guard.sheet}
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SHEET_PAD, paddingBottom: 8, gap: 10 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  status: { textAlign: 'center' },
  actions: { marginTop: 14, gap: 10 },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  main: { flexGrow: 1, flexShrink: 1, minWidth: 180 },
  card: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 26,
    backgroundColor: '#ffffff0b',
    borderWidth: 1,
    borderColor: '#ffffff12',
  },
  pressed: { opacity: 0.75 },
  stones: { flexDirection: 'row' },
  overlap: { marginLeft: -14 },
  grow: { flex: 1, minWidth: 140 },
  name: { fontFamily: FontFamily.sansSemiBold, fontSize: 16.5, lineHeight: 22 },
  heading: { fontSize: 26, lineHeight: 30, marginTop: 10 },
  run: { minHeight: 52, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: '#ffffff12' },
  answer: { marginTop: 8, fontSize: 15.5, lineHeight: 22 },
  link: { alignSelf: 'flex-start' },
});
