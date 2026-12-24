import { StyleSheet, View } from 'react-native';

import { useTokens } from '@/hooks/use-tokens';
import { haptics } from '@/lib/haptics';
import { hexAlpha, LIT_INK } from '@/lib/stage/composer-light';

import { Icon, type IconName } from './Icon';
import { PressableScale } from './PressableScale';
import { Text } from './Text';

/**
 * A sheet's round key: a 58 dp button with its name under it. Lit, it fills
 * with the sheet's light; a key that holds an on/off is a switch.
 */
export function SheetKey({
  label,
  icon,
  onPress,
  lit,
  tone,
}: {
  label: string;
  icon: IconName;
  onPress: () => void;
  /** Present on an on/off key: whether it is on. */
  lit?: boolean;
  /** The colour a lit key fills with; the house violet otherwise. */
  tone?: string;
}) {
  const tokens = useTokens();
  const fill = tone ?? tokens.accent;
  return (
    <PressableScale
      style={styles.key}
      accessibilityRole={lit === undefined ? 'button' : 'switch'}
      accessibilityState={lit === undefined ? undefined : { checked: lit }}
      accessibilityLabel={label}
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}>
      <View
        style={[
          styles.round,
          lit
            ? { backgroundColor: fill, boxShadow: `0px 0px 22px ${hexAlpha(fill, 0.45)}` }
            : { backgroundColor: hexAlpha(tokens.textPrimary, 0.075), borderTopColor: hexAlpha(tokens.textPrimary, 0.12), borderTopWidth: StyleSheet.hairlineWidth },
        ]}>
        <Icon name={icon} size={22} color={lit ? LIT_INK : tokens.textPrimary} />
      </View>
      <Text variant="caption" color="secondary" style={styles.label}>
        {label}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // Four fit a 320 dp phone; a longer name wraps under its own key.
  key: { flexGrow: 1, flexBasis: 0, maxWidth: 92, minWidth: 64, alignItems: 'center', gap: 9 },
  round: { width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center' },
  label: { textAlign: 'center', fontSize: 13.5 },
});
