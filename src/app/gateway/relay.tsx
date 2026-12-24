import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, BackHandler, ScrollView, StyleSheet, View } from 'react-native';

import { GateLine } from '@/components/gateway/gate-line';
import { TopLight } from '@/components/tools/top-light';
import { Button, ErrorCard, Icon, PressableScale, Screen, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { glow } from '@/lib/motion/glow';
import { relayPairingView } from '@/lib/relay/pairing-flow';
import { openPairing } from '@/lib/relay/pairing-session';
import { parseRelayLink, type RelayLink } from '@/lib/relay/registry';
import { hexAlpha } from '@/lib/stage/composer-light';

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Pairing through the Versutus relay, opened by the QR code on the PC's
 * pairing page (`versutus://relay?...`).
 *
 * The link only names where to meet and which key the PC holds; it carries
 * nothing that grants access. The phone shows a 6-digit code, the operator
 * types it on the PC, and only then does anything pass through. The steps run
 * in `pairing-session`; this draws them, the line doing the telling.
 */
export default function RelayPairingScreen() {
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const link = parseRelayLink({
    r: firstParam(params.r),
    k: firstParam(params.k),
    p: firstParam(params.p),
    c: firstParam(params.c),
  });
  if (!link) return <Incomplete />;
  // A different link is a different pairing.
  return <Pairing key={`${link.gatePublicKey}:${link.pairingId}`} link={link} />;
}

/** Leaves once, however often it is asked. */
function useLeave(before?: () => void) {
  const router = useRouter();
  const left = useRef(false);
  return () => {
    if (left.current) return;
    left.current = true;
    before?.();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
}

function Top({ onClose }: { onClose: () => void }) {
  return (
    <View style={styles.top}>
      <PressableScale
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close"
        style={styles.round}>
        <Icon name={{ ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }} size={22} color="textSecondary" />
      </PressableScale>
      <View accessible accessibilityRole="header" style={styles.topName}>
        <Text variant="title" style={styles.topTitle}>Pair with your PC</Text>
      </View>
    </View>
  );
}

function Incomplete() {
  const leave = useLeave();
  return (
    <Screen>
      <Top onClose={leave} />
      <ScrollView contentContainerStyle={styles.content}>
        <ErrorCard
          title="That pairing link isn’t complete"
          cause="The code from your PC is missing part of what Versutus needs."
          next="Show a new code on the PC and scan it."
        />
        <View style={styles.foot}>
          <Button label="Close" variant="secondary" onPress={leave} />
        </View>
      </ScrollView>
    </Screen>
  );
}

function Pairing({ link }: { link: RelayLink }) {
  const router = useRouter();
  const tokens = useTokens();
  const gateway = useGateway();
  // The session outlives renders, and calls the provider as it is by then.
  const api = useRef(gateway);
  useEffect(() => {
    api.current = gateway;
  });
  const [session] = useState(() => openPairing(link, () => api.current));
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);

  const paired = state.step === 'done';
  const saved = gateway.gateways.find((item) => item.id === state.gateway?.id) ?? state.gateway;
  const name = saved ? gatewayName(saved) : 'Your PC';
  const view = relayPairingView(state.snapshot, state.step, {
    name,
    stopped: state.stopped,
    unreachable: state.unreachable,
    error: paired ? null : state.error,
  });
  const leave = useLeave(session.cancel);

  const talking = useRef(false);
  const talk = () => {
    if (talking.current) return;
    talking.current = true;
    if (router.canDismiss()) router.dismissAll();
    router.replace('/chat');
  };

  // The phone's back button is Cancel: unmounting alone (the app lock) is not.
  const saving = state.saving;
  useEffect(() => {
    if (paired) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!saving) leave();
      return true;
    });
    return () => subscription.remove();
  });

  const code = view.code;
  useEffect(() => {
    if (code) AccessibilityInfo.announceForAccessibility(`Pairing code ${code.split('').join(' ')}`);
  }, [code]);

  return (
    <Screen>
      <View pointerEvents="none" style={styles.light}>
        <TopLight color={tokens.accent} strength={0.4} above={6} reachX={120} reachY={80} />
      </View>
      {paired ? null : <Top onClose={() => (saving ? undefined : leave())} />}
      <ScrollView contentContainerStyle={[styles.content, paired && styles.paired]}>
        <GateLine view={view.line} pcName={name} />
        <View style={styles.head} accessibilityLiveRegion="polite">
          <View accessible accessibilityRole="header">
            <Text variant={paired ? 'display' : 'title'} style={styles.center}>{view.title}</Text>
          </View>
        </View>
        {code ? <Plates code={code} /> : null}
        <Text variant="callout" color="secondary" style={styles.center}>{view.body}</Text>
        {paired && state.error ? <ErrorCard title="Couldn’t connect yet" cause={state.error} /> : null}
        <View style={styles.foot}>
          {paired ? (
            <Button label="Start talking" onPress={talk} />
          ) : (
            <>
              {state.unreachable ? <Button label="Try again" onPress={session.retry} /> : null}
              <Button
                label={view.over ? 'Close' : 'Cancel'}
                variant="secondary"
                disabled={saving}
                onPress={leave}
              />
            </>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

/** The code to type on the PC: six plates, read as one, digit by digit. */
function Plates({ code }: { code: string }) {
  const tokens = useTokens();
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`Pairing code ${code.split('').join(' ')}`}
      style={styles.plates}>
      {code.split('').map((digit, index) => (
        <View
          key={index}
          style={[
            styles.plate,
            index === 3 && styles.half,
            glow(`linear-gradient(180deg, ${hexAlpha(tokens.accent, 0.34)} 0%, ${hexAlpha(tokens.accent, 0.08)} 100%)`),
          ]}>
          <Text style={styles.digit} maxFontSizeMultiplier={1.2}>{digit}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  light: { position: 'absolute', top: 0, left: 0, right: 0, height: 420 },
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: 14, paddingVertical: Spacing.one },
  round: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  topName: { flex: 1 },
  topTitle: { fontSize: 27, lineHeight: 32 },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 28, paddingBottom: Spacing.four },
  paired: { paddingTop: 96 },
  head: { marginTop: 22, marginBottom: 7 },
  center: { textAlign: 'center' },
  plates: { flexDirection: 'row', justifyContent: 'center', gap: 7, marginTop: Spacing.two, marginBottom: Spacing.three },
  plate: {
    flex: 1,
    maxWidth: 47,
    minHeight: 66,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: 'inset 0 1px 0 rgba(167,155,255,0.7), 0 8px 22px rgba(0,0,0,0.53)',
  },
  half: { marginLeft: 12 },
  digit: { fontFamily: FontFamily.serif, fontSize: 42, lineHeight: 48, textAlign: 'center' },
  foot: { marginTop: 'auto', paddingTop: Spacing.four, gap: Spacing.two },
});
