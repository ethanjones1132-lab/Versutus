import { StyleSheet, View } from 'react-native';
import { useState } from 'react';

import { ConnectionBadge } from '@/components/connection-badge';
import { Button, Card, EmptyState, PressableScale, Text } from '@/components/ui';
import { Palette, Radius, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { CHIP_HIT_SLOP } from '@/lib/motion/chip-hit-slop';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { isTailnetAddress } from '@/lib/gateway/connection-diagnostics';
import { isRelayUrl } from '@/lib/relay/registry';
import type { GatewayReachability, GatewayReachabilityState } from '@/lib/gateway/dashboard';
import type { ConnectionStatus, GatewayProfile } from '@/lib/gateway/types';

export function CompactGatewayList({
  gateways,
  activeGatewayId,
  status,
  statusDetail,
  reachability,
  onSelect,
  onDelete,
}: {
  gateways: GatewayProfile[];
  activeGatewayId?: string;
  status: ConnectionStatus;
  statusDetail?: string;
  reachability: Record<string, GatewayReachability>;
  onSelect: (gateway: GatewayProfile) => void;
  onDelete: (gateway: GatewayProfile) => void;
}) {
  if (gateways.length === 0) {
    return (
      <EmptyState
        icon={{ ios: 'network', android: 'hub', web: 'hub' }}
        title="No gateways saved"
        description="Add your first gateway (Hermes, Gate, or OpenClaw) to unlock chat, tools, and commands."
      />
    );
  }

  return (
    <View style={styles.list}>
      {gateways.map((gateway) => {
        const isActive = gateway.id === activeGatewayId;
        return (
          <GatewayRow
            key={gateway.id}
            gateway={gateway}
            isActive={isActive}
            status={status}
            statusDetail={statusDetail}
            reachability={reachability[gateway.id]}
            onSelect={() => onSelect(gateway)}
            onDelete={() => onDelete(gateway)}
          />
        );
      })}
    </View>
  );
}

function GatewayRow({
  gateway,
  isActive,
  status,
  statusDetail,
  reachability,
  onSelect,
  onDelete,
}: {
  gateway: GatewayProfile;
  isActive: boolean;
  status: ConnectionStatus;
  statusDetail?: string;
  reachability?: GatewayReachability;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const tokens = useTokens();
  // Default collapsed keeps the row slim; the full URL is one tap away when a
  // connection fails and the operator must read the address to debug it.
  const [urlExpanded, setUrlExpanded] = useState(false);
  // The route the row names, from the address itself: Tailscale only for a
  // Tailscale address, and any wss:// or https:// one is TLS whatever its host.
  const source = gateway.discoverySource === 'tailscale' ? undefined : gateway.discoverySource;
  const secureLabel = isRelayUrl(gateway.url)
    ? 'Relay'
    : isTailnetAddress(gateway.url)
      ? 'Tailscale'
      : /^(wss|https):/.test(gateway.url)
        ? 'TLS'
        : source ?? 'Added manually';

  return (
    <Card
      padding={Spacing.three}
      style={[
        styles.rowCard,
        isActive && {
          borderColor: tokens.accent,
          borderWidth: 1,
        },
      ]}>
      <View style={styles.rowTop}>
        <View style={styles.titleBlock}>
          <View style={styles.titleRow}>
            <Text variant="headline" numberOfLines={1} style={styles.onGlassPrimary}>
              {gatewayName(gateway)}
            </Text>
            {isActive ? (
              <Text variant="caption" color="accent">
                Active
              </Text>
            ) : null}
          </View>
          <PressableScale
            onPress={() => setUrlExpanded((prev) => !prev)}
            hitSlop={CHIP_HIT_SLOP}
            accessibilityRole="button"
            accessibilityState={{ expanded: urlExpanded }}
            accessibilityLabel={urlExpanded ? 'Collapse gateway URL' : 'Expand gateway URL'}>
            <Text variant="mono" numberOfLines={urlExpanded ? undefined : 1} style={styles.onGlassSecondary}>
              {gateway.url}
            </Text>
          </PressableScale>
          <Text variant="caption" numberOfLines={1} style={styles.onGlassTertiary}>
            {secureLabel}
          </Text>
        </View>

        {/* The live state gets its own line: beside the name it squeezed a
            long gateway name down to its first letter at phone width. */}
        <View style={styles.statusLine}>
          {isActive ? (
            <ConnectionBadge status={status} detail={statusDetail} />
          ) : (
            <ReachabilityPill state={reachability?.state ?? 'unknown'} latencyMs={reachability?.latencyMs} />
          )}
        </View>
      </View>

      <View style={styles.actions}>
        <Button
          label={isActive ? 'Reconnect' : 'Connect'}
          onPress={onSelect}
          variant={isActive ? 'secondary' : 'primary'}
          style={styles.actionButton}
        />
        <Button label="Remove" onPress={onDelete} variant="ghost" accessibilityHint="Opens a confirmation, then removes this saved gateway from the app." style={styles.deleteButton} />
      </View>
    </Card>
  );
}

function ReachabilityPill({
  state,
  latencyMs,
}: {
  state: GatewayReachabilityState;
  latencyMs?: number;
}) {
  const tokens = useTokens();
  const label =
    state === 'connected'
      ? 'Connected'
      : state === 'reachable'
        ? latencyMs
          ? `${latencyMs} ms`
          : 'Reachable'
        : state === 'unreachable'
          ? 'Offline'
          : state === 'checking'
            ? 'Checking'
            : 'Unknown';
  const color =
    state === 'connected' || state === 'reachable'
      ? tokens.statusConnected
      : state === 'checking'
        ? tokens.statusConnecting
        : state === 'unreachable'
          ? tokens.statusDisconnected
          : tokens.textTertiary;

  return (
    <View style={[styles.pill, { borderColor: tokens.border, backgroundColor: tokens.backgroundInset }]}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text variant="caption" numberOfLines={1} style={styles.onGlassSecondary}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: Spacing.two,
  },
  rowCard: {
    borderRadius: Radius.lg,
    gap: Spacing.three - 4,
    borderColor: Palette.border,
  },
  rowTop: {
    gap: Spacing.two,
  },
  statusLine: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.one,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  pill: {
    minHeight: 32,
    maxWidth: 128,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.two,
    borderRadius: Radius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  actionButton: {
    flex: 1,
    minHeight: 42,
  },
  deleteButton: {
    minWidth: 92,
    minHeight: 42,
  },
  onGlassPrimary: {
    color: Palette.textPrimary,
  },
  onGlassSecondary: {
    color: Palette.textSecondary,
  },
  onGlassTertiary: {
    color: Palette.textTertiary,
  },
});
