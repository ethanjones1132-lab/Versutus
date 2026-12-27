import { Component, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { DAY_HOURS, hourTone } from '@/lib/material/day-hours';
import { mixHex } from '@/lib/material/ink';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

import {
  LINE_THICK,
  TUBE_THICK,
  type DayRingProps,
  type LiquidLineProps,
  type LiquidShelfProps,
  type LiquidTubeProps,
} from './liquid-props';
import { liveLiquid } from './live';

/** A picture that will not draw costs its finish, never the page. */
class PictureBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const HIDDEN = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const;

/** Glasses of the Bots' own liquid, standing on one floor. Pictures only: whoever draws them says what they mean. */
export function LiquidShelf(props: LiquidShelfProps) {
  const live = liveLiquid();
  const plain = <PlainShelf {...props} />;
  return (
    <View {...HIDDEN} testID="liquid-shelf" pointerEvents="none">
      {live ? <PictureBoundary fallback={plain}><live.LiveShelf {...props} /></PictureBoundary> : plain}
    </View>
  );
}

/** A lying vial of it: how much of one limit is left. */
export function LiquidTube(props: LiquidTubeProps) {
  const live = liveLiquid();
  const plain = <PlainTube {...props} />;
  return (
    <View {...HIDDEN} testID="liquid-tube" pointerEvents="none" style={{ width: props.width, height: TUBE_THICK }}>
      {live ? <PictureBoundary fallback={plain}><live.LiveTube {...props} /></PictureBoundary> : plain}
    </View>
  );
}

/** The day, filling clockwise from midnight at the top. */
export function DayRing(props: DayRingProps) {
  const live = liveLiquid();
  const plain = <PlainRing {...props} />;
  return (
    <View {...HIDDEN} testID="day-ring" pointerEvents="none">
      {live ? <PictureBoundary fallback={plain}><live.LiveRing {...props} /></PictureBoundary> : plain}
    </View>
  );
}

/** The day's ring unrolled into a vertical line of the same liquid. */
export function LiquidLine(props: LiquidLineProps) {
  const live = liveLiquid();
  const plain = <PlainLine {...props} />;
  return (
    <View {...HIDDEN} testID="liquid-line" pointerEvents="none" style={{ width: LINE_THICK, height: props.height }}>
      {live ? <PictureBoundary fallback={plain}><live.LiveLine {...props} /></PictureBoundary> : plain}
    </View>
  );
}

function PlainShelf({ glasses, width, height }: LiquidShelfProps) {
  return (
    <View style={{ width, height }}>
      {glasses.map((glass) => {
        const wall = Math.max(1.5, glass.width * 0.05);
        const inside = glass.height * 0.8;
        return (
          <View
            key={glass.key}
            style={[
              styles.glass,
              {
                left: glass.x - glass.width / 2,
                top: glass.y - glass.height / 2,
                width: glass.width,
                height: glass.height,
                borderBottomLeftRadius: glass.width * 0.16,
                borderBottomRightRadius: glass.width * 0.16,
                borderColor: hexAlpha(glass.ink.from, 0.5),
                backgroundColor: hexAlpha(glass.ink.to, 0.14),
                padding: wall,
                paddingBottom: glass.width * 0.09,
              },
            ]}>
            <View
              style={[
                { height: Math.max(glass.level > 0 ? 2 : 0, inside * glass.level), borderBottomLeftRadius: glass.width * 0.1, borderBottomRightRadius: glass.width * 0.1 },
                glow(`linear-gradient(180deg, ${glass.ink.from}, ${glass.ink.to})`),
              ]}
            />
          </View>
        );
      })}
    </View>
  );
}

function PlainTube({ ink, level, width }: LiquidTubeProps) {
  const inside = width - 4;
  return (
    <View style={[styles.tube, { width, borderColor: hexAlpha(ink.from, 0.4), backgroundColor: hexAlpha(ink.to, 0.14) }]}>
      {level > 0 ? (
        <View
          style={[
            styles.vein,
            { width: Math.max(TUBE_THICK - 4, inside * level) },
            glow(`linear-gradient(180deg, ${ink.from}, ${ink.to})`),
          ]}
        />
      ) : null}
    </View>
  );
}

/** Dots round the clock face, lit up to now. */
function PlainRing({ width, height, x, y, radius, thick, now }: DayRingProps) {
  const count = (DAY_HOURS.length - 1) * 6;
  const size = thick * 0.36;
  return (
    <View style={{ width, height }}>
      {Array.from({ length: count }, (_, at) => {
        const turn = (at + 0.5) / count;
        const angle = turn * Math.PI * 2;
        const { from, to } = hourTone(turn * 24);
        return (
          <View
            key={at}
            style={[
              styles.dot,
              {
                left: x + Math.sin(angle) * radius - size / 2,
                top: y - Math.cos(angle) * radius - size / 2,
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: turn <= now ? from : hexAlpha(to, 0.3),
              },
            ]}
          />
        );
      })}
    </View>
  );
}

/** The still version: the hour's colours down a rounded glass rail, with its specular edge. */
function PlainLine({ height, stops }: LiquidLineProps) {
  const gradient = stops.length > 1
    ? `linear-gradient(180deg, ${stops.map(({ at, ink }) => `${mixHex(ink.from, ink.to, 0.12)} ${at * 100}%`).join(', ')})`
    : `linear-gradient(90deg, ${(stops[0]?.ink ?? hourTone(12)).from}, ${(stops[0]?.ink ?? hourTone(12)).to})`;
  return (
    <View style={[styles.line, { height }]}>
      <View style={[StyleSheet.absoluteFill, glow(gradient)]} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, glow(LINE_SHEEN)]} />
    </View>
  );
}

const LINE_SHEEN = 'linear-gradient(90deg, rgba(255, 255, 255, 0.30), transparent 34%, transparent 66%, rgba(0, 0, 0, 0.40))';

const styles = StyleSheet.create({
  glass: { position: 'absolute', borderWidth: 1, borderTopLeftRadius: 3, borderTopRightRadius: 3, justifyContent: 'flex-end', overflow: 'hidden' },
  tube: { height: TUBE_THICK, borderRadius: TUBE_THICK / 2, borderWidth: 1, padding: 1, justifyContent: 'center', overflow: 'hidden' },
  vein: { height: TUBE_THICK - 4, borderRadius: TUBE_THICK / 2 },
  dot: { position: 'absolute' },
  line: {
    width: LINE_THICK,
    borderRadius: LINE_THICK / 2,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    overflow: 'hidden',
  },
});
