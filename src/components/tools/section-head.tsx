import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/ui';
import { haptics } from '@/lib/haptics';

/** A link that ends on its column's edge; its 44 dp target reaches past it. */
export function QuietLink({
  label,
  color,
  onPress,
  disabled,
  end,
  testID,
}: {
  label: string;
  color: string;
  onPress: () => void;
  disabled?: boolean;
  /** Holds its words to the right of the target, for a link at a column's edge. */
  end?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={end ? { right: 12 } : { left: 8, right: 8 }}
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      style={[styles.link, end && styles.end, disabled && { opacity: 0.45 }]}
    >
      <Text variant="callout" style={{ color }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A serif heading with at most one link at the page's right edge. */
export function SectionHead({
  title,
  link,
}: {
  title: string;
  link?: { label: string; color: string; onPress: () => void };
}) {
  return (
    <View style={styles.head}>
      <Text variant="title" style={styles.title}>
        {title}
      </Text>
      {link ? <QuietLink {...link} end /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: {
    marginTop: 20,
    minHeight: 44,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  // Fills its line: measured to its own words, Android can drop the last one.
  title: { flexGrow: 1, fontSize: 26, lineHeight: 30 },
  link: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  end: { alignItems: 'flex-end' },
});
