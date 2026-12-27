/** In place of the message box when a chat is open at the desk. */
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui';
import { AMBER, SURFACE } from '@/components/work/tokens';

export type HeldCardProps = {
  state: 'open' | 'maybe';
  botName: string;
  onCopy: () => void;
  onAnyway?: () => void;
};

export const HeldCard = memo(function HeldCard({ state, botName, onCopy, onAnyway }: HeldCardProps) {
  return (
    <View style={styles.card} accessibilityLabel={state === 'open' ? 'This one is open at your desk' : 'The Gate can’t tell if this is open at your desk'}>
      <Text style={styles.title}>
        {state === 'open' ? 'This one is open at your desk' : 'The Gate can’t tell if this is open at your desk'}
      </Text>
      <Text style={styles.note}>
        {state === 'open'
          ? 'You can read along. Writing from both places could lose messages, so from here you’d carry on in a copy.'
          : `The Gate can’t tell if this ${botName} chat is open at your desk. Carry on in a copy, or continue anyway.`}
      </Text>
      <Button label="Carry on in a copy" onPress={onCopy} variant="primary" />
      {onAnyway ? (
        <View style={styles.again}>
          <Button label="Continue anyway" onPress={onAnyway} variant="secondary" />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 28,
    padding: 20,
    backgroundColor: SURFACE,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: `${AMBER}66`,
  },
  title: { fontFamily: 'InstrumentSerif_Regular', fontSize: 25, color: '#fff' },
  note: { fontSize: 15, lineHeight: 21, color: '#c4c8d4', marginTop: 7, marginBottom: 16 },
  again: { marginTop: 8 },
});
