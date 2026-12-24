/** Live health only: a 7 dp dot beside a row whose words already say it. */
import { StyleSheet, View } from 'react-native';

import { useTokens } from '@/hooks/use-tokens';

export function HealthDot({ ok }: { ok: boolean }) {
  const tokens = useTokens();
  return (
    <View
      testID={ok ? 'health-ok' : 'health-broken'}
      style={[styles.dot, { backgroundColor: ok ? tokens.statusConnected : tokens.statusDisconnected }]}
    />
  );
}

const styles = StyleSheet.create({ dot: { width: 7, height: 7, borderRadius: 4 } });
