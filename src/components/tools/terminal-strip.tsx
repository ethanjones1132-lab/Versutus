import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';

/** One quiet line under the terminal's header: what happened, and the one thing to do. */
export function TerminalStrip({ text, action, color, onPress }: {
  text: string;
  action: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <View style={styles.strip}>
      <View style={styles.dot} />
      <Text variant="caption" numberOfLines={2} style={styles.words}>{text}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={action} onPress={onPress} style={styles.action}>
        <Text variant="caption" style={[styles.label, { color }]}>{action}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginHorizontal: 12, marginBottom: 6,
    paddingLeft: 14, paddingRight: 4, borderRadius: 14, backgroundColor: '#ffffff0b',
  },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#ff6b6b' },
  words: { flex: 1, paddingVertical: 6 },
  action: { minWidth: 44, minHeight: 44, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: FontFamily.sansSemiBold, fontSize: 14 },
});
