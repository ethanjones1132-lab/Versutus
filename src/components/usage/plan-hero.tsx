import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { LiquidShelf } from '@/components/material/liquid';
import { glassLevel } from '@/components/usage/plan-shelf';
import { fullest } from '@/lib/usage/forecast';
import { planInkHex } from '@/lib/usage/plan-look';
import type { UsagePlan } from '@/lib/usage/types';

const PAGE = 393;
const GLASS = { width: 145, height: 314 };
const ABOVE = 26;

/** One plan's tall glass at the page's right, with its words beside it. */
export function PlanHero({ plan, now, inset, children }: { plan: UsagePlan; now: Date; inset: number; children: ReactNode }) {
  const { width } = useWindowDimensions();
  const k = Math.min(width, 440) / PAGE;
  const glass = { width: GLASS.width * k, height: GLASS.height * k };
  const height = ABOVE + glass.height + glass.width * 0.34;
  const x = width - glass.width / 2 - 24 * k;
  return (
    <View style={{ width, minHeight: height }}>
      <View style={styles.picture}>
        <LiquidShelf
          glasses={[
            {
              key: plan.id,
              ink: planInkHex(plan.id),
              ...glassLevel(plan.state === 'ok' ? fullest(plan) : undefined, now),
              x,
              y: ABOVE + glass.height / 2,
              ...glass,
            },
          ]}
          width={width}
          height={height}
          active
          rise
          fadeTop={ABOVE}
        />
      </View>
      <View style={{ width: x - glass.width / 2 - 14, paddingLeft: inset, paddingTop: ABOVE + 32 }}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({ picture: { position: 'absolute', left: 0, top: 0 } });
