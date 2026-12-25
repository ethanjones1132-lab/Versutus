import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';

export type EarlierResult = {
  id: string;
  title: string;
  when: string;
};

type ResultBodyProps = {
  title: string;
  botId: string;
  botName: string;
  metaName: string;
  metaLine: string;
  body: string;
  reason?: string;
  earlier: readonly EarlierResult[];
  onEarlier: (id: string) => void;
};

function sameBody(prev: ResultBodyProps, next: ResultBodyProps): boolean {
  if (prev.title !== next.title || prev.body !== next.body || prev.reason !== next.reason) return false;
  if (prev.botId !== next.botId || prev.botName !== next.botName) return false;
  if (prev.metaName !== next.metaName || prev.metaLine !== next.metaLine) return false;
  if (prev.onEarlier !== next.onEarlier || prev.earlier.length !== next.earlier.length) return false;
  return prev.earlier.every((row, index) => {
    const other = next.earlier[index];
    return row.id === other.id && row.title === other.title && row.when === other.when;
  });
}

function EarlierRow({
  row,
  first,
  onOpen,
}: {
  row: EarlierResult;
  first: boolean;
  onOpen: (id: string) => void;
}) {
  const tokens = useTokens();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${row.title}. ${row.when}`}
      onPress={() => onOpen(row.id)}
      style={[styles.earlier, first ? styles.first : { borderTopColor: tokens.border }]}>
      <Text numberOfLines={2} style={[styles.earlierTitle, { color: tokens.textPrimary }]}>{row.title}</Text>
      <Text numberOfLines={1} color="secondary" style={styles.when}>{row.when}</Text>
    </PressableScale>
  );
}

function ResultBodyInner({
  title,
  botId,
  botName,
  metaName,
  metaLine,
  body,
  reason,
  earlier,
  onEarlier,
}: ResultBodyProps) {
  const tokens = useTokens();
  return (
    <View>
      <View accessible accessibilityRole="header">
        <Text style={[styles.title, { color: tokens.textPrimary }]}>{title}</Text>
      </View>
      <View style={styles.meta}>
        <BotAvatar botId={botId} name={botName} size={44} animated={false} />
        <View style={styles.metaCopy}>
          <Text numberOfLines={2} style={[styles.metaName, { color: tokens.textPrimary }]}>{metaName}</Text>
          {metaLine ? <Text color="secondary" style={styles.metaLine}>{metaLine}</Text> : null}
        </View>
      </View>
      {reason ? <Text color="statusDisconnected" style={styles.reason}>{reason}</Text> : null}
      {body ? <MarkdownText text={body} /> : null}
      {earlier.length > 0 ? (
        <View>
          <View accessible accessibilityRole="header">
            <Text style={[styles.earlierHead, { color: tokens.textPrimary }]}>Earlier</Text>
          </View>
          {earlier.map((row, index) => (
            <EarlierRow key={row.id} row={row} first={index === 0} onOpen={onEarlier} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export const ResultBody = memo(ResultBodyInner, sameBody);

const styles = StyleSheet.create({
  title: {
    flexGrow: 1,
    fontFamily: FontFamily.serif,
    fontSize: 36,
    lineHeight: 38,
    marginTop: 10,
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginTop: 14,
    marginBottom: 18,
  },
  metaCopy: {
    flexGrow: 1,
    flexShrink: 1,
  },
  metaName: {
    flexGrow: 1,
    fontFamily: FontFamily.sans,
    fontSize: 16.5,
    lineHeight: 22,
  },
  metaLine: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
    marginTop: 2,
  },
  reason: {
    flexGrow: 1,
    fontSize: 16,
    lineHeight: 24,
    marginBottom: 12,
  },
  earlierHead: {
    fontFamily: FontFamily.serif,
    fontSize: 22,
    lineHeight: 28,
    marginTop: 20,
    marginBottom: 6,
  },
  earlier: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderTopWidth: 1,
  },
  first: {
    borderTopWidth: 0,
  },
  earlierTitle: {
    flexGrow: 1,
    flexShrink: 1,
    fontFamily: FontFamily.sans,
    fontSize: 16.5,
    lineHeight: 22,
  },
  when: {
    flexShrink: 0,
    fontSize: 14,
    lineHeight: 18,
  },
});
