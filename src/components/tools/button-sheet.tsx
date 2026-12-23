import { useState } from 'react';
import { Pressable, ScrollView, Switch, View, StyleSheet } from 'react-native';
import { BaseSheet, Button, Chip, ConfirmSheet, Icon, Text, TextField } from '@/components/ui';
import { useTools } from '@/context/tools-provider';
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
import { ButtonKey, icons } from './button-key';

export type Seed =
  | { kind: 'command'; command: string; name?: string; location?: RunLocation }
  | { kind: 'bot'; botId: string; name: string; prompt: string }
  | { kind: 'workflow'; name: string; workflowId: string };
export function AddFolder({ picked }: { picked?: (folder: RunLocation) => void }) {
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
      />
      {!!error && <Text color="statusDisconnected">{error}</Text>}
      <Button
        label="Add a folder"
        variant="secondary"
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
function Toggle({ label, value, set }: { label: string; value: boolean; set: (v: boolean) => void }) {
  return (
    <View style={styles.row}>
      <Text style={{ flex: 1 }}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} onValueChange={set} />
    </View>
  );
}
export function ButtonSheet({ initial, onClose }: { initial?: Seed | ToolButton; onClose: () => void }) {
  const tools = useTools();
  const bots = useBotRoster().bots.filter((b) => b.routable);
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
  const [symbol, icon] = useState(
    old?.symbol ?? (kind === 'bot' ? 'spark' : kind === 'workflow' ? 'branch' : 'terminal'),
  );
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
  const location = selected ?? { environmentId: '', root: 0, label: '' };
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
    <BaseSheet visible title={old ? 'Edit button' : 'New button'} onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.stack}>
        <View style={{ width: 128, alignSelf: 'center' }}>
          <ButtonKey button={draft} owner={owner} line={null} />
        </View>
        <View style={styles.wrap}>
          {tools.canRunCommands && (
            <Chip label="Command" selected={kind === 'command'} onPress={() => choose('command')} />
          )}
          {tools.canAsk && (
            <>
              <Chip label="Bot job" selected={kind === 'bot'} onPress={() => choose('bot')} />
              <Chip label="Workflow" selected={kind === 'workflow'} onPress={() => choose('workflow')} />
            </>
          )}
        </View>
        <TextField
          value={name}
          accessibilityLabel="Button name"
          placeholder="Button name"
          onChangeText={(v) => rename(v.slice(0, NAME_MAX))}
        />
        {kind === 'command' ? (
          <>
            <TextField
              value={command}
              onChangeText={type}
              placeholder="Command"
              accessibilityLabel="Command"
              autoCorrect={false}
              autoCapitalize="none"
              multiline
            />
            {stopsTheGate(command) && (
              <Text color="statusDisconnected">
                A button can’t stop or restart the Gate. You could lose your connection.
              </Text>
            )}
            <Text variant="headline">Runs in</Text>
            {tools.folders.map((f) => (
              <Pressable
                key={f.environmentId + ':' + f.root}
                accessibilityRole="radio"
                accessibilityState={{
                  checked: f.environmentId === location.environmentId && f.root === location.root,
                }}
                onPress={() => pick(f)}
                style={styles.choice}
              >
                <Text
                  color={
                    f.environmentId === location.environmentId && f.root === location.root
                      ? 'accent'
                      : 'primary'
                  }
                >
                  {f.environmentId === location.environmentId && f.root === location.root ? '✓  ' : ''}
                  {f.label}
                </Text>
                <Text variant="caption" color="secondary">
                  {f.path}
                </Text>
              </Pressable>
            ))}
            {!!tools.folderError && <Text color="statusDisconnected">{tools.folderError}</Text>}
            {tools.supportsFolders && <AddFolder picked={pick} />}
          </>
        ) : kind === 'bot' ? (
          <>
            <View style={styles.wrap}>
              {bots.map((b) => (
                <Chip key={b.id} label={b.displayName} selected={b.id === botId} onPress={() => bot(b.id)} />
              ))}
            </View>
            <TextField
              value={prompt}
              onChangeText={write}
              accessibilityLabel="Bot job"
              placeholder="What should this Bot do?"
              multiline
            />
          </>
        ) : (
          <View style={styles.wrap}>
            {tools.workflows.workflows.length === 0 ? (
              <Text color="secondary">Make a workflow in Tools first.</Text>
            ) : (
              tools.workflows.workflows.map((w) => (
                <Chip
                  key={w.id}
                  label={w.name}
                  selected={w.id === workflowId}
                  onPress={() => workflow(w.id)}
                />
              ))
            )}
          </View>
        )}
        {kind !== 'bot' && (
          <View style={styles.wrap}>
            {symbols.map((s) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={s}
                accessibilityState={{ selected: s === symbol }}
                key={s}
                onPress={() => icon(s)}
                style={[styles.icon, s === symbol && { backgroundColor: '#5646d0' }]}
              >
                <Icon name={icons[s]} />
              </Pressable>
            ))}
          </View>
        )}
        <Toggle label="Ask me first" value={askFirst} set={ask} />
        {kind === 'command' && <Toggle label="Show the last line" value={showLastLine} set={show} />}
        {!!error && <Text color="statusDisconnected">{error}</Text>}
        {unsettled(old?.last) && <Text color="secondary">Stop this run before changing the job.</Text>}
        <Button
          label="Save"
          busy={busy}
          disabled={!exists || !!issue || unsettled(old?.last)}
          onPress={() => void save(() => tools.save(draft))}
        />
        {old && (
          <>
            <View style={styles.wrap}>
              <Button
                variant="secondary"
                label="Move earlier"
                disabled={index <= 0 || busy}
                onPress={() => void save(() => tools.move(id, -1), false)}
              />
              <Button
                variant="secondary"
                label="Move later"
                disabled={index >= tools.buttons.length - 1 || busy}
                onPress={() => void save(() => tools.move(id, 1), false)}
              />
            </View>
            <Button
              variant="ghost"
              label="Remove"
              disabled={busy || unsettled(old.last)}
              onPress={() => remove(true)}
            />
            <ConfirmSheet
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
          </>
        )}
      </ScrollView>
    </BaseSheet>
  );
}
const styles = StyleSheet.create({
  stack: { gap: 14, paddingBottom: 28 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', minHeight: 48, alignItems: 'center' },
  choice: { minHeight: 50, gap: 2 },
  icon: { width: 44, height: 44, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
