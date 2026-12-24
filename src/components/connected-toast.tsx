import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import { formatConnectedToastLabel } from '@/lib/format';
import { gatewayName } from '@/lib/gateway/gateway-name';
import type { ConnectionStatus } from '@/lib/gateway/types';

const HOLD_MS = 2000;

/**
 * Connected-ceremony HUD toast. Mounted once at the app root: when the gateway
 * flips to `connected` (user-initiated connect or a recovery after a drop) a
 * brief slide-down toast punctuates the win — the status badge alone flips
 * silently and the user never notices the connection landed. The very first
 * mount does not toast (that is just app launch).
 */
export function ConnectedToast() {
  const tokens = useTokens();
  const insets = useSafeAreaInsets();
  const { status, activeGateway, activeHello } = useGateway();
  const [ceremonyActive, setVisible] = useState(false);
  const [label, setLabel] = useState('Gateway online');
  const prevRef = useRef<ConnectionStatus | null>(null);
  const metadataRef = useRef({ activeGateway, activeHello });

  useEffect(() => {
    metadataRef.current = { activeGateway, activeHello };
  }, [activeGateway, activeHello]);

  const opacity = useSharedValue(0);
  const translateY = useSharedValue(-16);

  useEffect(() => {
    const previous = prevRef.current;
    prevRef.current = status;
    if (status !== 'connected') return;
    // Skip the initial mount and unchanged connected state.
    if (previous === null || previous === 'connected') return;

    setLabel(
      formatConnectedToastLabel({
        gatewayName: metadataRef.current.activeGateway
          ? gatewayName(metadataRef.current.activeGateway)
          : undefined,
        version: metadataRef.current.activeHello?.server?.version,
      }),
    );
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), HOLD_MS);
    return () => clearTimeout(timer);
  }, [status]);

  // Hide as soon as the gateway leaves `connected`, without a second setState.
  // The hold timer still owns the ceremony; a drop retires it on this render.
  const visible = ceremonyActive && status === 'connected';

  useEffect(() => {
    opacity.value = withTiming(visible ? 1 : 0, {
      duration: visible ? Motion.duration.normal : Motion.duration.fast,
    });
    translateY.value = withTiming(visible ? 0 : -16, {
      duration: visible ? Motion.duration.normal : Motion.duration.fast,
    });
  }, [opacity, visible, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  return (
    <View
      pointerEvents="none"
      // The toast stays mounted for its fade, but while it is not on screen it
      // must not exist for a screen reader. Otherwise every launch and every
      // screen announces "Gateway online" even when the app is disconnected.
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'yes' : 'no-hide-descendants'}
      accessibilityLiveRegion={visible ? 'polite' : 'none'}
      style={[styles.host, { top: insets.top + Spacing.two }]}>
      <Animated.View
        style={[
          styles.toast,
          animatedStyle,
          {
            backgroundColor: tokens.backgroundRaised,
            borderColor: tokens.statusConnectedMuted,
          },
        ]}>
        <View style={[styles.dot, { backgroundColor: tokens.statusConnected }]} />
        <Text variant="caption" color="primary" style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        <Text variant="micro" color="statusConnected">
          gateway online
        </Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 999,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Radius.full,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: '88%',
    // The lift that makes the toast float over the roster. `boxShadow` is the
    // current API (the `shadow*` props and `elevation` are deprecated, and RN
    // 0.86 warns about them on web at every boot).
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  label: {
    flexShrink: 1,
  },
});
