import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BaseSheet, Button, TextField } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { LIT_INK } from '@/lib/stage/composer-light';

/** The name a chat goes by on this phone. An empty one gives the chat its own back. */
export function ChatRenameSheet({
  title,
  tone,
  onSave,
  onClose,
}: {
  title: string;
  /** The Bot's light, when it opened from that Bot's chats. */
  tone?: { from: string; to: string };
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(title);
  const save = () => {
    onSave(value.trim());
    onClose();
  };
  return (
    <BaseSheet
      visible
      title="Rename chat"
      tone={tone}
      note="Kept on this phone. Clear it to use your PC’s own name."
      onClose={onClose}
      holdsDraft={value !== title}>
      <View style={styles.body}>
        <TextField
          accessibilityLabel="Name for this chat"
          value={value}
          onChangeText={(text) => setValue(text.slice(0, 120))}
          autoCapitalize="sentences"
          onSubmitEditing={save}
        />
        <Button label="Save" colors={tone ? { fill: tone.from, ink: LIT_INK } : undefined} onPress={save} />
      </View>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.three, paddingBottom: 8 },
});
