import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Glyph } from '@/components/material/glyph';
import { PressableScale, Text, type IconName } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { mixHex, type InkHex } from '@/lib/material/ink';
import { glow } from '@/lib/motion/glow';
import { hexAlpha, LIT_INK } from '@/lib/stage/composer-light';

/** The ground of a key that floats over a page, so nothing shows through it. */
const DOCK_GROUND = '#202024';

/** The warm light of a page's own action, where no Bot's colour is meant. */
export const WARM: InkHex = { from: '#FFA67D', to: '#C4502F' };
/** Moonlight, for an answer. */
export const PALE: InkHex = { from: '#DFE1EA', to: '#8F93A6' };

type KeyProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** The dark a page's keys float over, so its words are gone before they reach them. */
export function DockShade() {
  return <View pointerEvents="none" style={styles.shade} />;
}

/** A page's one main action, lit in a colour. Without one it is a dark key. */
export function WideKey({
  label,
  said,
  icon,
  ink,
  danger = false,
  pale = false,
  onPress,
  disabled = false,
  busy = false,
  style,
}: KeyProps & { said?: string; icon?: IconName; ink?: InkHex; danger?: boolean; pale?: boolean }) {
  const lit = ink && !disabled ? ink : null;
  const color = disabled ? 'textTertiary' : danger ? 'statusDisconnected' : pale ? '#101014' : lit ? LIT_INK : 'textPrimary';
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={said ?? label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.wide, disabled ? styles.off : pale ? { backgroundColor: '#F4F3F8' } : lit ? litKey(lit) : DARK, style]}>
      {icon ? <Glyph name={icon} size={20} color={color} /> : null}
      <Text
        numberOfLines={2}
        color={disabled ? 'tertiary' : danger ? 'statusDisconnected' : 'primary'}
        style={[styles.label, pale && !disabled ? { color: '#101014' } : lit ? { color: LIT_INK } : null]}>
        {label}
      </Text>
    </PressableScale>
  );
}

/** A round dark key beside the main one. Lit while what it does is on. */
export function RoundKey({ label, icon, on, onPress, disabled = false, style }: KeyProps & { icon: IconName; on?: InkHex }) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.round, disabled ? styles.off : on ? litKey(on) : DARK, style]}>
      <Glyph name={icon} size={22} color={disabled ? 'textTertiary' : on ? LIT_INK : 'textPrimary'} />
    </PressableScale>
  );
}

/** The same dark face, small, for a line's own mark. It is not pressed by itself. */
export function MarkFace({ icon }: { icon: IconName }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.mark, DARK]}>
      <Glyph name={icon} size={20} color="textPrimary" />
    </View>
  );
}

function litKey({ from, to }: InkHex): ViewStyle {
  return {
    backgroundColor: from,
    ...glow(`linear-gradient(180deg, ${mixHex(from, '#ffffff', 0.5)} 0%, ${from} 60%, ${mixHex(from, to, 0.2)} 100%)`),
    boxShadow: `inset 0px 1.5px 0px rgba(255, 255, 255, 0.65), 0px 12px 34px -8px ${hexAlpha(from, 0.5)}`,
  };
}

const DARK: ViewStyle = {
  backgroundColor: DOCK_GROUND,
  ...glow('linear-gradient(180deg, #2a2a32, #17171c)'),
  boxShadow: 'inset 0px 1px 0px rgba(255, 255, 255, 0.17), 0px 8px 20px rgba(0, 0, 0, 0.5)',
};

const styles = StyleSheet.create({
  shade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 150,
    ...glow('linear-gradient(180deg, rgba(8, 8, 10, 0), rgba(8, 8, 10, 0.94) 42%, rgba(8, 8, 10, 1))'),
  },
  wide: {
    minHeight: 60,
    borderRadius: 30,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  label: { flexShrink: 1, fontFamily: FontFamily.sansSemiBold, fontSize: 16.5, lineHeight: 21, textAlign: 'center' },
  round: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  off: { backgroundColor: DOCK_GROUND },
});
