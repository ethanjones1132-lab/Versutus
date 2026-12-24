import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BaseSheet, PressableScale, Text } from '@/components/ui';
import { FontFamily, Palette } from '@/constants/tokens';
import { durationWords, knownMs, type Step } from '@/lib/chat/step-words';
import { hexAlpha } from '@/lib/stage/composer-light';

/** A thought longer than this is folded until asked for. */
const LONG_THOUGHT = 200;
/** Raw detail is bounded: a command's output can run to megabytes. */
const RAW_LIMIT = 4000;

export type StepsSheetBot = {
  botName?: string;
  pcName?: string;
  tone?: { from: string; to: string };
};

/** A flat saved object reads as "name: value" lines; anything else stays raw. */
function readable(detail: string | undefined): string | undefined {
  if (!detail?.trimStart().startsWith('{')) return detail;
  try {
    const entries = Object.entries(JSON.parse(detail) as Record<string, unknown>);
    if (!entries.length || entries.some(([, value]) => value !== null && typeof value === 'object')) return detail;
    return entries.map(([name, value]) => `${name}: ${value}`).join('\n');
  } catch {
    return detail;
  }
}

function rawDetail(step: Step): string | undefined {
  if (step.kind === 'thought') {
    return step.detail && step.detail.length > LONG_THOUGHT ? step.detail : undefined;
  }
  const raw = step.calls.map((call) => readable(call.detail)).filter(Boolean).join('\n\n');
  return raw ? raw.slice(0, RAW_LIMIT) : undefined;
}

function StepRow({ step, lit, last }: { step: Step; lit: string; last: boolean }) {
  const [open, setOpen] = useState(false);
  const failed = step.state === 'failed';
  const thought = step.kind === 'thought';
  const raw = rawDetail(step);
  const colour = failed ? Palette.statusConnecting : lit;
  return (
    <View style={styles.step}>
      {/* Down to the next bead, so the line ends at the last one however tall it is. */}
      {last ? null : <View testID="step-line" style={[styles.thread, { backgroundColor: hexAlpha(lit, 0.5) }]} />}
      <View style={[styles.dot, thought ? { backgroundColor: Palette.backgroundInset, borderColor: lit, borderWidth: 2 } : { backgroundColor: colour }]} />
      <View style={styles.body}>
        <Text style={styles.label}>{step.label}</Text>
        {step.detail && !(thought && open) ? (
          <Text
            variant="callout"
            color="secondary"
            numberOfLines={thought && step.detail.length > LONG_THOUGHT ? 4 : undefined}
            style={[styles.detail, failed ? { color: Palette.statusConnecting } : null]}>
            {step.detail}
          </Text>
        ) : null}
        {open && raw ? (
          <ScrollView style={styles.raw} nestedScrollEnabled>
            <Text variant={thought ? 'callout' : 'mono'} color="secondary" selectable>
              {raw}
            </Text>
          </ScrollView>
        ) : null}
        {raw ? (
          <PressableScale
            onPress={() => setOpen((was) => !was)}
            accessibilityRole="button"
            accessibilityLabel={`${open ? 'Hide' : 'Show'} details for ${step.label}`}
            accessibilityState={{ expanded: open }}
            style={styles.more}>
            <Text variant="caption" style={{ color: lit }}>
              {open ? 'Hide details' : 'Show details'}
            </Text>
          </PressableScale>
        ) : null}
      </View>
      {step.ms !== undefined ? (
        <Text variant="caption" color="tertiary">
          {durationWords(step.ms)}
        </Text>
      ) : null}
    </View>
  );
}

/** "How Echo got there": each step in plain words, on one thread of light. */
export function StepsSheet({
  visible,
  steps,
  elapsedMs,
  onClose,
  botName,
  pcName,
  tone,
}: StepsSheetBot & { visible: boolean; steps: Step[]; elapsedMs?: number; onClose: () => void }) {
  const ms = elapsedMs ?? knownMs(steps);
  const where = pcName ? `on ${pcName}` : undefined;
  const note = ms === undefined
    ? where && `On ${pcName}`
    : [durationWords(ms), where].filter(Boolean).join(', ');
  const lit = tone?.from ?? Palette.accent;
  return (
    <BaseSheet visible={visible} title={`How ${botName ?? 'it'} got there`} note={note} tone={tone} onClose={onClose}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.list}>
        {steps.map((step, index) => (
          <StepRow key={step.key} step={step} lit={lit} last={index === steps.length - 1} />
        ))}
      </ScrollView>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  list: { paddingTop: 14, paddingBottom: 4 },
  thread: { position: 'absolute', left: 5, top: 11, bottom: -11, width: 2 },
  step: { flexDirection: 'row', gap: 10, paddingBottom: 19 },
  dot: { width: 12, height: 12, borderRadius: 6, marginTop: 5, marginRight: 10 },
  body: { flex: 1 },
  label: { fontFamily: FontFamily.sans, fontSize: 16 },
  detail: { marginTop: 3, fontSize: 14, lineHeight: 20 },
  raw: { maxHeight: 220, marginTop: 6 },
  more: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
});
