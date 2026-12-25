import { StyleSheet, View } from 'react-native';

import { BackendLogo } from '@/components/brand/backend-logo';
import { Text } from '@/components/ui';
import { LimitRow } from '@/components/usage/limit-row';
import { planDisplayName } from '@/lib/usage/plans';
import type { PlanId, UsagePlan } from '@/lib/usage/types';

const MARK: Record<PlanId, string> = {
  chatgpt: 'codex',
  claude: 'claude-code',
  'opencode-go': 'opencode',
};

/** One plan's name, its plan title, and every limit. */
export function PlanBlock({
  plan,
  now,
  locale,
  pcName,
  first = false,
}: {
  plan: UsagePlan;
  now: Date;
  locale?: string;
  pcName?: string;
  first?: boolean;
}) {
  return (
    <View style={[styles.block, first ? styles.first : null]}>
      <View style={styles.head}>
        <BackendLogo backend={{ id: MARK[plan.id] }} size={22} />
        <Text style={styles.name}>{planDisplayName(plan.id)}</Text>
        {plan.plan ? (
          <Text variant="caption" color="secondary">{plan.plan}</Text>
        ) : null}
      </View>
      {plan.state === 'signed-out' ? (
        <Text color="secondary" style={styles.signedOut}>
          {`Signed out. Sign in on ${pcName || 'your PC'} and its limits show up here.`}
        </Text>
      ) : plan.state === 'unavailable' || plan.limits.length === 0 ? (
        <Text color="secondary">{planDisplayName(plan.id)} could not be read</Text>
      ) : (
        plan.limits.map((limit) => (
          <LimitRow key={limit.id} planId={plan.id} limit={limit} now={now} locale={locale} />
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingVertical: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.08)' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 11, marginBottom: 11 },
  name: { flex: 1, flexGrow: 1, fontSize: 17, lineHeight: 22, fontWeight: '600' },
  first: { borderTopWidth: 0 },
  signedOut: { fontSize: 15, lineHeight: 21 },
});
