import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { Text } from '@/components/ui';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { haptics } from '@/lib/haptics';
import { glow } from '@/lib/motion/glow';

const STONE = 50;

export type SpineStep = {
  key: string;
  botId: string;
  name: string;
  /** What this step is asked to do, or the field that says it. */
  job: ReactNode;
  /** The step has answered: the line on to the next one is at full strength. */
  answered?: boolean;
  /** Draws the stone's amber notch: this step is waiting on the person. */
  attention?: boolean;
  /** Makes the stone a button. */
  stone?: { label: string; expanded: boolean; onPress: () => void };
  children?: ReactNode;
};

/** A workflow's steps on one line: each Bot's stone, and light running from it to the next. */
export function StepSpine({ steps }: { steps: SpineStep[] }) {
  return (
    <View>
      {steps.map((step, i) => (
        <Step key={step.key} step={step} next={steps[i + 1]} />
      ))}
    </View>
  );
}

function Step({ step, next }: { step: SpineStep; next?: SpineStep }) {
  const { tone } = useBotCrest(step.botId, step.name);
  const after = useBotCrest(next?.botId ?? '', next?.name).tone;
  const figure = (
    <BotAvatar botId={step.botId} name={step.name} size={STONE} animated={false} attention={step.attention} />
  );
  return (
    <View style={[styles.step, next && styles.joined]}>
      {/* Held to the row's own height, so no words can open a gap below the stone. */}
      {next ? (
        <View
          testID="step-line"
          pointerEvents="none"
          style={[
            styles.line,
            { opacity: step.answered ? 1 : 0.45 },
            glow(`linear-gradient(180deg, ${tone.from} 0%, ${after.from} 100%)`),
          ]}
        />
      ) : null}
      {step.stone ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={step.stone.label}
          accessibilityState={{ expanded: step.stone.expanded }}
          onPress={async () => {
            await haptics.selection();
            step.stone?.onPress();
          }}
          style={styles.stone}
        >
          {figure}
        </Pressable>
      ) : (
        <View style={styles.stone}>{figure}</View>
      )}
      <View style={styles.words}>
        <Text variant="caption" style={{ color: tone.from }}>
          {step.name}
        </Text>
        {typeof step.job === 'string' ? <Text style={styles.job}>{step.job}</Text> : step.job}
        {step.children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row', gap: 14 },
  joined: { paddingBottom: 20 },
  line: {
    position: 'absolute',
    left: STONE / 2 - 2,
    top: STONE - 8,
    // On under the next stone.
    bottom: -8,
    width: 4,
    borderRadius: 2,
  },
  stone: { width: STONE, height: STONE },
  words: { flex: 1, paddingTop: 3, gap: 2 },
  job: { fontSize: 16, lineHeight: 22 },
});
