import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  BaseSheet,
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  Skeleton,
  Text,
  TextField,
} from '@/components/ui';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { useGateway } from '@/context/gateway-provider';
import { useTools } from '@/context/tools-provider';
import { canAskBots } from '@/lib/gateway/ask-bot';
import { applyWorkflowInput, workflowNeedsInput, type Workflow } from '@/lib/gateway/workflow-model';
import { inProgress, type WorkflowRun } from '@/lib/tools/workflow-runner';
import { useToolBots } from './use-tool-bots';
import { needsInput } from '@/lib/tools/pending-input';
import { WorkflowBuilder } from './workflow-builder';

export type WorkflowListProps = {
  runId?: string;
  onClose: () => void;
  onMake: (workflowId: string) => void;
};

type ViewState = { kind: 'list' } | { kind: 'build'; workflow?: Workflow } | { kind: 'run'; runId: string };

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

  const online = botsOnline && tools.connected;
  const runs = owner.runs;
  const workflows = owner.workflows;
  const selectedRun = view.kind === 'run' ? runs.find((item) => item.runId === view.runId) : undefined;
  const supported = canAskBots(gateway.activeManifest);

  function waitingOnYou(run: WorkflowRun): boolean {
    const turn = run.turns[run.at];
    return (
      inProgress(run) &&
      !!turn &&
      (needsInput(gateway, turn) || gateway.pendingApprovals.some((a) => a.runId === run.runId))
    );
  }

  function runCopy(run: WorkflowRun): string {
    if (inProgress(run)) {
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
    void act(async () => {
      const id = await owner.start(workflow.id, value);
      go({ kind: 'run', runId: id });
    });
  }

  async function openChat(sessionId?: string, botId?: string) {
    if (!online || !sessionId) {
      setNotice(tools.offline || 'No conversation to open.');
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

  const title =
    view.kind === 'build'
      ? view.workflow
        ? 'Edit workflow'
        : 'New workflow'
      : view.kind === 'run'
        ? 'Workflow run'
        : 'Workflows';

  return (
    <BaseSheet visible title={title} eyebrow="TOOLS" onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {view.kind === 'build' ? (
          <>
            <View style={styles.row}>
              <Button label="Back" variant="ghost" onPress={() => go({ kind: 'list' })} />
              {view.workflow && (
                <Button label="Delete workflow" variant="ghost" onPress={() => setDeleting(view.workflow)} />
              )}
            </View>
            <WorkflowBuilder
              bots={bots ?? []}
              workflows={workflows}
              front={front}
              initial={view.workflow}
              onClose={() => go({ kind: 'list' })}
              onSave={async (draft) => {
                await owner.save(draft);
                go({ kind: 'list' });
              }}
            />
          </>
        ) : view.kind === 'run' ? (
          <>
            <View style={styles.row}>
              <Button label="Back" variant="ghost" onPress={() => go({ kind: 'list' })} />
              {selectedRun && workflows.some((w) => w.id === selectedRun.workflowId) && (
                <Button
                  label="Make a button"
                  variant="ghost"
                  size="sm"
                  onPress={() => onMake(selectedRun.workflowId)}
                />
              )}
            </View>
            {!selectedRun && !owner.ready ? (
              <Skeleton height={44} />
            ) : !selectedRun ? (
              <Text color="secondary">This run is no longer on this phone.</Text>
            ) : (
              <>
                <Text variant="title">{selectedRun.name}</Text>
                <Text
                  color={
                    selectedRun.status === 'failed' || selectedRun.status === 'unknown'
                      ? 'statusDisconnected'
                      : 'secondary'
                  }
                >
                  {runCopy(selectedRun)}
                </Text>
                <Text color="secondary">Each Bot gets the answer from the step before it.</Text>
                {selectedRun.status === 'paused' && (
                  <Button
                    label="Continue"
                    disabled={!online}
                    onPress={() => void act(() => owner.resume(selectedRun.runId))}
                  />
                )}
                {inProgress(selectedRun) && (
                  <Button
                    label="Stop"
                    variant="destructive"
                    disabled={!online}
                    onPress={() => void act(() => owner.stop(selectedRun.runId))}
                  />
                )}
                {waitingOnYou(selectedRun) && (
                  <Button
                    label="Answer in chat"
                    disabled={!online}
                    onPress={() =>
                      void openChat(
                        selectedRun.turns[selectedRun.at]?.sessionId,
                        selectedRun.steps[selectedRun.at]?.botId,
                      )
                    }
                  />
                )}
                {!!selectedRun.error && <Text color="statusDisconnected">{selectedRun.error}</Text>}
                {selectedRun.steps.map((step, index) => {
                  const turn = selectedRun.turns[index];
                  const botId = step.botId ?? front?.id;
                  const bot = bots?.find((item) => item.id === botId);
                  const label =
                    bot?.displayName ?? (front && front.id === botId ? front.displayName : 'Default Bot');
                  const active = inProgress(selectedRun) && index === selectedRun.at;
                  const stoppedHere =
                    !inProgress(selectedRun) && selectedRun.status !== 'done' && index === selectedRun.at;
                  return (
                    <View key={step.id}>
                      <Card>
                        <View style={styles.row}>
                          <BotAvatar
                            botId={botId ?? ''}
                            name={label}
                            size={50}
                            animated={false}
                            attention={active && waitingOnYou(selectedRun)}
                          />
                          <View style={styles.grow}>
                            <Text variant="headline">{`Step ${index + 1} · ${label}`}</Text>
                            <Text color="secondary">
                              {applyWorkflowInput(step.prompt, selectedRun.input ?? '')}
                            </Text>
                          </View>
                        </View>
                        {!!turn?.text && (
                          <Text selectable style={styles.answer}>
                            {turn.text}
                          </Text>
                        )}
                        {!turn?.text && active && (
                          <Text color={waitingOnYou(selectedRun) ? 'accentWarm' : 'secondary'}>
                            {waitingOnYou(selectedRun) ? 'Waiting on you' : 'Working…'}
                          </Text>
                        )}
                        {!!turn?.sessionId && (
                          <Button
                            label="Open the chat"
                            size="sm"
                            variant="ghost"
                            disabled={!online}
                            onPress={() => void openChat(turn.sessionId, step.botId)}
                          />
                        )}
                        {stoppedHere && !!selectedRun.error && (
                          <Text color="statusDisconnected">{selectedRun.error}</Text>
                        )}
                      </Card>
                      {index < selectedRun.steps.length - 1 && (
                        <View style={[styles.handoff, !!turn?.text && styles.handoffLit]} />
                      )}
                    </View>
                  );
                })}
              </>
            )}
          </>
        ) : (
          <>
            <Text color="secondary">Each Bot gets the answer from the step before it.</Text>
            {front ? (
              <Text color="secondary">{`Default Bot: ${front.displayName}`}</Text>
            ) : (
              bots && <Text color="secondary">Set up a default Bot first.</Text>
            )}
            {!online && <Text color="statusDisconnected">{tools.offline}</Text>}
            {!supported && <Text color="secondary">Update the Gate to ask Bots independently.</Text>}
            {!!owner.error && <Text color="statusDisconnected">{owner.error}</Text>}
            {!!botError && (
              <>
                <Text color="statusDisconnected">{botError}</Text>
                <Button label="Retry" variant="ghost" onPress={retryBots} />
              </>
            )}
            <Button
              label="New workflow"
              disabled={!online || !supported || !owner.ready}
              onPress={() => go({ kind: 'build' })}
            />
            {!owner.ready && !owner.error && (
              <>
                <Skeleton height={54} />
                <Skeleton height={54} />
              </>
            )}
            {owner.ready && !workflows.length && (
              <EmptyState
                icon={{ ios: 'flowchart', android: 'account_tree', web: 'account_tree' }}
                title="No workflows yet"
                description="Make a chain of steps and give each one a Bot. Each step reads the answer before it."
              />
            )}
            {workflows.map((workflow) => {
              const active = runs.find((r) => r.workflowId === workflow.id && inProgress(r));
              return (
                <Card key={workflow.id}>
                  <Text variant="headline">{workflow.name}</Text>
                  <Text color="secondary">{`${workflow.steps.length} ${workflow.steps.length === 1 ? 'step' : 'steps'}${workflow.runCount ? ` · Run ${workflow.runCount} ${workflow.runCount === 1 ? 'time' : 'times'}` : ''}`}</Text>
                  {!!active && <Text color="accentWarm">{runCopy(active)}</Text>}
                  <View style={styles.row}>
                    {active ? (
                      <Button
                        label="Open run"
                        size="sm"
                        variant="secondary"
                        onPress={() => go({ kind: 'run', runId: active.runId })}
                      />
                    ) : (
                      <Button
                        label="Run it"
                        size="sm"
                        disabled={!online || !supported}
                        onPress={() => start(workflow)}
                      />
                    )}
                    <Button
                      label="Edit"
                      size="sm"
                      variant="secondary"
                      onPress={() => go({ kind: 'build', workflow })}
                    />
                    <Button
                      label="Make a button"
                      size="sm"
                      variant="ghost"
                      onPress={() => onMake(workflow.id)}
                    />
                    <Button label="Delete" size="sm" variant="ghost" onPress={() => setDeleting(workflow)} />
                  </View>
                </Card>
              );
            })}
            {!!runs.length && <Text variant="headline">Recent runs</Text>}
            {runs.map((run) => (
              <Card key={run.runId}>
                <View style={styles.row}>
                  <Text variant="headline" style={styles.grow}>
                    {run.name}
                  </Text>
                  <Button
                    label="Open"
                    size="sm"
                    variant="ghost"
                    onPress={() => go({ kind: 'run', runId: run.runId })}
                  />
                </View>
                <Text
                  color={
                    run.status === 'failed' || run.status === 'unknown' ? 'statusDisconnected' : 'secondary'
                  }
                >
                  {runCopy(run)}
                </Text>
                {run.status === 'paused' && (
                  <Button
                    label="Continue"
                    size="sm"
                    disabled={!online}
                    onPress={() => void act(() => owner.resume(run.runId))}
                  />
                )}
                {inProgress(run) && run.status !== 'paused' && (
                  <Button
                    label="Stop"
                    size="sm"
                    variant="destructive"
                    disabled={!online}
                    onPress={() => void act(() => owner.stop(run.runId))}
                  />
                )}
                {waitingOnYou(run) && (
                  <Button
                    label="Answer in chat"
                    size="sm"
                    disabled={!online}
                    onPress={() => void openChat(run.turns[run.at]?.sessionId, run.steps[run.at]?.botId)}
                  />
                )}
              </Card>
            ))}
          </>
        )}
        {!!notice && <Text color="statusDisconnected">{notice}</Text>}
      </ScrollView>
      {inputFor && (
        <BaseSheet visible title={inputFor.name} onClose={() => setInputFor(undefined)}>
          <View style={styles.content}>
            <TextField
              value={input}
              onChangeText={setInput}
              multiline
              placeholder="Input for this workflow"
              accessibilityLabel="Workflow input"
            />
            <Button label="Run" disabled={!input.trim() || !online} onPress={() => start(inputFor, input)} />
          </View>
        </BaseSheet>
      )}
      <ConfirmSheet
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
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  content: { padding: 18, paddingBottom: 48, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  grow: { flex: 1, minWidth: 120 },
  answer: { marginTop: 12 },
  handoff: {
    width: 4,
    height: 18,
    borderRadius: 2,
    backgroundColor: '#8A8F98',
    opacity: 0.45,
    marginLeft: 23,
  },
  handoffLit: { backgroundColor: '#62B6F2', opacity: 1 },
});
