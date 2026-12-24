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
  /** The sheet's eyebrow; an empty string leaves it off. */
  eyebrow?: string;
  danger?: boolean;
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
  eyebrow,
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
    <BaseSheet visible={visible} eyebrow={eyebrow} title={title} onClose={onCancel} closeLabel="Cancel">
      <View style={styles.content}>
        <Text variant="caption" color="secondary">
          {message}
        </Text>
        <View style={styles.actions}>
          <Button label="Cancel" variant="ghost" onPress={onCancel} />
          <Button
            label={confirmLabel}
            variant={danger ? 'destructive' : 'secondary'}
            busy={busy}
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

const styles = StyleSheet.create({
  content: { gap: Spacing.two },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
});
