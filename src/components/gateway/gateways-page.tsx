/**
 * Gateways: the line to the PC you are on, what is on it, and the others. One
 * page, one button and only when something is wrong.
 */
import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { GateLine } from '@/components/gateway/gate-line';
import { GatewaySheet } from '@/components/gateway/gateway-sheet';
import { OnThisPc } from '@/components/gateway/on-this-pc';
import { OtherPcs } from '@/components/gateway/other-pcs';
import { RenameSheet } from '@/components/gateway/rename-sheet';
import { AddPc, NotAGate, PageTop } from '@/components/gateway/section-page';
import { PairingPanel } from '@/components/pairing-panel';
import { QuietLink } from '@/components/tools/section-head';
import { TopLight } from '@/components/tools/top-light';
import {
  Button,
  ConfirmSheet,
  ErrorCard,
  Icon,
  PressableScale,
  RowGroup,
  Screen,
  SwitchRow,
  Text,
} from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useGatewayLine } from '@/hooks/use-gateway-line';
import { gatewayRemovalMessage, useGatewayRemoval } from '@/hooks/use-gateway-settings-screen';
import { useTokens } from '@/hooks/use-tokens';
import { isGatewayTokenRequiredMessage } from '@/lib/gateway/errors';
import { humanizeGatewayError } from '@/lib/gateway/error-humanizer';
import { gateSetupReach } from '@/lib/gateway/gate-setup-reach';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { sheetWords } from '@/lib/gateway/on-this-pc';
import { GATEWAY_PROBE_TIMEOUT_MS, probeGatewayUrl } from '@/lib/gateway/probe';
import { switchGateway } from '@/lib/gateway/switch-gateway';
import { stampAllLastSeen } from '@/lib/home/last-seen';
import { isRelayUrl } from '@/lib/relay/registry';
import { useStageHold } from '@/lib/stage/use-stage-hold';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';

/** The line with nothing on it: no PC chosen. */
const DARK = { phoneCable: 'off', pcCable: 'off', pcLit: false } as const;

/** The digest reads this on the next visit, so it is stamped on leaving. */
function useStampOnLeave() {
  const { gateways } = useGateway();
  // The latest ids, not the list these effects saw when they mounted.
  const ids = useRef<string[]>([]);
  useEffect(() => {
    ids.current = gateways.map((gateway) => gateway.id);
  }, [gateways]);
  useEffect(() => () => void stampAllLastSeen(ids.current), []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void stampAllLastSeen(ids.current);
    });
    return () => subscription.remove();
  }, []);
}

function useRefresh() {
  const { refreshCapabilities, refreshGateways, reloadHistory } = useGateway();
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pulls, setPulls] = useState(0);
  const refresh = async () => {
    setRefreshing(true);
    const started = Date.now();
    try {
      // Keep the Gate reads serial: this host serves one request at a time.
      await refreshCapabilities();
      await refreshGateways();
      await reloadHistory();
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
    const elapsed = Date.now() - started;
    if (elapsed < 400) await new Promise((resolve) => setTimeout(resolve, 400 - elapsed));
    setRefreshing(false);
    setPulls((count) => count + 1);
  };
  return { refreshing, pulls, error, refresh, dismiss: () => setError(null) };
}

export function GatewaysPage() {
  const router = useRouter();
  const tokens = useTokens();
  const {
    gateways,
    isBootstrapped,
    activeGateway,
    activeManifest,
    status,
    settings,
    lastError,
    deviceId,
    pairingDetails,
    connectGateway,
    deleteGateway,
    renameGateway,
    retryAutoConnect,
    setAutoConnect,
  } = useGateway();
  const view = useGatewayLine();
  const removal = useGatewayRemoval(gateways, deleteGateway);
  const { refreshing, pulls, error: refreshError, refresh, dismiss } = useRefresh();
  const hold = useStageHold(useIsFocused());
  useStampOnLeave();

  // `current` is kept from when the sheet opened: a switch in flight moves the
  // chosen PC, and its button has to stay until that settles.
  const [sheet, setSheet] = useState<{ id: string; current: boolean; reachability?: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useRef(false);

  const pcs = gateways.filter((item) => !item.parentId);
  // Until the saved PCs are read, neither "add one" nor "choose one" is known.
  const firstPc = isBootstrapped && !activeGateway && pcs.length === 0;
  const name = gatewayName(activeGateway);
  const connected = status === 'connected';
  const broken = view?.tone === 'broken';
  const idle = view?.tone === 'idle';
  const reach = gateSetupReach({ status, kind: activeGateway?.kind, hasManifest: activeManifest !== null });
  const notAGate = reach === 'not-a-gate' || reach === 'reaching-gate';
  // Away, only a profile known to be a Gate's gets all the rows.
  const gateRows =
    reach === 'gate' ||
    (reach === 'disconnected' && (activeGateway?.kind === 'custom' || isRelayUrl(activeGateway?.url ?? '')));
  const chosen = sheet ? gateways.find((item) => item.id === sheet.id) : undefined;
  const toRename = renaming ? gateways.find((item) => item.id === renaming) : undefined;
  const candidate = removal.deleteCandidate;

  const tryAgain = async () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setRetrying(true);
    try {
      await retryAutoConnect();
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  };

  const onThisPc = !activeGateway ? null : (
    <View style={notAGate ? styles.notAGate : undefined}>
      {notAGate ? <NotAGate reach={reach} /> : null}
      <OnThisPc name={name} ready={reach === 'gate'} broken={broken} idle={idle} gate={gateRows} pulls={pulls} />
    </View>
  );
  const others = <OtherPcs onPick={(id, reachability) => setSheet({ id, current: false, reachability })} />;
  const title = !isBootstrapped ? ' ' : (view?.title ?? (firstPc ? 'Add a PC' : 'Choose a PC'));
  const dot = view?.tone === 'ok' ? tokens.statusConnected : idle ? tokens.textTertiary : tokens.statusConnecting;
  const editAddress = () =>
    router.push({ pathname: '/gateway/add', params: { url: activeGateway!.url, name: activeGateway!.name } });

  return (
    <Screen>
      <View pointerEvents="none" style={styles.light}>
        <TopLight color={tokens.accent} strength={0.4} above={6} reachX={120} reachY={80} />
      </View>
      <PageTop title="Gateways" />
      <ScrollView
        testID="gateways-page"
        {...SCROLL_FADE}
        {...hold}
        scrollEventThrottle={16}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={tokens.accent}
            colors={[tokens.accent]}
            progressBackgroundColor={tokens.backgroundElevated}
          />
        }>
        {refreshError ? (
          <ErrorCard
            cause={refreshError}
            affected="Gateway status reads"
            next="Retry the refresh."
            onRetry={() => void refresh()}
            onDismiss={dismiss}
          />
        ) : null}

        <GateLine view={view ?? DARK} pcName={activeGateway ? name : 'Your PC'} />

        <View style={styles.titleRow}>
          {/* A broken line's title is a sentence: it gets the whole width. */}
          {activeGateway && !broken ? <View style={styles.pencil} /> : null}
          <View
            testID="gateways-title"
            accessible={isBootstrapped}
            accessibilityRole={isBootstrapped ? 'header' : undefined}
            style={styles.titleWrap}>
            <Text variant="title" style={styles.title}>
              {title}
            </Text>
          </View>
          {activeGateway && !broken ? (
            <PressableScale
              testID="gateways-pencil"
              onPress={() => setSheet({ id: activeGateway.id, current: true })}
              accessibilityRole="button"
              accessibilityLabel={`Rename or remove ${name}`}
              style={styles.pencil}>
              <Icon name={{ ios: 'pencil', android: 'edit', web: 'edit' }} size={18} color="textSecondary" />
            </PressableScale>
          ) : null}
        </View>
        {view ? (
          <View testID="gateways-words" style={styles.words} accessibilityLiveRegion="polite">
            {broken ? null : <View testID="gateways-dot" style={[styles.dot, { backgroundColor: dot }]} />}
            <Text variant="callout" color="secondary" style={styles.wordsText}>
              {view.body}
            </Text>
          </View>
        ) : null}

        {view?.action ? (
          <View testID="gateways-action" style={styles.action}>
            {view.action === 'pair' ? (
              <Button label="Pair again" onPress={() => router.push('/gateway/setup?section=add')} />
            ) : view.action === 'key' ? (
              <Button label="Change its key" onPress={editAddress} />
            ) : (
              <Button
                label={view.action === 'connect' ? 'Connect' : 'Try again'}
                busy={retrying}
                disabled={retrying}
                onPress={() => void tryAgain()}
              />
            )}
          </View>
        ) : null}

        {activeGateway && broken ? (
          <View style={styles.link}>
            <QuietLink
              testID="gateways-pencil"
              label="Rename or remove"
              color={tokens.accent}
              onPress={() => setSheet({ id: activeGateway.id, current: true })}
            />
          </View>
        ) : null}
        {broken && view?.route === 'tailscale' ? (
          <View style={styles.link}>
            <QuietLink
              label="Open Tailscale"
              color={tokens.accent}
              onPress={() => void Linking.openURL('tailscale://').catch(() => undefined)}
            />
          </View>
        ) : null}
        {activeGateway && !connected && isGatewayTokenRequiredMessage(lastError) ? (
          <View style={styles.link}>
            <QuietLink
              label="Add its setup token"
              color={tokens.accent}
              onPress={editAddress}
            />
          </View>
        ) : null}
        {status === 'pairing' && deviceId ? (
          <PairingPanel deviceId={deviceId} pairingDetails={pairingDetails} />
        ) : null}

        {!isBootstrapped ? null : firstPc ? (
          <View style={styles.firstPc}>
            {lastError ? <ErrorCard {...humanizeGatewayError(lastError)} /> : null}
            <AddPc />
            {settings.tailscaleHost ? (
              <View style={styles.link}>
                <QuietLink label="Look for my PC again" color={tokens.accent} onPress={() => void tryAgain()} />
              </View>
            ) : null}
          </View>
        ) : (
          <>
            {broken ? others : onThisPc}
            {broken ? onThisPc : others}
          </>
        )}

        {isBootstrapped ? (
          <View testID="auto-connect" style={styles.auto}>
            <RowGroup>
              <SwitchRow
                title="Connect when Versutus opens"
                value={settings.autoConnect}
                onValueChange={(value) => void setAutoConnect(value)}
                style={styles.switchRow}
              />
            </RowGroup>
          </View>
        ) : null}
      </ScrollView>

      {chosen && sheet ? (
        <GatewaySheet
          key={chosen.id}
          name={gatewayName(chosen)}
          words={sheetWords(chosen.url, sheet.reachability)}
          onSwitch={
            sheet.current
              ? undefined
              : () =>
                  switchGateway({
                    target: chosen,
                    previous: activeGateway,
                    probe: (url) => probeGatewayUrl(url, GATEWAY_PROBE_TIMEOUT_MS),
                    connect: connectGateway,
                  })
          }
          onRename={() => {
            setSheet(null);
            setRenaming(chosen.id);
          }}
          onRemove={() => {
            setSheet(null);
            void removal.handleDelete(chosen.id);
          }}
          onClose={() => setSheet((current) => (current?.id === chosen.id ? null : current))}
        />
      ) : null}
      {toRename ? (
        <RenameSheet
          key={toRename.id}
          name={gatewayName(toRename)}
          onSave={(value) => renameGateway(toRename.id, value)}
          onClose={() => setRenaming(null)}
        />
      ) : null}
      <ConfirmSheet
        visible={candidate !== null}
        title="Remove gateway?"
        message={
          removal.deleteFailure
            ? `${gatewayName(candidate, 'This gateway')} is still saved. ${removal.deleteFailure}`
            : gatewayRemovalMessage(
                gatewayName(candidate, 'This gateway'),
                removal.deleteQueueReading || removal.deleteQueueRead,
                removal.deleteQueueReading ? 0 : removal.deleteQueueCount,
                isRelayUrl(candidate?.url ?? ''),
              )
        }
        confirmLabel="Remove"
        danger
        busy={removal.deletePending}
        onCancel={removal.cancelDelete}
        onConfirm={() => void removal.confirmDelete()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  light: { position: 'absolute', top: 0, left: 0, right: 0, height: 420 },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: Spacing.two, paddingBottom: 48 },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    marginTop: Spacing.two,
  },
  titleWrap: { flexShrink: 1 },
  title: { textAlign: 'center' },
  pencil: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  words: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-start', gap: 8, marginTop: 4 },
  dot: { width: 7, height: 7, borderRadius: 4, marginTop: 7 },
  wordsText: { flexShrink: 1, textAlign: 'center' },
  action: { marginTop: Spacing.three },
  link: { alignItems: 'center' },
  notAGate: { marginTop: 20, gap: Spacing.two },
  firstPc: { marginTop: Spacing.four, gap: Spacing.three },
  auto: { marginTop: Spacing.four },
  switchRow: { paddingHorizontal: 14 },
});
