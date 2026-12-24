import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { VersutusMark } from '@/components/brand/versutus-mark';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { BaseSheet, Button, PressableScale, Text, TextField } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { haptics } from '@/lib/haptics';
import { hexAlpha, LIT_INK } from '@/lib/stage/composer-light';

export function ApprovalSheet({
  visible,
  runId,
  prompt,
  command,
  summary,
  file,
  bot,
  gatewayName,
  onApprove,
  onDeny,
}: {
  visible: boolean;
  runId?: string;
  prompt?: string;
  /** The command to be run, when the request carries one. */
  command?: string;
  /** The gateway's one line on what the request does. */
  summary?: string;
  /** The file it touches, when the request names one. */
  file?: string;
  /** The Bot that asks. */
  bot?: { id: string; name: string };
  gatewayName?: string;
  onApprove: (feedback?: string) => void;
  onDeny: (feedback?: string) => void;
}) {
  const tokens = useTokens();
  const crest = useBotCrest(bot?.id ?? '', bot?.name);
  const tone = bot ? crest.tone : undefined;
  const [feedback, setFeedback] = useState('');
  const [noting, setNoting] = useState(false);
  // What was asked is kept through the exit, when the request is already gone.
  const [held, setHeld] = useState({ runId, prompt, command, summary, file });
  if (
    runId &&
    (runId !== held.runId ||
      prompt !== held.prompt ||
      command !== held.command ||
      summary !== held.summary ||
      file !== held.file)
  ) {
    if (runId !== held.runId) {
      setFeedback('');
      setNoting(false);
    }
    setHeld({ runId, prompt, command, summary, file });
  }

  const open = visible && !!runId;
  // One request, one decision: a second tap lands before the sheet has left.
  const decided = useRef(false);
  useEffect(() => {
    if (open) decided.current = false;
  }, [open, runId]);

  const shown = runId ? { runId, prompt, command, summary, file } : held;
  if (!shown.runId) return null;
  const shownCommand = shown.command;

  const decide = async (act: (note?: string) => void, haptic?: () => Promise<unknown>) => {
    if (decided.current) return;
    decided.current = true;
    await haptic?.();
    act(feedback.trim() || undefined);
  };

  const who = bot?.name ?? 'Your agent';

  return (
    <BaseSheet
      visible={open}
      title={shownCommand ? `${who} wants to run this on your PC` : `${who} needs your OK`}
      tone={tone}
      hero={bot ? <BotAvatar botId={bot.id} name={bot.name} size={96} wake /> : <VersutusMark size={96} />}
      onClose={() => void decide(onDeny)}
      closeLabel="Deny"
      footer={
        <View style={styles.pair}>
          <Button
            label="Deny"
            variant="secondary"
            onPress={() => decide(onDeny, haptics.warning)}
            style={styles.half}
          />
          <Button
            label="Approve"
            colors={tone ? { fill: tone.from, ink: LIT_INK } : undefined}
            onPress={() => decide(onApprove, haptics.success)}
            style={styles.half}
          />
        </View>
      }>
      <ScrollView
        style={styles.body}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}>
        <View style={[styles.request, { backgroundColor: hexAlpha(tokens.background, 0.45) }]}>
          <ScrollView style={styles.requestScroll} nestedScrollEnabled>
            {shownCommand ? (
              <Text variant="mono" selectable>
                {shownCommand}
              </Text>
            ) : (
              <>
                <Text variant="body" selectable>
                  {shown.summary ?? 'The agent is requesting permission to proceed.'}
                </Text>
                {shown.file ? (
                  <Text variant="callout" color="secondary" selectable>
                    {shown.file}
                  </Text>
                ) : null}
              </>
            )}
          </ScrollView>
          {!shownCommand && shown.prompt ? (
            <Text variant="callout" color="secondary" numberOfLines={2}>
              {`You asked: ${shown.prompt}`}
            </Text>
          ) : null}
          {gatewayName ? (
            <Text variant="caption" color="tertiary">
              On {gatewayName}
            </Text>
          ) : null}
        </View>

        {noting ? (
          <TextField
            value={feedback}
            onChangeText={setFeedback}
            placeholder="Why this is safe, or what to change…"
            multiline
            // Prose — keep the platform typing defaults; the kit's form
            // defaults (none / no autocorrect) are for URLs and tokens.
            autoCapitalize="sentences"
            autoCorrect={true}
            accessibilityLabel="Approval feedback"
            style={styles.input}
          />
        ) : (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Add a note"
            onPress={() => setNoting(true)}
            style={styles.addNote}>
            <Text variant="callout" color="secondary">
              Add a note
            </Text>
          </PressableScale>
        )}
      </ScrollView>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  // The request gives way so Deny and Approve stay whole.
  body: { flexGrow: 0, flexShrink: 1 },
  scroll: { gap: Spacing.two, paddingTop: Spacing.two },
  request: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 15, gap: 8 },
  requestScroll: { maxHeight: 180, flexGrow: 0 },
  addNote: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 64, maxHeight: 120 },
  pair: { flexDirection: 'row', gap: 10 },
  half: { flex: 1, minHeight: 54, borderRadius: 27 },
});
