import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { BaseSheet } from './BaseSheet';
import { Button } from './Button';
import { Text } from './Text';
import { Spacing } from '@/constants/tokens';
import { haptics } from '@/lib/haptics';

export type ConfirmSheetProps = {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  /** What the way out is called. */
  cancelLabel?: string;
  /** The sheet's eyebrow; an empty string leaves it off. */
  eyebrow?: string;
  danger?: boolean;
  /** The way out is light text on a quiet grey fill, not the accent. */
  quiet?: boolean;
  /**
   * Screen-reader busy state for the confirm Button while the confirmed
   * action is in flight (e.g. `'Disband'` -> `'Disbanding…'`). Passed
   * through into `accessibilityState` only when defined, so a plain
   * confirm never newly announces `busy`.
   */
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmSheet({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  eyebrow,
  quiet,
  danger = true,
  busy,
  onCancel,
  onConfirm,
}: ConfirmSheetProps) {
  useEffect(() => {
    if (visible) {
      void haptics.warning();
    }
  }, [visible]);

  return (
    <BaseSheet visible={visible} eyebrow={eyebrow} title={title} onClose={onCancel} closeLabel={cancelLabel}>
      <View testID="confirm-body" style={styles.content}>
        <Text variant="caption" color="secondary">
          {message}
        </Text>
        <View style={styles.actions}>
          {quiet ? (
            <Button label={cancelLabel} variant="ghost" colors={QUIET} style={styles.action} onPress={onCancel} />
          ) : (
            <Button label={cancelLabel} variant="ghost" style={styles.action} onPress={onCancel} />
          )}
          <Button
            label={confirmLabel}
            variant={danger ? 'destructive' : 'secondary'}
            busy={busy}
            style={styles.action}
            onPress={() => {
              void haptics.success();
              onConfirm();
            }}
          />
        </View>
      </View>
    </BaseSheet>
  );
}

const QUIET = { fill: '#ffffff12', ink: '#F5F7FA' };

const styles = StyleSheet.create({
  // With the sheet's own 8, the words and buttons sit under the title.
  content: { gap: Spacing.two, paddingHorizontal: 8 },
  actions: {
    flexDirection: 'row',
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
  action: { flex: 1 },
});
