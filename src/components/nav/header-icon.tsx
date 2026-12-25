import type { SFSymbol } from 'sf-symbols-typescript';
import { StyleSheet } from 'react-native';

import { Icon, PressableScale } from '@/components/ui';

/** A page header's plain control: the bell, the way back, a menu. */
export function HeaderIcon({
  name,
  label,
  onPress,
}: {
  name: { ios: SFSymbol; android: string; web: string };
  label: string;
  onPress: () => void;
}) {
  return (
    <PressableScale onPress={onPress} hitSlop={10} accessibilityRole="button" accessibilityLabel={label} style={styles.hit}>
      <Icon name={name} size={24} color="textPrimary" />
    </PressableScale>
  );
}

export const BELL = { ios: 'bell', android: 'notifications', web: 'notifications' } as const;
export const BACK = { ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' } as const;

const styles = StyleSheet.create({
  hit: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
