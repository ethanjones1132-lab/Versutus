import { ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { PlanBlock } from '@/components/usage/plan-block';
import { PlanGlass } from '@/components/usage/plan-glass';
import { FontFamily } from '@/constants/tokens';
import { evenUse, refillWords, runsOutAt } from '@/lib/usage/forecast';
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
  const plans = reading?.plans ?? [];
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
      {marked ? (
        <Text variant="caption" color="secondary" style={styles.key}>Where even use would be by now</Text>
      ) : null}
      {warning ? (
        <View style={styles.warning}>
          <Text style={styles.warningTitle}>{warning.title}</Text>
          {warning.detail ? <Text variant="caption" color="secondary">{warning.detail}</Text> : null}
        </View>
      ) : null}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Your plans</Text>
        <Text variant="caption" color="secondary">{stale || label ? label : ''}</Text>
      </View>
      {plans.length === 0 ? <Text>Add a plan</Text> : null}
      {plans.map((plan, index) => (
        <View key={plan.id} style={index === 0 ? styles.first : null}>
          <PlanBlock plan={plan} now={now} locale={locale} />
        </View>
      ))}
      {plans.some((plan) => plan.state === 'signed-out') ? (
        <Text color="secondary">{`Sign in on ${pcName || 'your PC'} and its limits show up here.`}</Text>
      ) : null}
    </View>
  );
}

function soonestWarning(plans: UsagePlan[], now: Date, locale?: string): { title: string; detail: string } | null {
  let best: { at: number; title: string; detail: string } | null = null;
  for (const plan of plans) {
    if (plan.state !== 'ok') continue;
    for (const limit of plan.limits) {
      const at = runsOutAt(limit, now);
      if (!at || (best && at.getTime() >= best.at)) continue;
      best = { at: at.getTime(), ...warningCopy(plan, limit, now, locale) };
    }
  }
  return best ? { title: best.title, detail: best.detail } : null;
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
  key: { marginTop: 10 },
  warning: {
    marginTop: 22,
    borderRadius: 26,
    minHeight: 68,
    paddingVertical: 13,
    paddingHorizontal: 16,
    justifyContent: 'center',
    backgroundColor: 'rgba(214, 183, 106, 0.12)',
  },
  warningTitle: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  section: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 22 },
  sectionTitle: { fontSize: 22, lineHeight: 28, fontFamily: FontFamily.serif },
  first: { borderTopWidth: 0 },
});
