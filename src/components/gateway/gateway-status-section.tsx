import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GatewayHomeDashboard } from '@/components/gateway/gateway-home-dashboard';
import { GatewayIdentitySection } from '@/components/gateway/gateway-identity-section';
import { ErrorCard } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import { tabContentPaddingBottom } from '@/lib/motion/tab-insets';
import { stampAllLastSeen } from '@/lib/home/last-seen';

/**
 * The former Home status surface, now shown inside Settings > Gateways.
 * Keep its refresh, pairing, discovery, troubleshooting, and dashboard actions
 * together so retiring the Home destination does not retire gateway behavior.
 */
export function GatewayStatusSection({ onModelSetup }: { onModelSetup: () => void }) {
  const { gateways, refreshCapabilities, refreshGateways, reloadHistory } = useGateway();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const tokens = useTokens();
  const insets = useSafeAreaInsets();

  // The digest reads lastSeenAt when the operator next arrives. Stamp on leave
  // (and when the app backgrounds), using the latest gateway ids rather than
  // the list captured by this effect when it mounted.
  const gatewayIdsRef = useRef<string[]>([]);
  useEffect(() => {
    gatewayIdsRef.current = gateways.map((gateway) => gateway.id);
  }, [gateways]);

  useEffect(() => {
    return () => void stampAllLastSeen(gatewayIdsRef.current);
  }, []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void stampAllLastSeen(gatewayIdsRef.current);
    });
    return () => subscription.remove();
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    const started = Date.now();
    try {
      // Keep the Gate reads serial: this host serves one request at a time.
      await refreshCapabilities();
      await refreshGateways();
      await reloadHistory();
      setRefreshError(null);
    } catch (caught) {
      setRefreshError(caught instanceof Error ? caught.message : String(caught));
    }
    const elapsed = Date.now() - started;
    if (elapsed < 400) await new Promise((resolve) => setTimeout(resolve, 400 - elapsed));
    setRefreshing(false);
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: tabContentPaddingBottom({ platform: Platform.OS, insetBottom: insets.bottom }) },
      ]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void onRefresh()}
          tintColor={tokens.accent}
          colors={[tokens.accent]}
          progressBackgroundColor={tokens.backgroundElevated}
        />
      }>
      <GatewayIdentitySection />
      {refreshError ? (
        <ErrorCard
          cause={refreshError}
          affected="Gateway status reads"
          next="Retry the refresh."
          onRetry={() => void onRefresh()}
          onDismiss={() => setRefreshError(null)}
        />
      ) : null}
      <GatewayHomeDashboard onModelSetup={onModelSetup} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: Spacing.four - 4,
    paddingTop: Spacing.two,
    gap: Spacing.three,
  },
});
