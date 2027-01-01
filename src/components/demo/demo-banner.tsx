/** The strip above every page while the demo shows: what it is, and the way out. */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Palette, Spacing } from '@/constants/tokens';
import { exitDemo } from '@/lib/demo/demo-mode';

export const DEMO_BANNER_WORDS = 'Demo with sample data. Nothing is sent anywhere.';

export function DemoBanner() {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.strip, { paddingTop: insets.top + Spacing.one }]}>
      <Text style={[styles.caption, styles.words]} numberOfLines={2}>
        {DEMO_BANNER_WORDS}
      </Text>
      <Pressable
        onPress={exitDemo}
        accessibilityRole="button"
        accessibilityLabel="Exit demo"
        hitSlop={8}
        style={styles.exit}>
        <Text style={[styles.caption, styles.exitWords]}>Exit demo</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.one,
    backgroundColor: Palette.backgroundRaised,
  },
  // Plain React Native text: the root layout loads this before the UI kit.
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  words: { flex: 1, color: Palette.textSecondary },
  exitWords: { color: Palette.textPrimary, fontWeight: '600' },
  exit: { paddingVertical: Spacing.one, paddingHorizontal: Spacing.two },
});
