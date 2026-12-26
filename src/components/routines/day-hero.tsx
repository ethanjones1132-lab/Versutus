import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { DayRing } from '@/components/material/liquid';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { hourTone } from '@/lib/material/day-hours';
import type { DayRingModel, RingMark } from '@/lib/routines/day-ring';
import { clockFace, relativeUntil, nameToWrap } from '@/lib/routines/day-words';
import { hexAlpha } from '@/lib/stage/composer-light';

const PAGE = 393;
const RING = { above: 176, radius: 127, thick: 40, below: 182 };
const LABELS = [
  { hour: 6, out: 44, half: '6 AM', full: '6' },
  { hour: 12, out: 33, half: 'Noon', full: '12' },
  { hour: 18, out: 44, half: '6 PM', full: '18' },
] as const;

type DayHeroProps = {
  ring: DayRingModel;
  now: Date;
  hour12: boolean;
  active: boolean;
  /** No routine has been made yet. */
  empty: boolean;
  /** Said when nothing is coming up, and there are routines. */
  idle: string;
  /** Who is not answering, when that is why there is nothing here. */
  down?: string;
  onOpen: (key: string) => void;
};

/** Today, filling from midnight at the top round to now, with what comes next inside it. */
export function DayHero({ ring, now, hour12, active, empty, idle, down, onOpen }: DayHeroProps) {
  const { width, fontScale } = useWindowDimensions();
  const k = Math.min(width, 440) / PAGE;
  const x = width / 2;
  const y = RING.above * k;
  const radius = RING.radius * k;
  const room = (radius - (RING.thick * k) / 2) * 2;
  const next = ring.next;
  const [head, tail] = down && empty
    ? ['Can’t see your routines', `${down} isn’t answering`]
    : empty
      ? ['Nothing planned yet', 'Give a Bot a job and a time']
      : ['Nothing coming up', idle];
  const said = next ? ring.summary : `${head}. ${tail}.`;
  const inside = <Inside ring={ring} now={now} hour12={hour12} head={head} tail={tail} k={k} named={fontScale <= 1.2} />;
  const place = [styles.inside, { left: x - room / 2, top: y - room / 2, width: room, height: room, borderRadius: room / 2 }];
  return (
    <View>
      <View style={{ width, height: (RING.above + RING.below) * k }}>
        <DayRing width={width} height={(RING.above + RING.below) * k} x={x} y={y} radius={radius} thick={RING.thick * k} now={ring.nowHour / 24} active={active} rise />
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
          {ring.marks.map((mark) => (
            <Mark key={mark.key} mark={mark} x={x} y={y} radius={radius} />
          ))}
          {LABELS.map((label) => {
            const at = onRing(label.hour, x, y, radius + label.out * k);
            return (
              <Text key={label.hour} color="secondary" maxFontSizeMultiplier={1.2} style={[styles.hour, { left: at.x - 26, top: at.y - 9 }]}>
                {hour12 ? label.half : label.full}
              </Text>
            );
          })}
        </View>
        {next ? (
          <PressableScale accessibilityRole="button" accessibilityLabel={said} accessibilityHint="Opens this routine" onPress={() => onOpen(next.key)} style={place}>
            {inside}
          </PressableScale>
        ) : (
          <View accessible accessibilityRole="summary" accessibilityLabel={said} style={place}>
            {inside}
          </View>
        )}
      </View>
      {fontScale > 1.2 ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={styles.under}>{next ? next.name : tail}</Text>
        </View>
      ) : null}
    </View>
  );
}

function Inside({ ring, now, hour12, head, tail, k, named }: Pick<DayHeroProps, 'ring' | 'now' | 'hour12'> & { head: string; tail: string; k: number; named: boolean }) {
  const next = ring.next;
  if (!next) {
    return (
      <>
        <Text maxFontSizeMultiplier={1.2} style={styles.none}>{head}</Text>
        {named ? <Text color="secondary" style={styles.name}>{tail}</Text> : null}
      </>
    );
  }
  const face = clockFace(new Date(next.at), hour12);
  const wait = relativeUntil(next.at, now.getTime());
  return (
    <>
      <Text color="secondary" maxFontSizeMultiplier={1.2} style={styles.wait}>{wait === 'due' ? 'Next, now' : `Next, ${wait}`}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.1} style={[styles.clock, { fontSize: 58 * k, lineHeight: 64 * k }]}>
        {face.clock}
        {face.meridiem ? <Text maxFontSizeMultiplier={1.1} style={[styles.meridiem, { fontSize: 29 * k }]}>{` ${face.meridiem}`}</Text> : null}
      </Text>
      {named ? <Text numberOfLines={2} style={styles.name}>{nameToWrap(next.name)}</Text> : null}
    </>
  );
}

export function onRing(hour: number, x: number, y: number, radius: number): { x: number; y: number } {
  const angle = (hour / 24) * Math.PI * 2;
  return { x: x + Math.sin(angle) * radius, y: y - Math.cos(angle) * radius };
}

/** A run on the ring: a lit bead once it is done, a dark one where it was missed, an open one ahead, and a wide lit rim for the next. */
export function Mark({ mark, x, y, radius }: { mark: Pick<RingMark, 'hour' | 'state'>; x: number; y: number; radius: number }) {
  const size = mark.state === 'next' ? 14 : 8;
  const at = onRing(mark.hour, x, y, radius);
  const half = (value: number) => Math.round((value - size / 2) * 2) / 2;
  return (
    <View
      style={[
        styles.mark,
        { left: half(at.x), top: half(at.y), width: size, height: size, borderRadius: size / 2 },
        mark.state === 'done'
          ? styles.done
          : mark.state === 'missed'
            ? styles.missed
          : mark.state === 'later'
            ? styles.later
            : [styles.next, { boxShadow: `0px 0px 14px ${hexAlpha(hourTone(mark.hour).from, 0.9)}` }],
      ]}
    />
  );
}

const styles = StyleSheet.create({
  inside: { position: 'absolute', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  wait: { fontSize: 14, lineHeight: 18, textAlign: 'center', alignSelf: 'stretch' },
  clock: { fontFamily: FontFamily.serif, letterSpacing: -1, textAlign: 'center', alignSelf: 'stretch', marginTop: 2 },
  meridiem: { fontFamily: FontFamily.serif, letterSpacing: 0 },
  name: { fontSize: 14.5, lineHeight: 19, textAlign: 'center', alignSelf: 'stretch', marginTop: 4, paddingHorizontal: 10 },
  none: { fontFamily: FontFamily.serif, fontSize: 32, lineHeight: 34, textAlign: 'center', alignSelf: 'stretch' },
  under: { fontSize: 16, lineHeight: 22, textAlign: 'center', paddingHorizontal: 24 },
  hour: { position: 'absolute', width: 52, textAlign: 'center', fontSize: 13, lineHeight: 18 },
  mark: { position: 'absolute' },
  done: { backgroundColor: '#ffffff', boxShadow: '0px 0px 9px rgba(255, 255, 255, 0.7)' },
  missed: { backgroundColor: '#0b0a10', borderWidth: 1.5, borderColor: 'rgba(255, 255, 255, 0.45)' },
  later: { backgroundColor: 'rgba(255, 255, 255, 0.08)', borderWidth: 1.5, borderColor: 'rgba(255, 255, 255, 0.55)' },
  next: { backgroundColor: '#0b0a10', borderWidth: 2.5, borderColor: '#ffffff' },
});
