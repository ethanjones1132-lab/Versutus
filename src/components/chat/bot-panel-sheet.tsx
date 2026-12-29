import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { BaseSheet, PressableScale, Text } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import type { PublicBot } from '@/lib/gateway/bots';

/**
 * The Bot's own panel, opened from its name in the thread header: who the
 * Bot is (crest, name, purpose, pinned model), then its voice and its panes.
 * It replaces the inline "Bot" strip that used to sit between the header and
 * the transcript, so a Bot Chat opens on the conversation.
 */
export function BotPanelSheet({
  visible,
  onClose,
  botId,
  bot,
  picked,
  onChangeLook,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  /** Always known on a Bot surface, even before the roster read lands. */
  botId: string;
  /** The roster's record for the Bot, when it has been read. */
  bot?: PublicBot;
  /** The model this phone picked for the Bot, which its next message uses. */
  picked?: string;
  /** Opens the Look studio; the Bot's figure is the door. */
  onChangeLook?: () => void;
  children: ReactNode;
}) {
  const tokens = useTokens();
  const name = bot?.displayName ?? botId;
  const model = picked ?? bot?.model?.default ?? null;
  const { tone } = useBotCrest(botId, name);

  return (
    <BaseSheet visible={visible} title={name} tone={tone} onClose={onClose}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        <View style={styles.hero}>
          <PressableScale
            onPress={onChangeLook}
            disabled={!onChangeLook}
            accessibilityRole="button"
            accessibilityLabel={`Change ${name}'s look`}
            style={styles.figure}>
            <BotAvatar botId={botId} name={name} size={84} wake />
            {onChangeLook ? (
              <Text variant="micro" color="tertiary">
                Change look
              </Text>
            ) : null}
          </PressableScale>
          {bot?.description ? (
            <Text color="secondary" style={styles.description}>
              {bot.description}
            </Text>
          ) : null}
          {model ? (
            <View style={[styles.modelPill, { backgroundColor: tokens.backgroundElevated }]}>
              <Text variant="caption" color="secondary" numberOfLines={1}>
                {model}
              </Text>
            </View>
          ) : null}
        </View>
        {children}
      </ScrollView>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
  },
  content: {
    paddingBottom: Spacing.three,
    gap: Spacing.four,
  },
  hero: {
    alignItems: 'center',
    gap: Spacing.two,
    paddingTop: Spacing.two,
  },
  figure: {
    alignItems: 'center',
    gap: Spacing.one,
  },
  description: {
    textAlign: 'center',
    maxWidth: 320,
  },
  modelPill: {
    marginTop: Spacing.one,
    paddingHorizontal: Spacing.three - 4,
    paddingVertical: Spacing.one + 1,
    borderRadius: Radius.full,
  },
});
