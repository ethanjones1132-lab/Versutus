/** A choice among kinds: chips for a few, rows with a check for more than three. */
import { StyleSheet, View } from 'react-native';

import { Chip, Icon, RowGroup, RowGroupRow } from '@/components/ui';
import { Spacing } from '@/constants/tokens';

export function KindChoice({
  options,
  selected,
  onPress,
}: {
  options: { key: string; label: string }[];
  selected: readonly string[];
  onPress: (key: string) => void;
}) {
  if (options.length <= 3) {
    return (
      <View style={styles.chips}>
        {options.map((option) => (
          <Chip
            key={option.key}
            label={option.label}
            selected={selected.includes(option.key)}
            onPress={() => onPress(option.key)}
          />
        ))}
      </View>
    );
  }
  return (
    <RowGroup variant="inset">
      {options.map((option) => {
        const on = selected.includes(option.key);
        return (
          <RowGroupRow
            key={option.key}
            title={option.label}
            selected={on}
            chevron={false}
            trailing={on ? <Icon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={18} color="accent" /> : null}
            onPress={() => onPress(option.key)}
          />
        );
      })}
    </RowGroup>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
