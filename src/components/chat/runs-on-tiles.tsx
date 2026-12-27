import { StyleSheet, View } from 'react-native';

import { BackendLogo } from '@/components/brand/backend-logo';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily, Palette, Radius, Spacing } from '@/constants/tokens';
import { hexAlpha } from '@/lib/stage/composer-light';
import type { GatewayBackend } from '@/lib/portal/manifest';

/** The 3-column tile grid and Model / Effort / Plan lines on the Runs on sheet. */
export function RunsOnTiles({
  backends,
  selectedBackendId,
  tone,
  runsOnModel,
  runsOnEffort,
  runsOnPlan,
  onSelect,
}: {
  backends: readonly GatewayBackend[];
  selectedBackendId?: string;
  tone: string;
  runsOnModel?: string;
  runsOnEffort?: string;
  runsOnPlan?: string;
  onSelect?: (backendId: string) => void;
}) {
  return (
    <View style={styles.runsOn}>
      <View style={styles.tiles}>
        {backends.map((item) => {
          const current = item.id === selectedBackendId;
          return (
            <PressableScale
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: current }}
              onPress={() => onSelect?.(item.id)}
              style={[styles.tile, current ? { backgroundColor: hexAlpha(tone, 0.22) } : null]}>
              <BackendLogo backend={item} size={52} />
              <Text numberOfLines={2} style={styles.tileName}>{item.label}</Text>
            </PressableScale>
          );
        })}
      </View>
      {runsOnModel ? <RunsOnLine label="Model" value={runsOnModel} /> : null}
      {runsOnEffort ? <RunsOnLine label="Effort" value={runsOnEffort} /> : null}
      {runsOnPlan ? <RunsOnLine label="Plan" value={runsOnPlan} /> : null}
    </View>
  );
}

function RunsOnLine({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.runsOnLine}>
      <Text color="secondary" style={styles.runsOnLabel}>{label}</Text>
      <Text style={styles.runsOnValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  runsOn: { paddingHorizontal: Spacing.three, paddingTop: Spacing.three },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 18, justifyContent: 'center' },
  tile: {
    width: 92,
    minHeight: 104,
    paddingTop: 12,
    borderRadius: Radius.xl + 8,
    alignItems: 'center',
    gap: 9,
  },
  tileName: { fontSize: 14.5, lineHeight: 19, textAlign: 'center', minHeight: 38 },
  runsOnLine: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: hexAlpha(Palette.textPrimary, 0.1),
  },
  runsOnLabel: { flex: 1, fontSize: 15.5, lineHeight: 21 },
  runsOnValue: { fontSize: 15.5, lineHeight: 21, fontFamily: FontFamily.sansSemiBold },
});
