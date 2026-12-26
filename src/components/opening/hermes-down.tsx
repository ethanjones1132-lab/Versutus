import { StyleSheet, View } from 'react-native';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import type { HermesNow } from '@/lib/alerts/alerts';
import { stoppedLine } from '@/lib/alerts/hermes-words';

export type HermesDownProps = {
  hermes: HermesNow;
  now: number;
  readyNames: readonly string[];
  error?: string;
  onStart: () => void;
  onSwitch: () => void;
};

export function HermesDown({ hermes, now, readyNames, error, onStart, onSwitch }: HermesDownProps) {
  const starting = hermes.state === 'starting';
  const line = stoppedLine(hermes, now);
  const names = readyNames.length > 2 ? readyNames.length + ' other Bots' : readyNames.join(' and ');
  return (
    <View style={styles.words} accessibilityLiveRegion="polite">
      <Text variant="display" style={styles.title}>
        {starting ? 'Starting Hermes' : 'Hermes '}
        {!starting ? <Text variant="display" style={[styles.title, styles.italic]}>{hermes.wontStart ? 'won’t start' : 'stopped'}</Text> : null}
      </Text>
      {line ? <Text color="secondary" style={styles.line}>{line}</Text> : null}
      <View style={styles.keys}>
        {!starting ? (
          <PressableScale accessibilityRole="button" accessibilityLabel="Start Hermes" accessibilityState={{ disabled: false }} onPress={onStart} style={[styles.key, styles.start]}>
            <Text style={[styles.keyText, { color: '#101014' }]}>Start Hermes</Text>
          </PressableScale>
        ) : null}
        {readyNames.length ? (
          <PressableScale accessibilityRole="button" accessibilityLabel="Use another Bot" accessibilityState={{ disabled: false }} onPress={onSwitch} style={[styles.key, styles.switch]}>
            <Text style={styles.keyText}>Use another Bot</Text>
          </PressableScale>
        ) : null}
      </View>
      {readyNames.length ? <Text color="secondary" style={styles.note}>{names} {readyNames.length === 1 ? 'is' : 'are'} ready</Text> : null}
      {error ? <Text color="secondary" style={styles.note}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  words: { alignItems: 'center', gap: 12 },
  title: { fontSize: 44, lineHeight: 47, textAlign: 'center' },
  italic: { fontFamily: FontFamily.serifItalic },
  // Out past the page's own margins, so it keeps to one line on a 384 wide phone.
  line: { fontSize: 16, lineHeight: 22, textAlign: 'center', marginHorizontal: -12 },
  keys: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center', marginTop: 14 },
  key: { height: 50, borderRadius: 25, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  start: { backgroundColor: '#F4F3F8' },
  switch: { backgroundColor: '#FFFFFF12', borderTopWidth: 1, borderTopColor: '#FFFFFF1C' },
  keyText: { fontSize: 16, fontFamily: FontFamily.sansSemiBold },
  note: { fontSize: 14, lineHeight: 19, textAlign: 'center', marginTop: 6 },
});
