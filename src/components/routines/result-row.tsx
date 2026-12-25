import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily, Palette } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import type { ResultTone } from '@/lib/routines/day-words';

type ResultRowProps = {
  runId: string;
  name: string;
  line: string;
  tone: ResultTone;
  when: string;
  botId: string;
  first: boolean;
  onOpen: (id: string) => void;
};

function ResultRowInner({ runId, name, line, tone, when, botId, first, onOpen }: ResultRowProps) {
  const tokens = useTokens();
  const ink = tone === 'danger' ? Palette.statusDisconnected : tone === 'amber' ? Palette.statusConnecting : tokens.textSecondary;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${name}. ${line}. ${when}`}
      onPress={() => onOpen(runId)}
      style={[styles.row, first ? styles.first : { borderTopColor: tokens.border }]}>
      <BotAvatar botId={botId} name={name} size={44} animated={false} />
      <View style={styles.copy}>
        <Text numberOfLines={2} style={[styles.title, { color: tokens.textPrimary }]}>{name}</Text>
        <Text numberOfLines={2} style={[styles.line, { color: ink }]}>{line}</Text>
      </View>
      <Text numberOfLines={1} color="secondary" style={styles.when}>{when}</Text>
    </PressableScale>
  );
}

export const ResultRow = memo(ResultRowInner);

const styles = StyleSheet.create({
  row: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderTopWidth: 1,
  },
  first: {
    borderTopWidth: 0,
  },
  copy: {
    flexGrow: 1,
    flexShrink: 1,
  },
  title: {
    flexGrow: 1,
    fontFamily: FontFamily.sans,
    fontSize: 16.5,
    lineHeight: 22,
  },
  line: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
    marginTop: 2,
  },
  when: {
    flexShrink: 0,
    fontSize: 14,
    lineHeight: 18,
  },
});
