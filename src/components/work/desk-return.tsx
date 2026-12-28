/** Going back to the desk: the folder and the exact command, ready to copy. */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import * as Clipboard from 'expo-clipboard';

import { useTokens } from '@/hooks/use-tokens';
import type { AllChat } from '@/lib/gateway/all-chats';
import { AMBER, DIM, SURFACE } from '@/components/work/tokens';

/** The command that opens this chat in a terminal in its folder. */
export function returnCommand(adapterId: string | undefined, id: string): string | null {
  if (!id) return null;
  if (adapterId === 'claude-code') return `claude --resume ${id}`;
  if (adapterId === 'codex') return `codex resume ${id}`;
  if (adapterId === 'opencode') return `opencode --session ${id}`;
  return null;
}

export function shortId(id: string): string {
  return id.length > 20 ? `${id.slice(0, 8)}…${id.slice(-8)}` : id;
}

export function DeskReturn({ chat, adapterId }: { chat: AllChat; adapterId?: string }) {
  const tokens = useTokens();
  const [copied, setCopied] = useState(false);
  const command = returnCommand(adapterId, chat.id);
  if (!command) return null;
  const copy = () => {
    void Clipboard.setStringAsync(command);
    setCopied(true);
  };
  return (
    <View style={styles.card} accessibilityLabel="Back at your desk">
      <Text style={styles.title}>Back at your desk</Text>
      <Text style={styles.note}>
        Open a terminal in {chat.folder?.name ?? 'the usual folder'} and run this. It’s the same chat, with everything you said here.
      </Text>
      <View style={styles.cmd}>
        <Text style={styles.cmdText} accessibilityLabel={`Command ${command}`}>
          {returnCommand(adapterId, shortId(chat.id))}
        </Text>
        <Pressable
          onPress={copy}
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : 'Copy command'}
          hitSlop={8}
          style={styles.copy}
        >
          <Text style={[styles.copyText, { color: tokens.textSecondary }]}>{copied ? 'Copied' : 'Copy'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    padding: 18,
    backgroundColor: SURFACE,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#ffffff1c',
  },
  title: { fontFamily: 'InstrumentSerif_Regular', fontSize: 25, color: '#fff' },
  note: { fontSize: 15, lineHeight: 21, color: '#c4c8d4', marginTop: 6 },
  cmd: {
    marginTop: 14,
    borderRadius: 16,
    backgroundColor: '#0000005c',
    paddingVertical: 12,
    paddingLeft: 14,
    paddingRight: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cmdText: { flex: 1, fontFamily: 'JetBrainsMono_Regular', fontSize: 14, color: AMBER },
  copy: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  copyText: { fontSize: 13, color: DIM },
});
