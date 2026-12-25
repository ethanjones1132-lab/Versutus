import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { LiquidShelf } from '@/components/material/liquid';
import type { ShelfGlass } from '@/components/material/liquid-props';
import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { evenMark, fullest, leftWords, planSentence, wholeLeft } from '@/lib/usage/forecast';
import { planInkHex } from '@/lib/usage/plan-look';
import { planDisplayName } from '@/lib/usage/plans';
import type { PlanId, UsageLimit, UsagePlan } from '@/lib/usage/types';

/** The page the sizes below were drawn on. */
const PAGE = 393;
const GLASS = { width: 96, height: 226 };
const SIDE = 14;
const ABOVE = 22;

/** How full a limit's glass stands, and where even use would have left it. */
export function glassLevel(limit: UsageLimit | undefined, now: Date): { level: number; mark: number | null } {
  if (!limit) return { level: 0, mark: null };
  const even = evenMark(limit, now);
  return { level: wholeLeft(limit) / 100, mark: even == null ? null : 1 - even / 100 };
}

/** Every plan as a glass of what is left, side by side on one lit floor. */
export function PlanShelf({
  plans,
  now,
  locale,
  onOpenPlan,
}: {
  plans: readonly UsagePlan[];
  now: Date;
  locale?: string;
  onOpenPlan: (id: PlanId) => void;
}) {
  const { width } = useWindowDimensions();
  const k = Math.min(width, 460) / PAGE;
  const glass = { width: GLASS.width * k, height: GLASS.height * k };
  const side = SIDE * k;
  const column = (width - side * 2) / Math.max(1, plans.length);
  const height = ABOVE + glass.height + glass.width * 0.34;
  const glasses = plans.map((plan, index): ShelfGlass => ({
    key: plan.id,
    ink: planInkHex(plan.id),
    ...glassLevel(plan.state === 'ok' ? fullest(plan) : undefined, now),
    x: side + column * (index + 0.5),
    y: ABOVE + glass.height / 2,
    ...glass,
  }));

  return (
    <View style={{ width }}>
      <View style={styles.picture}>
        <LiquidShelf glasses={glasses} width={width} height={height} active rise fadeTop={ABOVE} />
      </View>
      <View style={[styles.row, { paddingHorizontal: side }]}>
        {plans.map((plan) => {
          const limit = plan.state === 'ok' ? fullest(plan) : undefined;
          return (
            <Pressable
              key={plan.id}
              accessibilityRole="button"
              accessibilityLabel={planSentence(plan, now, locale)}
              onPress={() => onOpenPlan(plan.id)}
              style={[styles.plan, { paddingTop: height }]}>
              <Text maxFontSizeMultiplier={1.2} style={[styles.percent, limit ? null : styles.none]}>
                {limit ? wholeLeft(limit) : 0}
                <Text maxFontSizeMultiplier={1.2} style={styles.unit}>%</Text>
              </Text>
              <Text maxFontSizeMultiplier={1.3} style={styles.name}>{planDisplayName(plan.id)}</Text>
              <Text maxFontSizeMultiplier={1.3} color="secondary" style={styles.window}>
                {limit ? leftWords(limit) : plan.state === 'signed-out' ? 'Signed out' : 'Could not be read'}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  picture: { position: 'absolute', left: 0, top: 0 },
  row: { flexDirection: 'row' },
  plan: { flex: 1, alignItems: 'center' },
  percent: { fontFamily: FontFamily.serif, fontSize: 50, lineHeight: 52, letterSpacing: -1.5 },
  // Kept for its height, so the names stand on one line.
  none: { opacity: 0 },
  unit: { fontFamily: FontFamily.serif, fontSize: 28, lineHeight: 52, letterSpacing: 0 },
  // Full width: Android wraps a centred name that is only as wide as its words.
  name: { alignSelf: 'stretch', textAlign: 'center', fontSize: 15.5, lineHeight: 21, fontFamily: FontFamily.sans, marginTop: 4 },
  window: { alignSelf: 'stretch', textAlign: 'center', fontSize: 14, lineHeight: 20 },
});
