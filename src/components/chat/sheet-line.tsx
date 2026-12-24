import { StyleSheet } from 'react-native';

import { Icon, PressableScale, Text, type IconName } from '@/components/ui';
import { useTokens } from '@/hooks/use-tokens';
import { haptics } from '@/lib/haptics';

/** One row: glyph, name, what it holds, and a chevron when it opens something. */
export function SheetLine({
  label,
  value,
  icon,
  first,
  expanded,
  accessibilityLabel,
  accessibilityHint,
  onPress,
  children,
}: {
  label: string;
  value?: string;
  icon: IconName;
  first?: boolean;
  /** Present on a row that opens in place. */
  expanded?: boolean;
  /** Said instead of the label and value. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  onPress?: () => void;
  children?: React.ReactNode;
}) {
  const tokens = useTokens();
  return (
    <PressableScale
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={accessibilityLabel ?? (value ? `${label}, ${value}` : label)}
      accessibilityHint={accessibilityHint}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={
        onPress
          ? async () => {
              await haptics.selection();
              onPress();
            }
          : undefined
      }
      style={[styles.line, first ? null : [styles.ruled, { borderTopColor: tokens.border }]]}>
      <Icon name={icon} size={20} color="textSecondary" />
      <Text variant="body" color="secondary" style={styles.lineName}>
        {label}
      </Text>
      {children}
      {value ? (
        <Text variant="callout" numberOfLines={2} style={styles.lineValue}>
          {value}
        </Text>
      ) : null}
      {onPress ? (
        <Icon
          name={
            expanded
              ? { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
              : { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }
          }
          size={16}
          color="textTertiary"
        />
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 58, paddingVertical: 8 },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth },
  lineName: { flexGrow: 1, flexShrink: 1 },
  lineValue: { flexShrink: 1, textAlign: 'right', fontWeight: '500' },
});
