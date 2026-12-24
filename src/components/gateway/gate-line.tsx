import { useIsFocused } from 'expo-router';
import { memo, useEffect, useId, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { Text } from '@/components/ui/Text';
import { FontFamily } from '@/constants/tokens';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { cablePath, cablePoints, type CableName, type Point } from '@/lib/gateway/line-geometry';
import type { CableState, LineView } from '@/lib/gateway/line-state';

export type GateLineProps = {
  view: Pick<LineView, 'phoneCable' | 'pcCable' | 'pcLit'>;
  pcName: string;
  size?: 'hero' | 'card';
  /** False holds the drawing still: no passing light and no pulse. */
  moving?: boolean;
};

const WIDEST = 350;
const CARD_SCALE = 0.8;
const VIEW_BOX = '14 0 350 178';
const PASS_MS = 1_600;
const REST_MS = 4_000;
const PULSE_MS = 900;
/** The travelling light's width, in the drawing's units. */
const LIGHT = 22;

const WORDS: Record<CableState, string> = {
  lit: 'connected',
  trying: 'connecting',
  off: 'not connected',
  cut: 'not connected',
};

/**
 * The line: this phone, the relay and the PC, joined by a cable of light. A
 * direct address has no relay and one cable. The drawing is still; only the
 * passing light and a trying cable's dashes move, each on a layer of its own.
 */
export const GateLine = memo(
  function GateLine({ view, pcName, size = 'hero', moving = true }: GateLineProps) {
    const { phoneCable, pcCable, pcLit } = view;
    const relay = pcCable !== null;
    const scale = size === 'card' ? CARD_SCALE : 1;
    // Gradient ids are one space per page on web, so each drawing names its own.
    const id = `line${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
    const [width, setWidth] = useState(WIDEST * scale);
    const reduced = useReducedMotion();
    const focused = useIsFocused();
    const foreground = useAppForeground();
    const awake = moving && focused && foreground && !reduced;
    const passing = awake && phoneCable === 'lit' && (pcCable === null || pcCable === 'lit');
    const label = relay
      ? `This phone to relay: ${WORDS[phoneCable]}. Relay to ${pcName}: ${WORDS[pcCable]}.`
      : `This phone to ${pcName}: ${WORDS[phoneCable]}.`;
    const name = [styles.name, size === 'card' && styles.nameSmall];

    return (
      <View
        testID="gate-line"
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={[styles.line, { maxWidth: WIDEST * scale }]}>
        <View testID="gate-line-art" aria-hidden importantForAccessibility="no-hide-descendants">
          <View style={styles.picture} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
            <Devices id={`${id}d`} phoneLit={phoneCable === 'lit'} pcLit={pcLit} />
            <Cable
              key={relay ? 'phone' : 'direct'}
              id={`${id}a`}
              cable={relay ? 'phone' : 'direct'}
              state={phoneCable}
              reduced={reduced}
              pulsing={awake}
            />
            {relay ? (
              <Cable id={`${id}b`} cable="pc" state={pcCable} reduced={reduced} pulsing={awake} />
            ) : null}
            {passing ? <PassingLight id={`${id}p`} relay={relay} scale={width / WIDEST} /> : null}
            {relay ? <RelayStone id={`${id}r`} lit={phoneCable === 'lit'} /> : null}
          </View>
          <View style={styles.names}>
            <Text variant="caption" color="secondary" numberOfLines={2} maxFontSizeMultiplier={2} style={[name, styles.phoneName]}>
              This phone
            </Text>
            {relay ? (
              <Text variant="caption" color="secondary" numberOfLines={2} maxFontSizeMultiplier={2} style={[name, styles.relayName]}>
                Relay
              </Text>
            ) : null}
            <Text
              variant="caption"
              color="secondary"
              numberOfLines={2}
              maxFontSizeMultiplier={2}
              style={[name, styles.pcName, !relay && styles.pcNameAlone]}>
              {pcName}
            </Text>
          </View>
        </View>
      </View>
    );
  },
  (before, after) =>
    before.view.phoneCable === after.view.phoneCable &&
    before.view.pcCable === after.view.pcCable &&
    before.view.pcLit === after.view.pcLit &&
    before.pcName === after.pcName &&
    before.size === after.size &&
    before.moving === after.moving,
);

function Layer({ children }: { children: ReactNode }) {
  return (
    <Svg width="100%" height="100%" viewBox={VIEW_BOX} fill="none">
      {children}
    </Svg>
  );
}

/** A soft round light, standing in for a blur. */
function Glow({ id, color, stops }: { id: string; color: string; stops: readonly (readonly [number, number])[] }) {
  return (
    <RadialGradient id={id} cx="0.5" cy="0.5" r="0.5">
      {stops.map(([offset, opacity]) => (
        <Stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />
      ))}
    </RadialGradient>
  );
}

const POOL = [[0, 0.75], [0.55, 0.42], [1, 0]] as const;

/** The pools of light on the floor, the phone and the PC. */
const Devices = memo(function Devices({ id, phoneLit, pcLit }: { id: string; phoneLit: boolean; pcLit: boolean }) {
  const screen = `url(#${id}on)`;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Layer>
        <Defs>
          <RadialGradient id={`${id}on`} cx="0.5" cy="-0.05" r="1.15" fx="0.5" fy="-0.05">
            <Stop offset="0" stopColor="#B9AFFF" />
            <Stop offset="0.45" stopColor="#6454DD" />
            <Stop offset="1" stopColor="#1b1638" />
          </RadialGradient>
          <LinearGradient id={`${id}m`} x1="0" y1="0" x2="0.5" y2="1">
            <Stop offset="0" stopColor="#5c5c6b" />
            <Stop offset="0.4" stopColor="#2a2a33" />
            <Stop offset="1" stopColor="#17171c" />
          </LinearGradient>
          <LinearGradient id={`${id}e`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#fff" stopOpacity={0.75} />
            <Stop offset="0.5" stopColor="#fff" stopOpacity={0.1} />
          </LinearGradient>
          <Glow id={`${id}pool`} color="#8B7CFF" stops={POOL} />
        </Defs>
        <Ellipse cx={62} cy={146} rx={58} ry={15} fill={`url(#${id}pool)`} opacity={phoneLit ? 0.3 : 0.1} />
        <Ellipse cx={294} cy={146} rx={80} ry={16} fill={`url(#${id}pool)`} opacity={pcLit ? 0.4 : 0.07} />
        <G>
          <Rect x={37} y={34} width={50} height={104} rx={13} fill={`url(#${id}m)`} />
          <Rect x={37.6} y={34.6} width={48.8} height={102.8} rx={12.4} stroke={`url(#${id}e)`} strokeWidth={1.2} />
          <Rect x={41} y={38} width={42} height={96} rx={9.5} fill={screen} />
          <Rect x={55} y={42.5} width={14} height={3.5} rx={1.75} fill="#0c0a18" />
          <Path d="M41 47.500a9.500 9.500 0 0 1 9.500-9.500H70L41 96z" fill="#fff" opacity={0.09} />
        </G>
        <G strokeLinecap="round">
          <Path d="M283 119h22l4 19h-30z" fill={`url(#${id}m)`} />
          <Rect x={268} y={137} width={52} height={5} rx={2.5} fill="#33333d" />
          <Rect x={247} y={38} width={94} height={82} rx={11} fill={`url(#${id}m)`} />
          <Rect
            x={247.6}
            y={38.6}
            width={92.8}
            height={80.8}
            rx={10.4}
            stroke={`url(#${id}e)`}
            strokeWidth={1.2}
            opacity={pcLit ? 1 : 0.55}
          />
          <Rect x={251} y={42} width={86} height={70} rx={7.5} fill={pcLit ? screen : '#0d0d11'} />
          {pcLit ? (
            <G>
              <Path d="M281 64l13 26 13-26" stroke="#fff" strokeWidth={3.2} strokeLinejoin="round" />
              <Circle cx={294} cy={65} r={3} fill="#fff" />
              <Path d="M251 49.500a7.500 7.500 0 0 1 7.500-7.500H305l-54 44z" fill="#fff" opacity={0.08} />
            </G>
          ) : null}
        </G>
      </Layer>
    </View>
  );
});

/**
 * One cable in one state. A cable that lights or breaks while on screen fades
 * in as a new layer; what is there on arrival is simply there.
 */
function Cable({
  id,
  cable,
  state,
  reduced,
  pulsing,
}: {
  id: string;
  cable: CableName;
  state: CableState;
  reduced: boolean;
  pulsing: boolean;
}) {
  const [seen, setSeen] = useState({ state, changed: false });
  if (seen.state !== state) setSeen({ state, changed: true });
  const fade = !seen.changed || reduced ? 0 : state === 'lit' ? 250 : state === 'cut' ? 200 : 0;
  return <CableArt key={state} id={id} cable={cable} state={state} fade={fade} pulsing={pulsing} />;
}

const HALO = [[0, 0.8], [0.5, 0.4], [1, 0]] as const;

function CableArt({
  id,
  cable,
  state,
  fade,
  pulsing,
}: {
  id: string;
  cable: CableName;
  state: CableState;
  fade: number;
  pulsing: boolean;
}) {
  // Decided once, at mount: the layer is new for each state.
  const [duration] = useState(fade);
  const opacity = useSharedValue(duration ? 0 : 1);
  useEffect(() => {
    if (duration) opacity.set(withTiming(1, { duration, easing: Easing.out(Easing.quad) }));
  }, [duration, opacity]);
  const shown = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  const d = cablePath(cable);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, shown]}>
      <Layer>
        <Defs>
          {/* By the drawing's units: a gradient sized to a stroked path differs between platforms. */}
          <LinearGradient
            id={`${id}c`}
            x1={cable === 'pc' ? 192 : 87}
            y1={0}
            x2={cable === 'phone' ? 158 : 247}
            y2={0}
            gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#8B7CFF" />
            <Stop offset="1" stopColor="#C5BDFF" />
          </LinearGradient>
          <Glow id={`${id}red`} color="#E56D6D" stops={HALO} />
        </Defs>
        <G strokeLinecap="round">
          {state === 'lit' ? (
            <>
              {/* The soft light round the cable: three widths where a blur would be. */}
              <Path d={d} stroke="#8B7CFF" strokeWidth={24} opacity={0.025} />
              <Path d={d} stroke="#8B7CFF" strokeWidth={16} opacity={0.04} />
              <Path d={d} stroke="#8B7CFF" strokeWidth={9} opacity={0.06} />
              <Path d={d} stroke={`url(#${id}c)`} strokeWidth={3} />
              <Path d={d} stroke="#fff" strokeWidth={4.4} strokeDasharray={[16, 300]} strokeDashoffset={-34} opacity={0.22} />
              <Path d={d} stroke="#fff" strokeWidth={2.6} strokeDasharray={[16, 300]} strokeDashoffset={-34} opacity={0.95} />
            </>
          ) : state === 'trying' ? (
            <Path d={d} stroke="#3b3854" strokeWidth={3} />
          ) : state === 'off' ? (
            <Path d={d} stroke="#34343e" strokeWidth={3} />
          ) : (
            <Broken cable={cable} red={`url(#${id}red)`} />
          )}
        </G>
      </Layer>
      {state === 'trying' ? <Dashes d={d} pulsing={pulsing} /> : null}
    </Animated.View>
  );
}

/** A cable that has come apart: the live end red where it was heading, the far end hanging dead. */
function Broken({ cable, red }: { cable: CableName; red: string }) {
  if (cable === 'direct') {
    return (
      <>
        <Path d="M87 88C104 116 122 127 140 131" stroke="#8B7CFF" strokeWidth={3} />
        <Circle cx={141} cy={131} r={4} fill="#F0A0A0" />
        <Path d="M247 82C244 99 238 108 231 114" stroke="#34343e" strokeWidth={3} />
      </>
    );
  }
  const end =
    cable === 'phone'
      ? {
          live: 'M87 88C92 112 101 126 110 131',
          x: 111,
          y: 131.5,
          dead: 'M158 92C154 108 148 116 143 120',
        }
      : {
          live: 'M192 92C199 119 208 131 217 136',
          x: 218,
          y: 136.5,
          dead: 'M247 82C246 98 243 108 239 114',
        };
  return (
    <>
      <Path d={end.live} stroke="#8B7CFF" strokeWidth={3} opacity={0.85} />
      <Circle cx={end.x} cy={end.y} r={4} fill="#F0A0A0" />
      <Circle cx={end.x} cy={end.y} r={24} fill={red} opacity={0.34} />
      <Path d={end.dead} stroke="#34343e" strokeWidth={3} />
      {cable === 'pc' ? <Circle cx={238.5} cy={115} r={3.5} fill="#4a4a55" /> : null}
    </>
  );
}

function Dashes({ d, pulsing }: { d: string; pulsing: boolean }) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (!pulsing) return undefined;
    opacity.set(withRepeat(withTiming(0.3, { duration: PULSE_MS, easing: Easing.inOut(Easing.quad) }), -1, true));
    return () => {
      cancelAnimation(opacity);
      opacity.set(1);
    };
  }, [pulsing, opacity]);
  const shown = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View testID="gate-line-dashes" style={[StyleSheet.absoluteFill, shown]}>
      <Layer>
        <Path d={d} stroke="#A79BFF" strokeWidth={3} strokeLinecap="round" strokeDasharray={[3, 9]} />
      </Layer>
    </Animated.View>
  );
}

const RELAY_HALO = [[0, 1], [0.45, 0.8], [0.7, 0.35], [1, 0]] as const;

const RelayStone = memo(function RelayStone({ id, lit }: { id: string; lit: boolean }) {
  return (
    <View style={StyleSheet.absoluteFill}>
      <Layer>
        <Defs>
          <Glow id={`${id}halo`} color="#8B7CFF" stops={RELAY_HALO} />
        </Defs>
        <G opacity={lit ? 1 : 0.6}>
          <Circle cx={175} cy={84} r={38} fill={`url(#${id}halo)`} opacity={lit ? 0.42 : 0.08} />
          <Path d="M175 62l19 13v18l-19 13-19-13V75z" fill="#3a3176" />
          <Path d="M175 62l19 13-19 8-19-8z" fill="#CFC8FF" />
          <Path d="M156 75l19 8v23l-19-13z" fill="#7F70F5" />
          <Path d="M194 75l-19 8v23l19-13z" fill="#5546C4" />
          <Path d="M175 62l-19 13 19 8z" fill="#EFECFF" opacity={0.75} />
        </G>
      </Layer>
    </View>
  );
});

const SPARK = [[0, 1], [0.22, 0.95], [0.45, 0.4], [1, 0]] as const;

/** The route a light takes, phone to PC, and how far along it each point is (0 to 1). */
function route(relay: boolean): { points: Point[]; stops: number[] } {
  const points = relay ? [...cablePoints('phone', 16), ...cablePoints('pc', 16)] : cablePoints('direct', 28);
  const along = [0];
  for (let i = 1; i < points.length; i += 1) {
    along.push(along[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  return { points, stops: along.map((length) => length / along[along.length - 1]) };
}

/** One small light passing along the cables, then a rest. It goes behind the relay. */
function PassingLight({ id, relay, scale }: { id: string; relay: boolean; scale: number }) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(0);
    progress.set(
      withRepeat(
        withSequence(
          withTiming(1, { duration: PASS_MS, easing: Easing.linear }),
          withDelay(REST_MS, withTiming(0, { duration: 0 })),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(progress);
  }, [progress, relay]);

  const { points, stops } = route(relay);
  const size = LIGHT * scale;
  const xs = points.map((point) => (point.x - 14) * scale - size / 2);
  const ys = points.map((point) => point.y * scale - size / 2);
  const place = useAnimatedStyle(() => ({
    // Out at both ends, so the rest is dark.
    opacity: interpolate(progress.get(), [0, 0.06, 0.94, 1], [0, 1, 1, 0]),
    transform: [
      { translateX: interpolate(progress.get(), stops, xs) },
      { translateY: interpolate(progress.get(), stops, ys) },
    ],
  }));
  return (
    <Animated.View testID="gate-line-light" style={[styles.light, { width: size, height: size }, place]}>
      <Svg width="100%" height="100%" viewBox="0 0 22 22">
        <Defs>
          <Glow id={`${id}spark`} color="#EDEAFF" stops={SPARK} />
        </Defs>
        <Circle cx={11} cy={11} r={11} fill={`url(#${id}spark)`} />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  line: { width: '100%', alignSelf: 'center' },
  picture: { width: '100%', aspectRatio: 350 / 178 },
  // The names stand where the prototype writes them, over the foot of the picture, and grow downward.
  names: { flexDirection: 'row', alignItems: 'flex-start', marginTop: '-6%' },
  name: { fontFamily: FontFamily.sans, fontSize: 13, lineHeight: 17, textAlign: 'center' },
  nameSmall: { fontSize: 11, lineHeight: 15 },
  // Each column is centred under its object: 62, 175 and 294 across the drawing.
  phoneName: { width: '27.4%' },
  relayName: { width: '34%', marginLeft: '1.6%' },
  pcName: { width: '32%', marginLeft: '1%' },
  pcNameAlone: { marginLeft: '36.6%' },
  light: { position: 'absolute', left: 0, top: 0 },
});
