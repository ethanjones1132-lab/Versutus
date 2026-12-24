import { StyleSheet, View } from 'react-native';

import { BotFigureAt } from '@/components/chat/reply/reply-figure';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { haptics } from '@/lib/haptics';
import { interruptedSendAgainLabel } from '@/lib/gateway/interrupted-copy';

/**
 * Under the half answer while the signal is gone. It says the work goes on only
 * where the Gate holds the reply.
 */
export function SignalLost({
  botId,
  botName,
  pcName,
  held,
  phoneOffline,
  lit,
  onSendAgain,
}: {
  botId?: string;
  botName?: string;
  pcName?: string;
  held: boolean;
  phoneOffline?: boolean;
  lit?: string;
  onSendAgain?: () => void;
}) {
  const pc = pcName || 'your PC';
  return (
    <View style={styles.gone}>
      <View style={styles.figure}>
        <BotFigureAt botId={botId} size={46} />
      </View>
      <View style={styles.words}>
        <Text style={styles.title}>{phoneOffline ? 'Your phone is offline' : `Can’t reach ${pc}`}</Text>
        <Text variant="callout" color="secondary">
          {held
            ? `${botName ?? 'It'} keeps going on ${pc}. The rest will be here when you’re back.`
            : 'The connection dropped.'}
        </Text>
        {!held && onSendAgain ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={interruptedSendAgainLabel()}
            style={styles.again}
            onPress={async () => {
              await haptics.light();
              onSendAgain();
            }}>
            <Text variant="callout" style={[styles.againText, lit ? { color: lit } : null]}>
              {interruptedSendAgainLabel()}
            </Text>
          </PressableScale>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gone: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 8, paddingTop: 4 },
  figure: { opacity: 0.6 },
  words: { flex: 1 },
  title: { fontFamily: FontFamily.serif, fontSize: 24, lineHeight: 28 },
  again: { alignSelf: 'flex-start', minHeight: 44, minWidth: 44, justifyContent: 'center' },
  againText: { fontWeight: '600' },
});
