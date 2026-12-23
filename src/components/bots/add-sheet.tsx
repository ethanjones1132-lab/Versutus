import { StyleSheet, View } from 'react-native';

import { BaseSheet, Icon, PressableScale, Text, type IconName } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { haptics } from '@/lib/haptics';

export type AddSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Each is present only where this Gate can do it. */
  onNewAgent?: () => void;
  onNewGroup?: () => void;
  onImportAgent?: () => void;
};

/** What "+" on the Bots page can make. */
export function AddSheet({ visible, onClose, onNewAgent, onNewGroup, onImportAgent }: AddSheetProps) {
  const pick = (make: () => void) => () => {
    onClose();
    make();
  };
  return (
    <BaseSheet visible={visible} title="Add to your team" eyebrow="" onClose={onClose} closeLabel="Close">
      {onNewAgent ? (
        <Choice
          title="New Bot"
          subtitle="A name, a model and how it should behave."
          icon={{ ios: 'plus', android: 'add', web: 'add' }}
          onPress={pick(onNewAgent)}
        />
      ) : null}
      {/* Under the two-Bot floor the group sheet itself says so and refuses. */}
      {onNewGroup ? (
        <Choice
          title="New group"
          subtitle="2–6 Bots take turns replying."
          icon={{ ios: 'person.3', android: 'groups', web: 'groups' }}
          onPress={pick(onNewGroup)}
        />
      ) : null}
      {onImportAgent ? (
        <Choice
          title="Import a Bot"
          subtitle="Create one from an exported handoff."
          icon={{ ios: 'square.and.arrow.down', android: 'download', web: 'download' }}
          onPress={pick(onImportAgent)}
        />
      ) : null}
    </BaseSheet>
  );
}

function Choice({ title, subtitle, icon, onPress }: { title: string; subtitle: string; icon: IconName; onPress: () => void }) {
  const tokens = useTokens();
  return (
    <PressableScale
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      style={styles.choice}>
      <View style={[styles.tile, { backgroundColor: tokens.accentMuted }]}>
        <Icon name={icon} size={20} color="textPrimary" />
      </View>
      <View style={styles.words}>
        <Text variant="callout">{title}</Text>
        <Text variant="caption" color="secondary">
          {subtitle}
        </Text>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  choice: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 2, minHeight: 64, paddingVertical: Spacing.two, paddingHorizontal: Spacing.two },
  tile: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1, minWidth: 0, gap: 2 },
});
