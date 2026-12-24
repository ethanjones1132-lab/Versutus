import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Card, ErrorCard, Screen, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { connectToken } from '@/lib/gateway/connect-token';
import { requestGatewayAccess } from '@/lib/portal/access';
import { identifyGateway } from '@/lib/portal/identify';
import type { RelayClient, RelaySnapshot } from '@/lib/relay/connection';
import { relayPairingView } from '@/lib/relay/pairing-flow';
import { beginRelayPairing, forgetRelayGate, parseRelayLink } from '@/lib/relay/registry';

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Pairing through the Versutus relay, opened by the QR code on the PC's
 * pairing page (`versutus://relay?...`).
 *
 * The link only names where to meet and which key the PC holds; it carries
 * nothing that grants access. The phone shows a 6-digit code, the operator
 * types it on the PC, and only then does anything pass through. The rest is
 * the ordinary pairing: the Gate's single-use code from the link asks for this
 * phone's device token, through the relay, and the Gate is saved like any
 * other. Tailscale and same-Wi-Fi Gates are untouched.
 */
export default function RelayPairingScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const { addGateway, connectGateway } = useGateway();
  const [snapshot, setSnapshot] = useState<Pick<RelaySnapshot, 'state' | 'code'>>({ state: 'connecting', code: null });
  const [step, setStep] = useState<'channel' | 'access' | 'done'>('channel');
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const clientRef = useRef<RelayClient | null>(null);
  const baseUrlRef = useRef<string | null>(null);

  const link = parseRelayLink({
    r: firstParam(params.r),
    k: firstParam(params.k),
    p: firstParam(params.p),
    c: firstParam(params.c),
  });

  useEffect(() => {
    if (!link || started.current) return;
    started.current = true;
    let unsubscribe: (() => void) | undefined;
    let finishing = false;
    void (async () => {
      try {
        const { baseUrl, client } = await beginRelayPairing(link, 'Versutus phone');
        clientRef.current = client;
        baseUrlRef.current = baseUrl;
        unsubscribe = client.subscribe((next) => {
          setSnapshot(next);
          if (next.state === 'ready' && !finishing) {
            finishing = true;
            void finish(baseUrl);
          }
        });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();

    async function finish(baseUrl: string) {
      setStep('access');
      try {
        const identity = await identifyGateway({ baseUrl });
        const result = await requestGatewayAccess({ baseUrl, identity, code: link?.pairingCode });
        if (result.status === 'pending-approval') {
          setError(result.hint ?? 'Approve this phone on the PC’s pairing page, then scan the code again.');
          return;
        }
        if (result.status !== 'granted') {
          setError('reason' in result && result.reason ? result.reason : 'Your PC did not grant this phone access.');
          return;
        }
        const gateway = await addGateway({
          name: 'Home PC (relay)',
          url: baseUrl,
          kind: identity.kind,
          token: connectToken(result.token, ''),
          discoverySource: 'relay',
        });
        setStep('done');
        await connectGateway(gateway);
        router.replace('/chat');
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    }

    return () => unsubscribe?.();
  // The link is read once, when the screen opens; a changed link is a new screen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function cancel() {
    clientRef.current?.close();
    if (baseUrlRef.current && step !== 'done') await forgetRelayGate(baseUrlRef.current).catch(() => undefined);
    router.back();
  }

  if (!link) {
    return (
      <Screen>
        <ErrorCard
          title="That pairing link isn't complete"
          cause="The code from your PC is missing part of what Versutus needs."
          next="Open the pairing page on your PC, press Pair a phone through the relay, and scan the new code."
        />
      </Screen>
    );
  }

  const view = relayPairingView(snapshot, step);
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Card padding={Spacing.four} style={styles.card}>
          <View accessibilityRole="header">
            <Text variant="title">{view.title}</Text>
          </View>
          {view.code ? (
            <View accessible accessibilityLabel={`Pairing code ${view.code.split('').join(' ')}`}>
              <Text variant="display" style={styles.code}>
                {`${view.code.slice(0, 3)} ${view.code.slice(3)}`}
              </Text>
            </View>
          ) : null}
          <Text color="secondary">{view.body}</Text>
          {view.busy && !error ? <ActivityIndicator accessibilityLabel="Working" /> : null}
          {error ? <ErrorCard title="Pairing didn't finish" cause={error} /> : null}
          <View style={styles.actions}>
            <Button label={error || snapshot.state === 'refused' ? 'Close' : 'Cancel'} variant="secondary" onPress={() => void cancel()} />
          </View>
        </Card>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: Spacing.four },
  card: { gap: Spacing.three },
  code: { letterSpacing: 6, textAlign: 'center', fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
});
