import { StyleSheet, Switch, View, type StyleProp, type ViewStyle } from 'react-native';

import { Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';

import { Text } from './Text';

export type SwitchRowProps = {
  title: string;
  body?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** A labelled setting and its switch, with one shared accessible contract. */
export function SwitchRow({ title, body, value, onValueChange, disabled, style }: SwitchRowProps) {
  const tokens = useTokens();
  return (
    <View style={[styles.row, style]}>
      <View style={styles.copy}>
        <Text variant="headline">{title}</Text>
        {body ? <Text variant="caption" color="secondary">{body}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ true: tokens.accent, false: tokens.controlTrackOff }}
        thumbColor={tokens.textPrimary}
        accessibilityLabel={title}
        accessibilityState={{ checked: value, disabled }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.three },
  copy: { flex: 1, gap: Spacing.one },
});
