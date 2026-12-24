import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View, ScrollView } from 'react-native';
import { Icon, Text, TextField } from '@/components/ui';
import type { IconName } from '@/components/ui/Icon';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { haptics } from '@/lib/haptics';
import { createMessageId } from '@/lib/gateway/messages';
import { MAX_STEPS, type Workflow, type WorkflowStep } from '@/lib/gateway/workflow-model';
import type { PublicBot } from '@/lib/gateway/bots';
import { BotPick } from './bot-pick';
import { StepSpine } from './step-spine';
import { BigButton, field, fieldLines, FieldLabel, SHEET_PAD } from './tool-controls';
import { SheetFooter } from '@/components/ui/SheetFooter';

export type WorkflowBuilderProps = {
  bots: PublicBot[];
  workflows: Workflow[];
  initial?: Workflow;
  /** The default Bot, named on steps that do not pin one. */
  front?: PublicBot;
  onSave: (workflow: Workflow) => void | Promise<unknown>;
  /** Told whether anything differs from what the editor opened with. */
  onDirty?: (dirty: boolean) => void;
  /** Offered for a saved workflow. */
  onDelete?: () => void;
};

const icon = (ios: IconName['ios'], android: string): IconName => ({ ios, android, web: android });

/**
 * The step editor. A view rather than a sheet: WorkflowList owns the sheet and
 * the navigation between the list, this editor and a run's details.
 */
export function WorkflowBuilder({ bots, workflows, initial, front, onSave, onDelete, onDirty }: WorkflowBuilderProps) {
  const [id] = useState(() => initial?.id ?? createMessageId('workflow'));
  const [name, rename] = useState(initial?.name ?? '');
  const [steps, setSteps] = useState<WorkflowStep[]>(() =>
    initial?.steps.length
      ? initial.steps.map((step) => ({ ...step }))
      : [{ id: createMessageId('step'), prompt: '' }],
  );
  const [error, fail] = useState('');
  // The step whose move and remove controls show, and the one choosing its Bot.
  const [editing, edit] = useState(steps[0].id);
  const [picking, pick] = useState<string>();
  const first = bots.find((b) => b.id === (steps[0]?.botId ?? front?.id));
  const { tone } = useBotCrest(first?.id ?? front?.id ?? '', first?.displayName ?? front?.displayName);

  const fields = JSON.stringify([name, steps.map((step) => [step.prompt, step.botId ?? null])]);
  const [opened] = useState(fields);
  useEffect(() => onDirty?.(fields !== opened), [fields, opened, onDirty]);

  const trimmed = name.trim();
  const taken = workflows.some((w) => w.id !== id && w.name.trim().toLowerCase() === trimmed.toLowerCase());
  const emptyStep = steps.some((step) => !step.prompt.trim());
  const invalid = !trimmed || taken || steps.length < 1 || steps.length > MAX_STEPS || emptyStep;
  // What is still to fill in is the button's to say, not an error: nothing is wrong yet.
  const saveLabel = !trimmed
    ? 'Name it to save'
    : steps.length < 1
      ? 'Add a step to save'
      : emptyStep
        ? 'Say what each step does'
        : 'Save';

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

  const choices = [
    {
      id: '',
      displayName: 'Default Bot',
      stone: { id: front?.id ?? '', name: front?.displayName ?? 'Default Bot' },
    },
    ...bots,
  ];

  return (
    <>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.content}>
      <FieldLabel>Name</FieldLabel>
      <TextField
        value={name}
        onChangeText={rename}
        placeholder="Ship a change"
        accessibilityLabel="Workflow name"
        style={field}
      />
      {taken && <Text color="statusDisconnected">A workflow already has that name.</Text>}
      <Text variant="caption" color="secondary" style={styles.help}>
        Each Bot gets the answer from the step before it. Use {'{{input}}'} to ask for text before it starts. A Bot that asks a question in its answer passes it on.
      </Text>
      <StepSpine
        steps={steps.map((step, index) => {
          const bot = bots.find((item) => item.id === step.botId);
          const label = bot?.displayName ?? front?.displayName ?? 'Default Bot';
          return {
            key: step.id,
            botId: step.botId ?? front?.id ?? '',
            name: label,
            stone: {
              label: `Step ${index + 1} Bot: ${label}`,
              expanded: picking === step.id,
              onPress: () => {
                edit(step.id);
                pick(picking === step.id ? undefined : step.id);
              },
            },
            job: (
              <TextField
                value={step.prompt}
                onChangeText={(text) => promptAt(index, text)}
                onFocus={() => {
                  edit(step.id);
                  if (picking !== step.id) pick(undefined);
                }}
                placeholder="What should this Bot do?"
                accessibilityLabel={`Step ${index + 1} job`}
                multiline
                style={[fieldLines, styles.job]}
              />
            ),
            children: (
              <>
                {picking === step.id && (
                  <BotPick
                    bots={choices}
                    bleed={false}
                    selected={[step.botId ?? '']}
                    onPress={(botId) => {
                      botAt(index, botId || undefined);
                      pick(undefined);
                    }}
                  />
                )}
                {editing === step.id && steps.length > 1 && (
                  <View style={styles.tools}>
                    <IconButton
                      label="Move step up"
                      name={icon('arrow.up', 'arrow_upward')}
                      disabled={index === 0}
                      onPress={() => move(index, -1)}
                    />
                    <IconButton
                      label="Move step down"
                      name={icon('arrow.down', 'arrow_downward')}
                      disabled={index === steps.length - 1}
                      onPress={() => move(index, 1)}
                    />
                    <IconButton
                      label="Remove step"
                      name={icon('trash', 'delete')}
                      onPress={() => {
                        const rest = steps.filter((_, i) => i !== index);
                        setSteps(rest);
                        edit(rest[Math.min(index, rest.length - 1)].id);
                      }}
                    />
                  </View>
                )}
              </>
            ),
          };
        })}
      />
      <View style={styles.actions}>
        <BigButton
          label="Add a step"
          icon={icon('plus', 'add')}
          disabled={steps.length >= MAX_STEPS}
          onPress={() => {
            const added = { id: createMessageId('step'), prompt: '' };
            setSteps((list) => [...list, added]);
            edit(added.id);
          }}
        />
        {!!error && <Text color="statusDisconnected">{error}</Text>}
        {onDelete && <BigButton label="Delete workflow" variant="danger" onPress={onDelete} />}
      </View>
    </ScrollView>
    <SheetFooter>
      <BigButton label={saveLabel} tone={tone.from} disabled={invalid} onPress={submit} />
    </SheetFooter>
    </>
  );
}

function IconButton({
  label,
  name,
  disabled,
  onPress,
}: {
  label: string;
  name: IconName;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      style={[styles.iconButton, disabled && { opacity: 0.4 }]}
    >
      <Icon name={name} size={20} color="textSecondary" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: SHEET_PAD, paddingBottom: 8 },
  help: { marginTop: 8, marginBottom: 16, marginHorizontal: 2 },
  job: { marginTop: 4 },
  tools: { flexDirection: 'row', gap: 8, marginTop: 6 },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#ffffff0f',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: { marginTop: 18, gap: 10 },
});
