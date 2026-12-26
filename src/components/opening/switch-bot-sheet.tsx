import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { BaseSheet, PressableScale, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import type { BotState } from '@/lib/activity/bot-state';
import type { PublicBot } from '@/lib/gateway/bots';
import { haptics } from '@/lib/haptics';
import { hexAlpha } from '@/lib/stage/composer-light';

export type SwitchBotSheetProps = {
  visible: boolean;
  bots: readonly PublicBot[];
  states: ReadonlyMap<string, BotState>;
  currentId?: string;
  defaultId?: string;
  /** Not connected: nothing is claimed to be ready. */
  offline?: boolean;
  availableOnly?: boolean;
  onPick: (botId: string) => void;
  onClose: () => void;
};

/** Every Bot that can answer, to choose who stands in the light. */
export function SwitchBotSheet({ visible, bots, states, currentId, defaultId, offline, availableOnly, onPick, onClose }: SwitchBotSheetProps) {
  const { height } = useWindowDimensions();
  return (
    <BaseSheet visible={visible} title="Switch Bot" onClose={onClose} closeLabel="Close">
      <ScrollView style={{ maxHeight: Math.min(height * 0.58, 440) }} contentContainerStyle={styles.grid}>
        {bots.filter(bot => !availableOnly || states.get(bot.id)?.kind !== 'down').map((bot) => (
          <Cell
            key={bot.id}
            bot={bot}
            state={states.get(bot.id)}
            current={bot.id === currentId}
            isDefault={bot.id === defaultId}
            offline={offline}
            onPress={() => {
              void haptics.selection();
              onPick(bot.id);
            }}
          />
        ))}
      </ScrollView>
    </BaseSheet>
  );
}

function Cell({
  bot,
  state,
  current,
  isDefault,
  offline,
  onPress,
}: {
  bot: PublicBot;
  state?: BotState;
  current: boolean;
  isDefault: boolean;
  offline?: boolean;
  onPress: () => void;
}) {
  const tokens = useTokens();
  const { tone } = useBotCrest(bot.id, bot.displayName);
  const word =
    state?.kind === 'waiting' ? 'Waiting'
      : offline ? 'Offline'
        : state?.kind === 'down' ? (state.starting ? 'Hermes is starting' : 'Hermes is down')
        : state?.kind === 'working' ? 'Working' : isDefault ? 'Default' : 'Ready';
  const ink =
    word === 'Waiting' ? tokens.statusConnecting : word === 'Working' ? tone.from : tokens.textSecondary;
  return (
    <View style={styles.slot}>
      <PressableScale
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${bot.displayName}, ${word}`}
        accessibilityState={{ selected: current }}
        style={[
          styles.cell,
          current ? { backgroundColor: hexAlpha(tone.to, 0.32), borderColor: hexAlpha(tone.from, 0.62) } : null,
        ]}>
        <BotAvatar botId={bot.id} name={bot.displayName} size={62} animated={false} />
        <View style={styles.names}>
          <Text variant="callout" numberOfLines={1} style={styles.name}>
            {bot.displayName}
          </Text>
          <Text variant="caption" numberOfLines={1} style={{ color: ink }}>
            {word}
          </Text>
        </View>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingBottom: Spacing.two },
  slot: { width: '33.333%', padding: 2 },
  cell: {
    alignItems: 'center',
    gap: Spacing.two + 2,
    paddingTop: 14,
    paddingBottom: 12,
    paddingHorizontal: 2,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  names: { alignItems: 'center', maxWidth: '100%' },
  name: { textAlign: 'center', fontSize: 14, lineHeight: 20 },
});
