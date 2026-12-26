import { ReactNode, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Keyboard,
  Platform,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { GlassSurface } from './GlassSurface';
import { Icon } from './Icon';
import { PressableScale } from './PressableScale';
import { SheetFooter } from './SheetFooter';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Motion, Palette, Radius } from '@/constants/tokens';
import { haptics } from '@/lib/haptics';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';
import { SHEET_LIGHT_HALF, SHEET_LIGHT_HEIGHT, sheetLight } from '@/lib/stage/sheet-light';
import {
  edgeSheetFrame,
  sheetAnchoredEdgeMargin,
  keyboardCover,
  sheetContentPaddingBottom,
  sheetMaxHeight,
  sheetMaxWidth,
  SHEET_SIDE,
} from '@/lib/motion/sheet-height';
import {
  SHEET_SWIPE,
  sheetSwipeOffset,
  sheetSwipeShouldDismiss,
  sheetSwipeVelocity,
} from '@/lib/motion/sheet-swipe';

function subscribeKeyboardHeight(onChange: () => void) {
  const show = Keyboard.addListener('keyboardDidShow', onChange);
  const hide = Keyboard.addListener('keyboardDidHide', onChange);
  const frame = Keyboard.addListener('keyboardDidChangeFrame', onChange);
  return () => {
    show.remove();
    hide.remove();
    frame.remove();
  };
}

function getKeyboardHeight(): number {
  if (typeof Keyboard.metrics !== 'function') return 0;
  const height = Keyboard.metrics()?.height;
  return typeof height === 'number' && Number.isFinite(height) ? height : 0;
}

/** The keyboard's height as the system gives it; `keyboardCover` turns it into what it hides. */
export function useKeyboardHeight(): number {
  return useSyncExternalStore(
    subscribeKeyboardHeight,
    getKeyboardHeight,
    () => 0,
  );
}

interface BaseSheetProps {
  visible: boolean;
  title?: string;
  onClose?: () => void;
  closeLabel?: string;
  /** The colour the sheet is lit in from its top edge; the house violet without one. */
  tone?: { from: string; to: string };
  /** One line under the title. */
  note?: string;
  /** A figure 96 dp across standing half above the top edge, in place of the handle. */
  hero?: ReactNode;
  /** The content pads itself, so sideways rows reach the sheet's edges. */
  flush?: boolean;
  /** A round button at the top left, the twin of the close. */
  onBack?: () => void;
  /** Something unsaved is inside: a swipe settles back and leaves `onClose` to ask. */
  holdsDraft?: boolean;
  /** Held under the content, always whole. */
  footer?: ReactNode;
  children: ReactNode;
  position?: 'top' | 'bottom';
  zIndex?: number;
  /**
   * Opt into the real glass material (iOS liquid glass, web backdrop blur).
   * Default false: the sheet is a flat raised panel with a cool hairline,
   * per docs/visual-direction-2026-09.md. Glass stays available for modals
   * that explicitly ask for it; nothing enables it by default.
   */
  glass?: boolean;
}

/** The light a sheet has when nothing lends it a colour. */
export function houseSheetTone(tokens: { accent: string; accentDeep: string }): {
  from: string;
  to: string;
} {
  return { from: tokens.accent, to: tokens.accentDeep };
}

export function BaseSheet({
  visible,
  title,
  onClose,
  closeLabel,
  tone,
  note,
  hero,
  flush = false,
  onBack,
  holdsDraft = false,
  footer,
  children,
  position = 'bottom',
  glass = false,
}: BaseSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const keyboardHeight = keyboardCover({
    os: Platform.OS,
    keyboardHeight: useKeyboardHeight(),
    insetBottom: insets.bottom,
  });
  // A sheet with no ceiling grows to its children. Anchored to the bottom,
  // that overflow leaves the screen upward and takes the header with it —
  // which is how ~40 sessions made "New session" unreachable. Bounding it here
  // is also what gives an inner FlatList a height to scroll within.
  const maxHeight = sheetMaxHeight({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    position,
    keyboardHeight,
  });
  const maxWidth = sheetMaxWidth({ windowWidth });
  // A bottom sheet reaches the window's edges; a top one floats below the status bar.
  const edge =
    position === 'bottom'
      ? edgeSheetFrame({ windowWidth, windowHeight, insetTop: insets.top, keyboardHeight })
      : undefined;
  const hiddenOffset = position === 'bottom' ? 400 : -400;
  const translateY = useSharedValue(hiddenOffset);
  const [mounted, setMounted] = useState(visible);
  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) setMounted(true);
  }

  useEffect(() => {
    // A sheet that was never up has no exit: its "unmount" would land late and
    // undo the next opening.
    if (!visible && !mounted) return;
    translateY.value = withTiming(
      visible ? 0 : hiddenOffset,
      {
        duration: Motion.duration.normal,
        easing: Easing.out(Easing.cubic),
      },
      (finished) => {
        if (finished && !visible) {
          runOnJS(setMounted)(false);
        }
      },
    );
  }, [hiddenOffset, mounted, translateY, visible]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  // ─── Swipe to dismiss ───
  //
  // A sheet that can only be closed by a Close button is a floating card. The
  // drag lives in one grab zone (the handle plus the header) rather than on
  // the whole sheet, so a FlatList inside the sheet keeps its own scroll and a
  // text field keeps its own gestures. It is gated on onClose because a sheet
  // with no way to close must not advertise a way to close.

  /** Back to rest after a drag that did not clear the bar. */
  const settleBack = useCallback(() => {
    // Reanimated shared value — mutable by design, not React state.
    // eslint-disable-next-line react-hooks/immutability
    translateY.value = withTiming(0, {
      duration: Motion.duration.fast,
      easing: Motion.easing.decelerate,
    });
  }, [translateY]);

  /** Commit the dismissal the finger started; onClose finishes the exit. */
  const flyOut = useCallback(() => {
    // Reanimated shared value — mutable by design, not React state.
    // eslint-disable-next-line react-hooks/immutability
    translateY.value = withTiming(hiddenOffset, {
      duration: Motion.duration.fast,
      easing: Motion.easing.accelerate,
    });
  }, [hiddenOffset, translateY]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        // Touch-down is a tap, not the start of a drag: claiming here would
        // steal the responder from the Close control on touch-down and break it.
        onStartShouldSetPanResponder: () => false,
        // Vertical intent only. A horizontal swipe inside the sheet is a
        // carousel, not a dismiss.
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dy) > SHEET_SWIPE.claim,
        onPanResponderMove: (_event, gesture) => {
          // Reanimated shared value — mutable by design, not React state.
          // eslint-disable-next-line react-hooks/immutability
          translateY.value = sheetSwipeOffset({
            delta: gesture.dy,
            position,
            hiddenTravel: hiddenOffset,
          });
        },
        onPanResponderRelease: (_event, gesture) => {
          if (
            !sheetSwipeShouldDismiss({
              // |offset| is how far the sheet has been dragged off rest. Which
              // way it went is carried by the mirrored velocity, so a wrong-way
              // drag cannot clear the travel bar on its own.
              travel: Math.abs(translateY.value),
              velocity: sheetSwipeVelocity({ vy: gesture.vy, position }),
            })
          ) {
            settleBack();
            return;
          }
          void haptics.light();
          if (holdsDraft) settleBack();
          else flyOut();
          onClose?.();
        },
        // The gesture was taken away mid-drag (a parent claimed it): settle,
        // never leave the sheet parked under a finger that is gone.
        onPanResponderTerminate: () => settleBack(),
      }),
    [flyOut, hiddenOffset, holdsDraft, onClose, position, settleBack, translateY],
  );

  if (!mounted) return null;

  // Back puts the keyboard away first, as it does on a page.
  const handleBack = () => {
    if (getKeyboardHeight() > 0) Keyboard.dismiss();
    else (onBack ?? onClose)?.();
  };

  const isBottom = position === 'bottom';

  const handleBackdrop = () => {
    if (onClose) {
      void haptics.light();
      onClose();
    }
  };

  const light = tone ?? houseSheetTone(Palette);
  const deep = sheetLight(light.to, Palette.backgroundInset, Palette.textTertiary);
  const grab = onClose ? panResponder.panHandlers : null;

  // The handle (a hero stands in its place), a round close at the top right,
  // and the title centred with its note. Closing is one round control; its name
  // (Close / Cancel / Dismiss) is what a screen reader hears.
  const header = (
    <View {...grab} style={styles.grabZone}>
      {onClose && !hero ? <View testID="sheet-handle" style={styles.grabHandle} /> : null}
      <View testID="sheet-head" style={[styles.head, hero ? styles.headUnderHero : null]}>
        {title ? (
          <Text variant="title" style={styles.title}>
            {title}
          </Text>
        ) : null}
        {note ? (
          <Text variant="callout" color="secondary" style={styles.note}>
            {note}
          </Text>
        ) : null}
      </View>
      {onBack ? (
        <PressableScale
          onPress={async () => {
            await haptics.light();
            onBack();
          }}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.back}>
          <View style={styles.round}>
            <Icon
              name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
              size={18}
              color="textSecondary"
            />
          </View>
        </PressableScale>
      ) : null}
      {onClose ? (
        <PressableScale
          onPress={async () => {
            await haptics.light();
            onClose();
          }}
          accessibilityRole="button"
          accessibilityLabel={closeLabel || 'Close'}
          style={styles.close}>
          <View style={styles.round}>
            <Icon name={{ ios: 'xmark', android: 'close', web: 'close' }} size={14} color="textSecondary" />
          </View>
        </PressableScale>
      ) : null}
    </View>
  );

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={handleBack} statusBarTranslucent>
      <View style={[styles.overlay, isBottom ? styles.overlayBottom : styles.overlayTop]}>
        <Pressable style={styles.backdrop} onPress={handleBackdrop} accessibilityLabel="Dismiss sheet" />
        <Animated.View
          pointerEvents="box-none"
          style={[
            isBottom ? styles.bottom : styles.top,
            {
              maxHeight: edge?.maxHeight ?? maxHeight,
              width: edge?.width ?? maxWidth,
              alignSelf: 'center',
              // Clear the system bars on the anchored edge; the opposite edge
              // is already handled by maxHeight. Bottom sheets also lift by IME
              // height minus that inset, so a field in the sheet stays on-screen.
              marginBottom: edge
                ? edge.marginBottom
                : isBottom
                ? sheetAnchoredEdgeMargin({
                    position: 'bottom',
                    inset: insets.bottom,
                    keyboardHeight,
                  })
                : 0,
              marginTop: isBottom
                ? 0
                : sheetAnchoredEdgeMargin({ position: 'top', inset: insets.top }),
            },
            // Room for the hero's upper half, inside the ceiling.
            hero ? styles.heroRoom : null,
            animatedStyle,
          ]}>
          <GlassSurface
            variant="hero"
            glass={glass}
            padding={0}
            style={[styles.sheetSurface, edge ? styles.edgeSurface : null]}>
            <View
              testID="sheet-light"
              pointerEvents="none"
              style={[
                styles.light,
                glow(
                  `radial-gradient(92% 100% at 50% 0%, ${hexAlpha(deep, 1)} 0%, ${hexAlpha(deep, 0.5)} ${SHEET_LIGHT_HALF * 100}%, ${hexAlpha(deep, 0)} 100%)`,
                ),
              ]}
            />
            <View
              testID="sheet-lip"
              pointerEvents="none"
              style={[
                styles.lip,
                glow(
                  `linear-gradient(90deg, ${hexAlpha(light.from, 0.05)} 0%, ${hexAlpha(light.from, 0.95)} 50%, ${hexAlpha(light.from, 0.05)} 100%)`,
                ),
              ]}
            />
            {header}

            <View
              testID="sheet-content"
              style={[
                styles.content,
                flush && styles.flush,
                {
                  paddingBottom: sheetContentPaddingBottom({
                    position,
                    inset: insets.bottom,
                    keyboardHeight,
                  }),
                },
              ]}>
              {children}
              {footer ? <SheetFooter>{footer}</SheetFooter> : null}
            </View>
          </GlassSurface>
          {hero ? (
            <View pointerEvents="box-none" style={styles.heroSlot}>
              <View testID="sheet-hero" {...grab} style={styles.hero}>
                {hero}
              </View>
            </View>
          ) : null}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
  },
  overlayBottom: {
    justifyContent: 'flex-end',
  },
  overlayTop: {
    justifyContent: 'flex-start',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: Palette.overlay,
  },
  // marginBottom / marginTop are applied inline so they can carry the safe-area
  // inset; these remain for anything reading the base style.
  bottom: {},
  top: {},
  // A stage of its own: near-black, lit from its top edge; the drop shadow
  // separates it from the scrim.
  sheetSurface: {
    backgroundColor: Palette.backgroundInset,
    borderRadius: 36,
    borderWidth: 0,
    boxShadow: '0 -30px 80px rgba(0,0,0,0.55)',
    overflow: 'hidden',
    // Never taller than the sheet: the header stays put and the content area
    // below it is what gives way.
    flexShrink: 1,
  },
  // Rounded at the top only; the other three edges are the window's.
  edgeSurface: {
    borderRadius: 0,
    borderTopLeftRadius: 36,
    borderTopRightRadius: 36,
  },
  light: { position: 'absolute', top: 0, left: 0, right: 0, height: SHEET_LIGHT_HEIGHT },
  lip: { position: 'absolute', top: 0, left: 0, right: 0, height: 1.2 },
  // The whole handle+title strip is one drag surface, so the gesture works
  // from the handle or from the title without a wider invisible target.
  grabZone: {
    flexShrink: 0,
  },
  // The affordance itself: a quiet, centred pill, so the sheet reads as
  // draggable without a label explaining it.
  grabHandle: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: Radius.full,
    backgroundColor: hexAlpha(Palette.textPrimary, 0.34),
  },
  head: { minHeight: 52, paddingTop: 30, paddingBottom: 12 },
  // 48 dp of the hero is over the sheet; the title keeps 14 clear of it.
  headUnderHero: { paddingTop: 62 },
  // The title keeps clear of the round buttons; the note sits under them and
  // has the sheet's width, so it holds one line.
  title: { textAlign: 'center', fontSize: 33, lineHeight: 36, paddingHorizontal: 58 },
  note: { textAlign: 'center', marginTop: 7, fontSize: 14.5, paddingHorizontal: SHEET_SIDE },
  back: {
    position: 'absolute',
    top: 8,
    left: 8,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  round: {
    width: 30,
    height: 30,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: hexAlpha(Palette.background, 0.5),
  },
  heroRoom: { paddingTop: 48 },
  heroSlot: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' },
  hero: { width: 96, height: 96, alignItems: 'center', justifyContent: 'center' },
  content: {
    // Shrinks before the header does, so a long list scrolls inside the sheet
    // rather than pushing the title off the top of the screen.
    flexShrink: 1,
    paddingHorizontal: SHEET_SIDE,
    paddingBottom: 8,
  },
  flush: { paddingHorizontal: 0 },
});
