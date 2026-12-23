import { StyleSheet, View } from 'react-native';
import { useReducedMotion, useSharedValue } from 'react-native-reanimated';

import { FaceLayer } from '@/components/avatar/face-layer';
import { STONE_FPS, StoneStage } from '@/components/avatar/stone-stage';
import { useFaceTracks } from '@/components/avatar/use-face-tracks';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useBotLook } from '@/hooks/use-bot-look';
import { botStateLine, type BotState } from '@/lib/activity/bot-state';
import { figureAnimationPlan, type FigureMood } from '@/lib/avatar/figure-motion';
import { botPurpose } from '@/lib/gateway/bot-purpose';
import type { PublicBot } from '@/lib/gateway/bots';
import { haptics } from '@/lib/haptics';
import { LIT_INK } from '@/lib/stage/composer-light';

import { LitCard, MoreButton, StateText } from './bot-card';

const STONE = 104;

const READY: BotState = { kind: 'ready' };
const LAMP = { x: '18%', y: '-10%', reachX: '75%', reachY: '120%', strength: 0.95 };

export type DefaultBotCardProps = {
  bot: PublicBot;
  state?: BotState;
  now: number;
  /** The page is in front, so its one live stone may move. */
  active: boolean;
  onOpen: (bot: PublicBot) => void;
  onDetail?: (bot: PublicBot) => void;
  /** Absent where a call cannot start. */
  onCall?: (bot: PublicBot) => void;
};

/** The Bot that Chat opens on: wide, alive, and one touch from a message or a call. */
export function DefaultBotCard({ bot, state = READY, now, active, onOpen, onDetail, onCall }: DefaultBotCardProps) {
  const { tone } = useBotCrest(bot.id, bot.displayName);
  const mood = state.kind === 'working' ? 'thinking' : 'idle';
  const detail = onDetail ? () => onDetail(bot) : undefined;
  return (
    <LitCard
      tone={tone}
      state={state}
      label={`${bot.displayName}, ${botStateLine(state, now)}`}
      onPress={() => onOpen(bot)}
      onLongPress={detail}
      lamp={LAMP}>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.top}>
        {STONE_FPS > 0 ? (
          <LiveStone key={bot.id} bot={bot} active={active} mood={mood} />
        ) : (
          <BotAvatar botId={bot.id} name={bot.displayName} size={STONE} mood={mood} />
        )}
        <View style={styles.words}>
          <Text variant="caption" numberOfLines={1} style={{ color: tone.from }}>
            Opens first
          </Text>
          <Text variant="title" numberOfLines={2} style={styles.name}>
            {bot.displayName}
          </Text>
          <Text variant="caption" color="secondary" numberOfLines={2}>
            {botPurpose(bot)}
          </Text>
          <StateText state={state} tone={tone} now={now} />
        </View>
      </View>
      <View style={styles.actions} pointerEvents="box-none">
        <PressableScale
          onPress={async () => {
            await haptics.selection();
            onOpen(bot);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Message ${bot.displayName}`}
          style={[styles.message, { backgroundColor: tone.from }]}>
          <Icon name={{ ios: 'bubble.left.fill', android: 'chat_bubble', web: 'chat_bubble' }} size={17} color={LIT_INK} />
          <Text variant="callout" style={styles.messageText}>
            Message
          </Text>
        </PressableScale>
        {onCall ? (
          <PressableScale
            onPress={async () => {
              await haptics.selection();
              onCall(bot);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Call ${bot.displayName}`}
            style={styles.round}>
            <Icon name={{ ios: 'phone.fill', android: 'call', web: 'call' }} size={20} color="textPrimary" />
          </PressableScale>
        ) : null}
        {detail ? <MoreButton name={bot.displayName} onPress={detail} style={styles.roundGround} /> : null}
      </View>
    </LitCard>
  );
}

function LiveStone({ bot, active, mood }: { bot: PublicBot; active: boolean; mood: FigureMood }) {
  const look = useBotLook(bot.id, bot.displayName);
  const reducedMotion = useReducedMotion();
  const plan = figureAnimationPlan({ animated: true, animationActive: active, reducedMotion, size: STONE, mood, face: look.face });
  const tracks = useFaceTracks({ plan, seed: bot.id, mood });
  const lamp = useSharedValue(1);
  const level = useSharedValue(0);
  return (
    <StoneStage look={look} size={STONE} active={active} on={lamp} joy={tracks.joy} tiltX={level} tiltY={level}>
      <FaceLayer look={look} size={STONE} tracks={tracks} />
    </StoneStage>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 20, paddingTop: 20, paddingHorizontal: 20 },
  words: { flex: 1, minWidth: 0, gap: 3 },
  name: { fontSize: 34, lineHeight: 37 },
  actions: { flexDirection: 'row', gap: Spacing.two, paddingHorizontal: Spacing.three, paddingTop: 20, paddingBottom: Spacing.three },
  message: {
    flex: 1,
    minHeight: 46,
    borderRadius: 23,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: Spacing.three,
  },
  messageText: { color: LIT_INK, fontFamily: FontFamily.sansSemiBold },
  round: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  roundGround: { backgroundColor: 'rgba(255, 255, 255, 0.08)' },
});
