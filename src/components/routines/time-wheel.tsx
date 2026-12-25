import { useEffect, useMemo, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { minuteStops } from '@/lib/routines/when';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

const ROW = 59;
const WHEEL = 178;
const BAND_TOP = 58;
const BAND_HEIGHT = 62;

const HOURS_12 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const HOURS_24 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];

type ColumnProps<T extends string | number> = {
  label: string;
  values: readonly T[];
  selected: T;
  format: (value: T) => string;
  onSelect: (value: T) => void;
  row: number;
  padTop: number;
  padBottom: number;
  height: number;
};

function shownHour(hour: number, hour12: boolean): number {
  if (!hour12) return hour;
  return hour % 12 || 12;
}

function hourFromShown(shown: number, afternoon: boolean): number {
  if (shown === 12) return afternoon ? 12 : 0;
  return afternoon ? shown + 12 : shown;
}

function minuteLabel(minute: number): string {
  return String(minute).padStart(2, '0');
}

/**
 * One column. Scroll, tap, or the screen reader's increment and decrement.
 * The row grows with the phone's text size so 200% still lands in the band.
 */
function WheelColumn<T extends string | number>({
  label,
  values,
  selected,
  format,
  onSelect,
  row,
  padTop,
  padBottom,
  height,
}: ColumnProps<T>) {
  const reduced = useReducedMotion();
  const scroller = useRef<ScrollView>(null);
  const tapped = useRef(false);
  const index = Math.max(0, values.indexOf(selected));

  useEffect(() => {
    const animated = tapped.current && !reduced;
    tapped.current = false;
    scroller.current?.scrollTo({ y: index * row, animated });
  }, [index, reduced, row]);

  function choose(offset: number) {
    const next = Math.max(0, Math.min(values.length - 1, Math.round(offset / row)));
    const value = values[next];
    if (value !== undefined && value !== selected) onSelect(value);
  }

  function step(direction: 1 | -1) {
    const value = values[index + direction];
    if (value !== undefined) onSelect(value);
  }

  return (
    <View
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: format(selected) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'increment') step(1);
        if (event.nativeEvent.actionName === 'decrement') step(-1);
      }}
      style={[styles.column, { height }]}>
      <ScrollView
        ref={scroller}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        snapToInterval={row}
        snapToAlignment="start"
        disableIntervalMomentum
        decelerationRate="fast"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        contentContainerStyle={{ paddingTop: padTop, paddingBottom: padBottom }}
        onMomentumScrollEnd={(event) => choose(event.nativeEvent.contentOffset.y)}
        onScrollEndDrag={(event) => {
          const velocity = event.nativeEvent.velocity?.y ?? 0;
          if (Math.abs(velocity) < 0.05) choose(event.nativeEvent.contentOffset.y);
        }}
        style={{ height }}>
        {values.map((value, item) => {
          const on = item === index;
          return (
            <Pressable
              key={String(value)}
              accessibilityElementsHidden
              onPress={() => {
                tapped.current = true;
                onSelect(value);
              }}
              style={[styles.cell, { height: row }]}>
              <Text
                color={on ? 'primary' : 'tertiary'}
                style={[styles.glyph, { fontSize: on ? 44 : 32, lineHeight: on ? 48 : 36 }]}>
                {format(value)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** The time, as a wheel: hour, minute, and AM or PM when the phone uses them. */
export function TimeWheel({
  hour,
  minute,
  keptMinute,
  hour12,
  onChange,
}: {
  hour: number;
  minute: number;
  /** The minute this sheet opened with, so an odd one stays on the wheel. */
  keptMinute: number;
  hour12: boolean;
  onChange: (next: { hour: number; minute: number }) => void;
}) {
  const tokens = useTokens();
  const { fontScale } = useWindowDimensions();
  const scale = Math.min(Math.max(fontScale || 1, 1), 2);
  const row = Math.round(ROW * scale);
  const height = Math.round(WHEEL * scale);
  const bandTop = Math.round(BAND_TOP * scale);
  const bandHeight = Math.round(BAND_HEIGHT * scale);
  const padTop = Math.round(bandTop + bandHeight / 2 - row / 2);
  const padBottom = Math.max(0, height - row - padTop);
  const hours = hour12 ? HOURS_12 : HOURS_24;
  const minutes = useMemo(() => minuteStops(keptMinute), [keptMinute]);
  const afternoon = hour >= 12;
  const shared = { row, padTop, padBottom, height };

  return (
    <View style={[styles.wheel, { height }]}>
      <View
        pointerEvents="none"
        style={[
          styles.band,
          {
            top: bandTop,
            height: bandHeight,
            borderTopColor: hexAlpha(tokens.accent, 0.5),
          },
          glow(
            `linear-gradient(90deg, ${hexAlpha(tokens.accent, 0.08)}, ${hexAlpha(tokens.accent, 0.3)}, ${hexAlpha(tokens.accent, 0.08)})`,
          ),
        ]}
      />
      <View style={styles.columns}>
        <WheelColumn
          {...shared}
          label="Hour"
          values={hours}
          selected={shownHour(hour, hour12)}
          format={(value) => String(value)}
          onSelect={(value) => onChange({ hour: hour12 ? hourFromShown(value, afternoon) : value, minute })}
        />
        <WheelColumn
          {...shared}
          label="Minute"
          values={minutes}
          selected={minutes.includes(minute) ? minute : (minutes[0] ?? 0)}
          format={minuteLabel}
          onSelect={(value) => onChange({ hour, minute: value })}
        />
        {hour12 ? (
          <WheelColumn
            {...shared}
            label="AM or PM"
            values={['AM', 'PM']}
            selected={afternoon ? 'PM' : 'AM'}
            format={(value) => value}
            onSelect={(value) => onChange({
              hour: hourFromShown(shownHour(hour, true), value === 'PM'),
              minute,
            })}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wheel: {
    marginTop: 18,
    marginBottom: 12,
    justifyContent: 'center',
  },
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderRadius: 22,
    borderTopWidth: 1,
  },
  columns: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 22,
  },
  column: {
    width: 76,
    overflow: 'hidden',
  },
  cell: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyph: {
    fontFamily: FontFamily.serif,
  },
});
