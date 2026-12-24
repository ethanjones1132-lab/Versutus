/**
 * A sheet to the window's edges for making something: the fields in one scroll,
 * and a fixed foot with one button and, right above it, why it was refused.
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { useDiscardGuard } from '@/components/tools/use-discard-guard';
import { BaseSheet, Button, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';

export function FormSheet({
  title,
  dirty,
  action,
  disabled,
  busy,
  failure,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  /** Something typed or picked that closing would lose. */
  dirty: boolean;
  action: string;
  disabled: boolean;
  busy?: boolean;
  failure?: string | null;
  onSubmit: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const tokens = useTokens();
  const guard = useDiscardGuard(dirty);
  return (
    <BaseSheet
      visible
      flush
      title={title}
      tone={{ from: tokens.accent, to: tokens.accent }}
      holdsDraft={dirty}
      onClose={() => guard.leave(onClose)}
      footer={
        <>
          {failure ? (
            <View accessible accessibilityRole="alert">
              <Text variant="callout" color="statusDisconnected">
                {failure}
              </Text>
            </View>
          ) : null}
          <Button label={action} busy={busy} disabled={disabled} onPress={onSubmit} />
        </>
      }>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.fields}>
        {children}
      </ScrollView>
      {guard.sheet}
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  fields: { paddingHorizontal: 18, paddingBottom: Spacing.two, gap: Spacing.two },
});
