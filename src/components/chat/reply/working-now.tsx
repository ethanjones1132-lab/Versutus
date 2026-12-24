import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BotFigureAt } from '@/components/chat/reply/reply-figure';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { durationWords, type Step } from '@/lib/chat/step-words';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

/** The time so far. It keeps its own clock, so a second passing redraws only this line. */
function SoFar({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text variant="callout" color="secondary" style={styles.time}>
      {`${durationWords(now - since)} so far`}
    </Text>
  );
}

/**
 * Before the first word: the Bot large, the step it is on, the time so far and
 * the last three it finished, newest first. Never a total or a percentage.
 */
export function WorkingNow({
  botId,
  lit,
  steps,
  since,
  onOpen,
}: {
  botId?: string;
  lit: string;
  steps: Step[];
  since?: number;
  onOpen?: () => void;
}) {
  const current = [...steps].reverse().find((step) => step.state === 'running')?.label ?? 'Working';
  const past = steps.filter((step) => step.state !== 'running').reverse().slice(0, 3);
  return (
    <PressableScale
      onPress={onOpen}
      accessibilityRole={onOpen ? 'button' : undefined}
      accessibilityLabel={onOpen ? `Show steps, ${current}` : undefined}>
      <View style={styles.now}>
        <BotFigureAt botId={botId} lit={lit} size={60} mood="thinking" />
        <View style={styles.words}>
          <Text style={styles.current}>{current}</Text>
          {since ? <SoFar since={since} /> : null}
        </View>
      </View>
      {past.length ? (
        <View style={styles.past}>
          <View style={[styles.line, glow(`linear-gradient(${lit}, ${hexAlpha(lit, 0.12)})`)]} />
          {past.map((step, index) => (
            <View key={step.key} style={styles.row}>
              <View style={[styles.dot, { backgroundColor: lit, opacity: [1, 0.7, 0.45][index] }]} />
              <Text color="secondary" style={styles.done}>
                {step.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  now: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 8 },
  words: { flex: 1 },
  current: { fontFamily: FontFamily.serif, fontSize: 29, lineHeight: 32, letterSpacing: -0.29 },
  time: { marginTop: 4, fontSize: 14.5 },
  past: { marginTop: 6, marginLeft: 29, paddingLeft: 46 },
  line: { position: 'absolute', left: 0, top: -6, bottom: 20, width: 2, borderRadius: 1 },
  row: { minHeight: 38, justifyContent: 'center' },
  dot: { position: 'absolute', left: -49, width: 8, height: 8, borderRadius: 4 },
  done: { fontSize: 15.5 },
});
