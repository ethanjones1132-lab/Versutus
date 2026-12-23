import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Card, Chip, Text, TextField } from '@/components/ui';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { createMessageId } from '@/lib/gateway/messages';
import { MAX_STEPS, type Workflow, type WorkflowStep } from '@/lib/gateway/workflow-model';
import type { PublicBot } from '@/lib/gateway/bots';

export type WorkflowBuilderProps = {
  bots: PublicBot[];
  workflows: Workflow[];
  initial?: Workflow;
  /** The default Bot, named on steps that do not pin one. */
  front?: PublicBot;
  onSave: (workflow: Workflow) => void | Promise<unknown>;
  onClose: () => void;
};

/**
 * The step editor. A view rather than a sheet: WorkflowList owns the sheet and
 * the navigation between the list, this editor and a run's details.
 */
export function WorkflowBuilder({ bots, workflows, initial, front, onSave, onClose }: WorkflowBuilderProps) {
  const [id] = useState(() => initial?.id ?? createMessageId('workflow'));
  const [name, rename] = useState(initial?.name ?? '');
  const [steps, setSteps] = useState<WorkflowStep[]>(() =>
    initial?.steps.length
      ? initial.steps.map((step) => ({ ...step }))
      : [{ id: createMessageId('step'), prompt: '' }],
  );
  const [error, fail] = useState('');

  const trimmed = name.trim();
  const taken = workflows.some((w) => w.id !== id && w.name.trim().toLowerCase() === trimmed.toLowerCase());
  const emptyStep = steps.some((step) => !step.prompt.trim());
  const invalid = !trimmed || taken || steps.length < 1 || steps.length > MAX_STEPS || emptyStep;
  const issue = taken
    ? 'A workflow already has that name.'
    : !trimmed
      ? 'Give the workflow a name.'
      : steps.length < 1
        ? 'Add a step.'
        : emptyStep
          ? 'Say what each step should do.'
          : undefined;

  const move = (index: number, by: number) =>
    setSteps((list) => {
      const next = index + by;
      if (next < 0 || next >= list.length) return list;
      const copy = [...list];
      [copy[index], copy[next]] = [copy[next], copy[index]];
      return copy;
    });
  const promptAt = (index: number, text: string) =>
    setSteps((list) => list.map((step, i) => (i === index ? { ...step, prompt: text } : step)));
  const botAt = (index: number, botId?: string) =>
    setSteps((list) =>
      list.map((step, i) =>
        i === index ? (botId ? { ...step, botId } : { id: step.id, prompt: step.prompt }) : step,
      ),
    );

  function submit() {
    if (invalid) return;
    fail('');
    const draft: Workflow = {
      id,
      name: trimmed,
      steps: steps.map((step) => ({ ...step, prompt: step.prompt.trim() })),
    };
    try {
      const outcome = onSave(draft);
      if (outcome && typeof (outcome as Promise<unknown>).catch === 'function') {
        void Promise.resolve(outcome).catch((e) =>
          fail(e instanceof Error ? e.message : 'Could not save this workflow.'),
        );
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not save this workflow.');
    }
  }

  return (
    <View style={styles.stack}>
      <TextField
        value={name}
        onChangeText={rename}
        placeholder="Workflow name"
        accessibilityLabel="Workflow name"
      />
      {!!issue && <Text color="statusDisconnected">{issue}</Text>}
      <Text variant="headline">{`Steps (${steps.length}/${MAX_STEPS})`}</Text>
      <Text color="secondary">
        Each Bot gets the answer from the step before it. Use {'{{input}}'} to ask for text before it starts.
      </Text>
      {steps.map((step, index) => {
        const bot = bots.find((item) => item.id === step.botId);
        const label = bot?.displayName ?? front?.displayName ?? 'Default Bot';
        return (
          <View key={step.id}>
            <Card>
              <View style={styles.head}>
                <BotAvatar botId={step.botId ?? front?.id ?? ''} name={label} size={44} animated={false} />
                <Text variant="headline" style={styles.grow}>{`Step ${index + 1} · ${label}`}</Text>
              </View>
              {steps.length > 1 && (
                <View style={styles.head}>
                  <Button
                    label="Up"
                    size="sm"
                    variant="ghost"
                    disabled={index === 0}
                    onPress={() => move(index, -1)}
                  />
                  <Button
                    label="Down"
                    size="sm"
                    variant="ghost"
                    disabled={index === steps.length - 1}
                    onPress={() => move(index, 1)}
                  />
                  <Button
                    label="Remove step"
                    size="sm"
                    variant="ghost"
                    onPress={() => setSteps((list) => list.filter((_, i) => i !== index))}
                  />
                </View>
              )}
              <TextField
                value={step.prompt}
                onChangeText={(text) => promptAt(index, text)}
                placeholder="What should this Bot do?"
                accessibilityLabel={`Step ${index + 1} job`}
                multiline
              />
              <View style={styles.wrap}>
                <Chip
                  label="Default Bot"
                  selected={!step.botId}
                  style={styles.chip}
                  onPress={() => botAt(index, undefined)}
                />
                {bots.map((item) => (
                  <Chip
                    key={item.id}
                    label={item.displayName}
                    selected={step.botId === item.id}
                    style={styles.chip}
                    onPress={() => botAt(index, item.id)}
                  />
                ))}
              </View>
            </Card>
            {index < steps.length - 1 && <View style={styles.handoff} />}
          </View>
        );
      })}
      <View style={styles.wrap}>
        <Button
          label="Add step"
          variant="secondary"
          disabled={steps.length >= MAX_STEPS}
          onPress={() => setSteps((list) => [...list, { id: createMessageId('step'), prompt: '' }])}
        />
        <Button label="Cancel" variant="ghost" onPress={onClose} />
      </View>
      {!!error && <Text color="statusDisconnected">{error}</Text>}
      <Button label="Save" disabled={invalid} onPress={submit} />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 14, paddingBottom: 28 },
  head: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  grow: { flex: 1, minWidth: 120 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44 },
  handoff: {
    width: 4,
    height: 18,
    borderRadius: 2,
    backgroundColor: '#62B6F2',
    opacity: 0.45,
    marginLeft: 22,
  },
});
