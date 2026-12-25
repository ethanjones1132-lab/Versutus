import { StyleSheet, View } from 'react-native';

import { Palette } from '@/constants/tokens';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';
import { planRgb } from '@/lib/usage/plan-look';
import type { PlanId } from '@/lib/usage/types';

/** A small still glass: the drawer's (15 by 24) and the Tools card's (24 by 54). No animation. */
export function MiniGlass({
  planId,
  percent,
  width,
  height,
}: {
  planId: PlanId;
  percent: number;
  width: number;
  height: number;
}) {
  const radius = width * 0.34;
  const pad = width < 20 ? 2 : 3;
  const inner = height - pad * 2;
  return (
    <View
      testID="mini-glass"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.glass, { width, height, borderRadius: radius, padding: pad - 1 }]}>
      <View style={[styles.well, { borderRadius: Math.max(1, radius - pad) }]}>
        {percent > 0 ? (
          <View
            style={[
              { height: Math.max(2, (inner * percent) / 100) },
              glow(`linear-gradient(180deg, ${planRgb(planId)}, ${planRgb(planId, 0.42)})`),
            ]}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  glass: {
    borderWidth: 1,
    borderColor: hexAlpha(Palette.textPrimary, 0.45),
    backgroundColor: hexAlpha(Palette.textPrimary, 0.045),
  },
  well: { flex: 1, overflow: 'hidden', justifyContent: 'flex-end' },
});
