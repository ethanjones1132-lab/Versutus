import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { LiquidShelf } from '@/components/material/liquid';
import type { ShelfGlass } from '@/components/material/liquid-props';
import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { evenMark, fullest, leftWords, planSentence, wholeLeft } from '@/lib/usage/forecast';
import { planInkHex } from '@/lib/usage/plan-look';
import { planDisplayName, shelves } from '@/lib/usage/plans';
import type { PlanId, UsageLimit, UsagePlan } from '@/lib/usage/types';

/** The page the sizes below were drawn on. */
const PAGE = 393;
const GLASS = { width: 96, height: 226 };
const TWO_SHELVES = { width: 92, height: 157 };
const SIDE = 14;
const ABOVE = 22;
const LABEL = 98;

/** How full a limit's glass stands, and where even use would have left it. */
export function glassLevel(limit: UsageLimit | undefined, now: Date): { level: number; mark: number | null } {
  if (!limit) return { level: 0, mark: null };
  const even = evenMark(limit, now);
  return { level: wholeLeft(limit) / 100, mark: even == null ? null : 1 - even / 100 };
}

/** Every plan as a glass of what is left, on one or two lit floors. */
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
  const rows = shelves(plans);
  const stacked = rows.length > 1;
  const glass = stacked
    ? { width: TWO_SHELVES.width * k, height: TWO_SHELVES.height * k }
    : { width: GLASS.width * k, height: GLASS.height * k };
  const side = SIDE * k;
  const above = ABOVE * k;
  const picture = above + glass.height + glass.width * 0.34;

  if (!stacked) {
    const row = rows[0] ?? [];
    const column = (width - side * 2) / Math.max(1, row.length);
    const glasses = row.map((plan, index): ShelfGlass => ({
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
          <LiquidShelf glasses={glasses} width={width} height={picture} active rise fadeTop={ABOVE} />
        </View>
        <View style={[styles.row, { paddingHorizontal: side }]}>
          {row.map((plan) => (
            <PlanCell
              key={plan.id}
              plan={plan}
              now={now}
              locale={locale}
              paddingTop={picture}
              onOpenPlan={onOpenPlan}
            />
          ))}
        </View>
      </View>
    );
  }

  return (
    <View style={{ width }}>
      {rows.map((row, rowIndex) => {
        const rowSide = row.length === 2 ? 75 * k : side;
        const top = rowIndex === 0 ? above : 10 * k;
        const rowPicture = top + glass.height + glass.width * 0.34;
        const column = (width - rowSide * 2) / Math.max(1, row.length);
        const glasses = row.map((plan, index): ShelfGlass => ({
          key: plan.id,
          ink: planInkHex(plan.id),
          ...glassLevel(plan.state === 'ok' ? fullest(plan) : undefined, now),
          x: rowSide + column * (index + 0.5),
          y: top + glass.height / 2,
          ...glass,
        }));
        return (
          <View key={rowIndex} style={{ width, minHeight: rowPicture + LABEL * k }}>
            <View style={styles.picture}>
              <LiquidShelf glasses={glasses} width={width} height={rowPicture} active rise fadeTop={ABOVE} />
            </View>
            <View style={[styles.row, { paddingHorizontal: rowSide }]}>
              {row.map((plan) => (
                <PlanCell
                  key={plan.id}
                  plan={plan}
                  now={now}
                  locale={locale}
                  paddingTop={rowPicture}
                  compact
                  onOpenPlan={onOpenPlan}
                />
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function PlanCell({
  plan,
  now,
  locale,
  paddingTop,
  compact = false,
  onOpenPlan,
}: {
  plan: UsagePlan;
  now: Date;
  locale?: string;
  paddingTop: number;
  compact?: boolean;
  onOpenPlan: (id: PlanId) => void;
}) {
  const limit = plan.state === 'ok' ? fullest(plan) : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={planSentence(plan, now, locale)}
      onPress={() => onOpenPlan(plan.id)}
      style={[styles.plan, { paddingTop }]}>
      <Text maxFontSizeMultiplier={1.2} style={[styles.percent, compact ? styles.compactPercent : null, limit ? null : styles.none]}>
        {limit ? wholeLeft(limit) : 0}
        <Text maxFontSizeMultiplier={1.2} style={[styles.unit, compact ? styles.compactUnit : null]}>%</Text>
      </Text>
      <Text maxFontSizeMultiplier={1.3} style={styles.name}>{planDisplayName(plan.id)}</Text>
      <Text maxFontSizeMultiplier={1.3} color="secondary" style={styles.window}>
        {limit ? leftWords(limit) : plan.state === 'signed-out' ? 'Signed out' : 'Could not be read'}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  picture: { position: 'absolute', left: 0, top: 0 },
  row: { flexDirection: 'row' },
  plan: { flex: 1, alignItems: 'center' },
  percent: { fontFamily: FontFamily.serif, fontSize: 50, lineHeight: 52, letterSpacing: -1.5 },
  compactPercent: { fontSize: 42, lineHeight: 46 },
  // Kept for its height, so the names stand on one line.
  none: { opacity: 0 },
  unit: { fontFamily: FontFamily.serif, fontSize: 28, lineHeight: 52, letterSpacing: 0 },
  compactUnit: { fontSize: 24, lineHeight: 46 },
  // Full width: Android wraps a centred name that is only as wide as its words.
  name: { alignSelf: 'stretch', textAlign: 'center', fontSize: 15.5, lineHeight: 21, fontFamily: FontFamily.sans, marginTop: 4 },
  window: { alignSelf: 'stretch', textAlign: 'center', fontSize: 14, lineHeight: 20 },
});
