import { useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Button, Card, PressableScale, Text, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import type { BotCrestTone } from '@/lib/bot-avatar';
import {
  buildAnswer,
  questionHeading,
  type AgentQuestion,
  type QuestionAnswer,
  type QuestionDraft,
  type QuestionPrompt,
} from '@/lib/gateway/questions';
import { hexAlpha, LIT_INK } from '@/lib/stage/composer-light';

const MIN_TOUCH_TARGET = 44;
const BARE_GROUND = 'rgba(255,255,255,0.06)';
/** The share of the screen a docked card may take before it scrolls. */
const DOCK_HEIGHT_SHARE = 0.45;

/**
 * Where the card sits in a chat. A question can carry eight prompts of twelve
 * options, so it scrolls inside its own height instead of pushing the
 * transcript and composer off the screen.
 */
export function QuestionDock({ children }: { children: ReactNode }) {
  const { height } = useWindowDimensions();
  return (
    <ScrollView
      style={[styles.dock, { maxHeight: Math.round(height * DOCK_HEIGHT_SHARE) }]}
      keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

function emptyDraft(question: AgentQuestion): QuestionDraft {
  const draft: QuestionDraft = {};
  for (const prompt of question?.prompts ?? []) {
    draft[prompt.key] = { selected: [], typed: '' };
  }
  return draft;
}

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

/**
 * One agent question: a small form the run is waiting on. Nothing is selected
 * until the operator chooses; Submit stays disabled until `buildAnswer` can
 * turn the draft into a valid answer for every prompt. Decline is always there.
 */
export function QuestionCard({
  question,
  onAnswer,
  onDecline,
  bare,
}: {
  question: AgentQuestion;
  onAnswer: (answer: QuestionAnswer) => void | Promise<void>;
  onDecline: () => void | Promise<void>;
  /** Inside a card that already asks: no surface or title of its own, lit in the Bot's tone. */
  bare?: { tone: BotCrestTone };
}) {
  const tokens = useTokens();
  const [draft, setDraft] = useState<QuestionDraft>(() => emptyDraft(question));
  const [sending, setSending] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const sendingRef = useRef(false);
  const decliningRef = useRef(false);

  const answer = buildAnswer(question, draft);
  const mark = bare ? bare.tone.from : tokens.accent;

  const chooseOption = (prompt: QuestionPrompt, label: string) => {
    setDraft((previous) => {
      const entry = previous[prompt.key] ?? { selected: [], typed: '' };
      if (prompt.mode === 'single') {
        // A single choice is one answer: picking a label clears any typed text.
        return { ...previous, [prompt.key]: { selected: [label], typed: '' } };
      }
      const selected = entry.selected.includes(label)
        ? entry.selected.filter((value) => value !== label)
        : [...entry.selected, label];
      return { ...previous, [prompt.key]: { ...entry, selected } };
    });
  };

  const typeAnswer = (prompt: QuestionPrompt, text: string) => {
    setDraft((previous) => {
      const entry = previous[prompt.key] ?? { selected: [], typed: '' };
      if (prompt.mode === 'single') {
        // Typing a custom single answer clears the chosen option.
        return { ...previous, [prompt.key]: { selected: [], typed: text } };
      }
      return { ...previous, [prompt.key]: { ...entry, typed: text } };
    });
  };

  const submit = async (): Promise<void> => {
    const current = buildAnswer(question, draft);
    if (!current || sendingRef.current || decliningRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError(undefined);
    try {
      await onAnswer(current);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const decline = async (): Promise<void> => {
    if (decliningRef.current) return;
    decliningRef.current = true;
    setDeclining(true);
    setError(undefined);
    try {
      await onDecline();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      decliningRef.current = false;
      setDeclining(false);
    }
  };

  const heading = bare ? questionHeading(question) : undefined;
  const submitButton = (
    <Button
      label="Submit"
      {...(bare ? { colors: { fill: bare.tone.from, ink: LIT_INK } } : null)}
      onPress={submit}
      disabled={!answer || sending}
      busy={sending}
      style={[styles.action, bare && styles.bareAction]}
    />
  );
  const declineButton = (
    <Button
      label="Decline"
      variant="secondary"
      onPress={decline}
      busy={declining}
      style={[styles.action, bare && styles.bareAction, bare && styles.bareDecline]}
    />
  );

  const body = (
    <>
      {question.prompts.map((prompt) => {
        const entry = draft[prompt.key] ?? { selected: [], typed: '' };
        const customLabel = prompt.header
          ? `${prompt.header} — your answer`
          : `${prompt.text || prompt.key} — your answer`;
        return (
          <View key={prompt.key} style={styles.prompt}>
            {prompt.header ? (
              <Text variant="eyebrow" color="tertiary">
                {prompt.header}
              </Text>
            ) : null}
            {prompt.text && prompt.text !== heading ? (
              <Text variant="body" style={styles.promptText}>
                {prompt.text}
              </Text>
            ) : null}
            {prompt.mode !== 'text' ? (
              <View style={styles.options}>
                {prompt.options.map((option) => {
                  const selected = entry.selected.includes(option.label);
                  const multiple = prompt.mode === 'multiple';
                  return (
                    <PressableScale
                      key={option.label}
                      onPress={() => chooseOption(prompt, option.label)}
                      accessibilityRole={multiple ? 'checkbox' : 'radio'}
                      accessibilityState={{ checked: selected }}
                      accessibilityLabel={option.label}
                      style={[
                        styles.option,
                        bare
                          ? [
                              styles.bareOption,
                              {
                                backgroundColor: selected ? hexAlpha(bare.tone.from, 0.22) : BARE_GROUND,
                                borderColor: selected ? bare.tone.from : 'transparent',
                              },
                            ]
                          : {
                              backgroundColor: selected ? tokens.accentMuted : tokens.backgroundInset,
                              borderColor: selected ? tokens.accent : tokens.border,
                            },
                      ]}>
                      <View
                        style={[
                          multiple ? styles.checkbox : styles.radio,
                          {
                            borderColor: selected ? mark : tokens.borderStrong,
                            backgroundColor: bare
                              ? 'transparent'
                              : selected && multiple
                                ? tokens.accent
                                : tokens.backgroundInset,
                          },
                        ]}>
                        {selected && multiple ? (
                          <Text
                            variant="micro"
                            color="inverse"
                            style={[styles.checkMark, bare && { color: bare.tone.from }]}>
                            ✓
                          </Text>
                        ) : null}
                        {selected && !multiple ? (
                          <View style={[styles.radioDot, { backgroundColor: mark }]} />
                        ) : null}
                      </View>
                      <View style={styles.optionText}>
                        <Text variant="body" color={selected && !bare ? 'accent' : 'primary'}>
                          {option.label}
                        </Text>
                        {option.description && option.description !== option.label ? (
                          <Text variant="caption" color="secondary">
                            {option.description}
                          </Text>
                        ) : null}
                      </View>
                    </PressableScale>
                  );
                })}
              </View>
            ) : null}
            {prompt.mode === 'text' || prompt.allowCustom ? (
              <TextField
                value={entry.typed}
                onChangeText={(text) => typeAnswer(prompt, text)}
                placeholder={prompt.mode === 'text' ? 'Type your answer…' : 'Or type your own answer…'}
                multiline={prompt.mode === 'text'}
                editable={!sending}
                accessibilityLabel={customLabel}
                style={bare ? styles.bareField : undefined}
              />
            ) : null}
          </View>
        );
      })}
      {error ? (
        <Text variant="caption" color="statusDisconnected">
          {error}
        </Text>
      ) : null}
      <View style={styles.actions}>
        {bare ? submitButton : declineButton}
        {bare ? declineButton : submitButton}
      </View>
    </>
  );

  return bare ? (
    <View style={styles.card}>{body}</View>
  ) : (
    <Card variant="hero" padding={Spacing.three} style={styles.card}>
      <Text variant="headline" style={styles.title}>
        {question.title}
      </Text>
      {body}
    </Card>
  );
}

const styles = StyleSheet.create({
  dock: {
    flexGrow: 0,
    paddingHorizontal: Spacing.three,
    marginBottom: Spacing.two,
  },
  card: {
    gap: Spacing.two,
  },
  title: {
    flexShrink: 1,
  },
  prompt: {
    gap: Spacing.two,
  },
  promptText: {
    flexShrink: 1,
  },
  options: {
    gap: Spacing.one,
  },
  option: {
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three - 2,
    paddingVertical: Spacing.two,
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: Radius.full,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: Radius.full,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: Radius.xs,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkMark: {
    lineHeight: 14,
  },
  optionText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.two,
    marginTop: Spacing.one,
  },
  action: {
    flex: 1,
  },
  // The same width picked or not, so nothing shifts.
  bareOption: {
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  bareField: {
    backgroundColor: BARE_GROUND,
    borderRadius: 16,
  },
  bareAction: { height: 46, minHeight: 46, paddingVertical: 0, borderRadius: 16 },
  bareDecline: { backgroundColor: 'rgba(255,255,255,0.08)', borderColor: 'transparent' },
});
