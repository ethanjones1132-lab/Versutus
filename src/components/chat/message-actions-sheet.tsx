import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { useListen } from '@/components/chat/reply/reply-foot';
import { Icon, PressableScale, Text } from '@/components/ui';
import { SheetKey } from '@/components/ui/SheetKey';
import { useTokens } from '@/hooks/use-tokens';
import { formatClockTime } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import type { ChatMessage, CommandTranscriptEntry } from '@/lib/gateway/types';
import { hexAlpha } from '@/lib/stage/composer-light';
import { reportReplyLink } from '@/lib/support/report-reply';
import type { ReplyVoice } from '@/lib/voice/speech';

export type MessageActionsSheetProps = {
  visible: boolean;
  message: ChatMessage | null;
  onClose: () => void;
  onRetry?: (entry: Partial<CommandTranscriptEntry> & { input: string }) => void;
  onDelete?: (id: string) => void;
  /** The held reply's other stored messages, removed with it. */
  alsoRemove?: string[];
  /** A reply's: send your earlier words again. */
  onAskAgain?: () => void;
  /** Yours: put the words back in the field. */
  onEdit?: (text: string) => void;
  /** Yours: send it again as it was. */
  onSendAgain?: () => void;
  voice?: ReplyVoice;
  callActive?: boolean;
  /** Where the message sat on screen when it was held. */
  anchorY?: number;
  /** The Bot's light. */
  lit?: string;
};

const ICONS = {
  copy: { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' },
  select: { ios: 'character.cursor.ibeam', android: 'text_select_start', web: 'text_select_start' },
  listen: { ios: 'speaker.wave.2', android: 'volume_up', web: 'volume_up' },
  stop: { ios: 'stop.fill', android: 'stop', web: 'stop' },
  again: { ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' },
  edit: { ios: 'pencil', android: 'edit', web: 'edit' },
} as const;

/** Present only where this device can read aloud. */
function ListenKey({ id, text, voice }: { id: string; text: string; voice?: ReplyVoice }) {
  const listen = useListen(id, text, voice);
  if (!listen.canSpeak) return null;
  return (
    <SheetKey
      label={listen.reading ? 'Stop' : 'Listen'}
      icon={listen.reading ? ICONS.stop : ICONS.listen}
      onPress={listen.toggle}
    />
  );
}

function dayAndTime(at: number, clock: string): string {
  const day = new Date(at);
  return day.toDateString() === new Date().toDateString()
    ? `Today at ${clock}`
    : `${day.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${clock}`;
}

/**
 * A held message: it lifts where it was, the rest dims, and its keys sit under
 * it. Closes by a tap outside, Back, or the screen reader's escape.
 */
export function MessageActionsSheet({
  visible,
  message,
  onClose,
  onRetry,
  onDelete,
  alsoRemove,
  onAskAgain,
  onEdit,
  onSendAgain,
  voice,
  callActive,
  anchorY,
  lit,
}: MessageActionsSheetProps) {
  const tokens = useTokens();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  // Absent from some test doubles of Reanimated.
  const reducedMotion = useReducedMotion?.() ?? false;
  const [held, setHeld] = useState(message);
  const [selecting, setSelecting] = useState(false);
  const [height, setHeight] = useState(0);
  if (message && message !== held) {
    setHeld(message);
    setSelecting(false);
    setHeight(0);
  }
  const shown = message ?? held;

  const open = visible && !!message;
  if (!shown) return null;

  const command = shown.command;
  const yours = shown.role === 'user';
  const canRetry = command?.status === 'error' && !!command.input && !!onRetry;
  // A live turn is still owned by the stream: removing its bubble would only
  // drop it locally while later deltas land nowhere (the reducers no-op on a
  // missing id) and the next history reload restores the finished turn. Hide
  // Remove until the turn settles — a live turn ends via Stop instead.
  const isLive = shown.streaming === true || shown.command?.status === 'running';
  const canDelete = !!onDelete && !isLive;
  // An agent's reply can be reported (Google Play's rule for AI-written content).
  const reportLink = !yours && !command && !isLive && shown.text ? reportReplyLink(shown) : null;
  const timeLabel = shown.timestamp ? dayAndTime(shown.timestamp, formatClockTime(shown.timestamp, 'numeric')) : undefined;
  const light = lit ?? tokens.accent;
  // Where it sat, kept on screen; one taller than the screen shows its top.
  const highest = insets.top + 12;
  const top = Math.max(highest, Math.min(anchorY ?? highest, windowHeight - insets.bottom - height - 12));

  const act = (run?: () => void) => () => {
    run?.();
    onClose();
  };
  const copy = async () => {
    try {
      await Clipboard.setStringAsync(shown.text);
      await haptics.success();
    } catch {
      // Clipboard refused: still dismiss so the tap is not a hang.
    }
    onClose();
  };

  return (
    <Modal visible={open} transparent statusBarTranslucent animationType={reducedMotion ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={styles.dim} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <ScrollView contentContainerStyle={[styles.content, { paddingTop: top, paddingBottom: insets.bottom + 12 }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
          <View onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
            <View style={[styles.lift, { backgroundColor: tokens.backgroundRaised, borderTopColor: hexAlpha(light, 0.6) }]}>
              {selecting || yours || command ? (
                <Text selectable={selecting} style={styles.words}>
                  {shown.text}
                </Text>
              ) : (
                <MarkdownText text={shown.text} reply lit={light} />
              )}
            </View>
            <View style={styles.keys}>
              <SheetKey label="Copy" icon={ICONS.copy} onPress={() => void copy()} />
              <SheetKey label="Select" icon={ICONS.select} onPress={() => setSelecting(true)} />
              {canRetry ? (
                <SheetKey label="Retry" icon={ICONS.again} onPress={act(() => onRetry({ input: command.input!, title: command.title }))} />
              ) : null}
              {!yours && !command && !callActive && shown.text ? (
                <ListenKey id={shown.id} text={shown.text} voice={voice} />
              ) : null}
              {!yours && onAskAgain ? <SheetKey label="Ask again" icon={ICONS.again} onPress={act(onAskAgain)} /> : null}
              {yours && onEdit ? <SheetKey label="Edit" icon={ICONS.edit} onPress={act(() => onEdit(shown.text))} /> : null}
              {yours && onSendAgain ? <SheetKey label="Send again" icon={ICONS.again} onPress={act(onSendAgain)} /> : null}
            </View>
            <View style={styles.meta}>
              <Text variant="caption" color="secondary" style={styles.time}>
                {timeLabel}
              </Text>
              {reportLink ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="Report this reply"
                  style={styles.remove}
                  onPress={() => {
                    void Linking.openURL(reportLink).catch(() => undefined);
                    onClose();
                  }}>
                  <Icon name={{ ios: 'flag', android: 'flag', web: 'flag' }} size={17} color="textSecondary" />
                  <Text variant="caption" color="secondary">
                    Report
                  </Text>
                </PressableScale>
              ) : null}
              {canDelete ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="Remove from view"
                  style={styles.remove}
                  onPress={() => {
                    void haptics.warning();
                    onDelete(shown.id);
                    alsoRemove?.forEach(onDelete);
                    onClose();
                  }}>
                  <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} size={17} color="textSecondary" />
                  <Text variant="caption" color="secondary">
                    Remove from view
                  </Text>
                </PressableScale>
              ) : null}
            </View>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.93)' },
  content: { flexGrow: 1, paddingHorizontal: 10 },
  lift: { padding: 16, borderRadius: 26, borderTopWidth: 1, boxShadow: '0px 24px 60px rgba(0, 0, 0, 0.6)' },
  words: { fontSize: 16.5, lineHeight: 25 },
  keys: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 20, marginHorizontal: 2 },
  // Wraps under large text, so Remove keeps its whole name.
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 10, paddingHorizontal: 10, gap: 8 },
  time: { flexGrow: 1 },
  remove: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44 },
});
