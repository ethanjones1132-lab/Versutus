/** One saved PC: switch to it, rename it, or remove it. The current one has no switch. */
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BaseSheet, Button, Divider, ListRow, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { humanizeGatewayError } from '@/lib/gateway/error-humanizer';
import { cancelSwitch, NotAnswering } from '@/lib/gateway/switch-gateway';

export function GatewaySheet({
  name,
  words,
  onSwitch,
  onRename,
  onRemove,
  onClose,
}: {
  name: string;
  /** How it is reached, and at what address. */
  words: string;
  /** Absent for the PC already chosen. */
  onSwitch?: () => Promise<void>;
  onRename: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // In a ref: two taps in one frame come off the same render.
  const switching = useRef(false);
  // However the sheet goes, a switch it started goes with it.
  useEffect(() => cancelSwitch, []);

  const switchTo = async () => {
    if (!onSwitch || switching.current) return;
    switching.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await onSwitch();
      onClose();
    } catch (error) {
      setFailure(error instanceof NotAnswering ? error.message : humanizeGatewayError(error).cause);
    } finally {
      switching.current = false;
      setBusy(false);
    }
  };

  return (
    <BaseSheet visible title={name} note={words} onClose={onClose}>
      <View testID="gateway-sheet" style={styles.body}>
        {onSwitch ? (
          <View testID="gateway-switch">
            <Button label={`Switch to ${name}`} busy={busy} disabled={busy} onPress={() => void switchTo()} />
          </View>
        ) : null}
        {failure ? (
          <View testID="gateway-switch-failure" accessible accessibilityRole="alert">
            <Text variant="callout" color="statusDisconnected">
              {failure}
            </Text>
          </View>
        ) : null}
        <View style={styles.rows}>
          <View testID="gateway-rename">
            <ListRow
              title="Rename"
              subtitle="Only on this phone"
              icon={{ ios: 'pencil', android: 'edit', web: 'edit' }}
              onPress={onRename}
            />
          </View>
          <Divider style={styles.rule} />
          <View testID="gateway-remove">
            <ListRow
              title="Remove"
              subtitle="Forgets it and its chats on this phone"
              subtitleLines={2}
              icon={{ ios: 'trash', android: 'delete', web: 'delete' }}
              tone="danger"
              onPress={onRemove}
            />
          </View>
        </View>
      </View>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.three, paddingBottom: 8 },
  // A row pads its own words by 8; hung out by that, they sit on the sheet's margin.
  rows: { marginHorizontal: -Spacing.two },
  rule: { marginHorizontal: Spacing.two },
});
