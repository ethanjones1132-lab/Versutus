/** A thin line in the thread for what a chat's mode did on its own (ADR 0028). */
import { StyleSheet, View } from 'react-native';

import { Icon, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';

export function ModeRulingLine({ words, decision }: { words: string; decision: 'approve' | 'deny' }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={words}>
      <Icon
        name={decision === 'approve'
          ? { ios: 'checkmark.circle', android: 'check_circle', web: 'check_circle' }
          : { ios: 'hand.raised', android: 'block', web: 'block' }}
        size={14}
        color="textTertiary"
      />
      <Text variant="caption" color="tertiary" numberOfLines={2} style={styles.words}>
        {words}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one, paddingVertical: Spacing.one, paddingHorizontal: Spacing.two },
  words: { flexShrink: 1 },
});
