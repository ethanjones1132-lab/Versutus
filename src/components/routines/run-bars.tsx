import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { Palette } from '@/constants/tokens';
import { mixHex, type InkHex } from '@/lib/material/ink';
import { glow } from '@/lib/motion/glow';
import type { RunBar } from '@/lib/routines/result-copy';
import { hexAlpha } from '@/lib/stage/composer-light';

const TALL = 64;

/** How long the last runs took, the newest at the right and brightest. */
export function RunBars({ bars, line, ink }: { bars: readonly RunBar[]; line: string; ink: InkHex }) {
  const most = Math.max(1, ...bars.map((bar) => bar.ms));
  return (
    <View accessible accessibilityLabel={line}>
      <View style={styles.row}>
        {bars.map((bar, at) => {
          const { from, to } = bar.failed ? { from: Palette.statusDisconnected, to: '#5a1a20' } : ink;
          return (
            <View
              key={bar.key}
              style={[
                styles.bar,
                {
                  height: 8 + (TALL - 8) * Math.sqrt(bar.ms / most),
                  opacity: 0.45 + (0.55 * at) / Math.max(1, bars.length - 1),
                  boxShadow: `0px 0px 12px ${hexAlpha(from, 0.3)}`,
                },
                glow(`linear-gradient(180deg, ${mixHex(from, '#ffffff', 0.55)}, ${from} 22%, ${to})`),
              ]}
            />
          );
        })}
      </View>
      <Text color="secondary" style={styles.line}>{line}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { height: TALL, flexDirection: 'row', alignItems: 'flex-end', gap: 7 },
  bar: { flexGrow: 1, flexBasis: 0, maxWidth: 26, borderRadius: 5 },
  line: { fontSize: 14, lineHeight: 19, marginTop: 12 },
});
