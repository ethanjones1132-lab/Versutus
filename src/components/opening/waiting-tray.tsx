import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { QuestionCard } from '@/components/chat/question-card';
import { Icon, PressableScale, Text } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { inlineOptions, type WaitingItem } from '@/lib/activity/bot-state';
import { approvalClassLabel, refusalMessage } from '@/lib/gateway/approvals';
import type { QuestionAnswer } from '@/lib/gateway/questions';
import { haptics } from '@/lib/haptics';
import { orbGlyphIsDark } from '@/lib/stage/composer-light';
import { BRAND_TONE } from '@/lib/stage/lamp';

export type WaitingTrayProps = {
  /** Oldest first; the tray shows the first and counts the rest. */
  items: readonly WaitingItem[];
  nameOf: (botId: string) => string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The most an opened question may take; past it, it scrolls. */
  maxHeight: number;
  onAnswer: (questionId: string, answer: QuestionAnswer) => Promise<void>;
  onDecline: (questionId: string) => Promise<void>;
  onDecide: (approvalId: string, decision: 'approve' | 'deny') => Promise<void>;
};

/** What is waiting on you, over the composer. A short question is answered here. */
export function WaitingTray(props: WaitingTrayProps) {
  const [item, ...after] = props.items;
  if (!item) return null;
  // Keyed, so one question's error or half-made answer never sits under the next.
  return <Tray key={`${item.kind}:${item.id}`} {...props} item={item} after={after.length} />;
}

function Tray({
  item,
  after,
  nameOf,
  open,
  onOpenChange,
  maxHeight,
  onAnswer,
  onDecline,
  onDecide,
}: WaitingTrayProps & { item: WaitingItem; after: number }) {
  const tokens = useTokens();
  const crest = useBotCrest(item.botId ?? '');
  const tone = item.botId ? crest.tone : BRAND_TONE;
  const [whole, setWhole] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const send = async (act: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    void haptics.selection();
    try {
      await act();
    } catch (caught) {
      if (mounted.current) setError(refusalMessage(caught));
    } finally {
      sending.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const who = (item.botId && (nameOf(item.botId) ?? item.botId)) || 'An agent';
  // "on you" goes when others wait, so the line stays on one row.
  const line = after > 0 ? `${who} is waiting, ${after} more after` : `${who} is waiting on you`;
  const options = item.kind === 'question' ? inlineOptions(item.question) : null;
  const key = item.kind === 'question' ? item.question.prompts[0]?.key : undefined;
  const card = item.kind === 'question' && (whole || !options);

  const choice = (label: string, first: boolean, act: () => Promise<void>) => (
    <PressableScale
      key={label}
      onPress={() => void send(act)}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy }}
      style={[
        styles.option,
        { backgroundColor: first ? tone.from : tokens.backgroundRaised, borderColor: first ? tone.from : tokens.border },
        busy ? styles.busy : null,
      ]}>
      <Text
        variant="callout"
        style={[styles.optionText, { color: first && orbGlyphIsDark(tone) ? tokens.textInverse : tokens.textPrimary }]}>
        {label}
      </Text>
    </PressableScale>
  );

  return (
    <View style={[styles.tray, { backgroundColor: tokens.backgroundElevated, borderColor: tokens.border }]}>
      <PressableScale
        onPress={() => {
          void haptics.selection();
          onOpenChange(!open);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${line}. ${item.text}`}
        accessibilityState={{ expanded: open }}
        style={styles.head}>
        <View
          style={[
            styles.dot,
            { backgroundColor: tokens.statusConnecting, boxShadow: `0px 0px 10px 1px ${tokens.statusConnecting}` },
          ]}
        />
        <View style={styles.words}>
          <Text variant="caption" style={[styles.line, { color: tokens.statusConnecting }]} numberOfLines={2}>
            {line}
          </Text>
          {card && open ? null : (
            <Text variant="callout" numberOfLines={open ? undefined : 1}>
              {item.text}
            </Text>
          )}
        </View>
        <Icon
          name={
            open
              ? { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
              : { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' }
          }
          size={20}
          color="textSecondary"
        />
      </PressableScale>

      {open ? (
        <ScrollView style={{ maxHeight }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {item.kind === 'question' && card ? (
            <QuestionCard
              question={item.question}
              onAnswer={(answer) => onAnswer(item.id, answer)}
              onDecline={() => onDecline(item.id)}
            />
          ) : item.kind === 'question' ? (
            <>
              <View style={styles.options}>
                {options?.map((option, index) =>
                  choice(option.label, index === 0, () => onAnswer(item.id, { [key ?? '']: option.label })),
                )}
              </View>
              <PressableScale
                onPress={() => setWhole(true)}
                accessibilityRole="button"
                accessibilityLabel="More ways to answer"
                style={styles.more}>
                <Text variant="caption" color="secondary">
                  More ways to answer
                </Text>
              </PressableScale>
            </>
          ) : (
            <>
              <Text variant="caption" color="secondary">
                {[approvalClassLabel(item.approval.cls), item.approval.operation].filter(Boolean).join(' · ')}
              </Text>
              <View style={styles.options}>
                {choice('Approve', true, () => onDecide(item.id, 'approve'))}
                {choice('Deny', false, () => onDecide(item.id, 'deny'))}
              </View>
            </>
          )}
          {error ? (
            <View accessibilityLiveRegion="polite">
              <Text variant="caption" style={{ color: tokens.statusDisconnected }}>
                {error}
              </Text>
            </View>
          ) : null}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tray: {
    marginHorizontal: Spacing.three,
    marginBottom: 9,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 58,
    gap: 12,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 1,
  },
  dot: { width: 9, height: 9, borderRadius: 5 },
  words: { flex: 1, minWidth: 0, gap: 1 },
  // Small enough that who is waiting and how many more stay on one line at 360 dp.
  line: { fontSize: 12, lineHeight: 16 },
  body: { gap: Spacing.two + 2, paddingHorizontal: Spacing.three, paddingBottom: Spacing.three - 2 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  option: {
    flexGrow: 1,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  optionText: { textAlign: 'center' },
  busy: { opacity: 0.55 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.full },
});
