import { useId, type ReactNode } from 'react';
import { StyleSheet, Text as RNText, View, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import Svg, { Defs, Ellipse, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

import { FontFamily } from '@/constants/tokens';
import { FORM_GEOMETRY } from '@/lib/avatar/forms';
import { FACE_INK_DARK, faceInkIsDark, type BotLook } from '@/lib/avatar/look';

/** The moving numbers behind a face; useFaceTracks makes them. */
export type FaceTracks = {
  blink: SharedValue<number>;
  gazeX: SharedValue<number>;
  gazeY: SharedValue<number>;
  think: SharedValue<number>;
  joy: SharedValue<number>;
  cycle: SharedValue<number>;
};

export type FaceLayerProps = {
  look: BotLook;
  /** Width and height of the whole figure in points. */
  size: number;
  tracks: FaceTracks;
  /** Units of keyline kept clear round the stone, for figures cut out of a group. */
  inset?: number;
};

/** Below this many points fine detail is under a pixel, and only muddies the eye. */
const DETAIL_FROM = 56;

/** A colour pushed toward white (k > 0) or black (k < 0). */
function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1, 7), 16);
  const part = (shift: number) => {
    const v = (n >> shift) & 255;
    return Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  };
  return `rgb(${part(16)}, ${part(8)}, ${part(0)})`;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** A rounded bar centred on (x, y). */
function pill(x: number, y: number, w: number, h: number, r: number): string {
  const [l, t, k] = [r2(x - w / 2), r2(y - h / 2), r2(Math.min(r, w / 2, h / 2))];
  const [right, bottom] = [r2(x + w / 2), r2(y + h / 2)];
  return (
    `M${r2(l + k)} ${t}H${r2(right - k)}A${k} ${k} 0 0 1 ${right} ${r2(t + k)}V${r2(bottom - k)}A${k} ${k} 0 0 1 ${r2(right - k)} ${bottom}` +
    `H${r2(l + k)}A${k} ${k} 0 0 1 ${l} ${r2(bottom - k)}V${r2(t + k)}A${k} ${k} 0 0 1 ${r2(l + k)} ${t}Z`
  );
}

const both = (gap: number, draw: (x: number) => string) => draw(-gap) + draw(gap);

/** What every face is painted with: fills named once, by the stone's own colour. */
type Paints = { dark: string; pale: string; light: string; socket: string; lip: string; halo: string; glass: string; lamp: string; id: string; tone: BotLook['tone'] };

function usePaints(tone: BotLook['tone']): Paints {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const ref = (name: string) => `url(#${name}-${id})`;
  return {
    id,
    tone,
    dark: shade(tone.to, -0.82),
    pale: shade(tone.from, 0.72),
    light: shade(tone.from, 0.35),
    lamp: ref('lamp'),
    socket: ref('socket'),
    lip: ref('lip'),
    halo: ref('halo'),
    glass: ref('glass'),
  };
}

/** Eyes that glow are white on every stone that can hold them, and near-black on the pale ones. */
function LampFill({ paints }: { paints: Paints }) {
  const inked = faceInkIsDark(paints.tone);
  return (
    <LinearGradient id={`lamp-${paints.id}`} x1="0" y1="0" x2="0" y2="1">
      <Stop offset="0" stopColor={inked ? FACE_INK_DARK : '#FFFFFF'} />
      <Stop offset="0.55" stopColor={inked ? FACE_INK_DARK : '#FFFFFF'} />
      <Stop offset="1" stopColor={inked ? shade(paints.tone.to, -0.7) : paints.pale} />
    </LinearGradient>
  );
}

function SocketFills({ paints }: { paints: Paints }) {
  return (
    <>
      <LinearGradient id={`socket-${paints.id}`} x1="0" y1="0" x2="0" y2="1">
        <Stop offset="0" stopColor={paints.dark} />
        <Stop offset="1" stopColor={shade(paints.tone.to, -0.62)} />
      </LinearGradient>
      <LinearGradient id={`lip-${paints.id}`} x1="0" y1="0" x2="0" y2="1">
        <Stop offset="0" stopColor="#000000" stopOpacity={0.55} />
        <Stop offset="0.5" stopColor="#FFFFFF" stopOpacity={0.08} />
        <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0.62} />
      </LinearGradient>
      <LinearGradient id={`glass-${paints.id}`} x1="0" y1="0" x2="0" y2="1">
        <Stop offset="0" stopColor="#1D1822" />
        <Stop offset="0.5" stopColor="#08070B" />
        <Stop offset="1" stopColor="#15111A" />
      </LinearGradient>
    </>
  );
}

type Art = {
  /** Set into the stone: never moves. */
  still?: ReactNode;
  /** Glances and blinks. */
  moving?: ReactNode;
};
type ArtProps = { w: number; paints: Paints; fine: boolean };

/** A band of black glass in a metal lip, with one bar of light behind it. */
function visor({ w, paints, fine }: ArtProps): Art {
  const [W, H] = [w * 0.98, w * 0.35];
  const r = H / 2;
  const dots = fine
    ? [0.24, 0.31, 0.38].flatMap((p) => [-1, 1].map((s) => <Ellipse key={`${s}${p}`} cx={s * w * p} cy={0} rx={0.75} ry={0.75} fill={paints.light} opacity={0.5} />))
    : null;
  return {
    still: (
      <>
        <Defs>
          <SocketFills paints={paints} />
        </Defs>
        <Path d={pill(0, 0, W, H, r)} fill={paints.socket} stroke={paints.lip} strokeWidth={1.5} />
        <Path d={pill(0, 0, W - 4.4, H - 4.4, r - 2.2)} fill={paints.glass} />
        {dots}
        <Path
          d={`M${r2(-W / 2 + r)} ${r2(-H / 2 + 4)}H${r2(W * 0.16)}L${r2(W * 0.07)} ${r2(-H * 0.06)}H${r2(-W / 2 + 6.5)}Q${r2(-W / 2 + 6.5)} ${r2(-H / 2 + 4)} ${r2(-W / 2 + r)} ${r2(-H / 2 + 4)}Z`}
          fill="#FFFFFF"
          opacity={0.11}
        />
      </>
    ),
    moving: (
      <>
        <Defs>
          <RadialGradient id={`halo-${paints.id}`} cx="0.5" cy="0.5" rx="0.5" ry="0.5" fx="0.5" fy="0.5">
            <Stop offset="0" stopColor={paints.light} stopOpacity={0.85} />
            <Stop offset="0.45" stopColor={paints.light} stopOpacity={0.3} />
            <Stop offset="1" stopColor={paints.light} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Ellipse cx={0} cy={0} rx={w * 0.3} ry={H * 0.42} fill={paints.halo} />
        <Path d={pill(0, 0, w * 0.27, w * 0.115, w * 0.057)} fill="#FFFFFF" />
      </>
    ),
  };
}

/** Two solid little lamps, set close, resting just under the surface. */
function calm({ w, paints }: ArtProps): Art {
  const [W, H] = [w * 0.165, w * 0.3];
  return {
    still: <Path d={both(w * 0.2, (x) => pill(x, -0.7, W + 2.2, H + 2.2, W))} fill={paints.dark} opacity={faceInkIsDark(paints.tone) ? 0.18 : 0.5} />,
    moving: (
      <>
        <Defs>
          <LampFill paints={paints} />
        </Defs>
        <Path d={both(w * 0.2, (x) => pill(x, 0, W, H, W / 2))} fill={paints.lamp} />
      </>
    ),
  };
}

/** Plain polished black beads with one clean glint: friendly, never staring. */
function bright({ w }: ArtProps): Art {
  const r = w * 0.105;
  return {
    moving: [-1, 1].flatMap((side) => {
      const x = side * w * 0.2;
      return [
        <Ellipse key={`rim${side}`} cx={x} cy={0.9} rx={r + 0.5} ry={r * 1.22 + 0.5} fill="#FFFFFF" opacity={0.32} />,
        <Ellipse key={`bead${side}`} cx={x} cy={0} rx={r} ry={r * 1.22} fill="#120A10" />,
        <Ellipse key={`glint${side}`} cx={x - r * 0.3} cy={-r * 0.48} rx={r * 0.32} ry={r * 0.32} fill="#FFFFFF" />,
      ];
    }),
  };
}

/** One black bead, ringed in the Bot's own light, with a single glint. It looks at nothing in particular. */
function iris({ w, paints }: ArtProps): Art {
  const r = w * 0.23;
  return {
    still: (
      <>
        <Defs>
          <SocketFills paints={paints} />
        </Defs>
        <Ellipse cx={0} cy={0} rx={r + 1.8} ry={r + 1.8} fill={paints.socket} stroke={paints.lip} strokeWidth={1.2} />
      </>
    ),
    moving: (
      <>
        <Ellipse cx={0} cy={0} rx={r} ry={r} fill="#0B0910" />
        <Ellipse cx={0} cy={0} rx={r * 0.7} ry={r * 0.7} fill="none" stroke={paints.light} strokeWidth={r * 0.17} />
        <Ellipse cx={-r * 0.28} cy={-r * 0.34} rx={r * 0.17} ry={r * 0.17} fill="#FFFFFF" />
      </>
    ),
  };
}

/** Two small screens and a mouth, each a grid of cells. */
function pixel({ w, paints, fine }: ArtProps): Art {
  const e = w * 0.235;
  const c = e / 3.5;
  const rows = [
    [1, 0.95, 0.5],
    [0.95, 0.8, 0.3],
    [0.5, 0.3, 0.16],
  ];
  const cells = rows.flatMap((row, j) =>
    row.map((lit, i) => (
      <Path
        key={`${i}${j}`}
        d={both(w * 0.215, (x) => pill(x + (i - 1) * c * 1.06, (j - 1) * c * 1.06, c, c, 0.5))}
        fill="#DDE6FF"
        opacity={lit}
      />
    )),
  );
  return {
    still: (
      <>
        <Defs>
          <SocketFills paints={paints} />
        </Defs>
        <Path d={both(w * 0.215, (x) => pill(x, 0, e + 2.6, e + 2.6, 3.2))} fill="#17161D" stroke={paints.lip} strokeWidth={1} />
        <Path d={pill(0, w * 0.27, w * 0.26, w * 0.075, 1.4)} fill="#17161D" stroke={paints.lip} strokeWidth={0.7} />
      </>
    ),
    // At icon size nine cells are a blur: one lit pane says the same thing cleanly.
    moving: fine ? cells : <Path d={both(w * 0.215, (x) => pill(x - c * 0.3, -c * 0.3, e * 0.62, e * 0.62, 1.4))} fill="#DDE6FF" />,
  };
}

/** Lines cut into the stone and lit from inside: a shadow above, a lit edge below, light between. */
function engraved(d: string, width: number, paints: Paints): ReactNode {
  const inked = faceInkIsDark(paints.tone);
  const cut = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <>
      <Path d={d} {...cut} transform="translate(0 -0.9)" stroke={paints.dark} strokeOpacity={inked ? 0.25 : 0.8} strokeWidth={width * 1.5} />
      <Path d={d} {...cut} transform="translate(0 1.1)" stroke="#FFFFFF" strokeOpacity={inked ? 0.7 : 0.35} strokeWidth={width * 1.25} />
      <Path d={d} {...cut} stroke={inked ? FACE_INK_DARK : '#FFFFFF'} strokeWidth={width} />
    </>
  );
}

/** Resting lids. */
function serene({ w, paints }: ArtProps): Art {
  const [e, m, gap] = [w * 0.125, w * 0.065, w * 0.225];
  const eyes = both(gap, (x) => `M${r2(x - e)} -1.6Q${r2(x)} ${r2(w * 0.14)} ${r2(x + e)} -1.6`);
  return { moving: engraved(`${eyes}M${r2(-m)} ${r2(w * 0.215)}Q0 ${r2(w * 0.305)} ${r2(m)} ${r2(w * 0.215)}`, w * 0.072, paints) };
}

/** The same lids turned up: eyes that are smiling. */
function joy({ w, paints }: ArtProps): Art {
  const [e, m, gap] = [w * 0.125, w * 0.1, w * 0.225];
  const eyes = both(gap, (x) => `M${r2(x - e)} ${r2(w * 0.05)}Q${r2(x)} ${r2(-w * 0.14)} ${r2(x + e)} ${r2(w * 0.05)}`);
  return { moving: engraved(`${eyes}M${r2(-m)} ${r2(w * 0.2)}Q0 ${r2(w * 0.33)} ${r2(m)} ${r2(w * 0.2)}`, w * 0.072, paints) };
}

/** Two small four-point glints cut into the stone. They do not twinkle. */
function starry({ w, paints }: ArtProps): Art {
  const [a, b] = [w * 0.125, w * 0.034];
  const glint = (x: number) =>
    `M${r2(x)} ${r2(-a)}Q${r2(x + b)} ${r2(-b)} ${r2(x + a)} 0Q${r2(x + b)} ${r2(b)} ${r2(x)} ${r2(a)}Q${r2(x - b)} ${r2(b)} ${r2(x - a)} 0Q${r2(x - b)} ${r2(-b)} ${r2(x)} ${r2(-a)}Z`;
  const d = both(w * 0.2, glint);
  const inked = faceInkIsDark(paints.tone);
  return {
    still: (
      <>
        <Defs>
          <LampFill paints={paints} />
        </Defs>
        <Path d={d} transform="translate(0 -0.9)" fill={paints.dark} stroke={paints.dark} strokeWidth={1.4} strokeLinejoin="round" opacity={inked ? 0.25 : 0.75} />
        <Path d={d} transform="translate(0 1.1)" fill="#FFFFFF" opacity={inked ? 0.7 : 0.35} />
        <Path d={d} fill={paints.lamp} />
      </>
    ),
  };
}

const ART = { visor, calm, bright, iris, pixel, serene, joy, starry } as const;
/** How far each face glances, as a share of its width. */
const REACH: Partial<Record<BotLook['face'], readonly [number, number]>> = {
  calm: [0.07, 0.06],
  bright: [0.06, 0.05],
  pixel: [0.03, 0.025],
  serene: [0.04, 0.03],
  joy: [0.04, 0.03],
};
/** How far each face closes when it is touched. */
const SQUEEZE: Partial<Record<BotLook['face'], number>> = { calm: 0.6, bright: 0.55, iris: 0.35, serene: -0.25, joy: -0.25 };

/**
 * A Bot's face, set into its stone: what is carved stays put, and only the
 * light in it glances, blinks and smiles.
 */
export function FaceLayer({ look, size, tracks, inset = 0 }: FaceLayerProps) {
  const paints = usePaints(look.tone);
  const k = size / (100 + inset * 2);
  const { x, y, w } = FORM_GEOMETRY[look.form].face;
  const { face } = look;
  const [reachX, reachY] = REACH[face] ?? [0, 0];
  const squeeze = SQUEEZE[face] ?? 0;
  const travel = w * k * 0.3;

  const glance = useAnimatedStyle(() => {
    const t = tracks.think.get();
    if (face === 'visor') {
      // One sweep across and back every cycle; thinking doubles the pace.
      const phase = (tracks.cycle.get() * (1 + t)) % 1;
      return { transform: [{ translateX: Math.sin(phase * Math.PI * 2) * travel }, { translateY: 0 }] };
    }
    const gx = tracks.gazeX.get() * (1 - t) + 0.6 * t;
    const gy = tracks.gazeY.get() * (1 - t) - 0.7 * t;
    return {
      transform: [
        { translateX: gx * reachX * w * k },
        { translateY: (gy - tracks.joy.get() * 0.6) * reachY * w * k },
      ],
    };
  });
  const lid = useAnimatedStyle(() => {
    const blink = tracks.blink.get();
    // A screen has no in-between: it is on, or it is one line.
    if (face === 'pixel') return { transform: [{ scaleY: blink > 0.5 && tracks.joy.get() < 0.5 ? 1 : 0.18 }] };
    return { transform: [{ scaleY: Math.max(0.06, blink * (1 - squeeze * tracks.joy.get())) }] };
  });

  if (face === 'bare') return null;
  // Room for the widest face and its lip, centred on the eye line so a lid closes onto it.
  const [boxW, boxH] = [w * 1.16, w * 0.9];
  const place: ViewStyle = {
    position: 'absolute',
    left: (x + inset - boxW / 2) * k,
    top: (y + inset - boxH / 2) * k,
    width: boxW * k,
    height: boxH * k,
  };
  if (face === 'monogram') {
    return (
      <View pointerEvents="none" style={[place, styles.middle]}>
        <Monogram initial={look.initial} w={w * k} tone={look.tone} />
      </View>
    );
  }
  const { still, moving } = ART[face]({ w, paints, fine: size >= DETAIL_FROM });
  const canvas = { width: boxW * k, height: boxH * k, viewBox: `${r2(-boxW / 2)} ${r2(-boxH / 2)} ${r2(boxW)} ${r2(boxH)}` };
  return (
    <>
      <View key="still" pointerEvents="none" style={place}>
        {still ? <Svg {...canvas}>{still}</Svg> : null}
      </View>
      {moving ? (
        <Animated.View key="moving" pointerEvents="none" style={[place, glance]}>
          <Animated.View style={lid}>
            <Svg {...canvas}>{moving}</Svg>
          </Animated.View>
        </Animated.View>
      ) : null}
    </>
  );
}

/** The initial, cut into the stone and filled with light. */
function Monogram({ initial, w, tone }: { initial: string; w: number; tone: BotLook['tone'] }) {
  const inked = faceInkIsDark(tone);
  const fontSize = Math.round(w * 0.86);
  const type: TextStyle = {
    fontFamily: FontFamily.serif,
    fontSize,
    lineHeight: Math.round(fontSize * 1.24),
    textAlign: 'center',
  };
  const letter = (style: TextStyle) => (
    <RNText allowFontScaling={false} style={[type, style]}>
      {initial}
    </RNText>
  );
  // One shifted copy each way would double the letter below this size; a shadow does the same work.
  if (w < DETAIL_FROM * 0.5) {
    return letter({
      color: inked ? FACE_INK_DARK : '#FFFFFF',
      textShadow: inked ? '0 0.75px 0px rgba(255, 255, 255, 0.45)' : '0 -0.75px 0.5px rgba(0, 0, 0, 0.5)',
    } as TextStyle);
  }
  return (
    <View>
      <View style={[StyleSheet.absoluteFill, { top: -w * 0.02 }]}>{letter({ color: shade(tone.to, -0.82), opacity: inked ? 0.25 : 0.85 })}</View>
      <View style={[StyleSheet.absoluteFill, { top: w * 0.02 }]}>{letter({ color: '#FFFFFF', opacity: inked ? 0.7 : 0.4 })}</View>
      {letter({ color: inked ? FACE_INK_DARK : '#FFFFFF' })}
    </View>
  );
}

const styles = StyleSheet.create({
  middle: { alignItems: 'center', justifyContent: 'center', overflow: 'visible' },
});
