import { StyleSheet, View } from 'react-native';

import { Icon, PressableScale, Text } from '@/components/ui';
import { haptics } from '@/lib/haptics';

/**
 * The line above the composer: the message waiting behind a reply, and Stop
 * while the button below is taken by Send.
 */
export function NextLine({
  waiting,
  running,
  offline,
  lit,
  onSend,
  onRemove,
  onStop,
}: {
  /** The waiting message's words. */
  waiting?: string;
  /** A reply is being written, so sending now stops it. */
  running: boolean;
  /** It is cleared to go and only the signal is missing. */
  offline?: boolean;
  lit: string;
  onSend?: () => void;
  onRemove?: () => void;
  /** Present while Stop has moved up here. */
  onStop?: () => void;
}) {
  if (waiting === undefined && !onStop) return null;
  return (
    <View style={styles.line}>
      {waiting === undefined ? (
        <View style={styles.words} />
      ) : (
        <View style={styles.words}>
          <Text variant="caption" color="secondary" style={styles.label}>
            {offline ? 'Sends when you’re back' : 'Next'}
          </Text>
          <Text numberOfLines={1} style={styles.text}>
            {waiting}
          </Text>
        </View>
      )}
      {waiting === undefined ? null : (
        <>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={running ? 'Send now' : 'Send waiting message'}
            style={styles.key}
            onPress={async () => {
              await haptics.light();
              onSend?.();
            }}>
            <Text style={[styles.send, { color: lit }]}>{running ? 'Send now' : 'Send'}</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Remove waiting message"
            style={styles.key}
            onPress={() => onRemove?.()}>
            <Icon name={{ ios: 'xmark', android: 'close', web: 'close' }} size={17} color="textSecondary" />
          </PressableScale>
        </>
      )}
      {onStop ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Stop streaming"
          style={styles.key}
          onPress={async () => {
            await haptics.warning();
            onStop();
          }}>
          <Icon name={{ ios: 'stop.fill', android: 'stop', web: 'stop' }} size={17} color="textPrimary" />
        </PressableScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, marginLeft: 18, marginRight: 8 },
  words: { flex: 1, minWidth: 0 },
  label: { fontSize: 13 },
  text: { fontSize: 15.5 },
  key: { minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  send: { fontSize: 15.5, fontWeight: '600' },
});
