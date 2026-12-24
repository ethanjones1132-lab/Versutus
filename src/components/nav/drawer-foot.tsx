/** The places the tabs do not hold, the PC, and a new chat. */
import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { PulsingDot, statusColor, statusLabel } from '@/components/connection-badge';
import { Icon, PressableScale, Text } from '@/components/ui';
import { useTokens } from '@/hooks/use-tokens';
import type { ConnectionStatus } from '@/lib/gateway/types';
import { haptics } from '@/lib/haptics';

export type DrawerPlace = 'council' | 'runs' | 'usage' | 'settings';

/** Usage's mark on its own, so it can be swapped for a small glass. */
function UsageMark() {
  return <Icon name={{ ios: 'chart.bar', android: 'bar_chart', web: 'bar_chart' }} size={21} color="textSecondary" />;
}

const PLACES: { place: DrawerPlace; title: string; mark: ReactNode }[] = [
  {
    place: 'council',
    title: 'Council',
    mark: <Icon name={{ ios: 'person.3', android: 'groups', web: 'groups' }} size={21} color="textSecondary" />,
  },
  {
    place: 'runs',
    title: 'Runs',
    mark: <Icon name={{ ios: 'arrow.triangle.2.circlepath', android: 'sync', web: 'sync' }} size={21} color="textSecondary" />,
  },
  { place: 'usage', title: 'Usage', mark: <UsageMark /> },
  {
    place: 'settings',
    title: 'Settings',
    mark: <Icon name={{ ios: 'gearshape', android: 'settings', web: 'settings' }} size={21} color="textSecondary" />,
  },
];

export const DrawerFoot = memo(function DrawerFoot({
  status,
  gateName,
  gateSubtitle,
  bottomInset,
  places,
  onOpenGate,
  onStartChat,
}: {
  status: ConnectionStatus;
  gateName: string | undefined;
  gateSubtitle: string;
  bottomInset: number;
  places: Record<DrawerPlace, () => void>;
  onOpenGate: () => void;
  onStartChat: () => void;
}) {
  const tokens = useTokens();
  return (
    <View style={[styles.foot, { paddingBottom: bottomInset + 16 }]}>
      <View style={styles.places}>
        {PLACES.map(({ place, title, mark }) => (
          <PressableScale
            key={place}
            onPress={async () => {
              await haptics.selection();
              places[place]();
            }}
            accessibilityRole="button"
            accessibilityLabel={title}
            style={styles.place}>
            {mark}
            <Text variant="caption" color="secondary" style={styles.placeName}>
              {title}
            </Text>
          </PressableScale>
        ))}
      </View>
      <View style={styles.base}>
        <PressableScale
          onPress={async () => {
            await haptics.selection();
            onOpenGate();
          }}
          accessibilityRole="button"
          accessibilityLabel={`Gate status: ${statusLabel(status)}. ${gateName ?? gateSubtitle}. Open Gate details.`}
          style={styles.pc}>
          <View style={styles.pcName}>
            <PulsingDot color={statusColor(tokens, status)} active={status === 'connecting' || status === 'reconnecting'} />
            <Text variant="callout" numberOfLines={1} style={styles.shrink}>
              {gateName ?? 'Gate'}
            </Text>
          </View>
          <Text variant="caption" color="tertiary" numberOfLines={1}>
            {gateSubtitle}
          </Text>
        </PressableScale>
        <PressableScale
          onPress={async () => {
            await haptics.selection();
            onStartChat();
          }}
          accessibilityRole="button"
          accessibilityLabel="New chat"
          accessibilityHint="Talk to any model, no Bot in between"
          style={[styles.newChat, { backgroundColor: tokens.textPrimary }]}>
          <Icon name={{ ios: 'square.and.pencil', android: 'edit_square', web: 'edit_square' }} size={19} color="textInverse" />
          <Text variant="callout" color="inverse" style={styles.newChatLabel}>
            New chat
          </Text>
        </PressableScale>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  foot: { paddingTop: 8, gap: 20 },
  places: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginHorizontal: 6 },
  // Grown, so Android does not drop the end of a label when the row wraps.
  place: { flexGrow: 1, minWidth: 44, minHeight: 44, alignItems: 'center', gap: 6 },
  placeName: { alignSelf: 'stretch', textAlign: 'center' },
  base: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pc: { flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'center' },
  pcName: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  shrink: { flexShrink: 1 },
  newChat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 50,
    borderRadius: 25,
    paddingLeft: 16,
    paddingRight: 20,
  },
  newChatLabel: { fontWeight: '600' },
});
