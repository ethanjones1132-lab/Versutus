// ─── The Bot's reply on screen ─────────────────────────────────────
// No bubble: the words stand on the backdrop, the work between them is a
// thread that opens into plain steps, and the Bot signs it at the end.

import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';

import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { BotFigureAt } from '@/components/chat/reply/reply-figure';
import { ReplyFoot } from '@/components/chat/reply/reply-foot';
import { StepsSheet } from '@/components/chat/reply/steps-sheet';
import { WorkThread } from '@/components/chat/reply/work-thread';
import { WorkingNow } from '@/components/chat/reply/working-now';
import { TurnChangeRow } from '@/components/chat/turn-change-row';
import { Badge, PressableScale, Text } from '@/components/ui';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useWordPace } from '@/hooks/use-word-pace';
import { buildReply, replyText } from '@/lib/chat/reply-blocks';
import { interruptedLine, interruptedSendAgainLabel } from '@/lib/gateway/interrupted-copy';
import type { ChatMessage } from '@/lib/gateway/types';
import { haptics } from '@/lib/haptics';
import { entering } from '@/lib/motion/presets';
import { readableInk } from '@/lib/stage/composer-light';
import { BRAND_TONE } from '@/lib/stage/lamp';
import type { ReplyVoice } from '@/lib/voice/speech';

export type ReplyViewProps = {
  messages: ChatMessage[];
  /** Absent in a direct chat. */
  botId?: string;
  botName?: string;
  pcName?: string;
  /** The newest reply has its actions out. */
  latest?: boolean;
  /** Your message this answers, when it can be asked again now. */
  asked?: ChatMessage;
  onAskAgain?: (asked: ChatMessage) => void;
  /** Send again after a dropped connection. */
  onResume?: (message: ChatMessage) => void;
  onLongPress?: (message: ChatMessage) => void;
  /** Set on a reply whose plan is out: its reason offers another plan. */
  onPlanOut?: () => void;
  voice?: ReplyVoice;
  callActive?: boolean;
  sessionId?: string;
  backendId?: string;
  /** Words shown so far, in place of the newest words while they are paced. */
  pacedText?: string;
  /** Drawn under the words: what a lost connection has to say. */
  signal?: ReactNode;
};

/** How long a reply was seen to take, kept while its row is recycled. */
const measured = new Map<string, number>();
const MEASURED_LIMIT = 200;

export const ReplyView = memo(function ReplyView({
  messages,
  botId,
  botName,
  pcName,
  latest,
  asked,
  onAskAgain,
  onResume,
  onLongPress,
  onPlanOut,
  voice,
  callActive,
  sessionId,
  backendId,
  pacedText,
  signal,
}: ReplyViewProps) {
  const reply = buildReply(messages);
  const crest = useBotCrest(botId ?? '', botName);
  const tone = botId ? crest.tone : BRAND_TONE;
  const lit = tone.from;
  const text = replyText(reply);
  const last = messages[messages.length - 1];
  const [opened, setOpened] = useState<number | null>(null);
  const [sheetUp, setSheetUp] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const sawStreaming = useRef(false);
  // Gone once the reply settles, so it is kept for the measure.
  const began = useRef(reply.since);
  const announcedWriting = useRef(false);

  const hasWords = !!text;
  const { streaming, interrupted, id, at, since } = reply;
  // Held in state as well as the map, so settling draws the time at once.
  const [took, setTook] = useState(() => ({ id, ms: measured.get(id) }));
  // A screen reader hears that writing began, then the finished answer: never
  // each new word.
  useEffect(() => {
    if (streaming) {
      began.current = since;
      sawStreaming.current = true;
      if (hasWords && !announcedWriting.current) {
        announcedWriting.current = true;
        AccessibilityInfo.announceForAccessibility('Writing');
      }
      return;
    }
    if (!sawStreaming.current) return;
    sawStreaming.current = false;
    announcedWriting.current = false;
    if (text) AccessibilityInfo.announceForAccessibility(text);
    if (began.current && !interrupted) {
      const ms = Date.now() - began.current;
      setTook({ id, ms });
      measured.set(id, ms);
      if (measured.size > MEASURED_LIMIT) measured.delete(measured.keys().next().value!);
    }
  }, [streaming, interrupted, hasWords, text, id, since]);

  // One thread in the reply carries the measured time; several keep their own sums.
  const threads = reply.parts.filter((part) => part.type === 'steps').length;
  const elapsed = !streaming && threads === 1 ? (took.id === id ? took.ms : measured.get(id)) : undefined;

  const tail = reply.parts[reply.parts.length - 1];
  // With the signal gone nothing is being watched, so no clock and no step.
  const working = streaming && !signal && tail?.type !== 'words';
  const workingSteps = working && tail?.type === 'steps' ? tail.steps : [];
  const workingIndex = working && tail?.type === 'steps' ? reply.parts.length - 1 : -1;
  const lastWords = reply.parts.reduce((found, part, index) => (part.type === 'words' ? index : found), -1);

  const newest = reply.parts[lastWords];
  const paced = useWordPace(
    newest?.type === 'words' ? `${newest.messageId}:${lastWords}` : undefined,
    newest?.type === 'words' ? newest.text : '',
    streaming && lastWords === reply.parts.length - 1,
  );
  // Absent from some test doubles of Reanimated.
  const reducedMotion = useReducedMotion?.() ?? false;

  const open = (index: number) => {
    setOpened(index);
    setSheetUp(true);
  };
  const sheetPart = opened === null ? undefined : reply.parts[opened];

  const hold = onLongPress
    ? async () => {
        await haptics.medium();
        onLongPress({ ...messages[0], text, streaming, toolCalls: undefined, reasoning: undefined });
      }
    : undefined;

  const turnIds = streaming ? [] : [...new Set(messages.flatMap((message) => (message.turnId ? [message.turnId] : [])))];

  return (
    <Animated.View
      // Native only, as for bubbles: web's entering keyframes park recycled cells.
      entering={Platform.OS === 'web' ? undefined : entering.rise}
      style={styles.reply}>
      {/* Not one accessible element: a reply reads as its text, and its
          buttons stay buttons. */}
      <Pressable accessible={false} onLongPress={hold} delayLongPress={350}>
        {reply.parts.map((part, index) => {
          if (part.type === 'words') {
            return (
              <View key={`words-${index}`} style={styles.words}>
                <MarkdownText
                  text={index === lastWords ? (pacedText ?? paced) : part.text}
                  streaming={streaming && index === lastWords}
                  fade={streaming && index === lastWords && !reducedMotion}
                  reply
                  lit={lit}
                />
              </View>
            );
          }
          if (index === workingIndex) return null;
          return <WorkThread key={`steps-${index}`} steps={part.steps} lit={lit} elapsedMs={elapsed} onPress={() => open(index)} />;
        })}
        {working ? (
          <WorkingNow
            botId={botId}
            lit={lit}
            steps={workingSteps}
            since={since}
            onOpen={workingIndex >= 0 ? () => open(workingIndex) : undefined}
          />
        ) : null}
        {streaming && !working ? (
          <View style={styles.writing}>
            <BotFigureAt botId={botId} lit={lit} size={34} />
          </View>
        ) : null}
      </Pressable>

      {signal}

      {turnIds.map((turnId) => (
        <TurnChangeRow key={turnId} turnId={turnId} sessionId={sessionId} backendId={backendId} lit={lit} />
      ))}

      {interrupted && !signal ? (
        <View style={styles.cut}>
          <Badge label="Interrupted" tone="warning" dot={false} />
          {last.interruptedReason && onPlanOut ? (
            <PressableScale
              onPress={onPlanOut}
              accessibilityRole="button"
              accessibilityLabel={interruptedLine(last.interruptedReason)}
              accessibilityHint="Shows your other plans"
              style={styles.again}>
              <Text variant="caption" color="tertiary">
                {interruptedLine(last.interruptedReason)}
              </Text>
            </PressableScale>
          ) : last.interruptedReason ? (
            <Text variant="caption" color="tertiary">
              {interruptedLine(last.interruptedReason)}
            </Text>
          ) : null}
          {onResume ? (
            <PressableScale
              onPress={async () => {
                await haptics.light();
                onResume(last);
              }}
              accessibilityRole="button"
              accessibilityLabel={interruptedSendAgainLabel()}
              style={styles.again}>
              <Text variant="caption" style={{ color: readableInk(lit) }}>
                {interruptedSendAgainLabel()}
              </Text>
            </PressableScale>
          ) : null}
        </View>
      ) : null}

      {!streaming && !signal && (text || (!interrupted && threads > 0)) ? (
        <ReplyFoot
          id={id}
          text={text}
          botId={botId}
          at={at}
          voice={voice}
          callActive={callActive}
          open={!!latest || actionsOpen}
          onOpen={() => setActionsOpen(true)}
          // A cut-off reply offers Send again above; not the same thing twice.
          onAskAgain={asked && onAskAgain && !interrupted ? () => onAskAgain(asked) : undefined}
        />
      ) : null}

      {sheetPart?.type === 'steps' ? (
        <StepsSheet
          visible={sheetUp}
          steps={sheetPart.steps}
          elapsedMs={elapsed}
          onClose={() => setSheetUp(false)}
          botName={botName}
          pcName={pcName}
          tone={tone}
        />
      ) : null}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  reply: { alignSelf: 'stretch', marginBottom: 16 },
  words: { marginBottom: 10 },
  writing: { alignSelf: 'flex-start', marginTop: 4, marginBottom: 8 },
  cut: { alignItems: 'flex-start', gap: 4 },
  again: { minHeight: 44, justifyContent: 'center', paddingRight: 8 },
});
