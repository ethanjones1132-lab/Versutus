import { View } from 'react-native';

import { LiquidShelf } from '@/components/material/liquid';
import { planInkHex } from '@/lib/usage/plan-look';
import type { PlanId } from '@/lib/usage/types';

/** A small still glass, filled to what is left. */
export function MiniGlass({
  planId,
  left,
  width,
  height,
  glow = 0,
}: {
  planId: PlanId;
  left: number;
  width: number;
  height: number;
  glow?: number;
}) {
  // The rim's far edge stands a little above the glass.
  const lip = width * 0.08;
  const side = glow > 0 ? width * 1.2 : 1;
  const foot = glow > 0 ? width * 0.32 : 0;
  return (
    <View
      testID="mini-glass"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width, height }}>
      <View style={{ position: 'absolute', left: -side, top: -lip }}>
        <LiquidShelf
          glasses={[{ key: planId, ink: planInkHex(planId), level: left / 100, x: side + width / 2, y: lip + height / 2, width, height }]}
          width={width + side * 2}
          height={height + lip + foot}
          glow={glow}
        />
      </View>
    </View>
  );
}
