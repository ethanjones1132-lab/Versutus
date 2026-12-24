import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SectionHead } from '@/components/tools/section-head';
import { ListRow, RowGroup, RowGroupRow, Text } from '@/components/ui';
import { useTokens } from '@/hooks/use-tokens';
import { useNow } from '@/hooks/use-now';
import type { GatewayCapabilitySnapshot, GatewayCapabilityGroup } from '@/lib/gateway/types';

const isReadyCapability = (group: GatewayCapabilityGroup) =>
  group.status === 'ready' || group.status === 'available';

export function GatewayCapabilities({
  snapshot,
  onRefresh,
}: {
  snapshot: GatewayCapabilitySnapshot;
  onRefresh?: () => void;
}) {
  const { groups, checkedAt, status: snapStatus } = snapshot;
  const [showAll, setShowAll] = useState(false);

  // Undeclared groups exist in no gateway this app knows; they are not
  // capabilities the connected one lacks, so they stay out of the ratio and
  // out of the toggle. Both the "not offered" count and the list the toggle
  // expands to read `counted`, so the number always matches what a tap shows
  // and undeclared groups never surface as missing capabilities.
  const counted = useMemo(() => groups.filter((group) => group.status !== 'undeclared'), [groups]);
  const readyGroups = useMemo(() => counted.filter(isReadyCapability), [counted]);
  const otherGroups = useMemo(
    () => counted.filter((group) => !isReadyCapability(group)),
    [counted],
  );
  const visible = showAll ? counted : readyGroups.length > 0 ? readyGroups : counted.slice(0, 6);
  const hiddenCount = Math.max(0, counted.length - visible.length);

  return (
    <>
      <SectionHead title="What this Gate can do" />
      <View style={styles.summary}>
        <Text variant="caption" color="secondary">
          {`${readyGroups.length} of ${counted.length} ready`}
        </Text>
        <CapabilityFreshness checkedAt={checkedAt} status={snapStatus} />
      </View>
      <RowGroup>
        {visible.map((group) => (
          <CapabilityRow key={group.id} group={group} />
        ))}
        {otherGroups.length > 0 ? (
          <Pressable
            onPress={() => setShowAll((value) => !value)}
            accessibilityRole="button"
            accessibilityLabel={showAll ? 'Hide unsupported capabilities' : 'Show all capabilities'}
            accessibilityState={{ expanded: showAll }}
            style={styles.toggleRow}>
            <Text variant="callout" color="accent" style={styles.toggle}>
              {showAll
                ? 'Hide unsupported'
                : hiddenCount > 0
                  ? `Show ${hiddenCount} not offered`
                  : 'Show unsupported'}
            </Text>
          </Pressable>
        ) : null}
        {onRefresh ? (
          <RowGroupRow
            title="Refresh features"
            icon={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
            chevron={false}
            onPress={onRefresh}
          />
        ) : null}
      </RowGroup>
    </>
  );
}

/**
 * The "Xm ago" freshness stamp. Owns its own per-minute tick so the rest of
 * the card — every CapabilityPill, the header, the show-all toggle — stays
 * still between checks. A frozen stamp would itself be misleading, but
 * re-rendering the whole pill grid once a minute just to advance the clock
 * repainted every capability for a single number.
 */
function CapabilityFreshness({ checkedAt, status }: { checkedAt: number; status: string }) {
  const now = useNow(60_000, true);
  const staleMinutes = Math.max(0, Math.floor((now - checkedAt) / 60000));
  return (
    <Text variant="caption" color="secondary" style={styles.freshness}>
      {`· ${status === 'fresh' ? '' : `${status}, `}read ${staleMinutes === 0 ? 'just now' : `${staleMinutes}m ago`}`}
    </Text>
  );
}

function CapabilityRow({ group }: { group: GatewayCapabilityGroup }) {
  const tokens = useTokens();
  const status = (group.status as string) || 'unknown';

  const color =
    status === 'ready'
      ? tokens.statusConnected
      : status === 'warming' || status === 'stale'
        ? tokens.statusConnecting
        : status === 'missing-scope' || status === 'unsupported'
          ? tokens.statusDisconnected
          : status === 'experimental'
            ? tokens.accent
            : tokens.textTertiary;

  const labelText =
    status === 'ready'
      ? `Ready · ${group.availableCount || 0}/${group.totalCount || 1}`
      : group.note || status.replace('-', ' ');
  // A dot is live health only: not offered or experimental is neither.
  const live = color !== tokens.textTertiary && status !== 'unsupported' && status !== 'experimental';

  return (
    <ListRow
      title={group.label}
      subtitle={labelText}
      subtitleLines={3}
      trailing={live ? <View style={[styles.dot, { backgroundColor: color }]} /> : null}
      style={styles.row}
    />
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 4 },
  // Fills the row: in one that can wrap, Android measures words a hair short and drops the last.
  freshness: { flexGrow: 1 },
  row: { paddingHorizontal: 14 },
  toggleRow: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  toggle: { alignSelf: 'flex-start' },
  dot: { width: 7, height: 7, borderRadius: 4 },
});
