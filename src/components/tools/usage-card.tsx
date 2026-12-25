import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Text } from '@/components/ui';
import { MiniGlass } from '@/components/usage/mini-glass';
import { FontFamily, Palette } from '@/constants/tokens';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { usePlanReading } from '@/hooks/use-plan-reading';
import type { BotCrestTone } from '@/lib/bot-avatar';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';
import { glanceOf, likelyLine, type PlanGlance } from '@/lib/usage/glance';
import { planDisplayName } from '@/lib/usage/plans';
import type { PlanId } from '@/lib/usage/types';

/** The picture's short name, so three plans stand in one row. */
const shortName = (id: PlanId) => (id === 'opencode-go' ? 'OpenCode' : planDisplayName(id));

/** Tools’ way into Usage: a small glass for each linked plan. The whole card opens the page. */
export function UsageCard({
  active,
  tone,
  now = () => new Date(),
  locale,
}: {
  active: boolean;
  tone?: BotCrestTone;
  now?: () => Date;
  locale?: string;
}) {
  const router = useRouter();
  const foreground = useAppForeground();
  const view = usePlanReading(active && foreground);
  const large = useWindowDimensions().fontScale >= 1.5;
  const plans = (view.reading?.plans ?? []).map(glanceOf).filter((plan): plan is PlanGlance => plan !== null);
  const warning = plans.length > 0 && view.reading ? likelyLine(view.reading, now(), locale) : '';
  const sentence =
    plans.length > 0
      ? ''
      : view.status === 'unsupported'
        ? 'Update Versutus on your PC to see your plans.'
        : view.status === 'reading'
          ? 'Reading your plans…'
          : view.status === 'ready'
            ? 'No plan has numbers yet.'
            : 'See how much of each plan is left.';
  const lit = tone?.from ?? Palette.accent;
  const deep = tone?.to ?? Palette.accentDeep;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={['Usage', ...plans.map((plan) => plan.said), warning || sentence].filter(Boolean).join('. ')}
      onPress={() => router.push('/usage')}
      style={[
        styles.card,
        glow(`radial-gradient(110% 150% at 20% 0%, ${hexAlpha(deep, 0.9)} 0%, ${hexAlpha(deep, 0.2)} 80%)`),
        { boxShadow: `inset 0px 1px 0px ${hexAlpha(lit, 0.4)}` },
      ]}>
      <Text style={styles.title}>Usage</Text>
      {plans.length > 0 ? (
        <View style={[styles.row, large && styles.stacked]}>
          {plans.map((plan) => (
            <View key={plan.planId} style={styles.plan}>
              <MiniGlass planId={plan.planId} percent={plan.percent} width={24} height={54} />
              <View>
                <Text style={styles.percent}>{plan.percent}%</Text>
                <Text variant="caption" style={styles.soft}>{shortName(plan.planId)}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <Text variant="caption" style={styles.soft}>{sentence}</Text>
      )}
      {warning ? <Text variant="caption" style={styles.warning}>{warning}</Text> : null}
      {view.stale ? <Text variant="caption" style={[styles.soft, styles.read]}>{view.label}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 22,
    marginHorizontal: -8,
    borderRadius: 26,
    padding: 17,
    backgroundColor: '#101014',
  },
  title: { fontFamily: FontFamily.serif, fontSize: 24, lineHeight: 30, marginBottom: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', columnGap: 18, rowGap: 12 },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  plan: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  percent: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  soft: { color: hexAlpha(Palette.textPrimary, 0.78), fontWeight: '400' },
  warning: { color: Palette.statusConnecting, marginTop: 13 },
  read: { marginTop: 8 },
});
