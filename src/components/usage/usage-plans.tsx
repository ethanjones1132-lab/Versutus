import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { PlanBlock } from '@/components/usage/plan-block';
import { PlanGlass } from '@/components/usage/plan-glass';
import { UsageMark } from '@/components/usage/usage-mark';
import { FontFamily } from '@/constants/tokens';
import { evenUse, fullest, refillWords, runsOutAt } from '@/lib/usage/forecast';
import { glow } from '@/lib/motion/glow';
import { planDisplayName } from '@/lib/usage/plans';
import type { PlanId, UsageLimit, UsagePlan, UsageReading } from '@/lib/usage/types';

export type UsagePlansStatus = 'idle' | 'reading' | 'ready' | 'unsupported' | 'unauthorized' | 'offline' | 'failed';

/**
 * The glasses, the one warning, and every limit.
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
}: {
  status: UsagePlansStatus;
  reading: UsageReading | null;
  stale: boolean;
  label: string;
  now: Date;
  locale?: string;
  pcName: string;
  onOpenPlan: (id: PlanId) => void;
}) {
  const plans = ordered(reading?.plans ?? []);
  const warning = soonestWarning(plans, now, locale);
  const marked = plans.some((plan) => plan.state === 'ok' && plan.limits.some((limit) => {
    const even = evenUse(limit, now);
    return even != null && even > 0 && even < 100;
  }));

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
        <ScrollView horizontal={plans.length > 3} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelf}>
          {plans.map((plan) => (
            <PlanGlass
              key={plan.id}
              plan={plan}
              now={now}
              locale={locale}
              size="shelf"
              onPress={() => onOpenPlan(plan.id)}
            />
          ))}
        </ScrollView>
      ) : null}
      {warning ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${warning.title}. ${warning.detail}`}
          onPress={() => onOpenPlan(warning.planId)}
          style={[
            styles.warning,
            glow('radial-gradient(120% 170% at 12% 0%, rgba(214, 183, 106, 0.24), rgba(214, 183, 106, 0.06) 80%), #111013'),
          ]}>
          <UsageMark name="warn" size={23} color="#D6B76A" />
          <View style={styles.warningCopy}>
            <Text style={styles.warningTitle}>{warning.title}</Text>
            {warning.detail ? <Text variant="caption" color="secondary" style={styles.warningDetail}>{warning.detail}</Text> : null}
          </View>
          <UsageMark name="chevronRight" size={18} color="rgba(244, 241, 234, 0.7)" />
        </Pressable>
      ) : null}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Your plans</Text>
        <Text variant="caption" color="secondary">{stale || label ? label : ''}</Text>
      </View>
      {plans.length === 0 ? <Text>Add a plan</Text> : null}
      {plans.map((plan, index) => (
        <PlanBlock key={plan.id} plan={plan} now={now} locale={locale} first={index === 0} />
      ))}
      {marked ? (
        <View style={styles.key}>
          <View style={styles.keyMark} />
          <Text variant="caption" color="secondary" style={styles.keyText}>Where even use would be by now</Text>
        </View>
      ) : null}
      {plans.some((plan) => plan.state === 'signed-out') ? (
        <Text color="secondary">{`Sign in on ${pcName || 'your PC'} and its limits show up here.`}</Text>
      ) : null}
    </View>
  );
}

/** Fullest first. Signed out and unread stay at the end, in the order they were read. */
function ordered(plans: UsagePlan[]): UsagePlan[] {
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

function soonestWarning(
  plans: UsagePlan[],
  now: Date,
  locale?: string,
): { planId: PlanId; title: string; detail: string } | null {
  let best: { at: number; planId: PlanId; title: string; detail: string } | null = null;
  for (const plan of plans) {
    if (plan.state !== 'ok') continue;
    for (const limit of plan.limits) {
      const at = runsOutAt(limit, now);
      if (!at || (best && at.getTime() >= best.at)) continue;
      best = { at: at.getTime(), planId: plan.id, ...warningCopy(plan, limit, now, locale) };
    }
  }
  return best ? { planId: best.planId, title: best.title, detail: best.detail } : null;
}

/** One future run-out. A reset already past has no line. */
function warningCopy(plan: UsagePlan, limit: UsageLimit, now: Date, locale?: string): { title: string; detail: string } {
  const words = refillWords(limit, now, locale);
  const comma = words.indexOf(', ');
  const head = comma >= 0 ? words.slice(0, comma) : words;
  const tail = comma >= 0 ? words.slice(comma + 2) : '';
  const name = planDisplayName(plan.id);
  const title = head
    ? `${name} ${head.charAt(0).toLowerCase()}${head.slice(1)}`
    : `${name} is nearly out`;
  const detail = tail ? `It ${tail.charAt(0).toLowerCase()}${tail.slice(1)}` : '';
  return { title, detail };
}

const styles = StyleSheet.create({
  shelf: { flexGrow: 1, flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 20 },
  key: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 3 },
  keyMark: { width: 2, height: 16, borderRadius: 1, backgroundColor: '#ffffff' },
  grow: { flexGrow: 1 },
  warning: {
    marginTop: 22,
    marginHorizontal: -10,
    borderRadius: 26,
    minHeight: 68,
    paddingVertical: 13,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    backgroundColor: '#111013',
  },
  warningCopy: { flex: 1 },
  warningTitle: { fontSize: 16, lineHeight: 22, fontWeight: '600', flexGrow: 1 },
  warningDetail: { flexGrow: 1, fontSize: 14, lineHeight: 18, marginTop: 2 },
  keyText: { flexGrow: 1, fontSize: 13.5, lineHeight: 18 },
  section: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 22 },
  sectionTitle: { fontSize: 22, lineHeight: 28, fontFamily: FontFamily.serif, flexGrow: 1 },
});
