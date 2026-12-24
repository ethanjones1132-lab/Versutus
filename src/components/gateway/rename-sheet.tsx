import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BaseSheet, Button, Text, TextField } from '@/components/ui';
import { Spacing } from '@/constants/tokens';

/** The name a PC goes by on this phone. */
export function RenameSheet({
  name,
  onSave,
  onClose,
}: {
  name: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(name);
  const [failure, setFailure] = useState<string | null>(null);
  const saving = useRef(false);

  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    setFailure(null);
    try {
      await onSave(value);
      onClose();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      saving.current = false;
    }
  };

  return (
    <BaseSheet visible title="Rename" eyebrow="" onClose={onClose} holdsDraft={value !== name}>
      <View testID="rename-sheet" style={styles.body}>
        <TextField
          accessibilityLabel="Name for this PC"
          value={value}
          onChangeText={(text) => setValue(text.slice(0, 40))}
          autoCorrect={false}
          onSubmitEditing={() => void save()}
        />
        {failure ? (
          <View accessible accessibilityRole="alert">
            <Text variant="callout" color="statusDisconnected">
              {failure}
            </Text>
          </View>
        ) : null}
        <View testID="rename-save">
          <Button label="Save" onPress={() => void save()} />
        </View>
      </View>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.three, paddingHorizontal: 8, paddingBottom: 8 },
});
