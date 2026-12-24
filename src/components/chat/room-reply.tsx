import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { ReplyFoot } from '@/components/chat/reply/reply-foot';
import { Text } from '@/components/ui';
import { useBotCrest } from '@/hooks/use-crest-fleet';

/** One Bot's reply in a group chat, in its own colour and under its name. */
export const RoomReply = memo(function RoomReply({
  id,
  botId,
  name,
  text,
  at,
  latest,
}: {
  id: string;
  botId: string;
  name: string;
  text: string;
  at?: number;
  latest?: boolean;
}) {
  const lit = useBotCrest(botId, name).tone.from;
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.reply}>
      <Text variant="caption" style={[styles.name, { color: lit }]}>
        {name}
      </Text>
      <MarkdownText text={text} reply lit={lit} />
      <ReplyFoot id={id} text={text} botId={botId} at={at} open={!!latest || open} onOpen={() => setOpen(true)} />
    </View>
  );
});

const styles = StyleSheet.create({
  reply: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 4 },
  name: { fontWeight: '600' },
});
