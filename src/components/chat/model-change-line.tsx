import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { modelPickerName } from '@/lib/gateway/model-selection';

/**
 * The line where the model changed: the picked model's name between two
 * hairlines. Not a pressable — the line is the app's own furniture, so there
 * is nothing on it to copy or share. A long name is the only part that gives
 * way, so the sentence and its hairlines survive it. Read aloud as one sentence.
 */
export function ModelChangeLine({ model }: { model: string }) {
  const name = modelPickerName({ id: model });
  return (
    <View style={styles.row} accessible accessibilityLabel={`${name} from here`}>
      <View style={styles.hairline} />
      <View style={styles.words}>
        <Text variant="caption" numberOfLines={1} style={[styles.label, styles.name]}>
          {name}
        </Text>
        <Text variant="caption" numberOfLines={1} style={[styles.label, styles.fixed]}>
          from here
        </Text>
      </View>
      <View style={styles.hairline} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
  },
  hairline: {
    flexGrow: 1,
    flexBasis: Spacing.four,
    minWidth: Spacing.four,
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  words: {
    flexDirection: 'row',
    flexShrink: 1,
    minWidth: 0,
    gap: Spacing.one,
  },
  name: {
    flexShrink: 1,
  },
  fixed: {
    flexShrink: 0,
  },
  label: {
    fontSize: 13,
    color: '#8A8F98',
  },
});
