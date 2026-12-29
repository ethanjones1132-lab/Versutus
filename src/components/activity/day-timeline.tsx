import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useLaneTone } from '@/components/activity/lit-shell';
import { glow } from '@/components/bots/bot-card';
import { PALE, WideKey } from '@/components/material/keys';
import { PressableScale, Skeleton, Text } from '@/components/ui';
import { variantFontScaleCap } from '@/components/ui/Text';
import { FontFamily, Spacing } from '@/constants/tokens';
import { backendBook, untitledName } from '@/lib/activity/backends';
import {
  DAY_WINDOW,
  drawnBars,
  markCaption,
  markPlace,
  NOT_RECORDED,
  type DayMark,
  type DrawnBar,
} from '@/lib/activity/day-spans';
import type { BotCrestTone } from '@/lib/bot-avatar';
import { nameToWrap } from '@/lib/routines/day-words';
import type { PublicBot } from '@/lib/gateway/bots';
import { haptics } from '@/lib/haptics';
import { hexAlpha } from '@/lib/stage/composer-light';

/** The line's touch area, and how tall what lies on it is. */
const LINE = 48;
const BAR = 8;
/** Work that overlaps is set this far above or below. */
const STRAND = 11;
const HOUR = 3_600_000;
const SPAN = DAY_WINDOW.backMs + DAY_WINDOW.aheadMs;
const NOW_AT = DAY_WINDOW.backMs / SPAN;
const TICK_WIDTH = 44;
const SAME_SPOT_PX = 12;

type Props = {
  now: number;
  /** The window's marks, in order. */
  marks: DayMark[];
  bots: PublicBot[];
  backends: { id: string; label: string }[];
  focused: boolean;
  loading: boolean;
  journal: 'kept' | 'none' | 'failed';
  /** Every read behind the panel landed whole, so no marks means nothing happened. */
  emptyProven: boolean;
  canOpen: (mark: DayMark) => boolean;
  onOpen: (mark: DayMark) => void;
};

type Drawn = DrawnBar & { strand: number };

/** Bars as they lie on the line. One that overlaps another is set beside it, above then below. */
export function strandsOf(marks: DayMark[], width: number): Drawn[] {
  const perMs = width / SPAN;
  const lanes = [...new Set(marks.map((mark) => mark.lane))];
  const bars = lanes.flatMap((lane) => drawnBars(marks.filter((mark) => mark.lane === lane), width)).sort((a, b) => a.from - b.from);
  const ends: number[] = [];
  return bars.map((bar) => {
    const from = bar.from * perMs;
    const free = ends.findIndex((end) => end <= from);
    const strand = Math.min(free >= 0 ? free : ends.length, 2);
    ends[strand] = Math.max(ends[strand] ?? 0, from + Math.max(BAR, (bar.to - bar.from) * perMs) + 2);
    return { ...bar, strand };
  });
}

/** 0 on the line, 1 above, 2 below. */
const strandTop = (strand: number) => (strand === 0 ? 0 : strand === 1 ? -STRAND : STRAND);

/**
 * How far in from the left something this wide may start and still not pass
 * Now: finished work is never drawn into the time that has not happened.
 */
function beforeNow(left: number, drawn: number, width: number): number {
  return width > 0 ? Math.min(left, NOW_AT * width - drawn) : left;
}

/** A mark's left and right edge on a track this wide. */
function edges(mark: DayMark, now: number, width: number): [number, number] {
  const place = markPlace(mark, now);
  const left = (place.left / 100) * width;
  if (mark.shape === 'bar') {
    const drawn = Math.max(BAR, (place.width / 100) * width);
    const from = mark.live ? left : beforeNow(left, drawn, width);
    return [from, from + drawn];
  }
  if (mark.shape === 'outline') {
    const at = Math.min(Math.max(left - 8, 0), Math.max(width - 16, 0));
    return [at, at + 16];
  }
  // A dot is placed by its centre, 7 across.
  const centre = beforeNow(left, 3.5, width);
  return [centre, centre];
}

function LivePulse({ moves, style }: { moves: boolean; style: ViewStyle[] }) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (!moves) return undefined;
    opacity.set(withRepeat(withTiming(0.6, { duration: 1800 }), -1, true));
    return () => opacity.set(1);
  }, [moves, opacity]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View style={[...style, pulse]} />;
}

function barStyle(tone: BotCrestTone, live: boolean): ViewStyle[] {
  return [
    styles.fill,
    glow(
      live
        ? `linear-gradient(90deg, ${tone.from} 0%, #ffffff 100%)`
        : `linear-gradient(180deg, rgba(255, 255, 255, 0.82) 0%, ${tone.from} 55%)`,
    ),
    { boxShadow: `0px 0px ${live ? 20 : 16}px 2px ${hexAlpha(tone.from, live ? 0.9 : 0.7)}` },
  ];
}

/** One mark on the line, in the light of whoever it belongs to. */
function MarkShape({
  mark,
  from,
  to,
  strand,
  now,
  width,
  grown,
  dimmed,
  moves,
}: {
  mark: DayMark;
  from: number;
  to: number;
  strand: number;
  now: number;
  width: number;
  /** The picked one. */
  grown: boolean;
  dimmed: boolean;
  moves: boolean;
}) {
  const tone = useLaneTone(mark.botId);
  const place = markPlace({ ...mark, from, to }, now);
  // A dot only ever grows round: a tall one would look like work.
  const height = mark.shape === 'dot' ? (grown ? 13 : 7) : grown ? 16 : mark.shape === 'outline' ? 11 : BAR;
  const box: ViewStyle = {
    position: 'absolute',
    top: LINE / 2 + strandTop(strand) - height / 2,
    height,
    opacity: dimmed && !grown ? 0.45 : 1,
  };
  const at = (place.left / 100) * width;
  if (mark.shape === 'dot') {
    const centre = beforeNow(at, height / 2, width);
    return (
      <View
        style={[
          box,
          styles.dot,
          grown && styles.dotPicked,
          { left: centre < at ? centre : `${place.left}%`, backgroundColor: hexAlpha(tone.from, 0.95), boxShadow: `0px 0px 10px ${hexAlpha(tone.from, 0.6)}` },
        ]}
      />
    );
  }
  if (mark.shape === 'outline') {
    const left = width > 0 ? edges(mark, now, width)[0] : `${place.left}%`;
    return <View style={[box, styles.routine, { left: left as number, borderColor: hexAlpha(tone.from, 0.8) }]} />;
  }
  const start = mark.live ? at : beforeNow(at, Math.max(BAR, (place.width / 100) * width), width);
  return (
    <View style={[box, styles.bar, { left: start < at ? start : `${place.left}%`, width: `${place.width}%` }]}>
      {mark.live ? <LivePulse moves={moves} style={barStyle(tone, true)} /> : <View style={barStyle(tone, false)} />}
    </View>
  );
}

/** Uncovers the line left to right, once, when the first marks land. */
function FirstLight({ width, ready, children }: { width: number; ready: boolean; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  const light = useSharedValue(0);
  const lit = useRef(false);
  useEffect(() => {
    if (!ready || lit.current) return;
    lit.current = true;
    light.set(withTiming(1, { duration: 720, easing: Easing.out(Easing.cubic) }));
  }, [light, ready]);
  const shift = reduced || !ready ? 0 : width;
  const cover = useAnimatedStyle(() => ({ transform: [{ translateX: -(1 - light.get()) * shift }] }));
  const hold = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - light.get()) * shift }] }));
  return (
    <Animated.View style={[styles.cover, cover]}>
      <Animated.View style={hold}>{children}</Animated.View>
    </Animated.View>
  );
}

/** A label's box grows with its text, as far as that text is let grow. */
const tickBox = (fontScale: number) => TICK_WIDTH * Math.min(Math.max(fontScale, 1), variantFontScaleCap.micro!);

/** The hours named under the line. Each is shown whole or not at all. */
export function hourTicks(now: number, width: number, fontScale = 1): { at: number; left: number; label: string }[] {
  const box = tickBox(fontScale);
  const start = now - DAY_WINDOW.backMs;
  const hour = new Date(start);
  hour.setMinutes(0, 0, 0);
  const out: { at: number; left: number; label: string }[] = [];
  for (let at = hour.getTime(); at <= start + SPAN; at += HOUR) {
    const share = (at - start) / SPAN;
    const left = share * width - box / 2;
    if (new Date(at).getHours() % 2 !== 0 || left < 0 || left > width - box) continue;
    // Its box would touch the one that says Now.
    if (Math.abs(share - NOW_AT) * width <= box) continue;
    out.push({ at, left, label: new Date(at).toLocaleTimeString([], { hour: 'numeric' }) });
  }
  // They are two hours apart. Where that is too close, every other one is left out.
  const apart = ((2 * HOUR) / SPAN) * width;
  let every = 1;
  while (apart > 0 && apart * every <= box) every *= 2;
  return out.filter((_, index) => (out.length - 1 - index) % every === 0);
}

/** The last eight hours and the next two as one line, each mark in its Bot's light. */
export function DayTimeline({ now, marks, bots, backends, focused, loading, journal, emptyProven, canOpen, onOpen }: Props) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const box = tickBox(fontScale);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const lastX = useRef<number | null>(null);
  const strands = useMemo(() => strandsOf(marks, width), [marks, width]);
  const picked = marks.find((mark) => mark.id === pickedId);
  const book = backendBook(backends);
  const ownerOf = (mark: DayMark) =>
    mark.botId
      ? (bots.find((bot) => bot.id === mark.botId)?.displayName ?? mark.botId)
      : (book.name(mark.backendId) ?? NOT_RECORDED);

  const pick = (mark: DayMark | undefined) => {
    void haptics.selection();
    setPickedId(mark?.id ?? null);
  };
  const tap = (x: number) => {
    const distance = (mark: DayMark) => {
      const [left, right] = edges(mark, now, width);
      return x < left ? left - x : x > right ? x - right : 0;
    };
    const nearest = marks.reduce((best, mark) => (distance(mark) < distance(best) ? mark : best));
    // Everything under the finger, and what is drawn as one with it, so all of it can be reached.
    const touched = marks.filter((mark) => distance(mark) <= distance(nearest));
    const under = marks.filter(
      (mark) => touched.includes(mark) || strands.some((bar) => bar.marks.includes(mark) && bar.marks.some((one) => touched.includes(one))),
    );
    const held = under.findIndex((mark) => mark.id === pickedId);
    const same = lastX.current !== null && Math.abs(lastX.current - x) <= SAME_SPOT_PX;
    lastX.current = x;
    // The same spot again walks through them, then off the end.
    if (held >= 0 && (same || under.length === 1)) pick(under[held + 1]);
    else pick(nearest);
  };
  const step = (by: 1 | -1) => {
    const at = marks.findIndex((mark) => mark.id === pickedId);
    pick(marks[at < 0 ? (by > 0 ? 0 : marks.length - 1) : Math.min(marks.length - 1, Math.max(0, at + by))]);
  };

  const owner = picked ? ownerOf(picked) : '';
  const caption = picked ? markCaption(picked, owner, now) : undefined;
  const title = picked?.untitled ? untitledName(owner === NOT_RECORDED ? undefined : owner) : picked?.title;
  // Marks already here are drawn; only an empty line waits for the feed.
  const reading = loading && marks.length === 0;
  const shape = (mark: DayMark, from: number, to: number, strand: number, grown: boolean, key: string) => (
    <MarkShape
      key={key}
      mark={mark}
      from={from}
      to={to}
      strand={strand}
      now={now}
      width={width}
      grown={grown}
      dimmed={!!picked}
      moves={focused && !reduced}
    />
  );

  return (
    <View>
      {reading ? <View style={styles.waiting}><Skeleton height={2} /></View> : null}
      {!reading && marks.length === 0 && emptyProven ? (
        <Text color="secondary" style={styles.empty}>Nothing in the last 8 hours.</Text>
      ) : null}
      <View testID="day-track" style={styles.measure} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} />
      {marks.length ? (
        <>
          <Pressable
            onPress={(event) => {
              const x = event?.nativeEvent?.locationX;
              if (Number.isFinite(x)) tap(x);
            }}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={`Last 8 hours, ${marks.length} ${marks.length === 1 ? 'mark' : 'marks'}`}
            accessibilityValue={caption ? { text: caption } : undefined}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'decrement' ? -1 : 1)}>
            {/* Nothing inside takes the touch, so its place is measured on the line. */}
            <View pointerEvents="none" style={styles.line}>
              <View style={[styles.rail, glow('linear-gradient(90deg, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0.24) 80%, rgba(255,255,255,0.05) 100%)')]} />
              <FirstLight width={width} ready={width > 0}>
                <View style={styles.line}>
                  {strands.map((bar) => {
                    const first = bar.marks[0];
                    const alone = bar.marks.length === 1 && first.id === picked?.id;
                    return shape(first, bar.from, bar.to, bar.strand, alone, first.id);
                  })}
                  {strands.map((bar) =>
                    picked && bar.marks.length > 1 && bar.marks.some((mark) => mark.id === picked.id)
                      ? shape(picked, picked.from, picked.to, bar.strand, true, 'picked')
                      : null,
                  )}
                  {marks
                    .filter((mark) => mark.shape !== 'bar')
                    .map((mark) => shape(mark, mark.from, mark.to, 0, mark.id === picked?.id, mark.id))}
                </View>
              </FirstLight>
              <View style={styles.nowLine} />
            </View>
          </Pressable>
          <View style={styles.ticks}>
            {width > 0 ? (
              <Text variant="micro" style={[styles.tick, { left: NOW_AT * width - box / 2, width: box }]}>Now</Text>
            ) : null}
            {hourTicks(now, width, fontScale).map((tick) => (
              <Text key={tick.at} variant="micro" color="secondary" style={[styles.tick, { left: tick.left, width: box }]}>
                {tick.label}
              </Text>
            ))}
          </View>
        </>
      ) : null}

      {picked && caption ? (
        <View style={styles.caption}>
          <View accessible accessibilityLabel={`${caption}: ${title}`} style={styles.captionText}>
            <Text numberOfLines={2} style={styles.captionTitle}>{nameToWrap(title ?? '')}</Text>
            <Text color="secondary" style={styles.captionLine}>{caption}</Text>
          </View>
          {canOpen(picked) ? (
            <PressableScale onPress={() => onOpen(picked)} accessibilityRole="button" accessibilityLabel="Open" style={styles.open}>
              <Text variant="callout">Open</Text>
            </PressableScale>
          ) : null}
        </View>
      ) : null}
      {journal === 'none' ? (
        <Text variant="caption" color="tertiary">This Gate does not record when Bots worked, so chats show as dots.</Text>
      ) : null}
      {journal === 'failed' ? (
        <Text variant="caption" color="tertiary">Chat times could not be read, so chats show as dots.</Text>
      ) : null}
    </View>
  );
}

/** In place of the day before anything was read: whose day it will be, and the way there. */
export function DayAway({
  text,
  action,
  disabled,
  onPress,
}: {
  text: string;
  action: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View style={styles.away}>
      <Text color="secondary" style={styles.awayText}>{text}</Text>
      <WideKey
        label={action}
        ink={PALE}
        disabled={disabled}
        onPress={() => {
          void haptics.selection();
          onPress();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  measure: { height: 0, alignSelf: 'stretch' },
  empty: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  cover: { overflow: 'hidden' },
  waiting: { height: LINE, justifyContent: 'center' },
  line: { height: LINE },
  rail: { position: 'absolute', left: 0, right: 0, top: LINE / 2 - 0.75, height: 1.5 },
  bar: { minWidth: BAR },
  fill: { flex: 1, borderRadius: 9 },
  dot: { width: 7, marginLeft: -3.5, borderRadius: 3.5 },
  dotPicked: { width: 13, marginLeft: -6.5, borderRadius: 6.5 },
  routine: { width: 16, borderRadius: 7, borderWidth: 1.5 },
  nowLine: {
    position: 'absolute',
    left: `${NOW_AT * 100}%`,
    top: LINE / 2 - 14,
    height: 29,
    width: 1.5,
    backgroundColor: '#ffffff',
    boxShadow: '0px 0px 12px rgba(255, 255, 255, 0.9)',
  },
  ticks: { height: 24 },
  tick: { position: 'absolute', top: 1, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  caption: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingTop: Spacing.two },
  captionText: { flex: 1, minWidth: 0 },
  captionTitle: { fontFamily: FontFamily.sans, fontSize: 16.5, lineHeight: 22 },
  captionLine: { fontSize: 14, lineHeight: 19 },
  open: {
    height: 44,
    borderRadius: 22,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  away: { gap: 18, alignItems: 'center' },
  awayText: { fontSize: 16, lineHeight: 23, textAlign: 'center', alignSelf: 'stretch' },
});
