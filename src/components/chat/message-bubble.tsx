import { Image } from 'expo-image';
import { memo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { ModelChangeLine } from '@/components/chat/model-change-line';
import { ModeRulingLine } from '@/components/chat/mode-ruling-line';
import { ThreadWithSteps } from '@/components/chat/reply/work-thread';
import { StreamingIndicator } from '@/components/chat/streaming-indicator';
import { Badge, Icon, PressableScale, Text } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { buildReply } from '@/lib/chat/reply-blocks';
import { bubbleMaxWidth } from '@/lib/motion/bubble-width';
import { CHIP_HIT_SLOP } from '@/lib/motion/chip-hit-slop';
import { entering } from '@/lib/motion/presets';
import { useTokens } from '@/hooks/use-tokens';
import { interruptedLine, interruptedSendAgainLabel } from '@/lib/gateway/interrupted-copy';
import type { ChatMessage, CommandTranscriptEntry } from '@/lib/gateway/types';
import { haptics } from '@/lib/haptics';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';
import { BRAND_TONE } from '@/lib/stage/lamp';

type MessageBubbleProps = {
  message: ChatMessage;
  onRetry?: (entry: Partial<CommandTranscriptEntry> & { input: string }) => void;
  onCancel?: (id: string) => void;
  /** Resend the previous user turn after a mid-stream disconnect. */
  onResume?: (message: ChatMessage) => void;
  /** Long-press opens the message action sheet (copy, retry, delete, time). */
  onLongPress?: (message: ChatMessage) => void;
  /** Set on the line of a reply whose plan is out: a tap offers another plan. */
  onPlanOut?: () => void;
  /** The Bot this chat is with: your words wear its colour. Absent in a direct chat. */
  botId?: string;
  botName?: string;
  pcName?: string;
};

/** Your widest message, and how many photos show before the rest are counted. */
const YOURS_MAX_WIDTH = 292;
const PHOTOS_SHOWN = 3;

const COMMAND_STATUS_LABEL = {
  running: 'Running',
  complete: 'Done',
  error: 'Failed',
} as const;

const COMMAND_STATUS_TONE = {
  running: 'warning',
  complete: 'success',
  error: 'danger',
} as const;

/**
 * A command bubble whose status was cleared is a stop, not a success.
 *
 * Cancel clears the bubble's status on purpose (the transcript keeps the real
 * `cancelled`), so falling back to `complete` painted the success-toned "Done"
 * on the one command the operator stopped. Neutral "Stopped" is the honest
 * reading; a real completion still says Done.
 */
const COMMAND_STATUS_CLEARED_LABEL = 'Stopped';
const COMMAND_STATUS_CLEARED_TONE = 'neutral';

function commandBadge(
  status: 'running' | 'complete' | 'error' | undefined,
): { label: string; tone: 'neutral' | 'warning' | 'success' | 'danger' } {
  if (!status) {
    return { label: COMMAND_STATUS_CLEARED_LABEL, tone: COMMAND_STATUS_CLEARED_TONE };
  }
  return { label: COMMAND_STATUS_LABEL[status], tone: COMMAND_STATUS_TONE[status] };
}

export const MessageBubble = memo(function MessageBubble({ message, onRetry, onCancel, onResume, onLongPress, onPlanOut, botId, botName, pcName }: MessageBubbleProps) {
  const tokens = useTokens();
  const { width: windowWidth } = useWindowDimensions();
  const isUser = message.role === 'user';
  const isCommand = !!message.command;
  const columnMaxWidth = Math.min(YOURS_MAX_WIDTH, bubbleMaxWidth(windowWidth, false));
  const [rawOpen, setRawOpen] = useState(false);
  const crest = useBotCrest(botId ?? '', botName);
  const tone = botId ? crest.tone : BRAND_TONE;
  // A failure notice can follow real work; its thread stays with it.
  const steps = !isUser && !isCommand && (message.toolCalls?.length || message.reasoning)
    ? buildReply([message]).parts.flatMap((part) => (part.type === 'steps' ? part.steps : []))
    : [];
  const attachments = isUser ? message.attachments ?? [] : [];
  const photos = attachments.filter((attachment) => attachment.kind !== 'file');
  const files = attachments.filter((attachment) => attachment.kind === 'file');
  const shownPhotos = photos.length > PHOTOS_SHOWN ? photos.slice(0, PHOTOS_SHOWN - 1) : photos;
  const commandStatus = message.command?.status;
  const commandBadgeState = commandBadge(commandStatus);

  const duration = message.command?.durationMs
    ? `${Math.round(message.command.durationMs / 1000)}s`
    : undefined;

  const handleLongPress = async () => {
    if (!onLongPress) return;
    await haptics.medium();
    onLongPress(message);
  };

  const body = message.text;
  const isInterrupted = !!message.interrupted;

  // The line where the model changed is furniture, not a bubble: no press
  // target on it, so it can be neither copied nor shared from here.
  if (message.modelChange) {
    return <ModelChangeLine model={message.modelChange} />;
  }
  // So is what the chat's mode did on its own.
  if (message.modeRuling) {
    return <ModeRulingLine words={message.text} decision={message.modeRuling.decision} />;
  }

  return (
    <Animated.View
      // Native only: on the web, Reanimated's entering keyframes leave cells
      // that the windowed list recycles parked out of flow, stacking turns on
      // top of each other. The web transcript simply appears.
      entering={Platform.OS === 'web' ? undefined : entering.rise}
      style={[styles.row, isUser ? styles.rowUser : styles.rowAssistant]}>
      <View
        style={[
          styles.bubbleColumn,
          isUser ? styles.bubbleColumnUser : styles.bubbleColumnAssistant,
          isUser ? { maxWidth: columnMaxWidth } : null,
          message.queued ? styles.waiting : null,
        ]}>
        <PressableScale
          onPress={onPlanOut}
          accessibilityHint={onPlanOut ? 'Shows your other plans' : undefined}
          onLongPress={() => void handleLongPress()}
          delayLongPress={350}>
          {attachments.length > 0 ? (
            <View style={styles.attachments}>
              {files.map((attachment) => (
                <View
                  key={attachment.uri}
                  style={[styles.fileAttachment, { backgroundColor: tokens.backgroundRaised }]}
                  accessibilityLabel={`Attached document ${attachment.name ?? 'Document'}`}>
                  <Icon name={{ ios: 'doc.text', android: 'description', web: 'description' }} size={16} color="accent" />
                  <Text variant="caption" color="secondary" numberOfLines={1} style={styles.fileAttachmentName}>
                    {attachment.name ?? 'Document'}
                  </Text>
                </View>
              ))}
              {shownPhotos.map((attachment) => (
                <Image
                  key={attachment.uri}
                  source={{ uri: attachment.uri }}
                  style={styles.attachmentImage}
                  contentFit="cover"
                  accessibilityLabel={attachment.name ?? 'Attached image'}
                />
              ))}
              {photos.length > shownPhotos.length ? (
                <View
                  style={[styles.attachmentImage, styles.morePhotos]}
                  accessible
                  accessibilityLabel={`${photos.length - shownPhotos.length} more photos`}>
                  <Text variant="headline">{`+${photos.length - shownPhotos.length}`}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
          <View
            testID={isUser ? 'yours' : undefined}
            style={[
              styles.bubble,
              isUser ? styles.userBubble : styles.assistantBubble,
              isUser
                ? [
                    glow(`linear-gradient(160deg, ${hexAlpha(tone.from, 0.36)}, ${hexAlpha(tone.from, 0.17)})`),
                    { maxWidth: columnMaxWidth, boxShadow: `inset 0px 1px 0px ${hexAlpha(tone.from, 0.5)}` },
                  ]
                : null,
            ]}>
          {isCommand ? (
            <View style={styles.commandHeader}>
              <View style={styles.commandTitle}>
                <Text variant="caption" color="secondary" numberOfLines={1} style={styles.commandTitleText}>
                  {message.command?.title ?? 'Command'}
                </Text>
                {message.command?.ephemeral ? (
                  <Text variant="micro" color="tertiary">
                    Local
                  </Text>
                ) : null}
              </View>
              <Badge
                label={commandBadgeState.label}
                tone={commandBadgeState.tone}
              />
            </View>
          ) : null}

          {steps.length > 0 ? (
            <ThreadWithSteps steps={steps} lit={tone.from} botName={botName} pcName={pcName} tone={tone} />
          ) : null}

          {isInterrupted ? (
            <Badge label="Interrupted" tone="warning" dot={false} />
          ) : null}
          {isInterrupted && message.interruptedReason ? (
            <Text variant="caption" color="tertiary" style={styles.interruptedReason}>
              {interruptedLine(message.interruptedReason)}
            </Text>
          ) : null}

          {isCommand ? (
            <MarkdownText text={body} compact streaming={!!message.streaming} />
          ) : isUser ? (
            <Text color="primary" variant="body" style={styles.yoursText}>
              {message.text}
            </Text>
          ) : (
            <MarkdownText text={body} streaming={!!message.streaming} />
          )}

          {isInterrupted && onResume ? (
            <PressableScale
              onPress={async () => {
                await haptics.light();
                onResume(message);
              }}
              hitSlop={CHIP_HIT_SLOP}
              style={styles.actionButton}>
              <Text variant="caption" color="accent">
                {interruptedSendAgainLabel()}
              </Text>
            </PressableScale>
          ) : null}

          {!isCommand && !isInterrupted && !message.streaming && !isUser && onResume && (message.text.startsWith('Error:') || message.outOfPlan) ? (
            <View style={styles.actionRow}>
              {onPlanOut ? (
                <PressableScale
                  onPress={onPlanOut}
                  accessibilityRole="button"
                  hitSlop={CHIP_HIT_SLOP}
                  style={styles.actionButton}>
                  <Text variant="caption" color="accent">
                    Other plans
                  </Text>
                </PressableScale>
              ) : null}
              <PressableScale
                onPress={async () => {
                  await haptics.light();
                  onResume(message);
                }}
                hitSlop={CHIP_HIT_SLOP}
                style={styles.actionButton}>
                <Text variant="caption" color="accent">
                  Retry
                </Text>
              </PressableScale>
            </View>
          ) : null}

          {message.command?.raw ? (
            <View style={styles.rawSection}>
              <PressableScale
                onPress={() => setRawOpen((open) => !open)}
                accessibilityRole="button"
                accessibilityLabel={rawOpen ? 'Hide raw' : 'Raw'}
                accessibilityState={{ expanded: rawOpen }}
                hitSlop={CHIP_HIT_SLOP}
                style={styles.rawButton}>
                <Text variant="caption" color="accent">
                  {rawOpen ? 'Hide raw' : 'Raw'}
                </Text>
              </PressableScale>
              {rawOpen ? (
                <View style={[styles.rawCard, { backgroundColor: tokens.backgroundInset }]}>
                  <ScrollView style={styles.rawScroll} nestedScrollEnabled>
                    <Text variant="mono" color="secondary">
                      {message.command.raw}
                    </Text>
                  </ScrollView>
                </View>
              ) : null}
            </View>
          ) : null}

          {isCommand && (duration || (commandStatus === 'error' && onRetry) || (commandStatus === 'running' && onCancel)) ? (
            <View style={styles.commandActions}>
              {duration ? (
                <Text variant="micro" color="tertiary">
                  {duration}
                </Text>
              ) : null}
              {commandStatus === 'error' && onRetry && message.command?.input ? (
                <PressableScale
                  onPress={async () => {
                    await haptics.light();
                    onRetry({
                      input: message.command!.input!,
                      title: message.command?.title,
                    });
                  }}
                  hitSlop={CHIP_HIT_SLOP}
                  style={styles.actionButton}>
                  <Text variant="caption" color="accent">
                    Retry
                  </Text>
                </PressableScale>
              ) : null}
              {commandStatus === 'running' && onCancel ? (
                <PressableScale
                  onPress={async () => {
                    await haptics.light();
                    onCancel(message.id);
                  }}
                  hitSlop={CHIP_HIT_SLOP}
                  style={styles.actionButton}>
                  <Text variant="caption" color="accent">
                    Cancel
                  </Text>
                </PressableScale>
              ) : null}
            </View>
          ) : null}

          {message.streaming || commandStatus === 'running' ? <StreamingIndicator /> : null}
          </View>
        </PressableScale>
        {message.queued ? (
          <Text variant="caption" color="secondary" style={styles.waitingCopy}>
            Sends when you’re back
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  waiting: { opacity: 0.72 },
  waitingCopy: { textAlign: 'right', fontSize: 13.5, marginTop: 4 },
  attachments: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 6,
    marginBottom: 6,
  },
  attachmentImage: {
    width: 64,
    height: 84,
    borderRadius: 14,
  },
  morePhotos: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
  },
  fileAttachment: {
    minWidth: 148,
    maxWidth: 240,
    height: 48,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  fileAttachmentName: {
    flexShrink: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    alignSelf: 'stretch',
    width: '100%',
    gap: Spacing.two,
  },
  rowUser: {
    justifyContent: 'flex-end',
  },
  rowAssistant: {
    justifyContent: 'flex-start',
  },
  bubbleColumn: {
    flexShrink: 1,
    minWidth: 0,
    gap: Spacing.half,
  },
  bubbleColumnUser: {
    alignItems: 'flex-end',
  },
  bubbleColumnAssistant: {
    alignItems: 'stretch',
    flexGrow: 1,
  },
  bubble: {
    gap: Spacing.two,
    maxWidth: '100%',
  },
  // Your words: glass in the Bot's colour, one tight corner toward you.
  userBubble: {
    alignSelf: 'flex-end',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomRightRadius: 7,
    borderBottomLeftRadius: 24,
    paddingHorizontal: 17,
    paddingTop: 12,
    paddingBottom: 13,
    marginBottom: 14,
  },
  yoursText: {
    fontSize: 16.5,
    lineHeight: 23.5,
  },
  assistantBubble: {
    padding: 0,
  },
  commandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  commandTitle: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  commandTitleText: {
    flexShrink: 1,
  },
  rawSection: {
    gap: Spacing.two,
  },
  rawButton: {
    alignSelf: 'flex-start',
    minHeight: 28,
    justifyContent: 'center',
  },
  rawCard: {
    borderRadius: Radius.lg,
    padding: Spacing.three - 4,
    maxHeight: 260,
  },
  rawScroll: {
    maxHeight: 240,
  },
  commandActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  actionRow: { flexDirection: 'row', gap: Spacing.three },
  actionButton: {
    paddingHorizontal: Spacing.one,
    paddingVertical: 2,
    minHeight: 28,
    justifyContent: 'center',
  },
  interruptedReason: {
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: Spacing.one,
  },
});
