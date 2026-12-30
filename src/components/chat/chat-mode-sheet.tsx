/** Choose what the agent may do without asking in this chat (ADR 0028). */
import { StyleSheet, View } from 'react-native';

import { BaseSheet, ListRow, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { CHAT_MODES, chatModeName, type ChatMode } from '@/lib/chat/chat-mode';

export function ChatModeSheet({
  visible,
  mode,
  modes,
  start = 'ask',
  busy,
  error,
  onChoose,
  onClose,
}: {
  visible: boolean;
  mode: ChatMode;
  /** The modes this chat's tool offers; all three when not said. */
  modes?: readonly ChatMode[];
  start?: ChatMode;
  busy?: boolean;
  error?: string | null;
  onChoose: (mode: ChatMode) => void;
  onClose: () => void;
}) {
  return (
    <BaseSheet visible={visible} title="Mode for this chat" note={start === 'ask' ? 'New chats always start on Ask' : `New chats start on ${chatModeName(start)}`} onClose={onClose} closeLabel="Done">
      <View style={styles.rows}>
        {CHAT_MODES.filter((entry) => !modes || modes.includes(entry.mode)).map((entry) => (
          <ListRow
            key={entry.mode}
            title={entry.name}
            subtitle={entry.says}
            subtitleLines={3}
            selected={entry.mode === mode}
            chevron={false}
            onPress={busy || entry.mode === mode ? undefined : () => onChoose(entry.mode)}
          />
        ))}
      </View>
      {error ? <Text color="statusDisconnected">{error}</Text> : null}
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  rows: { marginHorizontal: -Spacing.two, paddingBottom: Spacing.two },
});
