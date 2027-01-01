/**
 * First launch: a dark line, the three steps that light it, and the camera.
 * Behind them, the address form; a browser, a saved address that failed and a
 * wait for approval open it by themselves.
 */
import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { GateLine } from '@/components/gateway/gate-line';
import { AddressForm } from '@/components/onboarding/address-form';
import { CameraButton, PairSteps } from '@/components/onboarding/pair-steps';
import { TopLight } from '@/components/tools/top-light';
import { Icon, PressableScale, Screen, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import { startDemo } from '@/lib/demo/demo-mode';

const DARK = { phoneCable: 'off', pcCable: 'off', pcLit: false } as const;

export function OnboardingScreen() {
  const router = useRouter();
  const focused = useIsFocused();
  const tokens = useTokens();
  const { connectionPhase, settings, gateways } = useGateway();
  const [form, setForm] = useState<{ shown: boolean } | null>(null);
  // A clean install's search also ends "failed": only a saved address that
  // failed has a retry and words worth opening the form for.
  const savedFailed =
    connectionPhase === 'failed' &&
    Boolean(settings?.tailscaleHost || settings?.lastSuccessfulUrl || gateways?.length);
  const opensItself = Platform.OS === 'web' || connectionPhase === 'pairing' || savedFailed;
  // Once, and never closed by the phase moving on: a retry must not take the
  // form, and what is typed in it, off the screen.
  if (form === null && opensItself) setForm({ shown: true });
  const shown = form?.shown === true;

  useEffect(() => {
    // A screen opened on top of the form keeps the back button for itself.
    if (!shown || !focused) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setForm({ shown: false });
      return true;
    });
    return () => subscription.remove();
  }, [shown, focused]);

  return (
    <View style={styles.fill}>
      {shown ? null : (
        <Screen>
          <View pointerEvents="none" style={styles.light}>
            <TopLight color={tokens.accent} strength={0.4} above={6} reachX={120} reachY={80} />
          </View>
          {router.canGoBack?.() ? (
            <PressableScale
              onPress={() => router.back()}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={styles.close}>
              <Icon
                name={{ ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }}
                size={22}
                color="textSecondary"
              />
            </PressableScale>
          ) : null}
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <GateLine view={DARK} pcName="Your PC" moving={false} />
            <View style={styles.head}>
              <View accessible accessibilityRole="header">
                <Text variant="display" style={styles.center}>Bring your PC with you</Text>
              </View>
              <Text variant="callout" color="secondary" style={styles.center}>
                Your agents stay on your own machine. This phone reaches them from anywhere.
              </Text>
            </View>
            <PairSteps />
            <View style={styles.foot}>
              <CameraButton />
              <Pressable
                onPress={() => setForm({ shown: true })}
                accessibilityRole="button"
                accessibilityLabel="Use an address instead"
                style={styles.link}>
                <Text variant="callout" color="accent" style={styles.center}>Use an address instead</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  startDemo();
                  router.replace('/');
                }}
                accessibilityRole="button"
                accessibilityLabel="Try the demo"
                style={styles.link}>
                <Text variant="callout" color="secondary" style={styles.center}>No PC yet? Try the demo</Text>
              </Pressable>
            </View>
          </ScrollView>
        </Screen>
      )}
      {form ? (
        // Kept once opened, so its fields and any wait for approval survive.
        <View style={shown ? styles.fill : styles.hidden}>
          <AddressForm onBack={() => setForm({ shown: false })} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  light: { position: 'absolute', top: 0, left: 0, right: 0, height: 420 },
  close: { width: 44, height: 44, marginLeft: 14, alignItems: 'center', justifyContent: 'center' },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 26, paddingBottom: Spacing.four },
  head: { gap: 7, marginTop: Spacing.three, marginBottom: 22 },
  center: { textAlign: 'center' },
  foot: { marginTop: 'auto', paddingTop: Spacing.four },
  link: { minHeight: 44, justifyContent: 'center' },
});
