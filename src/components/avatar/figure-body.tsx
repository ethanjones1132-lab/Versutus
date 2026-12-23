import { hexAlpha } from '@/lib/stage/composer-light';
import { useId } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Defs, Ellipse, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

import { FORM_GEOMETRY } from '@/lib/avatar/forms';
import type { BotLook } from '@/lib/avatar/look';

/** Below this, the ink carries no glow; it would only blur a two-point eye. */
export const GLOW_FROM = 40;
/** How far the cutout viewBox reaches past the silhouette, in units. */
export const CUT_MARGIN = 7;

/** The stone: body, table, depth, sheen, facets, a catchlight and the rim. */
export function FigureBody({ look, size, cutout }: { look: Pick<BotLook, 'form' | 'tone'>; size: number; cutout?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const geometry = FORM_GEOMETRY[look.form];
  const box = cutout ? `${-CUT_MARGIN} ${-CUT_MARGIN} ${100 + CUT_MARGIN * 2} ${100 + CUT_MARGIN * 2}` : '0 0 100 100';
  const unit = (cutout ? 100 + CUT_MARGIN * 2 : 100) / size;
  // Hairlines stay a physical ~0.75pt at every size.
  const rim = Math.max(0.75, size / 48) * unit;
  const ids = {
    body: `fb-${uid}`,
    sheen: `fs-${uid}`,
    rim: `fr-${uid}`,
    depth: `fd-${uid}`,
    table: `ft-${uid}`,
  };
  const { sheen } = geometry;

  return (
    <Svg width={size} height={size} viewBox={box} style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id={ids.body} x1="0.15" y1="0" x2="0.85" y2="1">
          <Stop offset="0" stopColor={look.tone.from} />
          <Stop offset="1" stopColor={look.tone.to} />
        </LinearGradient>
        <RadialGradient id={ids.sheen} cx={sheen.x} cy={sheen.y} rx="0.62" ry="0.5" fx={sheen.x} fy={sheen.y}>
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.36} />
          <Stop offset="0.55" stopColor="#FFFFFF" stopOpacity={0.06} />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id={ids.depth} cx="0.78" cy="0.9" rx="0.7" ry="0.6" fx="0.78" fy="0.9">
          <Stop offset="0" stopColor="#000000" stopOpacity={0.26} />
          <Stop offset="1" stopColor="#000000" stopOpacity={0} />
        </RadialGradient>
        <LinearGradient id={ids.rim} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.5} />
          <Stop offset="0.5" stopColor="#FFFFFF" stopOpacity={0.1} />
          <Stop offset="1" stopColor="#000000" stopOpacity={0.3} />
        </LinearGradient>
        <LinearGradient id={ids.table} x1="0.2" y1="0" x2="0.8" y2="1">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.2} />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0.03} />
        </LinearGradient>
      </Defs>
      {cutout ? <Path d={geometry.body} fill={cutout} stroke={cutout} strokeWidth={CUT_MARGIN * 1.2} strokeLinejoin="round" /> : null}
      <Path d={geometry.body} fill={`url(#${ids.body})`} />
      {geometry.table ? <Path d={geometry.table} fill={`url(#${ids.table})`} /> : null}
      <Path d={geometry.body} fill={`url(#${ids.depth})`} />
      <Path d={geometry.body} fill={`url(#${ids.sheen})`} />
      {geometry.facets ? (
        <Path d={geometry.facets} fill="none" stroke="#FFFFFF" strokeOpacity={0.2} strokeWidth={rim * 0.9} />
      ) : null}
      {size >= GLOW_FROM ? (
        // The lamp's own reflection: one small bright point on the stone.
        <Ellipse
          cx={sheen.x * 100 + 4}
          cy={sheen.y * 100 + 3}
          rx={4.2}
          ry={2.6}
          fill="#FFFFFF"
          fillOpacity={0.5}
          transform={`rotate(-32 ${sheen.x * 100 + 4} ${sheen.y * 100 + 3})`}
        />
      ) : null}
      <Path d={geometry.body} fill="none" stroke={`url(#${ids.rim})`} strokeWidth={rim} strokeLinejoin="round" />
    </Svg>
  );
}

/**
 * The pool of the stone's own colour it sits in. Android leaves a hole in a
 * box shadow where its box is, so the box is small enough for every stone to
 * hide and the shadow is spread back out to full width.
 */
export function stoneGlow(size: number, colour: string) {
  return {
    left: size * 0.4,
    top: size * 0.52,
    width: size * 0.2,
    height: size * 0.16,
    borderRadius: size,
    boxShadow: `0 ${Math.round(size * 0.1)}px ${Math.round(size * 0.34)}px ${Math.round(size * 0.22)}px ${hexAlpha(colour, 0.55)}`,
  };
}
