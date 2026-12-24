import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { Text } from '@/components/ui';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { haptics } from '@/lib/haptics';
import { hexAlpha } from '@/lib/stage/composer-light';

export type PickBot = {
  id: string;
  displayName: string;
  /** Whose stone to draw, when the tile is not a Bot of its own (the default). */
  stone?: { id: string; name: string };
};

/** How far the row reaches past its sheet's padding, so tiles scroll to the edge. */
const BLEED = 18;

/** Bots as a sideways row of tiles: one pick, or several when `multiple`. */
export function BotPick({
  bots,
  selected,
  onPress,
  multiple,
  disabled,
  bleed = true,
}: {
  bots: PickBot[];
  selected: string[];
  onPress: (id: string) => void;
  multiple?: boolean;
  disabled?: (id: string) => boolean;
  /** Scroll out to both of the sheet's edges; off where the row starts inside a column. */
  bleed?: boolean;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      accessibilityRole={multiple ? undefined : 'radiogroup'}
      style={[styles.row, bleed ? styles.bleed : styles.bleedEnd]}
      contentContainerStyle={[styles.content, bleed ? styles.bleedContent : styles.bleedEndContent]}
    >
      {bots.map((bot) => (
        <Tile
          key={bot.id}
          bot={bot}
          multiple={multiple}
          selected={selected.includes(bot.id)}
          disabled={!!disabled?.(bot.id)}
          onPress={onPress}
        />
      ))}
    </ScrollView>
  );
}

function Tile({
  bot,
  multiple,
  selected,
  disabled,
  onPress,
}: {
  bot: PickBot;
  multiple?: boolean;
  selected: boolean;
  disabled: boolean;
  onPress: (id: string) => void;
}) {
  const stone = bot.stone ?? { id: bot.id, name: bot.displayName };
  const { tone } = useBotCrest(stone.id, stone.name);
  return (
    <Pressable
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      accessibilityLabel={bot.displayName}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={async () => {
        await haptics.selection();
        onPress(bot.id);
      }}
      style={[
        styles.tile,
        selected && { backgroundColor: hexAlpha(tone.from, 0.2), borderColor: hexAlpha(tone.from, 0.7) },
        disabled && styles.off,
      ]}
    >
      <BotAvatar botId={stone.id} name={stone.name} size={42} animated={false} />
      <Text variant="caption" color={selected ? 'primary' : 'secondary'} numberOfLines={1}>
        {bot.displayName.split(' ')[0]}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexGrow: 0, flexShrink: 0 },
  bleed: { marginHorizontal: -BLEED },
  content: { gap: 8, paddingVertical: 2 },
  bleedContent: { paddingHorizontal: BLEED },
  bleedEnd: { marginRight: -BLEED },
  bleedEndContent: { paddingRight: BLEED },
  // Least sizes, so larger text grows the tile and the name still fits.
  tile: {
    minWidth: 76,
    minHeight: 86,
    paddingHorizontal: 6,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: 'transparent',
    backgroundColor: '#ffffff0f',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  off: { opacity: 0.45 },
});
