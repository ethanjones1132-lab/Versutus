import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { BaseSheet, Icon, PressableScale, Text, TextField, type IconName } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import type { PublicBot } from '@/lib/gateway/bots';
import { routingFailureView } from '@/lib/gateway/run-failures';
import { botReportedRoutable } from '@/lib/gateway/roster-tap';
import type { DraftStep } from '@/lib/routines/edit-draft';

const CHECK: IconName = { ios: 'checkmark', android: 'check', web: 'check' };

function keepUnknown(_bot: PublicBot) {}

function reasonFor(bot: PublicBot): string | null {
  if (botReportedRoutable(bot)) return null;
  const issue = bot.routingIssue;
  if (issue === 'listen_key_missing' || issue === 'multiplex_disabled' || issue === 'default_key_refused') {
    return routingFailureView(issue).title;
  }
  return 'This Bot is not ready.';
}

/** Change one step's Bot and words. Closing without Done drops this copy. */
export function StepEditorSheet({
  visible,
  step,
  bots,
  loading,
  onClose,
  onDone,
  onRemove,
}: {
  visible: boolean;
  step: DraftStep;
  bots: readonly PublicBot[];
  loading: boolean;
  onClose: () => void;
  onDone: (step: DraftStep) => void;
  /** Absent for the only step, and for one not added yet. */
  onRemove?: () => void;
}) {
  const tokens = useTokens();
  const [prompt, setPrompt] = useState(step.prompt);
  const [botId, setBotId] = useState(step.botId);
  const [botName, setBotName] = useState(step.botName);
  const [backendId, setBackendId] = useState(step.backendId);
  const openId = useRef<string | null>(null);

  useEffect(() => {
    if (!visible) {
      openId.current = null;
      return;
    }
    if (openId.current === step.id) return;
    openId.current = step.id;
    setPrompt(step.prompt);
    setBotId(step.botId);
    setBotName(step.botName);
    setBackendId(step.backendId);
  }, [visible, step]);

  const ordered = useMemo(
    () => bots.slice().sort((left, right) => left.displayName.localeCompare(right.displayName)),
    [bots],
  );
  const selected = ordered.find((bot) => bot.id === botId);
  const blocked = selected ? !botReportedRoutable(selected) : false;
  const known = ordered.some((bot) => bot.id === botId);
  const canDone = Boolean(prompt.trim() && botId && !blocked);

  const choose = useCallback((bot: PublicBot) => {
    if (!botReportedRoutable(bot)) return;
    setBotId(bot.id);
    setBotName(bot.displayName);
    setBackendId(bot.backendId ?? undefined);
  }, []);

  function commit() {
    if (!canDone) return;
    onDone({
      id: step.id,
      prompt: prompt.trim(),
      botId,
      botName,
      ...(backendId ? { backendId } : {}),
    });
  }

  return (
    <BaseSheet
      visible={visible}
      title="Step"
      holdsDraft={prompt !== step.prompt || botId !== step.botId}
      onClose={onClose}
      footer={(
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Done"
          accessibilityState={{ disabled: !canDone }}
          disabled={!canDone}
          onPress={commit}
          style={[styles.done, { backgroundColor: canDone ? tokens.accent : 'rgba(255,255,255,0.075)' }]}>
          <Text color={canDone ? 'inverse' : 'tertiary'} style={styles.doneText}>Done</Text>
        </PressableScale>
      )}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <TextField
          value={prompt}
          onChangeText={setPrompt}
          placeholder="What should this step do?"
          accessibilityLabel="What this step does"
          multiline
          autoCapitalize="sentences"
          autoCorrect
        />
        <Text style={[styles.who, { color: tokens.textPrimary }]}>Who does it</Text>
        {loading && ordered.length === 0 ? (
          <Text color="secondary" style={styles.empty}>Loading Bots</Text>
        ) : null}
        {!loading && ordered.length === 0 && !botId ? (
          <Text color="secondary" style={styles.empty}>No Bots on this PC yet.</Text>
        ) : null}
        {botId && !known ? (
          <BotChoice
            botId={botId}
            name={botName || 'Bot'}
            selected
            reason={null}
            onChoose={keepUnknown}
          />
        ) : null}
        {ordered.map((bot) => (
          <BotChoice
            key={bot.id}
            botId={bot.id}
            name={bot.displayName}
            selected={bot.id === botId}
            reason={reasonFor(bot)}
            onChoose={choose}
            bot={bot}
          />
        ))}
        {onRemove ? (
          <PressableScale accessibilityRole="button" accessibilityLabel="Remove this step" onPress={onRemove} style={styles.remove}>
            <Text color="statusDisconnected" style={styles.removeText}>Remove this step</Text>
          </PressableScale>
        ) : null}
      </ScrollView>
    </BaseSheet>
  );
}

type BotChoiceProps = {
  botId: string;
  name: string;
  selected: boolean;
  reason: string | null;
  onChoose: (bot: PublicBot) => void;
  bot?: PublicBot;
};

function sameBotChoice(prev: BotChoiceProps, next: BotChoiceProps): boolean {
  return prev.botId === next.botId
    && prev.name === next.name
    && prev.selected === next.selected
    && prev.reason === next.reason
    && prev.onChoose === next.onChoose
    && prev.bot === next.bot;
}

const BotChoice = memo(function BotChoice({
  botId,
  name,
  selected,
  reason,
  onChoose,
  bot,
}: BotChoiceProps) {
  const tokens = useTokens();
  const blocked = reason !== null;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={reason ? `${name}. ${reason}` : name}
      accessibilityState={{ selected, disabled: blocked }}
      disabled={blocked}
      onPress={() => {
        if (bot) onChoose(bot);
      }}
      style={styles.bot}>
      <BotAvatar botId={botId} name={name} size={44} animated={false} />
      <View style={styles.copy}>
        <Text numberOfLines={1} color={blocked ? 'tertiary' : 'primary'} style={styles.name}>{name}</Text>
        {reason ? <Text color="secondary" style={styles.reason}>{reason}</Text> : null}
      </View>
      {selected && !blocked ? <Icon name={CHECK} size={18} color={tokens.accent} /> : null}
    </PressableScale>
  );
}, sameBotChoice);

const styles = StyleSheet.create({
  remove: { minHeight: 48, justifyContent: 'center', marginTop: 8 },
  removeText: { fontFamily: FontFamily.sans, fontSize: 16, lineHeight: 22 },
  body: {
    gap: 8,
    paddingBottom: 12,
  },
  who: {
    fontFamily: FontFamily.serif,
    fontSize: 22,
    lineHeight: 26,
    marginTop: 16,
  },
  empty: {
    flexGrow: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  bot: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  copy: {
    flexGrow: 1,
    flexShrink: 1,
  },
  name: {
    flexGrow: 1,
    fontSize: 16.5,
    lineHeight: 22,
  },
  reason: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
    marginTop: 2,
  },
  done: {
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: {
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 16,
    lineHeight: 20,
  },
});
