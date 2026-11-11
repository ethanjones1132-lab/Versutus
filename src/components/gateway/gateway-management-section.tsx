import { Link } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { DiscoveredGatewayRow } from '@/components/discovered-gateway-row';
import { CompactGatewayList } from '@/components/gateway/compact-gateway-list';
import { Button, Card, ConfirmSheet, Divider, ErrorCard, SwitchRow, Text } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { gatewayRemovalMessage, useGatewaySettingsScreen } from '@/hooks/use-gateway-settings-screen';
import { useTokens } from '@/hooks/use-tokens';
import { connectionErrorShown } from '@/lib/connection/stale-error';
import { humanizeGatewayError } from '@/lib/gateway/error-humanizer';

export function GatewayManagementSection() {
  const tokens = useTokens();
  const {
    gateways,
    activeGateway,
    status,
    statusDetail,
    settings,
    discovery,
    reachability,
    setAutoConnect,
    refreshGateways,
    handleConnect,
    handleDelete,
    handleAddDiscovered,
    deleteCandidate,
    confirmDelete,
    cancelDelete,
    connectFailure,
    clearConnectFailure,
    discoveredSaveFailure,
    deleteFailure,
    deletePending,
    deleteQueueCount,
    deleteQueueRead,
    deleteQueueReading,
  } = useGatewaySettingsScreen();

  const removeMessage = gatewayRemovalMessage(deleteCandidate?.name ?? 'This gateway', true, 0);
  const deleteMessage = deleteQueueReading
    ? removeMessage
    : gatewayRemovalMessage(deleteCandidate?.name ?? 'This gateway', deleteQueueRead, deleteQueueCount);
  // The same rule the Home dashboard's cards follow (stale-error.ts): a gateway
  // that is answering has refused nothing, so a refusal the live connection has
  // disproved is not shown here either. This is the only gateway error on this
  // screen, which is exactly why it must not outlive the failure.
  const shownConnectFailure = connectFailure
    ? connectionErrorShown(
        status,
        connectFailure instanceof Error ? connectFailure.message : String(connectFailure),
      )
    : null;

  return (
    <View style={styles.container}>
      <Card variant="hero" padding={Spacing.three} style={styles.card}>
        <View style={styles.sectionHeading}>
          <View style={styles.sectionTitle}>
            <Text variant="eyebrow" color="tertiary" style={styles.eyebrow}>
              Startup
            </Text>
          </View>
        </View>
        <SwitchRow
          title="Automatic connection"
          body="Versutus probes saved profiles, Tailscale, and local discovery when the app opens."
          value={settings.autoConnect}
          onValueChange={(value) => void setAutoConnect(value)}
        />
      </Card>

      <View style={styles.sectionHeader}>
        <View style={styles.sectionTitle}>
          <Text variant="eyebrow" color="tertiary" style={styles.eyebrow}>
            Discovery
          </Text>
          <Text variant="headline">Nearby gateways</Text>
        </View>
        <Pressable onPress={discovery.rescan} accessibilityRole="button" accessibilityState={{ busy: discovery.status === 'scanning' }}>
          <Text variant="link" color="accent">
            {discovery.status === 'scanning' ? 'Scanning…' : 'Rescan'}
          </Text>
        </Pressable>
      </View>

      {discovery.status === 'unavailable' ? (
        <Card variant="inset" padding={Spacing.three} style={styles.card}>
          <Text color="secondary">
            Local discovery needs a native build. Tailscale auto-connect still works.
          </Text>
        </Card>
      ) : discovery.gateways.length === 0 ? (
        <Card variant="inset" padding={Spacing.three} style={styles.card}>
          <Text color="secondary">
            {discovery.status === 'scanning' ? 'Scanning the local network…' : 'No nearby gateways found.'}
          </Text>
        </Card>
      ) : (
        discovery.gateways.map((gateway) => (
          <DiscoveredGatewayRow
            key={gateway.id}
            gateway={gateway}
            isScanning={discovery.status === 'scanning'}
            onAdd={handleAddDiscovered}
          />
        ))
      )}

      <Divider />
      {discoveredSaveFailure ? (
        <ErrorCard
          cause={`Could not save discovered gateway: ${discoveredSaveFailure}`}
          affected="gateway profile"
          next="Check storage and try adding the gateway again."
        />
      ) : null}
      <View style={styles.sectionHeader}>
        <View style={styles.sectionTitle}>
          <Text variant="eyebrow" color="tertiary" style={styles.eyebrow}>
            Profiles
          </Text>
          <Text variant="headline">Saved gateways</Text>
        </View>
        <Link href="/gateway/add" asChild>
          <Pressable accessibilityRole="button">
            <Text variant="link" color="accent">
              Add gateway
            </Text>
          </Pressable>
        </Link>
      </View>

      {/* A connect that was refused says so here rather than escaping the tap
          as an unhandled rejection with nothing on screen — and stops saying it
          once the connection proves otherwise (stale-error.ts). */}
      {shownConnectFailure ? (
        <ErrorCard {...humanizeGatewayError(connectFailure)} onDismiss={clearConnectFailure} />
      ) : null}

      <CompactGatewayList
        gateways={gateways}
        activeGatewayId={activeGateway?.id}
        status={status}
        statusDetail={statusDetail}
        reachability={reachability}
        onSelect={(gateway) => void handleConnect(gateway.id)}
        onDelete={(gateway) => handleDelete(gateway.id)}
      />

      <Button label="Refresh saved profiles" variant="ghost" size="sm" onPress={() => void refreshGateways()} />

      <ConfirmSheet
        visible={deleteCandidate !== null}
        title="Remove gateway?"
        message={
          deleteFailure
            ? `${deleteCandidate?.name ?? 'This gateway'} is still saved. ${deleteFailure}`
            : deleteMessage
        }
        confirmLabel="Remove"
        danger
        busy={deletePending}
        onCancel={cancelDelete}
        onConfirm={() => void confirmDelete()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.three,
  },
  card: {
    borderRadius: Radius.lg,
    gap: Spacing.two,
  },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sectionTitle: {
    flex: 1,
    gap: Spacing.one,
  },
  eyebrow: {
    flexShrink: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
});
