import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';

export function BlockHeading({ children }: { children: string }) {
  return (
    <View accessible accessibilityRole="header">
      <Text style={styles.heading}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { fontFamily: FontFamily.serif, fontSize: 27, lineHeight: 34, letterSpacing: -0.3 },
});
