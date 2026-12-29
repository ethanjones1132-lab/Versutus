import { StyleSheet, View } from 'react-native';

import { Icon, PressableScale, Text, type IconName } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { botRuntimeLabel, type PublicBot } from '@/lib/gateway/bots';
import { haptics } from '@/lib/haptics';
import { LIT_INK } from '@/lib/stage/composer-light';

import { FactRow } from './fact-row';
import { ThisWeek } from './this-week';

export type BotDetailTopProps = {
  bot: PublicBot;
  /** Its next routine in words; absent while this Gate's routines are unread. */
  next?: string;
  /** Time spent replying today; absent when unknown or none. */
  today?: string;
  /** The model this phone picked for the Bot, which its next message uses. */
  picked?: string;
  isDefault?: boolean;
  pinned?: boolean;
  onMessage?: () => void;
  onMakeDefault?: () => void;
  onTogglePin?: () => void;
  onChangeLook?: () => void;
  /** Why the last choice did not hold. */
  notice?: string;
};

/** The facts worth a glance about a Bot, and what you can do with it. */
export function BotDetailTop({
  bot,
  next,
  today,
  picked,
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
    ['Model', picked || bot.model?.default || 'Gateway default'],
    ['Runs on', botRuntimeLabel(bot.runtime) || 'Hermes'],
  ];
  if (next) facts.push(['Next', next]);
  if (today) facts.push(['Today', today]);
  return (
    <View style={styles.top}>
      {isDefault ? (
        <Text variant="caption" style={[styles.opens, { color: tone.from }]}>
          Opens first
        </Text>
      ) : null}

      <View>
        {facts.map(([name, value], index) => (
          <FactRow key={name} name={name} ruled={index > 0}>
            <Text variant="callout" numberOfLines={2} style={styles.value}>
              {value}
            </Text>
          </FactRow>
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
      <ThisWeek key={bot.id} bot={bot} />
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
  opens: { textAlign: 'center' },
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
