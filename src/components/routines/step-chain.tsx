import { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { Text } from '@/components/ui';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { plainWords } from '@/lib/routines/day-words';
import { hexAlpha } from '@/lib/stage/composer-light';

export type ChainStep = {
  id: string;
  botId: string;
  botName: string;
  prompt: string;
  status?: 'waiting' | 'running' | 'done' | 'failed' | 'stopped';
  text?: string;
  error?: string;
  mark?: string;
};

/** Past this a prompt opens folded, so the results under it stay in reach. */
const LONG_PROMPT = 280;
const FOLDED_LINES = 6;

type StepRowProps = {
  step: ChainStep;
  last: boolean;
};

function sameStep(prev: StepRowProps, next: StepRowProps): boolean {
  const left = prev.step;
  const right = next.step;
  return prev.last === next.last
    && left.id === right.id
    && left.botId === right.botId
    && left.botName === right.botName
    && left.prompt === right.prompt
    && left.status === right.status
    && left.text === right.text
    && left.error === right.error
    && left.mark === right.mark;
}

function Caret({ color }: { color: string }) {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.value = reduced ? 1 : withRepeat(withTiming(0.35, { duration: 700 }), -1, true);
  }, [opacity, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[styles.caret, { backgroundColor: color }, style]} />;
}

function StepRow({ step, last }: StepRowProps) {
  const tokens = useTokens();
  const crest = useBotCrest(step.botId, step.botName);
  const [open, setOpen] = useState(false);
  const long = step.prompt.length > LONG_PROMPT || step.prompt.split('\n').length > FOLDED_LINES;
  const waiting = step.status === 'waiting';
  const running = step.status === 'running';
  const nameColor = waiting ? tokens.textTertiary : crest.tone.from;
  const promptColor = waiting ? tokens.textTertiary : tokens.textPrimary;
  const spoken = [step.botName, step.prompt, step.mark, step.text, step.error].filter(Boolean).join('. ');
  return (
    <View accessibilityLabel={spoken} style={styles.step}>
      {last ? null : (
        <View
          style={[
            styles.connector,
            { backgroundColor: waiting ? 'rgba(255, 255, 255, 0.12)' : hexAlpha(crest.tone.from, 0.85) },
          ]}
        />
      )}
      <View style={[styles.figure, waiting ? styles.waitingFigure : null]}>
        <BotAvatar botId={step.botId} name={step.botName} size={44} animated={false} />
      </View>
      <View style={styles.copy}>
        <View style={styles.nameRow}>
          <Text numberOfLines={1} style={[styles.name, { color: nameColor }]}>{step.botName}</Text>
          {step.mark ? <Text color="secondary" style={styles.mark}>{step.mark}</Text> : null}
        </View>
        <Text numberOfLines={long && !open ? FOLDED_LINES : undefined} style={[styles.prompt, { color: promptColor }]}>
          {plainWords(step.prompt)}
        </Text>
        {long ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={() => setOpen((was) => !was)}
            style={styles.more}>
            <Text color="secondary" style={styles.moreText}>{open ? 'Show less' : 'Show all of it'}</Text>
          </Pressable>
        ) : null}
        {step.error ? (
          <Text color="statusDisconnected" style={styles.error}>{step.error}</Text>
        ) : null}
        {step.text || running ? (
          <View style={styles.answer}>
            {step.text ? (
              <View style={styles.answerText}>
                <MarkdownText text={step.text} />
              </View>
            ) : null}
            {running ? <Caret color={crest.tone.from} /> : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const StepRowMemo = memo(StepRow, sameStep);

export function StepChain({ steps }: { steps: readonly ChainStep[] }) {
  return (
    <View>
      {steps.map((step, index) => (
        <StepRowMemo key={step.id} step={step} last={index === steps.length - 1} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  step: {
    flexDirection: 'row',
    gap: 16,
    position: 'relative',
    paddingBottom: 22,
  },
  connector: {
    position: 'absolute',
    left: 21,
    top: 40,
    bottom: -4,
    width: 2.5,
    borderRadius: 2,
  },
  figure: {
    width: 44,
    height: 44,
    zIndex: 1,
  },
  waitingFigure: {
    opacity: 0.45,
  },
  copy: {
    flexGrow: 1,
    flexShrink: 1,
    paddingTop: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  name: {
    flexGrow: 1,
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 18,
  },
  mark: {
    fontSize: 14,
    lineHeight: 18,
  },
  prompt: {
    flexGrow: 1,
    fontSize: 16,
    lineHeight: 23,
    marginTop: 2,
  },
  more: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    paddingRight: 16,
  },
  moreText: {
    fontSize: 15,
    lineHeight: 20,
  },
  error: {
    flexGrow: 1,
    fontSize: 15,
    lineHeight: 22,
    marginTop: 8,
  },
  answer: {
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 9,
  },
  answerText: {
    alignSelf: 'stretch',
  },
  caret: {
    width: 8,
    height: 17,
    borderRadius: 2,
    marginBottom: 3,
  },
});
