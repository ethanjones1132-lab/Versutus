import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { BaseSheet, PressableScale, Text, TextField } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';

/** A routine whose words leave a gap. It is filled in each time it runs. */
export function InputSheet({
  name,
  onClose,
  onRun,
}: {
  /** The routine being started. Null keeps the sheet away. */
  name: string | null;
  onClose: () => void;
  onRun: (input: string) => void;
}) {
  const tokens = useTokens();
  const [text, setText] = useState('');
  const [shown, setShown] = useState(name);
  if (name !== null && shown !== name) setShown(name);
  const ready = text.trim().length > 0;

  function close() {
    setText('');
    onClose();
  }

  return (
    <BaseSheet
      visible={name !== null}
      title={shown ?? ''}
      note="It asks for this each time it runs."
      holdsDraft={ready}
      onClose={close}
      footer={(
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Run"
          accessibilityState={{ disabled: !ready }}
          disabled={!ready}
          onPress={() => {
            const input = text.trim();
            setText('');
            onRun(input);
          }}
          style={[styles.run, { backgroundColor: ready ? tokens.accent : 'rgba(255,255,255,0.075)' }]}>
          <Text color={ready ? 'inverse' : 'tertiary'} style={styles.runText}>Run</Text>
        </PressableScale>
      )}>
      <TextField
        value={text}
        onChangeText={setText}
        placeholder="What should it use?"
        accessibilityLabel="What it should use"
        autoCapitalize="sentences"
        multiline
        autoFocus
      />
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  run: { height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center' },
  runText: { fontFamily: FontFamily.sansSemiBold, fontSize: 16, lineHeight: 20 },
});
