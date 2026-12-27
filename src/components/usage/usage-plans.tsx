import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { PlanBlock } from '@/components/usage/plan-block';
import { PlanShelf } from '@/components/usage/plan-shelf';
import { Said } from '@/components/usage/said';
import { evenMark, fullest, plansOutlook } from '@/lib/usage/forecast';
import { PLAN_ORDER } from '@/lib/usage/plans';
import type { PlanId, UsagePlan, UsageReading } from '@/lib/usage/types';

export type UsagePlansStatus = 'idle' | 'reading' | 'ready' | 'unsupported' | 'unauthorized' | 'offline' | 'failed';

/**
 * The glasses, the one line worth saying, and every limit.
 * A plan that is not linked is absent. "Add a plan" sits under an empty list.
 */
export function UsagePlans({
  status,
  reading,
  stale,
  label,
  now,
  locale,
  pcName,
  onOpenPlan,
  inset = 24,
}: {
  status: UsagePlansStatus;
  reading: UsageReading | null;
  stale: boolean;
  label: string;
  now: Date;
  locale?: string;
  pcName: string;
  onOpenPlan: (id: PlanId) => void;
  /** The page's side margin, which the glasses stand past. */
  inset?: number;
}) {
  const plans = ordered(reading?.plans ?? []);
  const line = plansOutlook(plans, now, locale);
  const marked = plans.some((plan) => plan.state === 'ok' && plan.limits.some((limit) => evenMark(limit, now) != null));

  if (status === 'reading' && plans.length === 0) {
    return <Text color="secondary">Reading your plans</Text>;
  }
  if (status === 'unsupported' && plans.length === 0) {
    return <Text>Update Versutus on your PC</Text>;
  }
  if ((status === 'offline' || status === 'failed' || status === 'unauthorized') && plans.length === 0) {
    return <Text>Connect to your PC to read your plans.</Text>;
  }

  return (
    <View>
      {plans.length > 0 ? (
        <View style={{ marginHorizontal: -inset }}>
          <PlanShelf plans={plans} now={now} locale={locale} onOpenPlan={onOpenPlan} />
        </View>
      ) : null}
      {stale && label ? <Text color="secondary" style={styles.stale}>{label}</Text> : null}
      {line ? (
        <Pressable
          accessibilityRole={line.planId ? 'button' : 'text'}
          accessibilityLabel={`${line.before}${line.mark}${line.after}`}
          disabled={!line.planId}
          onPress={() => (line.planId ? onOpenPlan(line.planId) : undefined)}
          style={styles.said}>
          <Said line={line} />
        </Pressable>
      ) : null}
      {plans.length === 0 ? <Text>Add a plan</Text> : null}
      {plans.map((plan) => (
        <PlanBlock key={plan.id} plan={plan} now={now} locale={locale} pcName={pcName} inset={inset} />
      ))}
      {marked ? (
        <View style={styles.key}>
          <View style={styles.keyMark} />
          <Text color="secondary" style={styles.keyText}>What even use would leave by now</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * With up to three plans the fullest stands first. With four or five the order
 * never moves as plans fill or drain, so each glass keeps its place on its shelf.
 */
function ordered(plans: UsagePlan[]): UsagePlan[] {
  if (plans.length > 3) {
    return PLAN_ORDER
      .map((id) => plans.find((plan) => plan.id === id))
      .filter((plan): plan is UsagePlan => Boolean(plan));
  }
  return plans
    .map((plan, index) => ({ plan, index, rank: planRank(plan) }))
    .sort((a, b) => b.rank - a.rank || a.index - b.index)
    .map((item) => item.plan);
}

function planRank(plan: UsagePlan): number {
  if (plan.state !== 'ok') return -1;
  const limit = fullest(plan);
  if (!limit) return -1;
  const out = limit.out || limit.percent >= 100 ? 1_000_000_000 : 0;
  return out + limit.percent * 1_000_000 + (limit.minutes ?? 0);
}

const styles = StyleSheet.create({
  stale: { marginTop: 18, fontSize: 14, lineHeight: 19, textAlign: 'center' },
  said: { marginTop: 30 },
  key: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 30 },
  keyMark: { width: 22, height: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.72)' },
  keyText: { flexGrow: 1, fontSize: 14, lineHeight: 19 },
});
