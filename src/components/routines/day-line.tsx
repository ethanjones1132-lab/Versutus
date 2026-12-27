import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { LiquidLine } from '@/components/material/liquid';
import type { LiquidLineStop } from '@/components/material/liquid-props';
import { hourTone } from '@/lib/material/day-hours';
import type { InkHex } from '@/lib/material/ink';
import type { DayRow } from '@/lib/routines/results';

import { ResultLine, resultBeadY, useResultNow } from './result-line';

const LINE_TOP = 6;
const LINE_BOTTOM = 6;
const LINE_LEFT = 16;
const LINE_WIDTH = 14;

export type DayLineProps = {
  rows: readonly DayRow[];
  onOpen: (row: DayRow) => void;
  active: boolean;
  now?: number;
  /** One Bot's colour instead of the hours, on that Bot's own line. */
  tone?: InkHex;
};

/**
 * One day's runs hung on the same liquid line as the day ring: the hour's own
 * colour at each bead, newest at the top. The line is measured, not guessed.
 */
export function DayLine({ rows, onOpen, active, now: pageNow, tone }: DayLineProps) {
  const [height, setHeight] = useState(0);
  const [beads, setBeads] = useState<ReadonlyMap<string, number>>(() => new Map());
  const fallbackNow = useResultNow();
  const now = pageNow ?? fallbackNow;
  const reduced = useReducedMotion();
  const lineHeight = Math.max(0, height - LINE_TOP - LINE_BOTTOM);

  const stops = useMemo<LiquidLineStop[]>(() => {
    if (lineHeight <= 0) return [];
    return rows.map((row, index) => {
      const measured = beads.get(row.id);
      const at = measured !== undefined
        ? (measured - LINE_TOP) / lineHeight
        : (index + 0.4) / Math.max(rows.length, 1);
      return {
        at: Math.max(0, Math.min(1, at)),
        ink: tone ?? hourTone(new Date(row.startedAt).getHours()),
      };
    });
  }, [rows, lineHeight, beads, tone]);

  const placeBead = (id: string, at: number) => {
    setBeads((prev) => {
      const kept = prev.get(id);
      if (kept !== undefined && Math.abs(kept - at) < 0.5) return prev;
      return new Map(prev).set(id, at);
    });
  };

  return (
    <View testID="day-line" style={styles.day}>
      <View
        style={styles.rows}
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
        {lineHeight > 0 ? (
          <View
            pointerEvents="none"
            style={[styles.rail, { left: LINE_LEFT, top: LINE_TOP, width: LINE_WIDTH, height: lineHeight }]}>
            <LiquidLine height={lineHeight} stops={stops} active={active && !reduced} />
          </View>
        ) : null}
        {rows.map((row) => (
          <View
            key={row.id}
            onLayout={(event) => placeBead(row.id, event.nativeEvent.layout.y + resultBeadY(row, now))}>
            <ResultLine row={row} onOpen={onOpen} now={now} />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  day: {
    marginBottom: 26,
  },
  rows: {
    position: 'relative',
    marginTop: 12,
  },
  rail: {
    position: 'absolute',
  },
});
