import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { StepsSheet, type StepsSheetBot } from '@/components/chat/reply/steps-sheet';
import { Icon, PressableScale, Text } from '@/components/ui';
import { Palette } from '@/constants/tokens';
import { summarize, type Step } from '@/lib/chat/step-words';
import { hexAlpha } from '@/lib/stage/composer-light';

const MAX_BEADS = 7;

/**
 * The work behind a reply as one line of light: a bead a step, amber where one
 * failed, and what it came to. The whole row is one button.
 */
export function WorkThread({
  steps,
  lit,
  elapsedMs,
  onPress,
}: {
  steps: Step[];
  lit: string;
  elapsedMs?: number;
  onPress: () => void;
}) {
  const summary = summarize(steps, elapsedMs);
  const more = steps.length - MAX_BEADS;
  return (
    <PressableScale onPress={onPress} accessibilityRole="button" accessibilityLabel={summary} style={styles.row}>
      <View style={styles.beads}>
        {steps.slice(0, MAX_BEADS).map((step, index) => {
          const colour = step.state === 'failed' ? Palette.statusConnecting : lit;
          return (
            <View key={step.key} testID="bead" style={[styles.bead, index > 0 && styles.next, { backgroundColor: colour, boxShadow: `0px 0px 8px ${hexAlpha(colour, 0.7)}` }]}>
              {index > 0 ? <View style={[styles.link, { backgroundColor: hexAlpha(lit, 0.55) }]} /> : null}
            </View>
          );
        })}
      </View>
      {more > 0 ? (
        <Text variant="caption" color="secondary">
          {`+${more}`}
        </Text>
      ) : null}
      <Text variant="callout" color="secondary" style={styles.summary}>
        {summary}
      </Text>
      <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={16} color="textTertiary" />
    </PressableScale>
  );
}

/** A thread that opens its own steps, for a row with no reply around it. */
export function ThreadWithSteps({ steps, lit, ...bot }: { steps: Step[]; lit: string } & StepsSheetBot) {
  const [open, setOpen] = useState<boolean | null>(null);
  return (
    <>
      <WorkThread steps={steps} lit={lit} onPress={() => setOpen(true)} />
      {open === null ? null : <StepsSheet visible={open} steps={steps} onClose={() => setOpen(false)} {...bot} />}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    minHeight: 44,
    marginBottom: 2,
  },
  beads: { flexDirection: 'row', alignItems: 'center' },
  bead: { width: 7, height: 7, borderRadius: 3.5 },
  next: { marginLeft: 9 },
  link: { position: 'absolute', left: -9, top: 2.75, width: 9, height: 1.5 },
  summary: { flexShrink: 1, fontSize: 14.5 },
});
