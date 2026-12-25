import { useState } from 'react';
import { Platform, ScrollView, Switch, View, StyleSheet, useWindowDimensions } from 'react-native';
import { BaseSheet, ConfirmSheet, Text, TextField } from '@/components/ui';
import { useRoutines } from '@/context/routines-provider';
import { useTools } from '@/context/tools-provider';
import { MOVED_LIST_COPY, visibleWorkflows } from '@/lib/routines/workflow-import';
import { useBotRoster } from '@/context/bot-roster-provider';
import { createTurnId } from '@/lib/gateway/client';
import {
  buttonIssue,
  symbols,
  NAME_MAX,
  stopsTheGate,
  unsettled,
  type ToolButton,
  type RunLocation,
} from '@/lib/tools/buttons';
import { shouldConfirm } from '@/lib/tools/key-actions';
import type { RunFolder } from '@/lib/terminal/typed-command';
import { FontFamily, Palette } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useBotHome } from '@/lib/gateway/bot-home-store';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { useGateway } from '@/context/gateway-provider';
import { PC_TONE } from '@/lib/tools/tones';
import { ButtonKey, icons } from './button-key';
import { BotPick } from './bot-pick';
import { useDiscardGuard } from './use-discard-guard';
import { BigButton, ChipRow, ChoiceChip, field, fieldLines, FieldLabel, Segments, SHEET_PAD } from './tool-controls';

export type Seed =
  | { kind: 'command'; command: string; name?: string; location?: RunLocation }
  | { kind: 'bot'; botId: string; name: string; prompt: string }
  | { kind: 'workflow'; name: string; workflowId: string };
export function AddFolder({
  picked,
  action = 'Add a folder',
}: {
  picked?: (folder: RunLocation) => void;
  /** What the button under the path says. */
  action?: string;
}) {
  const { changeFolders, connected } = useTools();
  const [path, set] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <TextField
        value={path}
        onChangeText={set}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={'Full folder path on the PC'}
        accessibilityLabel="Folder path"
        style={field}
      />
      {!!error && <Text color="statusDisconnected">{error}</Text>}
      <BigButton
        label={action}
        disabled={!path.trim() || !connected}
        busy={busy}
        onPress={async () => {
          wait(true);
          fail('');
          try {
            const f = await changeFolders(path.trim());
            if (f) picked?.(f);
            set('');
          } catch (e) {
            fail(e instanceof Error ? e.message : 'Couldn’t add that folder.');
          } finally {
            wait(false);
          }
        }}
      />
    </View>
  );
}
function Toggle({
  label,
  line,
  value,
  set,
  color,
}: {
  label: string;
  line?: string;
  value: boolean;
  set: (v: boolean) => void;
  color: string;
}) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Text>{label}</Text>
        {line ? (
          <Text variant="caption" color="secondary">
            {line}
          </Text>
        ) : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={set}
        trackColor={{ true: color, false: Palette.controlTrackOff }}
        thumbColor="#ffffff"
        // The web build colours an "on" thumb by its own prop.
        {...(Platform.OS === 'web' ? { activeThumbColor: '#ffffff' } : null)}
      />
    </View>
  );
}
const samePath = (path: string) => path.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
/** Agents often share one folder. Offer it once, as the entry already chosen when there is one. */
function placesFor(folders: RunFolder[], chosen?: RunLocation) {
  const places = new Map<string, RunFolder>();
  for (const f of folders) {
    const key = samePath(f.path);
    const mine = !!chosen && f.environmentId === chosen.environmentId && f.root === chosen.root;
    if (mine || !places.has(key)) places.set(key, f);
  }
  return [...places.values()];
}
const NAME_HINT = { command: 'Run tests', bot: 'Morning catch-up', workflow: 'Ship a change' };
export function ButtonSheet({ initial, onClose }: { initial?: Seed | ToolButton; onClose: () => void }) {
  const tools = useTools();
  const routines = useRoutines();
  const workflowChoices = visibleWorkflows(tools.workflows.workflows, new Set(routines.movedIds));
  const bots = useBotRoster().bots.filter((b) => b.routable);
  const { activeGateway } = useGateway();
  const { defaultId } = useBotHome(activeGateway?.id);
  const large = useWindowDimensions().fontScale >= 1.5;
  const [adding, add] = useState(false);
  const old =
    initial && 'id' in initial ? (tools.buttons.find((b) => b.id === initial.id) ?? initial) : undefined;
  const [id] = useState(() => old?.id ?? createTurnId());
  const [kind, choose] = useState<ToolButton['kind']>(
    initial?.kind ?? (tools.canRunCommands ? 'command' : 'bot'),
  );
  const [name, rename] = useState(initial?.name ?? '');
  const [command, type] = useState(initial?.kind === 'command' ? initial.command : '');
  const [selected, pick] = useState(initial?.kind === 'command' ? initial.location : undefined);
  const [prompt, write] = useState(initial?.kind === 'bot' ? initial.prompt : '');
  const [botId, bot] = useState(initial?.kind === 'bot' ? initial.botId : '');
  const [workflowId, workflow] = useState(initial?.kind === 'workflow' ? initial.workflowId : '');
  // The symbol follows the kind until one is picked; a saved button's is picked.
  const [pickedSymbol, icon] = useState(old?.symbol);
  const symbol = pickedSymbol ?? (kind === 'bot' ? 'spark' : kind === 'workflow' ? 'branch' : 'terminal');
  const [override, ask] = useState<boolean | undefined>(
    old?.askFirst || (old?.kind === 'command' && shouldConfirm(old.command, undefined))
      ? old.askFirst
      : undefined,
  );
  const [showLastLine, show] = useState(old?.showLastLine ?? false);
  const [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [removing, remove] = useState(false);
  const askFirst = kind === 'command' ? shouldConfirm(command, override) : (override ?? false);
  const common = {
    id,
    symbol,
    name: name.trim(),
    askFirst,
    showLastLine: kind === 'command' && showLastLine,
  };
  const places = placesFor(tools.folders, selected);
  const location = selected ?? (places.length === 1 ? places[0] : { environmentId: '', root: 0, label: '' });
  const draft: ToolButton =
    kind === 'command'
      ? {
          ...common,
          kind,
          command,
          location: { environmentId: location.environmentId, root: location.root, label: location.label },
        }
      : kind === 'bot'
        ? { ...common, kind, botId, prompt }
        : { ...common, kind, workflowId };
  // What leaving would lose: the button as it would save, and what was typed for the other kinds.
  // The place counts only once it is picked: the folders load after the sheet opens.
  const fields = JSON.stringify([
    { ...draft, location: undefined }, command, prompt, botId, workflowId, selected?.environmentId, selected?.root,
  ]);
  const [opened] = useState(fields);
  const guard = useDiscardGuard(fields !== opened);
  const exists =
    kind === 'command'
      ? tools.canRunCommands &&
        tools.folders.some((f) => f.environmentId === location.environmentId && f.root === location.root)
      : kind === 'bot'
        ? bots.some((b) => b.id === botId)
        : tools.workflows.workflows.some((w) => w.id === workflowId);
  const owner =
    kind === 'bot'
      ? (bots.find((b) => b.id === botId)?.displayName ?? 'Bot')
      : kind === 'workflow'
        ? 'Workflow'
        : 'PC';
  // The Bot that does the job lights the key and the sheet; the PC's own jobs are steel.
  const flow = kind === 'workflow' ? tools.workflows.workflows.find((w) => w.id === workflowId) : undefined;
  const stoneId =
    kind === 'bot'
      ? botId
      : flow
        ? (flow.steps[0]?.botId ?? resolveDefaultBot(defaultId, bots)?.id)
        : undefined;
  const stone = stoneId
    ? { id: stoneId, name: bots.find((b) => b.id === stoneId)?.displayName ?? stoneId }
    : undefined;
  const crest = useBotCrest(stone?.id ?? '', stone?.name);
  const tone = stone ? crest.tone : PC_TONE;
  const kinds: { key: ToolButton['kind']; label: string }[] = [
    ...(tools.canRunCommands ? [{ key: 'command' as const, label: 'Command' }] : []),
    ...(tools.canAsk
      ? [
          { key: 'bot' as const, label: 'Bot job' },
          { key: 'workflow' as const, label: 'Workflow' },
        ]
      : []),
  ];
  const chosenFolder = tools.folders.find(
    (f) => f.environmentId === location.environmentId && f.root === location.root,
  );
  const issue = buttonIssue(draft);
  const index = tools.buttons.findIndex((b) => b.id === id);
  async function save(work: () => Promise<boolean>, close = true) {
    wait(true);
    fail('');
    try {
      if (await work()) {
        if (close) onClose();
      } else fail('Couldn’t save on this phone. Your changes are still here.');
    } catch {
      fail('Couldn’t save on this phone. Try again.');
    } finally {
      wait(false);
    }
  }
  return (
    <BaseSheet
      visible
      flush
      title={old ? 'Edit button' : 'New button'}
      tone={tone}
      holdsDraft={fields !== opened}
      onClose={() => guard.leave(onClose)}
      footer={
        <BigButton
          label={old ? 'Save' : 'Add to your buttons'}
          tone={tone.from}
          busy={busy}
          disabled={!exists || !!issue || unsettled(old?.last)}
          onPress={() => void save(() => tools.save(draft))}
        />
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.stack}>
        <View style={styles.preview}>
          <ButtonKey button={draft} owner={owner} stone={stone} line={null} />
        </View>
        <Segments options={kinds} selected={kind} onSelect={choose} />
        <FieldLabel>Name</FieldLabel>
        <TextField
          value={name}
          accessibilityLabel="Button name"
          placeholder={NAME_HINT[kind]}
          onChangeText={(v) => rename(v.slice(0, NAME_MAX))}
          style={field}
        />
        {kind === 'command' ? (
          <>
            <FieldLabel>Command</FieldLabel>
            <TextField
              value={command}
              onChangeText={type}
              placeholder="npm test"
              accessibilityLabel="Command"
              autoCorrect={false}
              autoCapitalize="none"
              multiline
              style={[fieldLines, styles.mono]}
            />
            {stopsTheGate(command) && (
              <Text color="statusDisconnected">
                A button can’t stop or restart the Gate. You could lose your connection.
              </Text>
            )}
            <FieldLabel>Runs in</FieldLabel>
            <ChipRow radios>
              {places.map((f) => (
                <ChoiceChip
                  key={f.environmentId + ':' + f.root}
                  role="radio"
                  tone={tone.from}
                  label={f.label}
                  accessibilityLabel={f.label + ', ' + f.path}
                  selected={f === chosenFolder}
                  onPress={() => pick(f)}
                />
              ))}
              {tools.supportsFolders && (
                <ChoiceChip tone={tone.from} label="Add a folder" selected={adding} onPress={() => add(!adding)} />
              )}
            </ChipRow>
            {(chosenFolder || places.length > 1) && (
              <Text variant="caption" color="secondary" style={styles.path}>
                {chosenFolder?.path ?? 'Pick where it runs.'}
              </Text>
            )}
            {!!tools.folderError && <Text color="statusDisconnected">{tools.folderError}</Text>}
            {tools.supportsFolders && adding && (
              <AddFolder
                action="Add this folder"
                picked={(f) => {
                  pick(f);
                  add(false);
                }}
              />
            )}
          </>
        ) : kind === 'bot' ? (
          <>
            <FieldLabel>The job</FieldLabel>
            <TextField
              value={prompt}
              onChangeText={write}
              accessibilityLabel="The job"
              placeholder="Sort my inbox and tell me who needs a reply"
              multiline
              style={fieldLines}
            />
            <FieldLabel>Who does it</FieldLabel>
            <BotPick bots={bots} selected={[botId]} onPress={bot} />
          </>
        ) : (
          <>
            <FieldLabel>Which workflow</FieldLabel>
            {tools.workflows.workflows.length === 0 ? (
              <Text color="secondary">Make a workflow in Tools first.</Text>
            ) : workflowChoices.length === 0 ? (
              <Text color="secondary">{MOVED_LIST_COPY}</Text>
            ) : (
              <ChipRow radios>
                {workflowChoices.map((w) => (
                  <ChoiceChip
                    key={w.id}
                    role="radio"
                    tone={tone.from}
                    label={w.name}
                    selected={w.id === workflowId}
                    onPress={() => workflow(w.id)}
                  />
                ))}
              </ChipRow>
            )}
          </>
        )}
        <FieldLabel>Symbol</FieldLabel>
        <ChipRow>
          {symbols.map((s) => (
            <ChoiceChip
              key={s}
              label={s}
              icon={icons[s]}
              tone={tone.from}
              selected={s === symbol}
              onPress={() => icon(s)}
            />
          ))}
        </ChipRow>
        <Toggle
          label="Ask me first"
          line="A second tap before it runs"
          value={askFirst}
          set={ask}
          color={tone.from}
        />
        {kind === 'command' && (
          <Toggle label="Show the last line" value={showLastLine} set={show} color={tone.from} />
        )}
        {!!error && <Text color="statusDisconnected">{error}</Text>}
        {unsettled(old?.last) && <Text color="secondary">Stop this run before changing the job.</Text>}
        {old && (
          <View style={styles.actions}>
              <View style={[styles.pair, large && styles.stacked]}>
                <BigButton
                  label="Move earlier"
                  grow={!large}
                  disabled={index <= 0 || busy}
                  onPress={() => void save(() => tools.move(id, -1), false)}
                />
                <BigButton
                  label="Move later"
                  grow={!large}
                  disabled={index >= tools.buttons.length - 1 || busy}
                  onPress={() => void save(() => tools.move(id, 1), false)}
                />
              </View>
              <BigButton
                label="Remove button"
                variant="danger"
                disabled={busy || unsettled(old.last)}
                onPress={() => remove(true)}
              />
          </View>
        )}
        {old && (
          <ConfirmSheet quiet
            visible={removing}
            title="Remove button?"
            message={old.name + ' will be removed from this phone.'}
            confirmLabel="Remove"
            danger
            onCancel={() => remove(false)}
            onConfirm={() => {
              remove(false);
              void save(() => tools.remove(id));
            }}
          />
        )}
      </ScrollView>
      {guard.sheet}
    </BaseSheet>
  );
}
const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  stack: { paddingHorizontal: SHEET_PAD, paddingBottom: 8 },
  preview: { width: 122, alignSelf: 'center', marginBottom: 20 },
  mono: { fontFamily: FontFamily.monoRegular },
  path: { marginTop: 6, marginHorizontal: 2 },
  row: { flexDirection: 'row', minHeight: 52, alignItems: 'center', gap: 12, marginTop: 12 },
  actions: { marginTop: 16, gap: 10 },
  pair: { flexDirection: 'row', gap: 10 },
  stacked: { flexDirection: 'column' },
});
