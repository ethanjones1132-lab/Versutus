import { View } from 'react-native';

import { FigureBody } from './figure-body';
import type { StoneStageProps } from './stone-stage-props';

export { STONE_FPS, clockActive, stoneLift } from '@/lib/avatar/stone-motion';

/** On the web the big stone is the SVG figure, larger. */
export function StoneStage({ look, size, children }: StoneStageProps) {
  return (
    <View testID="stone-fallback" style={{ width: size, height: size }}>
      <FigureBody look={look} size={size} />
      {children}
    </View>
  );
}
