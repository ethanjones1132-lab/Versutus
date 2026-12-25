import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { LiveGem } from '@/components/avatar/live-gem';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { DayRing } from '@/components/material/liquid';
import { Mark } from '@/components/routines/day-hero';
import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { dayFraction } from '@/lib/routines/day-words';
import type { DraftStep } from '@/lib/routines/edit-draft';
import { clockHours, jobWords, whenOpening } from '@/lib/routines/sentence';
import type { WhenChoice } from '@/lib/routines/when';

const PLUS = { ios: 'plus', android: 'add', web: 'add' } as const;
const PAGE = 393;
const RING = { above: 126, radius: 98, thick: 30, below: 130 };
const GEM = 92;
const WHEN_INK = '#ffd2a6';

/** The day, with the hours it will run marked on it and its Bot in the middle. */
export function DraftRing({ steps, when, active, onAdd }: { steps: readonly DraftStep[]; when: WhenChoice; active: boolean; onAdd: () => void }) {
  const { width } = useWindowDimensions();
  const k = Math.min(width, 440) / PAGE;
  const x = width / 2;
  const y = RING.above * k;
  const height = (RING.above + RING.below) * k;
  const hours = clockHours(when);
  const lead = steps.find((step) => step.botId);
  const others = [...new Set(steps.map((step) => step.botId))].filter((id) => id && id !== lead?.botId).slice(0, 2);
  const side = GEM * 0.5;
  return (
    <View style={{ width, height }}>
      <DayRing width={width} height={height} x={x} y={y} radius={RING.radius * k} thick={RING.thick * k} now={dayFraction(new Date()) / 24} active={active} rise />
      {hours.length <= 24
        ? hours.map((hour) => <Mark key={hour} mark={{ hour, state: hours.length === 1 ? 'next' : 'done' }} x={x} y={y} radius={RING.radius * k} />)
        : null}
      {lead ? (
        <View pointerEvents="none" style={[styles.gem, { left: x - GEM / 2, top: y - GEM / 2 - (others.length > 0 ? 8 : 0) }]}>
          <LiveGem botId={lead.botId} name={lead.botName} size={GEM} active={active} />
          {others.map((id, at) => (
            <View key={id} style={[styles.gem, { left: at === 0 ? GEM - side * 0.7 : -side * 0.3, top: GEM - side * 0.7 }]}>
              <BotAvatar botId={id} size={side} animated={false} />
            </View>
          ))}
        </View>
      ) : (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Choose a Bot and what it does"
          onPress={onAdd}
          style={[styles.gem, styles.nobody, { left: x - GEM / 2, top: y - GEM / 2 }]}>
          <Icon name={PLUS} size={30} color="textSecondary" />
        </PressableScale>
      )}
    </View>
  );
}

type SentenceProps = {
  steps: readonly DraftStep[];
  when: WhenChoice;
  hour12: boolean;
  onWhen: () => void;
  onStep: () => void;
};

/** The whole routine as one line. Its lit words are what can be changed. */
export function RoutineSentence({ steps, when, hour12, onWhen, onStep }: SentenceProps) {
  const tokens = useTokens();
  const first = steps[0];
  const crest = useBotCrest(first?.botId || 'nobody', first?.botName);
  const many = steps.length > 1;
  const chosen = Boolean(first?.botId);
  const who = !chosen ? 'a Bot' : many ? namesOf(steps) : first.botName;
  const job = many ? `take ${steps.length} steps` : first?.prompt.trim() ? jobWords(first.prompt) : 'do something for you';
  const opening = whenOpening(when, hour12);
  const small = opening.length + who.length + job.length > 90;
  const size = small ? styles.small : styles.large;
  const said = `${opening}, ${who} will ${job}.`;
  return (
    <View
      accessible
      accessibilityLabel={said}
      accessibilityActions={[{ name: 'when', label: 'Change when' }, ...(many ? [] : [{ name: 'step', label: 'Change the Bot and what it does' }])]}
      onAccessibilityAction={(event) => (event.nativeEvent.actionName === 'when' ? onWhen() : onStep())}>
    <Text maxFontSizeMultiplier={1.5} style={[styles.say, size]}>
      <Text onPress={onWhen} maxFontSizeMultiplier={1.5} style={[styles.say, size, styles.lit, { color: WHEN_INK }]}>{opening}</Text>
      {', '}
      <Text
        onPress={many ? undefined : onStep}
        maxFontSizeMultiplier={1.5}
        style={[styles.say, size, many ? null : styles.lit, { color: chosen ? crest.tone.from : tokens.textSecondary }]}>
        {who}
      </Text>
      {' will '}
      <Text
        onPress={many ? undefined : onStep}
        maxFontSizeMultiplier={1.5}
        style={[styles.say, size, many ? null : styles.lit, first?.prompt.trim() ? null : { color: tokens.textSecondary }]}>
        {job}
      </Text>
      {job.endsWith('…') ? '' : '.'}
    </Text>
    </View>
  );
}

function namesOf(steps: readonly DraftStep[]): string {
  const names = [...new Set(steps.map((step) => (step.botId ? step.botName : 'a Bot')))];
  if (names.length === 1) return names[0];
  if (names.length > 3) return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const styles = StyleSheet.create({
  gem: { position: 'absolute' },
  nobody: {
    width: GEM,
    height: GEM,
    borderRadius: GEM / 2,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 255, 255, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  say: { fontFamily: FontFamily.serif, letterSpacing: -0.4 },
  large: { fontSize: 37, lineHeight: 48 },
  small: { fontSize: 31, lineHeight: 41 },
  lit: { textDecorationLine: 'underline' },
});
