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

import { Face, useLaneTone } from '@/components/activity/lit-shell';
import { glow } from '@/components/bots/bot-card';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { PressableScale, Skeleton, Text } from '@/components/ui';
import { variantFontScaleCap } from '@/components/ui/Text';
import { Spacing } from '@/constants/tokens';
import { backendBook, untitledName } from '@/lib/activity/backends';
import {
  DAY_WINDOW,
  drawnBars,
  durationWords,
  markCaption,
  markPlace,
  minutesToday,
  NOT_RECORDED,
  type DayMark,
} from '@/lib/activity/day-spans';
import type { BotCrestTone } from '@/lib/bot-avatar';
import type { PublicBot } from '@/lib/gateway/bots';
import { haptics } from '@/lib/haptics';
import { hexAlpha } from '@/lib/stage/composer-light';

const FACE = 32;
const GAP = 10;
/** Where a lane's track starts. */
const TRACK_LEFT = FACE + GAP;
const LANE = 44;
const HOUR = 3_600_000;
const SPAN = DAY_WINDOW.backMs + DAY_WINDOW.aheadMs;
const NOW_AT = DAY_WINDOW.backMs / SPAN;
const TICK_WIDTH = 44;
const SAME_SPOT_PX = 12;

type Lane = { key: string; name: string; botId?: string; mark?: string; marks: DayMark[] };

type Props = {
  now: number;
  /** The window's marks, and the ones since midnight that minutes are counted from. */
  marks: DayMark[];
  todayMarks: DayMark[];
  bots: PublicBot[];
  wentUnread?: (bot: PublicBot) => boolean;
  defaultBotId?: string;
  backends: { id: string; label: string }[];
  focused: boolean;
  loading: boolean;
  journal: 'kept' | 'none' | 'failed';
  /** Every read behind the panel landed whole, so no marks means nothing happened. */
  emptyProven: boolean;
  canOpen: (mark: DayMark) => boolean;
  onOpen: (mark: DayMark) => void;
};

/** Default Bot first, then the roster's order, then backends in the feed's. */
function lanesOf({ marks, bots, defaultBotId, backends }: Pick<Props, 'marks' | 'bots' | 'defaultBotId' | 'backends'>): Lane[] {
  const grouped = new Map<string, DayMark[]>();
  for (const mark of marks) grouped.set(mark.lane, [...(grouped.get(mark.lane) ?? []), mark]);
  const order = [...bots]
    .sort((a, b) => Number(b.id === defaultBotId) - Number(a.id === defaultBotId))
    .map((bot) => `bot:${bot.id}`);
  const backendOrder = backends.map((backend) => `backend:${backend.id}`);
  const rank = (key: string) => {
    const bot = order.indexOf(key);
    if (bot >= 0) return bot;
    if (key.startsWith('bot:')) return order.length;
    const backend = backendOrder.indexOf(key);
    return order.length + 1 + (backend >= 0 ? backend : backendOrder.length);
  };
  const book = backendBook(backends);
  return [...grouped.keys()]
    .sort((a, b) => rank(a) - rank(b))
    .map((key) => {
      const own = grouped.get(key)!;
      const botId = key.startsWith('bot:') ? key.slice(4) : undefined;
      const backendId = key.slice('backend:'.length);
      const name = botId
        ? (bots.find((bot) => bot.id === botId)?.displayName ?? botId)
        : (book.name(backendId) ?? NOT_RECORDED);
      return { key, name, botId, mark: botId ? undefined : book.mark(backendId), marks: own };
    });
}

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
    const drawn = Math.max(7, (place.width / 100) * width);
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
        ? `linear-gradient(90deg, ${tone.to} 0%, #ffffff 100%)`
        : `linear-gradient(180deg, ${tone.from} 0%, ${tone.to} 100%)`,
    ),
    { boxShadow: live ? `0 0 16px ${hexAlpha(tone.from, 0.9)}` : `0 0 12px ${hexAlpha(tone.from, 0.35)}` },
  ];
}

function LaneRow({
  lane,
  now,
  width,
  picked,
  dimmed,
  moves,
  onTap,
  onStep,
}: {
  lane: Lane;
  now: number;
  width: number;
  picked?: DayMark;
  /** Something is picked somewhere in the panel. */
  dimmed: boolean;
  moves: boolean;
  onTap: (x: number) => void;
  onStep: (by: 1 | -1) => void;
}) {
  const tone = useLaneTone(lane.botId);
  const own = picked && lane.marks.some((mark) => mark.id === picked.id) ? picked : undefined;

  const draw = (mark: DayMark, from: number, to: number, grown: boolean, key: string) => {
    const place = markPlace({ ...mark, from, to }, now);
    // A dot only ever grows round: a tall one would look like work.
    const height = mark.shape === 'dot' ? (grown ? 13 : 7) : grown ? 21 : 13;
    const box: ViewStyle = { position: 'absolute', top: (LANE - height) / 2, height, opacity: dimmed && !grown ? 0.45 : 1 };
    const at = (place.left / 100) * width;
    if (mark.shape === 'dot') {
      const centre = beforeNow(at, height / 2, width);
      return (
        <View
          key={key}
          style={[
            box,
            styles.dot,
            grown && styles.dotPicked,
            { left: centre < at ? centre : `${place.left}%`, backgroundColor: hexAlpha(tone.from, 0.9) },
          ]}
        />
      );
    }
    if (mark.shape === 'outline') {
      const left = width > 0 ? edges(mark, now, width)[0] : `${place.left}%`;
      return <View key={key} style={[box, styles.routine, { left: left as number, borderColor: hexAlpha(tone.from, 0.7) }]} />;
    }
    const start = mark.live ? at : beforeNow(at, Math.max(7, (place.width / 100) * width), width);
    return (
      <View key={key} style={[box, styles.bar, { left: start < at ? start : `${place.left}%`, width: `${place.width}%` }]}>
        {mark.live ? <LivePulse moves={moves} style={barStyle(tone, true)} /> : <View style={barStyle(tone, false)} />}
      </View>
    );
  };

  const groups = drawnBars(lane.marks, width);
  return (
    <Pressable
      onPress={(event) => {
        const x = event?.nativeEvent?.locationX;
        if (Number.isFinite(x)) onTap(x - TRACK_LEFT);
      }}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`${lane.name}, ${lane.marks.length} ${lane.marks.length === 1 ? 'mark' : 'marks'}`}
      accessibilityValue={own ? { text: markCaption(own, lane.name, now) } : undefined}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => onStep(event.nativeEvent.actionName === 'decrement' ? -1 : 1)}>
      {/* Nothing inside takes the touch, so its place is measured on the lane. */}
      <View pointerEvents="none" style={styles.lane}>
        <Face botId={lane.botId} mark={lane.mark} size={FACE} />
        <View style={styles.track}>
          <View style={styles.rail} />
          {groups.map((group) => {
            const first = group.marks[0];
            const grown = group.marks.length === 1 && first.id === own?.id;
            return draw(first, group.from, group.to, grown, first.id);
          })}
          {groups.map((group) =>
            own && group.marks.length > 1 && group.marks.some((mark) => mark.id === own.id)
              ? draw(own, own.from, own.to, true, 'picked')
              : null,
          )}
          {lane.marks
            .filter((mark) => mark.shape !== 'bar')
            .map((mark) => draw(mark, mark.from, mark.to, mark.id === own?.id, mark.id))}
        </View>
      </View>
    </Pressable>
  );
}

/** Uncovers the lanes left to right, once, when the first marks land. */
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

/** The hours named under the lanes. Each is shown whole or not at all. */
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

export function DayTimeline(props: Props) {
  const { now, marks, todayMarks, bots, focused, loading, journal, emptyProven, canOpen, onOpen } = props;
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const box = tickBox(fontScale);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const lastTap = useRef<{ lane: string; x: number } | null>(null);
  const lanes = useMemo(
    () => lanesOf({ marks, bots, defaultBotId: props.defaultBotId, backends: props.backends }),
    [marks, bots, props.defaultBotId, props.backends],
  );
  const picked = marks.find((mark) => mark.id === pickedId);
  const pickedLane = picked && lanes.find((lane) => lane.key === picked.lane);
  // A Bot whose backend went unread was not seen to be quiet.
  const quiet = bots.filter((bot) => !lanes.some((lane) => lane.botId === bot.id) && !props.wentUnread?.(bot));
  const minutes = [...new Set(todayMarks.map((mark) => mark.lane))].reduce(
    (total, lane) => total + minutesToday(todayMarks, lane, now),
    0,
  );

  const pick = (mark: DayMark | undefined) => {
    void haptics.selection();
    setPickedId(mark?.id ?? null);
  };
  const tap = (lane: Lane, x: number) => {
    const distance = (mark: DayMark) => {
      const [left, right] = edges(mark, now, width);
      return x < left ? left - x : x > right ? x - right : 0;
    };
    let next: DayMark | undefined = lane.marks.reduce((best, mark) => (distance(mark) < distance(best) ? mark : best));
    const nearest = next;
    const group = drawnBars(lane.marks, width).find((drawn) => drawn.marks.includes(nearest));
    const last = lastTap.current;
    const held = group?.marks.findIndex((mark) => mark.id === pickedId) ?? -1;
    if (!group || group.marks.length === 1) {
      // A mark standing alone: tapping it while picked lets it go.
      if (nearest.id === pickedId) next = undefined;
    } else if (held >= 0 && last?.lane === lane.key && Math.abs(last.x - x) <= SAME_SPOT_PX) {
      // The same spot again walks through what is drawn as one bar, then off its end.
      next = group.marks[held + 1];
    }
    lastTap.current = { lane: lane.key, x };
    pick(next);
  };
  const step = (lane: Lane, by: 1 | -1) => {
    const at = lane.marks.findIndex((mark) => mark.id === pickedId);
    const next = at < 0 ? (by > 0 ? 0 : lane.marks.length - 1) : Math.min(lane.marks.length - 1, Math.max(0, at + by));
    pick(lane.marks[next]);
  };

  const caption = picked && pickedLane ? markCaption(picked, pickedLane.name, now) : undefined;
  const title =
    picked?.untitled && pickedLane
      ? untitledName(pickedLane.name === NOT_RECORDED ? undefined : pickedLane.name)
      : picked?.title;
  // Marks already here are drawn; only an empty panel waits for the feed.
  const reading = loading && lanes.length === 0;

  return (
    <View style={styles.panel}>
      <View style={styles.head}>
        <Text variant="caption" color="secondary">Last 8 hours</Text>
        {minutes > 0 ? (
          <Text variant="caption" color="tertiary" style={styles.headPart}>{`${durationWords(minutes)} today, from this phone`}</Text>
        ) : null}
      </View>

      <View>
        <View
          testID="day-track"
          style={styles.measure}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        />
        {reading ? (
          <View style={styles.skeletons}>
            <Skeleton height={LANE} />
            <Skeleton height={LANE} />
            <Skeleton height={LANE} />
          </View>
        ) : lanes.length === 0 ? (
          emptyProven ? (
            <Text variant="caption" color="tertiary" style={styles.empty}>Nothing in the last 8 hours.</Text>
          ) : null
        ) : (
          <>
            <FirstLight width={width + TRACK_LEFT} ready={width > 0}>
              {lanes.map((lane) => (
                <LaneRow
                  key={lane.key}
                  lane={lane}
                  now={now}
                  width={width}
                  picked={picked}
                  dimmed={!!picked}
                  moves={focused && !reduced}
                  onTap={(x) => tap(lane, x)}
                  onStep={(by) => step(lane, by)}
                />
              ))}
            </FirstLight>
            <View pointerEvents="none" style={styles.nowArea}>
              <View
                style={[
                  styles.nowLine,
                  glow('linear-gradient(180deg, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.55) 100%)'),
                ]}
              />
            </View>
          </>
        )}
      </View>

      {lanes.length ? (
        <View style={styles.ticks}>
          {width > 0 ? (
            <Text variant="micro" color="secondary" style={[styles.tick, { left: TRACK_LEFT + NOW_AT * width - box / 2, width: box }]}>
              Now
            </Text>
          ) : null}
          {hourTicks(now, width, fontScale).map((tick) => (
            <Text key={tick.at} variant="micro" color="tertiary" style={[styles.tick, { left: TRACK_LEFT + tick.left, width: box }]}>
              {tick.label}
            </Text>
          ))}
        </View>
      ) : null}

      {quiet.length && !loading ? (
        <View style={styles.quiet}>
          <View style={styles.faces}>
            {quiet.slice(0, 5).map((bot, index) => (
              <View key={bot.id} style={index ? styles.overlap : null}>
                <BotAvatar botId={bot.id} size={24} />
              </View>
            ))}
          </View>
          <Text variant="caption" color="tertiary">
            {quiet.length === 1 ? '1 Bot was quiet' : `${quiet.length} Bots were quiet`}
          </Text>
        </View>
      ) : null}

      {lanes.length ? (
        <View style={styles.caption}>
          {picked && caption ? (
            <>
              <View accessible accessibilityLabel={`${caption}: ${title}`} style={styles.captionText}>
                <Text variant="callout" numberOfLines={1}>{title}</Text>
                <Text variant="caption" color="secondary">{caption}</Text>
              </View>
              {canOpen(picked) ? (
                <PressableScale
                  onPress={() => onOpen(picked)}
                  accessibilityRole="button"
                  accessibilityLabel="Open"
                  style={styles.open}>
                  <Text variant="callout">Open</Text>
                </PressableScale>
              ) : null}
            </>
          ) : (
            <Text variant="caption" color="tertiary">Tap a lane to see what it was.</Text>
          )}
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

/** The day panel before anything was read: whose day it will be, and the way there. */
export function DayAway({
  bots,
  text,
  action,
  disabled,
  onPress,
}: {
  bots: PublicBot[];
  text: string;
  action: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View style={styles.panel}>
      <Text variant="caption" color="secondary">Last 8 hours</Text>
      {bots.length ? (
        <View style={styles.faces}>
          {bots.slice(0, 5).map((bot, index) => (
            <View key={bot.id} style={index ? styles.overlap : null}>
              <BotAvatar botId={bot.id} size={32} />
            </View>
          ))}
        </View>
      ) : null}
      <Text variant="caption" color="secondary">{text}</Text>
      <PressableScale
        onPress={() => {
          void haptics.selection();
          onPress();
        }}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={action}
        accessibilityState={{ disabled: !!disabled }}
        style={[styles.open, styles.awayAction, disabled && styles.dim]}>
        <Text variant="callout">{action}</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  awayAction: { alignSelf: 'flex-start' },
  dim: { opacity: 0.45 },
  panel: {
    backgroundColor: '#111115',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.045)',
    paddingHorizontal: 14,
    paddingTop: 16,
    paddingBottom: 12,
    gap: Spacing.two,
  },
  // The second part takes its own line when both do not fit, and wraps there.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: Spacing.two },
  headPart: { flexShrink: 1, maxWidth: '100%' },
  measure: { position: 'absolute', left: TRACK_LEFT, right: 0, top: 0, height: 1 },
  skeletons: { gap: Spacing.two },
  empty: { paddingVertical: Spacing.three },
  cover: { overflow: 'hidden' },
  lane: { height: LANE, flexDirection: 'row', alignItems: 'center', gap: GAP },
  track: { flex: 1, height: LANE },
  rail: { position: 'absolute', left: 0, right: 0, top: LANE / 2, height: 1, backgroundColor: 'rgba(255,255,255,0.07)' },
  bar: { minWidth: 7 },
  fill: { flex: 1, borderRadius: 7 },
  dot: { width: 7, marginLeft: -3.5, borderRadius: 3.5 },
  dotPicked: { width: 13, marginLeft: -6.5, borderRadius: 6.5 },
  routine: { width: 16, borderRadius: 7, borderWidth: 1.5 },
  nowArea: { position: 'absolute', left: TRACK_LEFT, right: 0, top: 0, bottom: 0 },
  nowLine: { position: 'absolute', left: `${NOW_AT * 100}%`, top: 0, bottom: 0, width: 1 },
  ticks: { height: 22 },
  tick: { position: 'absolute', top: 4, textAlign: 'center' },
  quiet: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  faces: { flexDirection: 'row' },
  overlap: { marginLeft: -4 },
  caption: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingTop: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  captionText: { flex: 1, minWidth: 0 },
  open: {
    height: 44,
    borderRadius: 22,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
});
