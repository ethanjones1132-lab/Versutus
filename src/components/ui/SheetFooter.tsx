import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

/**
 * What a toned sheet holds under its scrolling content: always whole, because
 * the scroll above it is what gives way. A sheet's content that owns its scroll
 * places this after it; others hand BaseSheet a `footer`.
 */
export function SheetFooter({ children }: { children: ReactNode }) {
  return <View style={styles.footer}>{children}</View>;
}

const styles = StyleSheet.create({
  footer: { flexShrink: 0, paddingHorizontal: 18, paddingTop: 12, gap: 10 },
});
