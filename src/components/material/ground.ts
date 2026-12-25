import type { ViewStyle } from 'react-native';

import type { InkHex } from '@/lib/material/ink';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

/** A card lit from its upper left by the colour of the Bot on it. */
export function litGround({ from }: InkHex, strength = 1): ViewStyle {
  const lit = (alpha: number) => hexAlpha(from, alpha * strength);
  return {
    backgroundColor: '#0c0c10',
    ...glow(`radial-gradient(120% 130% at 0% 0%, ${lit(0.36)}, ${lit(0.09)} 60%, ${lit(0.03)})`),
    boxShadow: `inset 0px 1px 0px ${lit(0.5)}, inset 0px 0px 0px 1px rgba(255, 255, 255, 0.045)`,
  };
}
