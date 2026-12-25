import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { TimeWheel } from '@/components/routines/time-wheel';
import { BaseSheet, PressableScale, Text, TextField } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import {
  EVERY_HOURS,
  EVERY_MINUTES,
  nextWords,
  whenToCron,
  type WhenChoice,
} from '@/lib/routines/when';
import { hexAlpha } from '@/lib/stage/composer-light';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

type DaysChoice = Extract<WhenChoice, { kind: 'days' }>;
type EveryChoice = Extract<WhenChoice, { kind: 'every' }>;

const WEEKDAYS: DaysChoice = { kind: 'days', days: [1, 2, 3, 4, 5], hour: 9, minute: 0 };
const HOURLY: EveryChoice = { kind: 'every', count: 1, unit: 'hours' };

function sameWhen(left: WhenChoice, right: WhenChoice): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case 'tap':
      return true;
    case 'text':
      return right.kind === 'text' && left.text === right.text;
    case 'every':
      return right.kind === 'every' && left.count === right.count && left.unit === right.unit;
    case 'days':
      return right.kind === 'days'
        && left.hour === right.hour
        && left.minute === right.minute
        && left.days.length === right.days.length
        && left.days.every((day, index) => day === right.days[index]);
    default: {
      const unexpected: never = left;
      void unexpected;
      return false;
    }
  }
}

function everyLabel(count: number, unit: 'hours' | 'minutes'): string {
  if (unit === 'hours') return count === 1 ? '1 hour' : `${count} hours`;
  return `${count} minutes`;
}

/** When it runs. Closing without Done drops only what this sheet changed. */
export function WhenSheet({
  visible,
  choice,
  hour12,
  onClose,
  onDone,
}: {
  visible: boolean;
  choice: WhenChoice;
  hour12: boolean;
  onClose: () => void;
  onDone: (choice: WhenChoice) => void;
}) {
  const tokens = useTokens();
  const [draft, setDraft] = useState(choice);
  const [notice, setNotice] = useState<string | null>(null);
  const [dotsWidth, setDotsWidth] = useState(0);
  const [keptMinute, setKeptMinute] = useState(choice.kind === 'days' ? choice.minute : 0);
  const [memory, setMemory] = useState(() => ({
    days: choice.kind === 'days' ? choice : WEEKDAYS,
    every: choice.kind === 'every' ? choice : HOURLY,
  }));
  const [syncedChoice, setSyncedChoice] = useState(choice);
  const [syncedVisible, setSyncedVisible] = useState(visible);

  if (visible && (!syncedVisible || syncedChoice !== choice)) {
    setSyncedVisible(true);
    setSyncedChoice(choice);
    setDraft(choice);
    setNotice(null);
    if (choice.kind === 'days') {
      setKeptMinute(choice.minute);
      setMemory({ ...memory, days: choice });
    } else if (choice.kind === 'every') {
      setMemory({ ...memory, every: choice });
    }
  } else if (!visible && syncedVisible) {
    setSyncedVisible(false);
  }

  const selected = draft.kind === 'days' ? 'days' : draft.kind === 'every' ? 'every' : draft.kind === 'tap' ? 'tap' : null;
  const cron = whenToCron(draft);
  const note = draft.kind === 'tap' ? undefined : nextWords(cron, new Date(), hour12) || undefined;
  const spread = dotsWidth >= 346;

  function remember(next: WhenChoice) {
    if (next.kind === 'days') setMemory({ ...memory, days: next });
    if (next.kind === 'every') setMemory({ ...memory, every: next });
    setDraft(next);
    setNotice(null);
  }

  function pickKind(kind: 'tap' | 'days' | 'every') {
    if (kind === 'tap') remember({ kind: 'tap' });
    else if (kind === 'days') remember(memory.days);
    else remember(memory.every);
  }

  function toggleDay(day: number) {
    if (draft.kind !== 'days') return;
    const has = draft.days.includes(day);
    const days = has
      ? draft.days.filter((item) => item !== day)
      : [...draft.days, day].sort((left, right) => left - right);
    remember({ ...draft, days });
  }

  function commit() {
    if (draft.kind === 'days' && draft.days.length === 0) {
      setNotice('Pick at least one day.');
      return;
    }
    if (draft.kind === 'text' && !draft.text.trim()) {
      setNotice('Say when this routine runs.');
      return;
    }
    onDone(draft.kind === 'text' ? { kind: 'text', text: draft.text.trim() } : draft);
  }

  return (
    <BaseSheet
      visible={visible}
      title="When"
      note={note}
      holdsDraft={!sameWhen(draft, choice)}
      onClose={onClose}
      footer={(
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Done"
          onPress={commit}
          style={[styles.done, { backgroundColor: tokens.accent }]}>
          <Text color="inverse" style={styles.doneText}>Done</Text>
        </PressableScale>
      )}>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.window} contentContainerStyle={styles.body}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.kindsWindow}
          contentContainerStyle={styles.kinds}>
          {([
            ['tap', 'When I tap'],
            ['days', 'On days'],
            ['every', 'Every few hours'],
          ] as const).map(([kind, label]) => {
            const on = selected === kind;
            return (
              <PressableScale
                key={kind}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected: on }}
                onPress={() => pickKind(kind)}
                style={[styles.chip, { backgroundColor: on ? tokens.accent : 'rgba(255,255,255,0.075)' }]}>
                <Text color={on ? 'inverse' : 'primary'} style={[styles.chipText, on ? styles.chipOn : null]}>{label}</Text>
              </PressableScale>
            );
          })}
        </ScrollView>

        {draft.kind === 'text' ? (
          <TextField
            value={draft.text}
            onChangeText={(text) => remember({ kind: 'text', text })}
            accessibilityLabel="Schedule"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.schedule}
          />
        ) : null}

        {draft.kind === 'days' ? (
          <TimeWheel
            hour={draft.hour}
            minute={draft.minute}
            keptMinute={keptMinute}
            hour12={hour12}
            onChange={(next) => remember({ ...draft, hour: next.hour, minute: next.minute })}
          />
        ) : null}

        {draft.kind === 'every' ? (
          <View style={styles.every}>
            {EVERY_HOURS.map((count) => (
              <EveryChip
                key={`h-${count}`}
                label={everyLabel(count, 'hours')}
                on={draft.count === count && draft.unit === 'hours'}
                onPress={() => remember({ kind: 'every', count, unit: 'hours' })}
              />
            ))}
            {EVERY_MINUTES.map((count) => (
              <EveryChip
                key={`m-${count}`}
                label={everyLabel(count, 'minutes')}
                on={draft.count === count && draft.unit === 'minutes'}
                onPress={() => remember({ kind: 'every', count, unit: 'minutes' })}
              />
            ))}
          </View>
        ) : null}

        {draft.kind === 'days' ? (
          <View onLayout={(event) => setDotsWidth(event.nativeEvent.layout.width)}>
            <ScrollView
              horizontal={!spread}
              scrollEnabled={!spread}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={spread ? styles.dotsSpread : styles.dotsScroll}>
              {LETTERS.map((letter, day) => {
                const on = draft.days.includes(day);
                const name = DAYS[day] ?? 'Day';
                return (
                  <PressableScale
                    key={name}
                    accessibilityRole="button"
                    accessibilityLabel={name}
                    accessibilityState={{ selected: on }}
                    onPress={() => toggleDay(day)}
                    style={[
                      styles.dot,
                      {
                        backgroundColor: on ? hexAlpha(tokens.accent, 0.26) : 'rgba(255,255,255,0.075)',
                        borderColor: on ? tokens.accent : 'transparent',
                      },
                    ]}>
                    <Text color={on ? 'primary' : 'secondary'} style={styles.dotText}>{letter}</Text>
                  </PressableScale>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {draft.kind === 'days' || draft.kind === 'every' ? (
          <Text color="secondary" style={styles.asleep}>If your PC is asleep, it runs once when it wakes.</Text>
        ) : null}
        {notice ? <Text color="statusDisconnected" style={styles.notice}>{notice}</Text> : null}
      </ScrollView>
    </BaseSheet>
  );
}

function EveryChip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const tokens = useTokens();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: on ? tokens.accent : 'rgba(255,255,255,0.075)' }]}>
      <Text color={on ? 'inverse' : 'primary'} style={[styles.chipText, on ? styles.chipOn : null]}>{label}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // To the sheet's own edges, so the choices slide past them and not under a cut.
  window: {
    marginHorizontal: -22,
  },
  body: {
    paddingHorizontal: 22,
    paddingBottom: 8,
  },
  kindsWindow: {
    marginHorizontal: -22,
    marginTop: 8,
  },
  kinds: {
    gap: 8,
    paddingHorizontal: 22,
  },
  chip: {
    height: 44,
    paddingHorizontal: 15,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 15.5,
    lineHeight: 20,
  },
  chipOn: {
    fontFamily: FontFamily.sansSemiBold,
  },
  schedule: {
    marginTop: 18,
    minHeight: 58,
    borderRadius: 20,
    fontSize: 16,
  },
  every: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 18,
    marginBottom: 8,
  },
  dotsSpread: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
    marginBottom: 20,
  },
  dotsScroll: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
    marginBottom: 20,
    paddingRight: 4,
  },
  dot: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotText: {
    fontFamily: FontFamily.sans,
    fontSize: 16,
    lineHeight: 20,
  },
  asleep: {
    flexGrow: 1,
    fontSize: 14.5,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 8,
  },
  notice: {
    flexGrow: 1,
    fontSize: 14.5,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 8,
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
