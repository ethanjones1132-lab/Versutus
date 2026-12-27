import { StyleSheet, View } from 'react-native';

import { BackendLogo } from '@/components/brand/backend-logo';
import { Text } from '@/components/ui';
import { LimitTubes } from '@/components/usage/limit-tubes';
import { planDisplayName } from '@/lib/usage/plans';
import type { PlanId, UsagePlan } from '@/lib/usage/types';

const MARK: Record<PlanId, string> = {
  chatgpt: 'codex',
  claude: 'claude-code',
  'opencode-go': 'opencode',
  grok: 'grok',
  antigravity: 'antigravity',
};

/** One plan's name, its plan title, and every limit. */
export function PlanBlock({
  plan,
  now,
  locale,
  pcName,
  inset,
}: {
  plan: UsagePlan;
  now: Date;
  locale?: string;
  pcName?: string;
  inset: number;
}) {
  return (
    <View style={styles.block}>
      <View style={styles.head}>
        <BackendLogo backend={{ id: MARK[plan.id] }} size={21} />
        <Text style={styles.name}>{planDisplayName(plan.id)}</Text>
        {plan.plan ? (
          <Text color="secondary" style={styles.tier}>{plan.plan}</Text>
        ) : null}
      </View>
      {plan.state === 'signed-out' ? (
        <Text color="secondary" style={styles.signedOut}>
          {`Signed out. Sign in on ${pcName || 'your PC'} and its limits show up here.`}
        </Text>
      ) : plan.state === 'unavailable' || plan.limits.length === 0 ? (
        <Text color="secondary">{planDisplayName(plan.id)} could not be read</Text>
      ) : (
        <LimitTubes planId={plan.id} limits={plan.limits} now={now} locale={locale} inset={inset} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { marginTop: 34 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flex: 1, flexGrow: 1, fontSize: 16.5, lineHeight: 22, fontWeight: '600' },
  tier: { fontSize: 14.5, lineHeight: 20 },
  signedOut: { fontSize: 15, lineHeight: 21, marginTop: 8 },
});
