import type { ReactNode } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import type { BotLook } from '@/lib/avatar/look';
import type { StoneFps } from '@/lib/avatar/stone-motion';

export type StoneStageProps = {
  look: Pick<BotLook, 'form' | 'tone'>;
  /** Width and height of the stone in points; its light reaches further and takes no room. */
  size: number;
  /** False while the stone is off screen or its page is not focused. */
  active: boolean;
  /** How far its lamp is up, 0 to 1. */
  on: Pick<SharedValue<number>, 'get'>;
  joy: Pick<SharedValue<number>, 'get'>;
  tiltX: SharedValue<number>;
  tiltY: SharedValue<number>;
  /** Overrides the measured redraw rate. */
  fps?: StoneFps;
  /** The face: it rides on the stone as it drifts. */
  children?: ReactNode;
};
