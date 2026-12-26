/**
 * The pages behind the Gateways page: one thing each, with a way back. Adding
 * a PC is one of them.
 */
import { useRouter } from 'expo-router';
import { useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { DiscoveredGatewayRow } from '@/components/discovered-gateway-row';
import { CapabilitiesSection } from '@/components/gateway/capabilities-section';
import { ChannelStatusRow } from '@/components/gateway/channel-status-row';
import { EnvironmentsSection } from '@/components/gateway/environments-section';
import { GatewayCapabilities } from '@/components/gateway/gateway-capabilities';
import { GatewayIdentitySection } from '@/components/gateway/gateway-identity-section';
import { HealthChecksPane } from '@/components/gateway/health-checks-pane';
import { NotificationsSection } from '@/components/gateway/notifications-section';
import { PairedDevicesPane } from '@/components/gateway/paired-devices-pane';
import { ProvidersSection } from '@/components/gateway/providers-section';
import { RpcMethodsSection } from '@/components/gateway/rpc-methods-section';
import { ToolsetsSection } from '@/components/gateway/toolsets-section';
import { CameraButton, PairSteps } from '@/components/onboarding/pair-steps';
import { SectionHead } from '@/components/tools/section-head';
import { Card, ErrorCard, Icon, PressableScale, RowGroup, RowGroupRow, Screen, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { usePcHealth } from '@/context/pc-health-provider';
import { useGateway } from '@/context/gateway-provider';
import { useGatewaySettingsScreen } from '@/hooks/use-gateway-settings-screen';
import { useTokens } from '@/hooks/use-tokens';
import { connectionErrorShown } from '@/lib/connection/stale-error';
import { humanizeGatewayError } from '@/lib/gateway/error-humanizer';
import { gateSetupReach, type GateSetupReach } from '@/lib/gateway/gate-setup-reach';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { SECTION_TITLES, type Section } from '@/lib/gateway/on-this-pc';
import { haptics } from '@/lib/haptics';

/** The page's one line of chrome: a way out and the page's name. */
export function PageTop({ title, back = false, large = false }: { title: string; back?: boolean; large?: boolean }) {
  const router = useRouter();
  return (
    <View style={[styles.top, large && styles.largeTop]}>
      <PressableScale
        testID={back ? 'page-back' : 'gateways-close'}
        onPress={() => (router.canGoBack() ? router.back() : router.replace(back ? '/gateway/setup' : '/chat'))}
        accessibilityRole="button"
        accessibilityLabel={back ? 'Back' : 'Close Gateways'}
        style={styles.round}>
        <Icon
          name={
            back
              ? { ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }
              : { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
          }
          size={large ? 24 : 22}
          color="textSecondary"
        />
      </PressableScale>
      <View accessible accessibilityRole="header" style={[styles.topName, large && styles.largeName]}>
        <Text variant="title" style={[styles.topTitle, large && styles.largeTitle]}>
          {title}
        </Text>
      </View>
    </View>
  );
}

/** What a server that is not a Gate gets in place of the Gate's own things. */
export function NotAGate({ reach }: { reach: GateSetupReach }) {
  const { activeGateway } = useGateway();
  const reaching = reach === 'reaching-gate';
  return (
    <View testID="not-a-gate">
      <Card padding={Spacing.three} style={styles.card}>
        <Text variant="headline">{reaching ? 'Reaching the Gate…' : 'This is not a Versutus Gate'}</Text>
        <Text variant="caption" color="secondary">
          {reaching
            ? "The Gate's manifest has not answered yet. This opens as soon as it does."
            : `${gatewayName(activeGateway, 'This gateway')} is a ${
                activeGateway?.kind === 'openclaw' ? 'OpenClaw' : 'Hermes'
              } server. Providers, CLI environments, capabilities and push are served by a Versutus Gate — connect to the Gate (port 8760) on this PC to manage them.`}
        </Text>
      </Card>
    </View>
  );
}

/** The ways to add a PC: pair with it, pick one found nearby, or type where it is. */
export function AddPc() {
  const router = useRouter();
  const tokens = useTokens();
  const {
    status,
    discovery,
    handleAddDiscovered,
    connectFailure,
    clearConnectFailure,
    discoveredSaveFailure,
  } = useGatewaySettingsScreen();
  const adding = useRef(false);
  const add = (id: string) => {
    if (adding.current) return;
    adding.current = true;
    void handleAddDiscovered(id).finally(() => {
      adding.current = false;
    });
  };
  const refusal = connectFailure
    ? connectionErrorShown(
        status,
        connectFailure instanceof Error ? connectFailure.message : String(connectFailure),
      )
    : null;
  const scanning = discovery.status === 'scanning';

  return (
    <View testID="add-pc" style={styles.stack}>
      <View testID="add-pair" style={styles.stack}>
        <PairSteps />
        <CameraButton />
      </View>

      {discoveredSaveFailure ? (
        <ErrorCard
          cause={`Could not save discovered gateway: ${discoveredSaveFailure}`}
          affected="gateway profile"
          next="Check storage and try adding the gateway again."
        />
      ) : null}
      {refusal ? <ErrorCard {...humanizeGatewayError(connectFailure)} onDismiss={clearConnectFailure} /> : null}

      {discovery.status === 'unavailable' ? null : (
        <>
          <SectionHead
            title="Nearby"
            link={{ label: scanning ? 'Scanning…' : 'Rescan', color: tokens.accent, onPress: discovery.rescan }}
          />
          {discovery.gateways.length === 0 ? (
            <Text variant="caption" color="secondary">
              {scanning ? 'Scanning the local network…' : 'No nearby gateways found.'}
            </Text>
          ) : (
            discovery.gateways.map((gateway) => (
              <DiscoveredGatewayRow key={gateway.id} gateway={gateway} isScanning={scanning} onAdd={add} />
            ))
          )}
        </>
      )}

      <RowGroup>
        <View testID="add-address">
          <RowGroupRow
            title="Use an address"
            subtitle="Type where your PC is"
            icon={{ ios: 'keyboard', android: 'keyboard', web: 'keyboard' }}
            onPress={() => router.push('/gateway/add')}
          />
        </View>
      </RowGroup>
    </View>
  );
}

function Intro({ children }: { children: string }) {
  return (
    <Text variant="caption" color="secondary">
      {children}
    </Text>
  );
}

function Checks({ reach }: { reach: GateSetupReach }) {
  const router = useRouter();
  const { status, capabilitySnapshot, refreshCapabilities } = useGateway();
  const gateOnly = reach === 'not-a-gate' || reach === 'reaching-gate';
  return (
    <>
      <HealthChecksPane />
      <GatewayCapabilities
        snapshot={capabilitySnapshot}
        onRefresh={() => {
          void refreshCapabilities();
        }}
      />
      <GatewayIdentitySection />
      {gateOnly ? (
        <NotAGate reach={reach} />
      ) : (
        <>
          <View style={styles.panel}>
            <Intro>Instances of non-provider capability kinds. Providers are managed on Models.</Intro>
            <CapabilitiesSection />
          </View>
          <ToolsetsSection />
          <RpcMethodsSection />
        </>
      )}
      <RowGroup>
        <ChannelStatusRow
          group={capabilitySnapshot.groups.find((group) => group.id === 'channels')}
          onPress={async () => {
            await haptics.light();
            router.push('/chat');
          }}
        />
        <RowGroupRow
          title="View your gateways"
          icon={{ ios: 'square.grid.2x2', android: 'grid_view', web: 'grid_view' }}
          muted={status !== 'connected'}
          onPress={status === 'connected' ? () => router.push('/fleet') : undefined}
        />
      </RowGroup>
    </>
  );
}

function SectionBody({ section, alerts }: { section: Section; alerts?: boolean }) {
  const { status, activeGateway, activeManifest } = useGateway();
  if (section === 'add') return <AddPc />;
  const reach = gateSetupReach({ status, kind: activeGateway?.kind, hasManifest: activeManifest !== null });
  if (section === 'checks') return <Checks reach={reach} />;
  if (reach === 'not-a-gate' || reach === 'reaching-gate') return <NotAGate reach={reach} />;
  switch (section) {
    case 'models':
      return (
        <View style={styles.panel}>
          <Intro>The Gate keeps the keys. This phone never stores them.</Intro>
          <ProvidersSection />
        </View>
      );
    case 'agents':
      return (
        <View style={styles.panel}>
          <Intro>Agents that run on this PC. They get a provider key only if you add one to them.</Intro>
          <EnvironmentsSection />
        </View>
      );
    case 'notifications':
      return (
        <View style={styles.panel}>
          {!alerts ? <Intro>Runs, approvals, replies and routines, even when Versutus is closed.</Intro> : null}
          <NotificationsSection />
        </View>
      );
    case 'phones':
      return status === 'connected' ? <PairedDevicesPane /> : <Intro>Connect to a Gate to see its phones.</Intro>;
  }
}

export function SectionPage({ section }: { section: Section }) {
  const pc = usePcHealth(false);
  const alerts = section === 'notifications' && pc.settings !== null;
  return (
    <Screen>
      <PageTop title={SECTION_TITLES[section]} back large={alerts} />
      <ScrollView
        testID={`section-page-${section}`}
        style={styles.scroll}
        contentContainerStyle={[styles.content, alerts && styles.alertContent]}
        keyboardShouldPersistTaps="handled">
        <SectionBody section={section} alerts={alerts} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: 14,
    paddingVertical: Spacing.one,
  },
  largeTop: { flexDirection: 'column', alignItems: 'flex-start', gap: 10 },
  largeName: { flex: 0, alignSelf: 'stretch', marginLeft: 10, marginTop: 6 },
  largeTitle: { fontSize: 44, lineHeight: 48 },
  alertContent: { paddingHorizontal: 24, paddingTop: 0 },
  round: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  topName: { flex: 1 },
  topTitle: { fontSize: 27, lineHeight: 32 },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 48, gap: Spacing.three },
  stack: { gap: Spacing.three },
  panel: { gap: Spacing.two },
  card: { gap: Spacing.two },
});
