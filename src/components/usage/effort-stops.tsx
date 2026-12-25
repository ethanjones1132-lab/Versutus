import { useRef } from 'react';
import { StyleSheet, View, type GestureResponderEvent } from 'react-native';

import { Text } from '@/components/ui';
import { Palette } from '@/constants/tokens';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';
import { effortLabel, effortStops } from '@/lib/usage/plan-look';

/** How far the first and last stop sit in from the ends of the track. */
const INSET = 18;

/**
 * The effort row: a line of stops from faster to longer thought, the line and
 * the passed stops in the Bot's colour and a white knob on the chosen one. One
 * adjustable control for a screen reader, and one touch surface for a finger,
 * so a drag reads where the finger is and never what it happens to be over.
 * No list draws nothing; no value leaves the line without a knob.
 */
export function EffortStops({
  efforts,
  value,
  onChange,
  color = Palette.accent,
  onTone = false,
}: {
  efforts: readonly string[];
  value: string;
  onChange: (effort: string) => void;
  color?: string;
  /** On a lit card the quiet words are brighter, to stay readable. */
  onTone?: boolean;
}) {
  const stops = effortStops(efforts);
  const track = useRef<View>(null);
  const frame = useRef({ left: 0, width: 0 });
  const finger = useRef(0);
  const said = useRef(value);
  if (stops.length === 0) return null;
  const index = stops.indexOf(value);
  const name = index >= 0 ? effortLabel(stops[index]!) : 'Default';
  const share = (at: number) => (stops.length === 1 ? 0 : at / (stops.length - 1));
  const quiet = onTone ? { color: hexAlpha(Palette.textPrimary, 0.82) } : undefined;

  function pick(next: number) {
    const effort = stops[Math.min(stops.length - 1, Math.max(0, next))];
    if (effort && effort !== said.current) {
      said.current = effort;
      onChange(effort);
    }
  }

  function follow() {
    const { left, width } = frame.current;
    if (width <= INSET * 2) return;
    const along = (finger.current - left - INSET) / (width - INSET * 2);
    pick(Math.round(along * (stops.length - 1)));
  }

  function measure() {
    track.current?.measureInWindow((x, _y, width) => {
      frame.current = { left: x, width };
      follow();
    });
  }

  function move(event: GestureResponderEvent) {
    finger.current = event.nativeEvent.pageX;
    follow();
  }

  return (
    <View>
      <View style={styles.heading}>
        <Text color="secondary" style={quiet}>Effort</Text>
        <Text style={styles.value}>{name}</Text>
      </View>
      <View
        ref={track}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`Effort, ${name}`}
        accessibilityValue={{ min: 0, max: stops.length - 1, now: Math.max(0, index), text: name }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => {
          said.current = value;
          if (event.nativeEvent.actionName === 'increment') pick(index + 1);
          if (event.nativeEvent.actionName === 'decrement') pick(index - 1);
        }}
        // Taken from any child, and not given up to a scroll or a sheet drag.
        onStartShouldSetResponder={() => true}
        onStartShouldSetResponderCapture={() => true}
        onMoveShouldSetResponderCapture={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => {
          said.current = value;
          frame.current = { left: 0, width: 0 };
          finger.current = event.nativeEvent.pageX;
          measure();
        }}
        onResponderMove={move}
        onResponderRelease={move}
        style={styles.track}>
        <View pointerEvents="none" style={styles.rail} />
        <View pointerEvents="none" style={styles.stops}>
          {index > 0 ? (
            <View
              style={[
                styles.filled,
                { width: `${share(index) * 100}%` },
                glow(`linear-gradient(90deg, ${hexAlpha(color, 0.4)}, ${color})`),
              ]}
            />
          ) : null}
          {stops.map((stop, at) => (
            <View key={stop} style={[styles.stop, { left: `${share(at) * 100}%` }]}>
              {at === index ? (
                <View
                  testID="effort-knob"
                  style={[styles.knob, { boxShadow: `0px 0px 18px ${hexAlpha(color, 0.9)}, 0px 2px 6px rgba(0,0,0,0.5)` }]}
                />
              ) : (
                <View style={styles.ring}>
                  <View
                    testID={at < index ? 'effort-passed' : 'effort-ahead'}
                    style={[styles.dot, { backgroundColor: at < index ? color : '#8d929d' }]}
                  />
                </View>
              )}
            </View>
          ))}
        </View>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.ends}>
        <Text variant="caption" color="secondary" style={quiet}>Faster</Text>
        <Text variant="caption" color="secondary" style={quiet}>Thinks longer</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  value: { fontWeight: '600', fontSize: 16 },
  track: { height: 44, marginTop: 13 },
  rail: {
    position: 'absolute',
    left: INSET,
    right: INSET,
    top: 20,
    height: 4,
    borderRadius: 2,
    backgroundColor: hexAlpha(Palette.textPrimary, 0.14),
  },
  stops: { position: 'absolute', left: INSET, right: INSET, top: 0, bottom: 0 },
  filled: { position: 'absolute', left: 0, top: 20, height: 4, borderRadius: 2 },
  stop: { position: 'absolute', top: 0, width: 44, height: 44, marginLeft: -22, alignItems: 'center', justifyContent: 'center' },
  ring: {
    width: 14,
    height: 14,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  knob: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#ffffff' },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 1, gap: 12 },
});
