import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';

export function BlockHeading({ children }: { children: string }) {
  return (
    <View accessible accessibilityRole="header" style={styles.heading}>
      <Text variant="callout" color="secondary">
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({ heading: { paddingHorizontal: Spacing.one } });
