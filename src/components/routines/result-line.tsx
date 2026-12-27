import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { deviceHour12 } from '@/lib/routines/day-words';
import { resultWords, type DayRow, type ResultRow, type ResultTone } from '@/lib/routines/results';

const AMBER = '#ECD08F';
const AMBER_SOFT = 'rgba(214, 183, 106, 0.14)';
const GEM = 40;
const HIDDEN = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const;

export type ResultLineProps = {
  row: DayRow;
  onOpen: (row: DayRow) => void;
  now?: number;
};

/** Where a result opens, when it can be told apart from the other runs. */
export function resultRoute(row: ResultRow): {
  pathname: '/routines/own/[runId]' | '/routines/run/[runId]';
  params: { runId: string; id?: string };
} | null {
  const open = row.open;
  if (!open) return null;
  if (open.page === 'own') {
    return { pathname: '/routines/own/[runId]', params: { runId: open.id, id: row.routine } };
  }
  return { pathname: '/routines/run/[runId]', params: { runId: open.id } };
}

/** A stable moment for the words on a page, so rendering stays pure. */
export function useResultNow(): number {
  return useState(() => Date.now())[0];
}

/** The tone one row speaks in, from the Gate's words. */
export function resultToneOf(row: ResultRow, now: number): ResultTone {
  return resultWords(row, now, deviceHour12()).tone;
}

/** The bead's middle, in dp from the top of the row. */
export function resultBeadY(row: DayRow, now: number): number {
  if (row.gem && row.botId) return 28;
  return resultToneOf(row, now) === 'quiet' ? 20 : 25;
}

/** One run on the day line: headline first, then the routine and the time. */
function ResultLineInner({ row, onOpen, now: pageNow }: ResultLineProps) {
  const tokens = useTokens();
  const fallbackNow = useResultNow();
  const now = pageNow ?? fallbackNow;
  const words = resultWords(row, now, deviceHour12());
  const amber = words.tone === 'amber';
  const quiet = words.tone === 'quiet';
  const note = words.note;
  const said = [words.title, note, amber ? 'Didn’t work' : undefined, row.name, words.line]
    .filter(Boolean)
    .join(', ');
  const actionable = Boolean(row.open);

  return (
    <PressableScale
      testID="result-line"
      accessibilityRole="button"
      accessibilityLabel={said}
      accessibilityHint={actionable ? 'Opens this result' : undefined}
      accessibilityState={{ disabled: !actionable }}
      disabled={!actionable}
      onPress={() => {
        if (actionable) onOpen(row);
      }}
      style={[styles.row, quiet && styles.quiet]}>
      <View {...HIDDEN} pointerEvents="none" style={StyleSheet.absoluteFill}>
        {row.gem && row.botId ? (
          <View style={styles.gem}>
            <BotAvatar botId={row.botId} name={row.name} size={GEM} animated={false} />
          </View>
        ) : amber || note ? (
          <View style={[styles.ring, quiet ? styles.quietRing : styles.amberRing]} />
        ) : (
          <View style={[styles.bead, quiet && styles.quietBead]} />
        )}
      </View>
      <View style={styles.copy}>
        <Text style={[styles.title, quiet && styles.quietTitle, { color: amber ? AMBER : quiet ? tokens.textSecondary : tokens.textPrimary }]}>
          {words.title}
          {note ? <Text style={styles.note}>{note}</Text> : null}
        </Text>
        <Text style={[styles.line, { color: tokens.textSecondary }]}>{`${row.name}, ${words.line}`}</Text>
      </View>
    </PressableScale>
  );
}

export const ResultLine = memo(ResultLineInner);

const styles = StyleSheet.create({
  row: {
    position: 'relative',
    minHeight: 62,
    paddingTop: 13,
    paddingBottom: 13,
    paddingLeft: 58,
    paddingRight: 6,
  },
  quiet: {
    minHeight: 44,
    paddingTop: 9,
    paddingBottom: 9,
  },
  copy: {
    flexShrink: 1,
  },
  title: {
    fontFamily: FontFamily.sans,
    fontSize: 17,
    lineHeight: 23,
  },
  quietTitle: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 15,
    lineHeight: 20,
  },
  line: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: 3,
  },
  note: {
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 13,
    lineHeight: 18,
    color: AMBER,
    backgroundColor: AMBER_SOFT,
    borderRadius: 11,
    paddingHorizontal: 9,
    marginLeft: 7,
  },
  gem: {
    position: 'absolute',
    left: 3,
    top: 8,
    width: GEM,
    height: GEM,
  },
  bead: {
    position: 'absolute',
    left: 19,
    top: 21,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
  ring: {
    position: 'absolute',
    backgroundColor: '#0A0A0D',
    borderWidth: 2.5,
    borderColor: AMBER,
  },
  amberRing: {
    left: 16.5,
    top: 18.5,
    width: 13,
    height: 13,
    borderRadius: 6.5,
  },
  quietRing: {
    left: 16.5,
    top: 16.5,
    width: 13,
    height: 13,
    borderRadius: 6.5,
  },
  quietBead: {
    left: 20,
    top: 17,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#A4A8B4',
    opacity: 0.75,
  },
});
