import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';

/** One fact as a row: its name at the left, what it is at the right, a hairline over all but the first. */
export function FactRow({ name, ruled = false, children }: { name: string; ruled?: boolean; children: ReactNode }) {
  return (
    <View accessible style={[styles.fact, ruled ? styles.ruled : null]}>
      <Text variant="caption" color="secondary">
        {name}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three, minHeight: 44, alignItems: 'center', paddingVertical: Spacing.two, marginHorizontal: Spacing.two },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255, 255, 255, 0.1)' },
});
