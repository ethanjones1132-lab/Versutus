import { StyleSheet } from 'react-native';

import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import type { SaidLine } from '@/lib/usage/forecast';

/** A page's one spoken line, its point in gold italics. */
export function Said({ line }: { line: SaidLine }) {
  return (
    <Text style={styles.say}>
      {line.before}
      <Text style={styles.mark}>{line.mark}</Text>
      {line.after}
    </Text>
  );
}

const styles = StyleSheet.create({
  say: { fontFamily: FontFamily.serif, fontSize: 29, lineHeight: 34, letterSpacing: -0.3 },
  mark: { fontFamily: FontFamily.serifItalic, fontSize: 29, lineHeight: 34, letterSpacing: -0.3, color: '#e9cb87' },
});
