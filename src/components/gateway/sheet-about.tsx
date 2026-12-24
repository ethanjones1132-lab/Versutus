/** An actions sheet's body: what its row had no room for, then the actions, in one scroll. */
import { ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';

export function SheetAbout({ lines = [], children }: { lines?: string[]; children: React.ReactNode }) {
  return (
    <ScrollView style={styles.scroll}>
      <View style={styles.about}>
        {lines.filter(Boolean).map((line) => (
          <Text key={line} variant="caption" color="secondary">
            {line}
          </Text>
        ))}
      </View>
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  about: { paddingHorizontal: Spacing.two, gap: Spacing.one },
});
