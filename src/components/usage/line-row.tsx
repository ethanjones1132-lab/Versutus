import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { UsageMark } from '@/components/usage/usage-mark';

/** One line of a list: a title, a quiet second line, a value, and sometimes a chevron. */
export function LineRow({
  title,
  detail,
  value,
  onPress,
  first = false,
  label,
  chevron = false,
}: {
  title: string;
  detail?: string;
  value?: string;
  onPress?: () => void;
  first?: boolean;
  label?: string;
  chevron?: boolean;
}) {
  const body = (
    <View style={[styles.row, first ? styles.first : null]}>
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      {value ? <Text style={styles.value}>{value}</Text> : null}
      {onPress || chevron ? <UsageMark name="chevronRight" size={18} color="rgba(244, 241, 234, 0.45)" /> : null}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label ?? title} onPress={onPress}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 62,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  first: { borderTopWidth: 0 },
  copy: { flex: 1 },
  title: { flexGrow: 1, fontSize: 16, lineHeight: 21 },
  detail: { flexGrow: 1, marginTop: 2, fontSize: 14, lineHeight: 18, color: 'rgba(244, 241, 234, 0.62)' },
  value: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
});
