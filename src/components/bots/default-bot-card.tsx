import { StyleSheet, View } from 'react-native';

import { LiveGem } from '@/components/avatar/live-gem';
import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { botStateLine, type BotState } from '@/lib/activity/bot-state';
import { botPurpose } from '@/lib/gateway/bot-purpose';
import type { PublicBot } from '@/lib/gateway/bots';
import { haptics } from '@/lib/haptics';
import { LIT_INK } from '@/lib/stage/composer-light';

import { LitCard, MoreButton, StateText } from './bot-card';

const STONE = 104;

const READY: BotState = { kind: 'ready' };
const LAMP = { x: 18, above: 10, reachX: 75, reachY: 120, strength: 0.95 };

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
        <View style={state.kind === 'down' ? { opacity: 0.5 } : undefined}>
          <LiveGem botId={bot.id} name={bot.displayName} size={STONE} active={active && state.kind !== 'down'} mood={mood} />
        </View>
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
