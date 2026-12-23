import { StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { Icon, PressableScale, Text, type IconName } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { botRuntimeLabel, type PublicBot } from '@/lib/gateway/bots';
import { haptics } from '@/lib/haptics';
import { LIT_INK } from '@/lib/stage/composer-light';

import { CardLight } from './bot-card';

const STONE = 118;
const STONE_TOP = 26;

export type BotDetailTopProps = {
  bot: PublicBot;
  about: string;
  /** Its next routine in words; absent while this Gate's routines are unread. */
  next?: string;
  /** Time spent replying today; absent when unknown or none. */
  today?: string;
  isDefault?: boolean;
  pinned?: boolean;
  onMessage?: () => void;
  onMakeDefault?: () => void;
  onTogglePin?: () => void;
  onChangeLook?: () => void;
  /** Why the last choice did not hold. */
  notice?: string;
};

/** Who a Bot is, the facts worth a glance, and what you can do with it. */
export function BotDetailTop({
  bot,
  about,
  next,
  today,
  isDefault = false,
  pinned = false,
  onMessage,
  onMakeDefault,
  onTogglePin,
  onChangeLook,
  notice,
}: BotDetailTopProps) {
  const { tone } = useBotCrest(bot.id, bot.displayName);
  const facts: [string, string][] = [
    ['Model', bot.model?.default || 'Gateway default'],
    ['Runs on', botRuntimeLabel(bot.runtime) || 'Hermes'],
  ];
  if (next) facts.push(['Next', next]);
  if (today) facts.push(['Today', today]);
  return (
    <View style={styles.top}>
      <View style={styles.stand}>
        <CardLight tone={tone} floorAt={STONE_TOP + STONE + 7} />
        <BotAvatar botId={bot.id} name={bot.displayName} size={STONE} wake />
        <View style={styles.words}>
          {isDefault ? (
            <Text variant="caption" style={{ color: tone.from }}>
              Opens first
            </Text>
          ) : null}
          <Text variant="body" color="secondary" style={styles.about}>
            {about}
          </Text>
        </View>
      </View>

      <View>
        {facts.map(([name, value], index) => (
          <View key={name} accessible style={[styles.fact, index > 0 ? styles.ruled : null]}>
            <Text variant="caption" color="secondary">
              {name}
            </Text>
            <Text variant="callout" numberOfLines={2} style={styles.value}>
              {value}
            </Text>
          </View>
        ))}
      </View>

      {onMessage ? (
        <PressableScale
          onPress={felt(onMessage)}
          accessibilityRole="button"
          accessibilityLabel={`Message ${bot.displayName}`}
          style={[styles.message, { backgroundColor: tone.from }]}>
          <Icon name={{ ios: 'bubble.left.fill', android: 'chat_bubble', web: 'chat_bubble' }} size={17} color={LIT_INK} />
          <Text variant="callout" style={styles.messageText}>
            Message
          </Text>
        </PressableScale>
      ) : null}
      <View style={styles.choices}>
        {/* The default Bot keeps this place, so Pin never slides under the finger that chose it. */}
        {isDefault ? (
          <View accessible style={styles.choice}>
            <Icon name={{ ios: 'house.fill', android: 'home', web: 'home' }} size={20} color={tone.from} />
            <Text variant="caption" color="secondary" style={styles.choiceText}>
              Default
            </Text>
          </View>
        ) : onMakeDefault ? (
          <Choice label="Make default" icon={{ ios: 'house', android: 'home', web: 'home' }} onPress={onMakeDefault} />
        ) : null}
        {onTogglePin ? (
          <Choice
            label={pinned ? 'Unpin' : 'Pin'}
            icon={
              pinned
                ? { ios: 'pin.slash', android: 'keep_off', web: 'keep_off' }
                : { ios: 'pin', android: 'keep', web: 'keep' }
            }
            onPress={onTogglePin}
          />
        ) : null}
        {onChangeLook ? (
          <Choice label="Change look" icon={{ ios: 'paintpalette', android: 'palette', web: 'palette' }} onPress={onChangeLook} />
        ) : null}
      </View>
      {notice ? (
        <View accessibilityLiveRegion="polite">
          <Text variant="caption" color="statusConnecting">
            {notice}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function felt(act: () => void) {
  return async () => {
    await haptics.selection();
    act();
  };
}

function Choice({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }) {
  return (
    <PressableScale onPress={felt(onPress)} accessibilityRole="button" accessibilityLabel={label} style={styles.choice}>
      <Icon name={icon} size={20} color="textPrimary" />
      <Text variant="caption" color="secondary" style={styles.choiceText}>
        {label}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  top: { gap: Spacing.three, paddingBottom: Spacing.two },
  stand: { alignItems: 'center', paddingTop: STONE_TOP, borderRadius: 26, overflow: 'hidden' },
  words: { alignItems: 'center', gap: 4, marginTop: 28, paddingHorizontal: Spacing.three },
  about: { textAlign: 'center' },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three, minHeight: 44, alignItems: 'center', paddingVertical: Spacing.two, marginHorizontal: Spacing.two },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255, 255, 255, 0.1)' },
  value: { flexShrink: 1, textAlign: 'right' },
  message: { minHeight: 48, borderRadius: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  messageText: { color: LIT_INK, fontFamily: FontFamily.sansSemiBold },
  choices: { flexDirection: 'row', gap: Spacing.two },
  choice: {
    flex: 1,
    minHeight: 64,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: Spacing.two,
    paddingHorizontal: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  choiceText: { textAlign: 'center' },
});
