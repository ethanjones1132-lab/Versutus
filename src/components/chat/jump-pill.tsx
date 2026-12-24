// The way down to the newest message, and what is waiting there.

import { StyleSheet } from 'react-native';

import { BotFigureAt } from '@/components/chat/reply/reply-figure';
import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { hexAlpha } from '@/lib/stage/composer-light';

export function JumpPill({
  label,
  botId,
  lit,
  onPress,
}: {
  /** "Still writing" or "New answer"; a plain arrow without it. */
  label?: string;
  botId?: string;
  lit: string;
  onPress: () => void;
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label ?? 'Scroll to latest message'}
      accessibilityHint="Scrolls to the newest message"
      style={[styles.pill, label ? styles.named : styles.plain, { borderTopColor: hexAlpha(lit, 0.6) }]}>
      {label ? <BotFigureAt botId={botId} size={30} /> : null}
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <Icon name={{ ios: 'arrow.down', android: 'arrow_downward', web: 'arrow_downward' }} size={17} color="textPrimary" />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 48,
    borderRadius: 24,
    borderTopWidth: 1,
    backgroundColor: '#26313A',
    boxShadow: '0px 12px 30px rgba(0, 0, 0, 0.5)',
  },
  named: { paddingLeft: 9, paddingRight: 18, paddingVertical: 6 },
  plain: { width: 48 },
  label: { fontFamily: FontFamily.sansSemiBold, fontSize: 15, lineHeight: 20 },
});
