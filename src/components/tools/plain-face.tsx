import { StyleSheet, View } from 'react-native';

import { KEY_CAP } from '@/lib/material/key-shader';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

export type KeyFaceProps = {
  base: string;
  light: string;
  /** How brightly it is lit from beneath, 0 for a dark key. */
  on?: number;
  down?: boolean;
};

/** The key without its shader: a dark cap on a skirt that glows along its foot. */
export function PlainFace({ light, on = 1, down = false }: KeyFaceProps) {
  const drop = down ? 3.5 : 0;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View
        style={[
          styles.skirt,
          { boxShadow: `inset 0px 1px 0px rgba(255, 255, 255, 0.28), inset 0px -5px 8px ${hexAlpha(light, 0.55 * Math.min(on, 1))}, 0px 5px 14px ${hexAlpha(light, 0.32 * Math.min(on, 1))}` },
        ]}
      />
      <View
        style={[
          styles.cap,
          { top: KEY_CAP.top + drop, bottom: KEY_CAP.bottom - drop },
          glow(`linear-gradient(180deg, #2b2b33, #1b1b21 60%, ${on > 0 ? hexAlpha(light, 0.3) : '#1b1b21'})`),
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  skirt: { position: 'absolute', left: 14, right: 14, top: 14, bottom: 18, borderRadius: 24, backgroundColor: '#0c0c10' },
  cap: {
    position: 'absolute',
    left: KEY_CAP.side,
    right: KEY_CAP.side,
    borderRadius: KEY_CAP.radius,
    backgroundColor: '#1f1f25',
    boxShadow: 'inset 0px 1px 0px rgba(255, 255, 255, 0.4)',
  },
});
