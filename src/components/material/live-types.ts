import type { ComponentType } from 'react';

import type { DayRingProps, LiquidLineProps, LiquidShelfProps, LiquidTubeProps } from './liquid-props';

export type LiveLiquid = {
  LiveShelf: ComponentType<LiquidShelfProps>;
  LiveTube: ComponentType<LiquidTubeProps>;
  LiveRing: ComponentType<DayRingProps>;
  LiveLine: ComponentType<LiquidLineProps>;
};
